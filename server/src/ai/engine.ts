import crypto from 'node:crypto';
import type { AuthCtx } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { DETERMINISTIC_LABEL, runDeterministic, type Composed, type Runner } from './deterministic.js';
import { LlmError, runLlmTurn } from './llm.js';
import { asDataBlock, redactForModel, sanitize } from './sanitize.js';
import { estimateCost, recordUsage, resolveApiKey, usageState, type AiSettings } from './settings.js';
import { enabledTools, runTool } from './tools.js';
import type { Block, Citation, Emit, FactItem, SuggestionItem, ToolActivityItem, ToolEnv, ToolResult, TurnContext } from './types.js';

export const OVERALL_TIMEOUT_MS = 60_000;

/** Running generations per conversation, for explicit cancellation. */
export const running = new Map<string, AbortController>();

export async function resolveMode(auth: AuthCtx, s: AiSettings) {
  const key = await resolveApiKey(auth.orgId, s);
  const usage = await usageState(auth, s);
  if (!key) return { mode: 'deterministic' as const, key: null, reason: s.provider && s.provider !== 'anthropic' ? `Provider “${s.provider}” is not supported` : 'No API key configured', usage };
  if (usage.budgetReached) return { mode: 'deterministic' as const, key: null, reason: 'Monthly AI budget reached', usage };
  return { mode: 'llm' as const, key, reason: null, usage };
}

function scopedAuth(auth: AuthCtx, ctx: TurnContext): AuthCtx {
  // A site record in context narrows (never widens) the effective scope.
  if (ctx.record?.type !== 'sites' || !ctx.record.id) return auth;
  const id = ctx.record.id;
  if (auth.allowedSites && !auth.allowedSites.includes(id)) return auth;
  if (auth.siteScope && !auth.siteScope.includes(id)) return auth;
  return { ...auth, siteScope: [id] };
}

async function loadHistory(conversationId: string, beforeId: string) {
  const rows = await q<any>(`SELECT role, content FROM ai_messages WHERE conversation_id = $1 AND id <> $2 AND role IN ('user','assistant') AND content <> ''
    ORDER BY created_at DESC LIMIT 12`, [conversationId, beforeId]);
  const msgs: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const r of rows.reverse()) {
    const content = String(r.content).slice(0, 6000);
    const last = msgs[msgs.length - 1];
    if (last && last.role === r.role) last.content += `\n\n${content}`;
    else msgs.push({ role: r.role, content });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (msgs.length && msgs[msgs.length - 1].role === 'user') msgs.pop(); // the current turn is appended separately
  return msgs;
}

function contextBlock(auth: AuthCtx, s: AiSettings, ctx: TurnContext, sites: { id: string; name: string }[]) {
  const scope = auth.siteScope ? auth.siteScope.map((id) => sites.find((x) => x.id === id)?.name ?? id) : 'all permitted sites';
  return redactForModel({
    today: new Date().toISOString().slice(0, 10),
    user: { role: auth.roleName, demoOrganisation: auth.isDemo },
    page: ctx.path ? { path: ctx.path, title: ctx.title } : undefined,
    selectedRecord: ctx.record ? { resource: ctx.record.type, id: ctx.record.id, label: ctx.record.label } : undefined,
    attachedRecords: ctx.attachments?.length ? ctx.attachments.map((a) => ({ resource: a.type, id: a.id, label: a.label })) : undefined,
    pageFilters: ctx.filters,
    siteScope: scope,
  }, s);
}

function validateCitations(env: ToolEnv, refs: any[] | undefined): Citation[] {
  const out: Citation[] = [];
  for (const r of refs ?? []) {
    const c = env.seen.get(`${r?.resource}:${r?.id}`) ?? [...env.seen.values()].find((x) => x.id === r?.id || x.label?.startsWith(`${r?.id} `));
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

export interface TurnResult { messageId: string; content: string; blocks: Block[]; mode: 'llm' | 'deterministic' }

export async function runTurn(opts: {
  auth: AuthCtx; settings: AiSettings; conversationId: string; userMessageId: string; prompt: string; ctx: TurnContext; emit: Emit; signal: AbortSignal;
}): Promise<TurnResult> {
  const { settings: s, conversationId, prompt, emit, signal } = opts;
  let ctx = { ...opts.ctx };
  if (!ctx.record && ctx.attachments?.length) ctx = { ...ctx, record: ctx.attachments[0] };
  const auth = scopedAuth(opts.auth, ctx);
  const env: ToolEnv = { auth, settings: s, conversationId, signal, seen: new Map(), actions: [] };
  const activity: ToolActivityItem[] = [];
  const toolLimitations: string[] = [];
  const toolNames: string[] = [];

  const execTool = async (name: string, input: unknown, invalid = false): Promise<{ ok: boolean; result?: ToolResult; error?: string }> => {
    const id = crypto.randomUUID();
    const describe = enabledTools(env).find((t) => t.name === name)?.describe;
    let summary = name;
    try { summary = describe ? describe(input ?? {}) : name; } catch { /* keep */ }
    const item: ToolActivityItem = { id, name, summary, status: 'running' };
    activity.push(item);
    toolNames.push(name);
    emit('tool', { ...item, phase: 'start' });
    const t0 = Date.now();
    const r = invalid ? { ok: false, status: 'error' as const, error: 'The tool input was not valid JSON.' } : await runTool(env, name, input);
    item.status = r.status; item.durationMs = Date.now() - t0;
    item.resultSummary = r.ok ? r.result!.summary : r.error?.slice(0, 200);
    if (!r.ok) toolLimitations.push(`${summary} — ${r.status === 'denied' ? 'not permitted' : r.status === 'timeout' ? 'timed out' : 'failed'}: ${r.error}`);
    else for (const l of r.result!.limitations ?? []) if (!toolLimitations.includes(l)) toolLimitations.push(l);
    emit('tool', { ...item, phase: 'end' });
    return r;
  };
  const runner: Runner = { env, call: async (name, input) => { const r = await execTool(name, input); return r.ok ? r.result! : null; } };

  const modeInfo = await resolveMode(opts.auth, s);
  let mode: 'llm' | 'deterministic' = modeInfo.mode;
  emit('start', { conversationId, mode, model: mode === 'llm' ? s.model : null, label: mode === 'llm' ? `${s.model}` : DETERMINISTIC_LABEL });

  let content = '';
  let facts: FactItem[] = [];
  let factsTitle: string | undefined;
  let suggestions: SuggestionItem[] = [];
  let limitations: string[] = [];
  let confidence: 'high' | 'medium' | 'low' = 'medium';
  let escalateTo: string | null = null;
  let notice: { tone: 'info' | 'warn' | 'danger'; title: string; text: string } | undefined;
  let tokensIn = 0, tokensOut = 0, cost = 0, servedBy: string | null = null;

  if (mode === 'llm') {
    try {
      const sites = await q<any>(`SELECT id, name FROM sites WHERE org_id = $1`, [auth.orgId]);
      const history = await loadHistory(conversationId, opts.userMessageId);
      const userContent = `${asDataBlock('page_context', contextBlock(auth, s, ctx, sites))}\n\n<user_request>\n${prompt}\n</user_request>`;
      const turn = await runLlmTurn({
        apiKey: modeInfo.key!, endpoint: s.endpoint, model: s.model, promptVersion: s.promptVersion, tools: enabledTools(env), history, userContent, signal,
        onText: (t) => emit('delta', { text: t }),
        onTool: async (call) => {
          const r = await execTool(call.name, call.input, call.invalid);
          if (!r.ok) return { content: `Tool error: ${r.error}`, isError: true };
          return { content: asDataBlock(`tool:${call.name}`, redactForModel(sanitize({ summary: r.result!.summary, limitations: r.result!.limitations, data: r.result!.data }), s)), isError: false };
        },
      });
      tokensIn = turn.usage.input + turn.usage.cacheRead + turn.usage.cacheWrite; tokensOut = turn.usage.output;
      cost = estimateCost(s.model, turn.usage); servedBy = turn.servedBy;
      content = turn.text.trim();
      const st = turn.structured;
      if (st) {
        facts = (Array.isArray(st.facts) ? st.facts : []).slice(0, 30).map((f: any) => {
          const cites = validateCitations(env, f?.citations);
          const unverifiable = (f?.citations ?? []).length > cites.length;
          return { text: `${String(f?.text ?? '').slice(0, 600)}${unverifiable ? ' (some cited records could not be verified)' : ''}`, citations: cites };
        }).filter((f: FactItem) => f.text.trim());
        suggestions = (Array.isArray(st.suggestions) ? st.suggestions : []).slice(0, 6).map((x: any) => ({ text: String(x?.text ?? '').slice(0, 300), prompt: x?.prompt ? String(x.prompt).slice(0, 300) : undefined })).filter((x: SuggestionItem) => x.text);
        limitations = (Array.isArray(st.limitations) ? st.limitations : []).slice(0, 10).map((x: any) => String(x).slice(0, 400));
        confidence = ['high', 'medium', 'low'].includes(st.confidence) ? st.confidence : 'medium';
        escalateTo = st.escalate_to ? String(st.escalate_to).slice(0, 120) : null;
      } else {
        limitations.push('The model did not return a structured summary; facts and citations below come from the records it read.');
        confidence = 'medium';
      }
      if (turn.iterationsExhausted) limitations.push('The tool-use budget for this request was reached; the answer may be incomplete.');
      if (turn.truncated) limitations.push('The response reached its length limit and may be cut short.');
      if (!content) content = facts.length ? 'Here is what I found.' : 'I could not produce an answer from the available data.';
    } catch (e: any) {
      if (signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true, partial: { activity, env } });
      const le = e instanceof LlmError ? e : new LlmError(0, e?.message ?? 'Unknown error');
      notice = { tone: 'warn', title: le.kind === 'refusal' ? 'Model declined' : 'Language model unavailable',
        text: `${le.message.slice(0, 300)} The answer below comes from the deterministic assistant using the same permission-checked tools.` };
      emit('block', { type: 'notice', ...notice });
      emit('delta', { text: '\n\n' });
      mode = 'deterministic';
    }
  }

  if (mode === 'deterministic') {
    let composed: Composed;
    try {
      composed = await runDeterministic(runner, prompt, ctx);
    } catch (e: any) {
      if (signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
      composed = { text: 'I could not complete that request.', facts: [], suggestions: [], limitations: [e?.message ?? 'Unexpected error'], confidence: 'low' };
    }
    content = composed.text;
    facts = composed.facts; factsTitle = composed.factsTitle; suggestions = composed.suggestions; limitations = composed.limitations; confidence = composed.confidence;
    if (composed.notice) { notice = composed.notice; emit('block', { type: 'notice', ...notice }); }
    // Stream in small chunks so the UI behaves the same in both modes.
    for (const chunk of content.match(/[\s\S]{1,48}(\s|$)|[\s\S]{1,48}/g) ?? []) {
      if (signal.aborted) break;
      emit('delta', { text: chunk });
      await new Promise((r) => setImmediate(r));
    }
  }

  // -------- Assemble structured blocks ----------------------------------------------------------
  for (const l of toolLimitations) if (!limitations.includes(l)) limitations.push(l);
  if (auth.isDemo) limitations.push('Demonstration organisation: all records are synthetic.');
  if (!facts.length && !env.actions.length && mode === 'deterministic' && confidence !== 'high') confidence = 'low';
  const blocks: Block[] = [{ type: 'meta', mode, label: mode === 'llm' ? `${servedBy ?? s.model}` : modeInfo.mode === 'llm' ? 'Deterministic assistant (language model unavailable)' : DETERMINISTIC_LABEL, model: mode === 'llm' ? (servedBy ?? s.model) : undefined, promptVersion: s.promptVersion, confidence }];
  if (notice) blocks.push({ type: 'notice', ...notice });
  if (facts.length) blocks.push({ type: 'facts', title: factsTitle, items: facts });
  if (env.actions.length) blocks.push({ type: 'actions', items: env.actions });
  if (suggestions.length) blocks.push({ type: 'suggestions', items: suggestions });
  if (confidence === 'low' || escalateTo) {
    blocks.push({ type: 'notice', tone: 'info', title: 'Human review recommended', text: `${escalateTo ? `Involve: ${escalateTo}. ` : ''}Confidence in this answer is ${confidence}. Confirm with the record owner or your OT security lead before acting.` });
  }
  if (limitations.length) blocks.push({ type: 'limitations', items: limitations.slice(0, 14) });
  const citeSet = new Map<string, Citation>();
  for (const f of facts) for (const c of f.citations ?? []) citeSet.set(c.href ?? c.label, c);
  for (const c of env.seen.values()) if (citeSet.size < 25) citeSet.set(c.href ?? c.label, c);
  if (citeSet.size) blocks.push({ type: 'citations', items: [...citeSet.values()] });
  if (activity.length) blocks.push({ type: 'tool_activity', items: activity });
  for (const b of blocks) emit('block', b);

  const msg = await one<any>(`INSERT INTO ai_messages (org_id, conversation_id, role, content, blocks, tokens_in, tokens_out) VALUES ($1,$2,'assistant',$3,$4,$5,$6) RETURNING id, created_at`,
    [auth.orgId, conversationId, content, JSON.stringify(blocks), tokensIn || null, tokensOut || null]);
  await q(`UPDATE ai_conversations SET updated_at = now() WHERE id = $1`, [conversationId]);
  await recordUsage(opts.auth, { provider: mode === 'llm' ? 'anthropic' : 'deterministic', model: mode === 'llm' ? (servedBy ?? s.model) : 'rules-v1', tokensIn, tokensOut, costUsd: cost, toolCalls: activity.length });
  await audit(opts.auth, { action: 'ai.message', targetType: 'ai_conversation', targetId: conversationId, source: 'ai',
    changes: { mode, model: mode === 'llm' ? (servedBy ?? s.model) : null, tools: activity.map((a) => `${a.name}:${a.status}`), actions: env.actions.map((a) => a.id), confidence } });
  return { messageId: msg!.id, content, blocks, mode };
}

/** Persist what was produced when the user stops generation. */
export async function persistCancelled(auth: AuthCtx, conversationId: string, partialText: string) {
  const blocks: Block[] = [{ type: 'notice', tone: 'info', title: 'Stopped', text: 'Generation was stopped before completion. Proposals already prepared remain available as cards in this conversation.' }];
  const msg = await one<any>(`INSERT INTO ai_messages (org_id, conversation_id, role, content, blocks) VALUES ($1,$2,'assistant',$3,$4) RETURNING id`,
    [auth.orgId, conversationId, partialText.trim() || '(stopped)', JSON.stringify(blocks)]);
  await audit(auth, { action: 'ai.message.cancelled', targetType: 'ai_conversation', targetId: conversationId, source: 'ai' });
  return { messageId: msg!.id, content: partialText.trim() || '(stopped)', blocks };
}
