import type { AuthCtx } from '../auth/context.js';
import { audit } from '../lib/audit.js';
import { DETERMINISTIC_LABEL } from './deterministic.js';
import { resolveMode } from './engine.js';
import { runLlmSimple } from './llm.js';
import { asDataBlock, redactForModel } from './sanitize.js';
import { estimateCost, recordUsage, type AiSettings } from './settings.js';
import { runTool } from './tools.js';
import type { Citation, ToolEnv } from './types.js';

/** Dashboard / site AI summary: grounded bullets from KPIs, posture and trend; optional LLM phrasing; cached briefly. */
const cache = new Map<string, { at: number; value: any }>();
const TTL = 10 * 60_000;

export async function aiSummary(auth0: AuthCtx, s: AiSettings, input: { scope: 'dashboard' | 'site'; period: string; siteId?: string | null; refresh?: boolean }) {
  let auth = auth0;
  if (input.scope === 'site' && input.siteId && (!auth.allowedSites || auth.allowedSites.includes(input.siteId)) && (!auth.siteScope || auth.siteScope.includes(input.siteId))) {
    auth = { ...auth0, siteScope: [input.siteId] };
  }
  const key = `${auth.orgId}|${auth.userId}|${input.scope}|${(auth.siteScope ?? []).join(',')}|${input.period}`;
  const hit = cache.get(key);
  if (hit && !input.refresh && Date.now() - hit.at < TTL) return { ...hit.value, cached: true };

  const env: ToolEnv = { auth, settings: s, conversationId: '', signal: AbortSignal.timeout(20_000), seen: new Map(), actions: [] };
  const limitations: string[] = [];
  const call = async (name: string, i: any) => { const r = await runTool(env, name, i); if (!r.ok) limitations.push(`${name.replace(/_/g, ' ')}: ${r.error}`); return r.ok ? r.result! : null; };
  const [kpis, posture, trend, overdue] = [await call('get_kpis', {}), await call('get_posture', {}), await call('compare_risk_trend', { period: /^\d{1,3}[dm]$/.test(input.period) ? input.period : '30d' }), await call('find_overdue', { kind: 'all' })];
  const bullets: string[] = [];
  const citations: Citation[] = [];
  const p: any = posture?.data;
  if (p) { bullets.push(p.score === null ? 'Posture score withheld — not enough data.' : `Posture score ${p.score}/100.`); citations.push(...(posture!.citations ?? [])); limitations.push(...(posture!.limitations ?? [])); }
  const k: any[] = (kpis?.data as any)?.kpis ?? [];
  const pick = ['assets_crit_vulns', 'open_crit_alerts', 'overdue_tasks', 'unmanaged', 'eol_assets', 'backup_coverage', 'high_risks'];
  for (const key2 of pick) {
    const x = k.find((y) => y.key === key2);
    if (!x || x.value === null) continue;
    bullets.push(`${x.label}: ${x.value}${x.unit ?? ''}`);
    citations.push({ label: x.label, href: x.drilldown });
  }
  const t: any = trend?.data;
  const ps0 = t?.series?.find((x: any) => x.metric === 'posture_score');
  const ps = ps0?.from && ps0?.to && ps0.from.day !== ps0.to.day ? ps0 : null;
  if (ps?.change != null) bullets.push(`Posture ${ps.change >= 0 ? 'up' : 'down'} ${Math.abs(ps.change)} points over ${t.periodDays} days.`);
  limitations.push(...(trend?.limitations ?? []));
  const od: any = (overdue?.data as any)?.overdue;
  if (od) { const total = Object.values<any>(od).reduce((a, v) => a + v.total, 0); if (total) bullets.push(`${total} overdue item(s) across tasks, findings and restore tests.`); }

  const crit = k.find((x) => x.key === 'assets_crit_vulns')?.value ?? 0;
  const alerts = k.find((x) => x.key === 'open_crit_alerts')?.value ?? 0;
  let summary = `${p?.score != null ? `Overall posture is ${p.score}/100. ` : ''}${crit ? `${crit} asset(s) carry open critical vulnerabilities` : 'No assets carry open critical vulnerabilities'}${alerts ? ` and ${alerts} critical alert(s) are open` : ''}.${ps?.change != null ? ` Posture has ${ps.change > 0 ? 'improved' : ps.change < 0 ? 'declined' : 'held steady'} over the period.` : ''}`;
  let mode: 'llm' | 'deterministic' = 'deterministic';
  let label = DETERMINISTIC_LABEL;
  const m = await resolveMode(auth0, s);
  if (m.mode === 'llm' && bullets.length) {
    try {
      const prompt = `${asDataBlock('dashboard_facts', redactForModel({ bullets, limitations }, s))}\n\nWrite a 2–3 sentence executive summary of OT security posture using only these facts. No preamble, no lists.`;
      const r = await runLlmSimple({ apiKey: m.key!, endpoint: s.endpoint, model: s.model, promptVersion: s.promptVersion, prompt, signal: AbortSignal.timeout(20_000) });
      if (r.text.trim()) { summary = r.text.trim(); mode = 'llm'; label = r.model ?? s.model; }
      await recordUsage(auth0, { provider: 'anthropic', model: r.model ?? s.model, tokensIn: r.usage.input + r.usage.cacheRead + r.usage.cacheWrite, tokensOut: r.usage.output, costUsd: estimateCost(s.model, r.usage), toolCalls: 0 });
    } catch (e: any) {
      limitations.push(`Language model unavailable (${String(e?.message ?? e).slice(0, 120)}); summary generated deterministically.`);
    }
  }
  const value = { summary, bullets, citations, limitations: [...new Set(limitations)], generatedAt: new Date().toISOString(), mode, label, scope: input.scope, period: input.period };
  cache.set(key, { at: Date.now(), value });
  await audit(auth0, { action: 'ai.summary', targetType: 'dashboard', source: 'ai', changes: { scope: input.scope, mode } });
  return value;
}
