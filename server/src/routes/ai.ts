import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requirePerm, type AuthCtx } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { AppError, conflict, notFound } from '../lib/errors.js';
import { approveAction, cancelAction, cardsByIds, executeAction, getActionView, rejectAction } from '../ai/actions.js';
import { suggestedPrompts, DETERMINISTIC_LABEL } from '../ai/deterministic.js';
import { OVERALL_TIMEOUT_MS, persistCancelled, resolveMode, runTurn, running } from '../ai/engine.js';
import { accessState, assertAccess, assertWithinLimits, loadAiSettings, permittedModules } from '../ai/settings.js';
import { aiSummary } from '../ai/summary.js';
import { aiResources, enabledTools } from '../ai/tools.js';
import type { Block } from '../ai/types.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ref = z.object({ type: z.string().min(1).max(60), id: z.string().min(1).max(120), label: z.string().max(300).optional() });
const contextSchema = z.object({
  path: z.string().max(500).optional(),
  title: z.string().max(200).optional(),
  record: ref.nullable().optional(),
  attachments: z.array(ref).max(10).optional(),
  filters: z.record(z.string(), z.any()).optional(),
}).optional();

async function readCtx(req: FastifyRequest, write = false) {
  const a = write ? requirePerm(req, 'ai:read', 'ai:write') : requirePerm(req, 'ai:read');
  const s = await loadAiSettings(a.orgId);
  assertAccess(a, s);
  return { a, s };
}

async function ownConversation(a: AuthCtx, id: string) {
  if (!UUID.test(id)) throw notFound('Conversation not found');
  const c = await one<any>(`SELECT * FROM ai_conversations WHERE id = $1 AND org_id = $2 AND user_id = $3`, [id, a.orgId, a.userId]);
  if (!c) throw notFound('Conversation not found');
  return c;
}

/** Refresh action cards in stored blocks with their current status. */
async function hydrate(a: AuthCtx, messages: any[]) {
  const ids = messages.flatMap((m) => (m.blocks ?? []).filter((b: any) => b.type === 'actions').flatMap((b: any) => b.items.map((i: any) => i.id)));
  const cards = await cardsByIds(a, ids);
  return messages.map((m) => ({
    ...m,
    blocks: (m.blocks ?? []).map((b: Block) => (b.type === 'actions' ? { ...b, items: b.items.map((i) => cards.get(i.id) ?? i) } : b)),
  }));
}

const routes: FastifyPluginAsync = async (app) => {
  // ---- Status ---------------------------------------------------------------------------------
  app.get('/ai/status', async (req) => {
    const a = requirePerm(req, 'ai:read');
    const s = await loadAiSettings(a.orgId);
    const access = accessState(a, s);
    const m = access.permitted ? await resolveMode(a, s) : null;
    const u = m?.usage;
    return {
      enabled: s.enabled,
      permitted: access.permitted,
      reason: access.reason,
      code: access.code,
      canWrite: a.permissions.has('ai:write'),
      mode: m?.mode ?? 'deterministic',
      modeReason: m?.reason ?? null,
      label: m?.mode === 'llm' ? s.model : DETERMINISTIC_LABEL,
      provider: s.provider,
      model: s.model,
      promptVersion: s.promptVersion,
      actionApproval: s.actionApproval,
      usage: u ? { today: u.today, month: u.month } : null,
      limitReached: u?.dailyReached ?? false,
      budgetReached: u?.budgetReached ?? false,
      tools: enabledTools({ settings: s }).map((t) => t.name),
      permittedCategories: s.permittedCategories,
      permittedModules: [...permittedModules(s)].filter((mod) => a.permissions.has(`${mod}:read`)),
      resources: access.permitted ? aiResources(a, s).map((d) => ({ name: d.name, label: d.label, plural: d.plural })) : [],
      retentionDays: s.retentionDays,
    };
  });

  app.get('/ai/suggestions', async (req) => {
    requirePerm(req, 'ai:read');
    const qs = req.query as Record<string, string>;
    return { prompts: suggestedPrompts({ path: qs.path, record: qs.recordType && qs.recordId ? { type: qs.recordType, id: qs.recordId, label: qs.recordLabel } : null }) };
  });

  // ---- Conversations --------------------------------------------------------------------------
  app.get('/ai/conversations', async (req) => {
    const { a, s } = await readCtx(req);
    const days = Number(s.retentionDays) || 0;
    if (days > 0) await q(`DELETE FROM ai_conversations WHERE org_id = $1 AND updated_at < now() - ($2::int * interval '1 day')`, [a.orgId, days]);
    const rows = await q<any>(`SELECT c.id, c.title, c.created_at, c.updated_at, c.context,
        (SELECT count(*) FROM ai_messages m WHERE m.conversation_id = c.id)::int AS message_count,
        (SELECT left(m.content, 140) FROM ai_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS preview
      FROM ai_conversations c WHERE c.org_id = $1 AND c.user_id = $2 ORDER BY c.updated_at DESC LIMIT 50`, [a.orgId, a.userId]);
    return { data: rows };
  });

  app.post('/ai/conversations', async (req) => {
    const { a } = await readCtx(req, true);
    const b = z.object({ title: z.string().max(200).optional(), context: contextSchema }).parse(req.body ?? {});
    const row = await one<any>(`INSERT INTO ai_conversations (org_id, user_id, title, context) VALUES ($1,$2,$3,$4) RETURNING *`,
      [a.orgId, a.userId, b.title?.trim() || 'New conversation', JSON.stringify(b.context ?? {})]);
    return row;
  });

  app.get('/ai/conversations/:id', async (req) => {
    const { a } = await readCtx(req);
    const c = await ownConversation(a, (req.params as any).id);
    const messages = await q<any>(`SELECT id, role, content, blocks, feedback, created_at FROM ai_messages WHERE conversation_id = $1 AND role IN ('user','assistant') ORDER BY created_at`, [c.id]);
    return { ...c, messages: await hydrate(a, messages), running: running.has(c.id) };
  });

  app.delete('/ai/conversations/:id', async (req) => {
    const { a } = await readCtx(req);
    const c = await ownConversation(a, (req.params as any).id);
    running.get(c.id)?.abort('cleared');
    if ((req.query as any)?.mode === 'clear') {
      await q(`DELETE FROM ai_messages WHERE conversation_id = $1`, [c.id]);
      await q(`UPDATE ai_conversations SET title = 'New conversation', updated_at = now() WHERE id = $1`, [c.id]);
    } else {
      await q(`DELETE FROM ai_conversations WHERE id = $1`, [c.id]);
    }
    await audit(a, { action: (req.query as any)?.mode === 'clear' ? 'ai.conversation.clear' : 'ai.conversation.delete', targetType: 'ai_conversation', targetId: c.id, source: 'ai' });
    return { ok: true };
  });

  app.post('/ai/conversations/:id/cancel', async (req) => {
    const { a } = await readCtx(req);
    const c = await ownConversation(a, (req.params as any).id);
    const ctl = running.get(c.id);
    if (ctl) ctl.abort('cancelled by user');
    return { ok: true, cancelled: !!ctl };
  });

  // ---- Send a message (SSE stream or JSON) ------------------------------------------------------
  app.post('/ai/conversations/:id/messages', async (req, reply) => {
    const { a, s } = await readCtx(req, true);
    const b = z.object({ content: z.string().trim().min(1).max(4000), context: contextSchema, stream: z.boolean().optional() }).parse(req.body ?? {});
    let convId = (req.params as any).id as string;
    let conv: any;
    if (convId === 'new') {
      conv = await one<any>(`INSERT INTO ai_conversations (org_id, user_id, title, context) VALUES ($1,$2,$3,$4) RETURNING *`,
        [a.orgId, a.userId, b.content.slice(0, 80), JSON.stringify(b.context ?? {})]);
      convId = conv.id;
    } else conv = await ownConversation(a, convId);
    if (running.has(convId)) throw conflict('A response is already being generated in this conversation. Stop it or wait for it to finish.');
    await assertWithinLimits(a, s);

    const userMsg = await one<any>(`INSERT INTO ai_messages (org_id, conversation_id, role, content, blocks) VALUES ($1,$2,'user',$3,$4) RETURNING id, created_at`,
      [a.orgId, convId, b.content, JSON.stringify(b.context ? [{ type: 'context', ...b.context }] : [])]);
    if (conv.title === 'New conversation') await q(`UPDATE ai_conversations SET title = $2 WHERE id = $1`, [convId, b.content.slice(0, 80)]);
    await q(`UPDATE ai_conversations SET context = $2, updated_at = now() WHERE id = $1`, [convId, JSON.stringify(b.context ?? {})]);

    const ctl = new AbortController();
    running.set(convId, ctl);
    const timer = setTimeout(() => ctl.abort('timeout'), OVERALL_TIMEOUT_MS);
    const wantsStream = b.stream !== false && String(req.headers.accept ?? '').includes('text/event-stream');
    let streamed = '';

    const finish = () => { clearTimeout(timer); running.delete(convId); };

    if (!wantsStream) {
      try {
        const r = await runTurn({ auth: a, settings: s, conversationId: convId, userMessageId: userMsg!.id, prompt: b.content, ctx: b.context ?? {}, signal: ctl.signal,
          emit: (ev, d: any) => { if (ev === 'delta') streamed += d.text; } });
        return { conversationId: convId, userMessageId: userMsg!.id, message: { id: r.messageId, role: 'assistant', content: r.content, blocks: r.blocks, created_at: new Date().toISOString() }, mode: r.mode };
      } catch (e: any) {
        if (e?.cancelled) {
          const p = await persistCancelled(a, convId, streamed);
          return { conversationId: convId, userMessageId: userMsg!.id, message: { id: p.messageId, role: 'assistant', content: p.content, blocks: p.blocks }, cancelled: true };
        }
        throw e;
      } finally { finish(); }
    }

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (event: string, data: unknown) => { if (!raw.writableEnded) raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    raw.on('close', () => { if (!raw.writableEnded) ctl.abort('client disconnected'); });
    const ping = setInterval(() => { if (!raw.writableEnded) raw.write(': ping\n\n'); }, 15_000);
    send('meta', { conversationId: convId, userMessageId: userMsg!.id });
    try {
      const r = await runTurn({ auth: a, settings: s, conversationId: convId, userMessageId: userMsg!.id, prompt: b.content, ctx: b.context ?? {}, signal: ctl.signal,
        emit: (ev, d: any) => { if (ev === 'delta') streamed += d.text; send(ev, d); } });
      send('done', { conversationId: convId, message: { id: r.messageId, role: 'assistant', content: r.content, blocks: await hydrateBlocks(a, r.blocks), created_at: new Date().toISOString() }, mode: r.mode });
    } catch (e: any) {
      if (e?.cancelled || ctl.signal.aborted) {
        const reason = String(ctl.signal.reason ?? 'cancelled');
        const p = await persistCancelled(a, convId, streamed).catch(() => null);
        if (reason === 'timeout') send('error', { code: 'timeout', message: `The request exceeded ${OVERALL_TIMEOUT_MS / 1000}s and was stopped.` });
        if (p) send('done', { conversationId: convId, message: { id: p.messageId, role: 'assistant', content: p.content, blocks: p.blocks }, cancelled: true });
      } else {
        req.log.error(e);
        send('error', { code: e instanceof AppError ? e.code : 'internal', message: e instanceof AppError ? e.message : 'The assistant failed unexpectedly. It has been logged.' });
      }
    } finally {
      clearInterval(ping);
      finish();
      if (!raw.writableEnded) raw.end();
    }
    return reply;
  });

  async function hydrateBlocks(a: AuthCtx, blocks: Block[]) {
    return (await hydrate(a, [{ blocks }]))[0].blocks;
  }

  app.post('/ai/messages/:id/feedback', async (req) => {
    const { a } = await readCtx(req);
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) throw notFound();
    const b = z.object({ value: z.enum(['up', 'down']).nullable(), comment: z.string().max(1000).optional() }).parse(req.body ?? {});
    const m = await one<any>(`SELECT m.id, m.conversation_id FROM ai_messages m JOIN ai_conversations c ON c.id = m.conversation_id
      WHERE m.id = $1 AND m.org_id = $2 AND c.user_id = $3 AND m.role = 'assistant'`, [id, a.orgId, a.userId]);
    if (!m) throw notFound('Message not found');
    await q(`UPDATE ai_messages SET feedback = $2 WHERE id = $1`, [id, b.value]);
    await audit(a, { action: 'ai.feedback', targetType: 'ai_message', targetId: id, source: 'ai', changes: { value: b.value } });
    return { ok: true, feedback: b.value };
  });

  // ---- Actions ----------------------------------------------------------------------------------
  app.get('/ai/actions/:id', async (req) => {
    const a = requirePerm(req, 'ai:read');
    return getActionView(a, (req.params as any).id);
  });
  app.post('/ai/actions/:id/approve', async (req) => { const { a } = await readCtx(req, true); return approveAction(a, (req.params as any).id); });
  app.post('/ai/actions/:id/reject', async (req) => {
    const a = requirePerm(req, 'ai:read');
    const b = z.object({ comment: z.string().max(2000).optional() }).parse(req.body ?? {});
    return rejectAction(a, (req.params as any).id, b.comment);
  });
  app.post('/ai/actions/:id/execute', async (req) => { const { a } = await readCtx(req, true); return executeAction(a, (req.params as any).id); });
  app.post('/ai/actions/:id/cancel', async (req) => { const a = requirePerm(req, 'ai:read'); return cancelAction(a, (req.params as any).id); });

  // ---- Dashboard summary --------------------------------------------------------------------------
  app.post('/ai/summary', async (req) => {
    const { a, s } = await readCtx(req);
    const b = z.object({ scope: z.enum(['dashboard', 'site']).default('dashboard'), period: z.string().max(10).default('30d'), siteId: z.string().uuid().nullable().optional(), refresh: z.boolean().optional() }).parse(req.body ?? {});
    return aiSummary(a, s, b);
  });
};

export default routes;
