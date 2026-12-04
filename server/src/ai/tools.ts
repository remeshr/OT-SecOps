import { z } from 'zod';
import { q } from '../db/index.js';
import { AppError, badRequest, forbidden } from '../lib/errors.js';
import { maskConfigText } from '../lib/util.js';
import { countResource, getResource, listResource } from '../resources/engine.js';
import { computeKpis, computePosture } from '../services/metrics.js';
import { REPORT_TYPES } from '../seed/catalog.js';
import { proposeAction } from './actions.js';
import { aiResources, citeRow, compactRow, filterRelated, findRecord, recordHref, recordLabel, resolveDef } from './records.js';
import { sanitize } from './sanitize.js';
import { canUseModule } from './settings.js';
import type { Citation, ToolEnv, ToolResult } from './types.js';

/**
 * Server-side assistant tools. Every tool runs with the requesting user's principal through the resource engine
 * (tenant, site scope, RBAC) and the org's permitted AI data categories. Proposers only create `ai_actions` rows.
 */
export interface ToolDef {
  name: string;
  description: string;
  /** Settings toggle (ai.tools[key]); a tool is enabled unless that toggle is explicitly false. */
  setting: string;
  schema: z.ZodType<any>;
  inputSchema: Record<string, unknown>;
  /** Short, safe text for the activity list (no record contents). */
  describe: (input: any) => string;
  run: (env: ToolEnv, input: any) => Promise<ToolResult>;
}

const today = () => new Date().toISOString().slice(0, 10);
const enc = (f: unknown) => encodeURIComponent(JSON.stringify(f));
const str = (d = '') => ({ type: 'string', description: d });

function listHref(resource: string, filters?: Record<string, unknown>) {
  const map: Record<string, string> = {
    assets: '/assets', vulnerabilities: '/vulnerabilities', vulnerability_assets: '/vulnerabilities/affected-assets', tasks: '/tasks',
    change_requests: '/tasks/changes', patches: '/patches', alerts: '/threats/alerts', incidents: '/incidents', risks: '/risks',
    config_items: '/configuration', config_changes: '/configuration/changes', audit_findings: '/compliance/findings', restore_tests: '/backups/restore-tests',
    vendor_advisories: '/patches/advisories', backup_records: '/backups/status', network_flows: '/network/flows',
  };
  const base = map[resource];
  if (!base) return undefined;
  return filters && Object.keys(filters).length ? `${base}?f=${enc(filters)}` : base;
}

// ------------------------------------------------------------------------------------------------
const searchRecords: ToolDef = {
  name: 'search_records',
  setting: 'search_records',
  description: 'Search records of one resource type the user can access (site scope and permissions enforced). Use filters with field names from the resource; operators: value, array (in), or {eq,neq,in,nin,contains,gte,lte,gt,lt,isnull,notnull}. Returns compact rows with ids for citation.',
  schema: z.object({
    resource: z.string().min(1).max(60),
    query: z.string().max(200).optional(),
    filters: z.record(z.string(), z.any()).optional(),
    sort: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  inputSchema: {
    type: 'object',
    properties: {
      resource: str('Resource name, e.g. assets, vulnerabilities, vulnerability_assets, vendor_advisories, patches, alerts, incidents, risks, tasks, change_requests, config_items, config_changes, audit_findings, backup_records, network_flows'),
      query: str('Free-text search'),
      filters: { type: 'object', description: 'Field filters, e.g. {"severity":["critical","high"],"status":{"nin":["remediated"]}}', additionalProperties: true },
      sort: str('Sort, e.g. "-priority_score" or "due_date"'),
      limit: { type: 'integer', minimum: 1, maximum: 50 },
    },
    required: ['resource'],
  },
  describe: (i) => `Searching ${i.resource}${i.query ? ` for “${String(i.query).slice(0, 40)}”` : ''}`,
  run: async (env, i) => {
    const def = resolveDef(env.auth, env.settings, i.resource);
    const pageSize = Math.min(i.limit ?? 10, env.settings.maxContextRecords || 40, 50);
    const res = await listResource(def, env.auth, { q: i.query, filters: i.filters, sort: i.sort, pageSize });
    const rows = res.data.map((r: any) => { const c = citeRow(env, def, r); return { ...compactRow(def, r), _link: c.href }; });
    const limitations: string[] = [];
    if (res.total > rows.length) limitations.push(`Showing ${rows.length} of ${res.total} matching ${def.plural.toLowerCase()}.`);
    if (env.auth.siteScope) limitations.push('Results are limited to your current site scope.');
    return {
      data: { resource: def.name, total: res.total, returned: rows.length, rows, listLink: listHref(def.name, i.filters) },
      summary: `${res.total} ${def.plural.toLowerCase()} matched`,
      limitations,
    };
  },
};

const getRecord: ToolDef = {
  name: 'get_record',
  setting: 'get_record',
  description: 'Read one record (by id, reference like VUL-00012, CVE or advisory identifier) including related records (affected assets, patches, tasks, timeline…).',
  schema: z.object({ resource: z.string().min(1).max(60), id: z.string().min(1).max(120) }),
  inputSchema: { type: 'object', properties: { resource: str('Resource name'), id: str('Record id, reference or identifier') }, required: ['resource', 'id'] },
  describe: (i) => `Reading ${i.resource} record`,
  run: async (env, i) => {
    const def = resolveDef(env.auth, env.settings, i.resource);
    const row = await findRecord(env.auth, def, i.id);
    const c = citeRow(env, def, row);
    const related = def.related ? await def.related(row, { auth: env.auth, db: { query: q } }) : {};
    const f = filterRelated(env, def, related);
    const limitations = f.hidden.length ? [`Some related information (${f.hidden.join(', ')}) is outside your permissions or the assistant's permitted data categories.`] : [];
    return { data: { resource: def.name, link: c.href, evidenceTimestamp: c.timestamp, record: sanitize(row), related: f.related }, summary: `Read ${c.label}`, citations: [c], limitations };
  },
};

const getKpis: ToolDef = {
  name: 'get_kpis',
  setting: 'kpis',
  description: 'Current security KPIs for the user\'s site scope, each with a definition and a drill-down link.',
  schema: z.object({}).passthrough(),
  inputSchema: { type: 'object', properties: {} },
  describe: () => 'Calculating security KPIs',
  run: async (env) => {
    const kpis = (await computeKpis(env.auth)).filter((k) => canUseModule(env.auth, env.settings, k.module) || k.module === 'dashboard');
    const citations = kpis.map((k) => ({ label: `KPI · ${k.label}`, href: k.drilldown, timestamp: new Date().toISOString() }));
    return { data: { scope: env.auth.siteScope ? 'site-scoped' : 'all permitted sites', kpis }, summary: `${kpis.length} KPIs calculated`, citations };
  },
};

const getPosture: ToolDef = {
  name: 'get_posture',
  setting: 'kpis',
  description: 'Explainable posture score (weighted components; components without data are excluded, never assumed healthy).',
  schema: z.object({}).passthrough(),
  inputSchema: { type: 'object', properties: {} },
  describe: () => 'Calculating posture score',
  run: async (env) => {
    if (!env.auth.permissions.has('dashboard:read')) throw forbidden('Posture requires dashboard:read');
    const p = await computePosture(env.auth);
    const limitations = p.excluded.length ? [`Posture components without data (excluded from the score): ${p.excluded.join(', ')}.`] : [];
    return { data: p, summary: `Posture ${p.score ?? 'withheld'}`, citations: [{ label: 'Security posture (dashboard)', href: '/', timestamp: new Date().toISOString() }], limitations };
  },
};

const OVERDUE_KINDS: Record<string, { resource: string; filters: () => Record<string, unknown>; open?: (r: any) => boolean; sort: string }> = {
  tasks: { resource: 'tasks', filters: () => ({ overdue: true }), sort: 'due_date' },
  vulnerabilities: { resource: 'vulnerabilities', filters: () => ({ overdue: true }), sort: 'due_date' },
  audit_findings: { resource: 'audit_findings', filters: () => ({ due_date: { lt: today() } }), sort: 'due_date',
    open: (r) => !['closed', 'done', 'completed', 'cancelled', 'verified', 'resolved', 'accepted'].includes(String(r.status)) },
  restore_tests: { resource: 'restore_tests', filters: () => ({ scheduled_for: { lt: today() }, result: ['scheduled'] }), sort: 'scheduled_for' },
};

const findOverdue: ToolDef = {
  name: 'find_overdue',
  setting: 'search_records',
  description: 'Find overdue actions: remediation tasks, vulnerability due dates, audit findings/corrective actions and restore tests. kind = all | tasks | vulnerabilities | audit_findings | restore_tests.',
  schema: z.object({ kind: z.enum(['all', 'tasks', 'vulnerabilities', 'audit_findings', 'restore_tests']).optional() }),
  inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['all', 'tasks', 'vulnerabilities', 'audit_findings', 'restore_tests'] } } },
  describe: (i) => `Finding overdue ${i.kind && i.kind !== 'all' ? i.kind.replace('_', ' ') : 'actions'}`,
  run: async (env, i) => {
    const kinds = !i.kind || i.kind === 'all' ? Object.keys(OVERDUE_KINDS) : [i.kind];
    const out: Record<string, unknown> = {};
    const limitations: string[] = [];
    let total = 0;
    for (const k of kinds) {
      const spec = OVERDUE_KINDS[k];
      let def;
      try { def = resolveDef(env.auth, env.settings, spec.resource); } catch { limitations.push(`Not checked: ${k.replace('_', ' ')} (no access or not permitted for the assistant).`); continue; }
      try {
        const res = await listResource(def, env.auth, { filters: spec.filters() as any, sort: spec.sort, pageSize: 25 });
        const rows = res.data.filter((r: any) => (spec.open ? spec.open(r) : true));
        total += spec.open ? rows.length : res.total;
        out[k] = { total: spec.open ? rows.length : res.total, rows: rows.slice(0, 12).map((r: any) => { const c = citeRow(env, def!, r); return { ...compactRow(def!, r), due_date: r.due_date ?? r.scheduled_for, _link: c.href }; }), listLink: listHref(def.name, spec.filters()) };
      } catch (e: any) {
        limitations.push(`Could not evaluate ${k.replace('_', ' ')}: ${e.message}`);
      }
    }
    return { data: { asOf: today(), overdue: out }, summary: `${total} overdue item(s)`, limitations };
  },
};

const advisoryAssets: ToolDef = {
  name: 'assets_affected_by_advisory',
  setting: 'get_record',
  description: 'Identify assets affected by a vendor advisory (by advisory record id, ADV reference, vendor advisory id such as ICSA-24-xxx-xx, or CVE). Distinguishes confirmed findings from product-name matches that still need validation.',
  schema: z.object({ advisory: z.string().min(2).max(120) }),
  inputSchema: { type: 'object', properties: { advisory: str('Advisory id, reference, vendor identifier or CVE') }, required: ['advisory'] },
  describe: () => 'Matching advisory to affected assets',
  run: async (env, i) => {
    const advDef = resolveDef(env.auth, env.settings, 'vendor_advisories');
    let adv: any;
    if (/^CVE-\d{4}-\d+$/i.test(i.advisory)) {
      const r = await listResource(advDef, env.auth, { filters: { cves: { has: i.advisory.toUpperCase() } } as any, pageSize: 1 }).catch(() => ({ data: [] as any[] }));
      adv = r.data[0];
    }
    if (!adv) adv = await findRecord(env.auth, advDef, i.advisory);
    const advCite = citeRow(env, advDef, adv);
    const limitations: string[] = [];
    // 1) Confirmed/linked findings
    const vulnDef = getResource('vulnerabilities');
    const vaDef = getResource('vulnerability_assets');
    let vulns: any[] = [];
    let affected: any[] = [];
    if (canUseModule(env.auth, env.settings, 'vulns')) {
      const filters: Record<string, unknown> = { advisory_id: adv.id };
      vulns = (await listResource(vulnDef, env.auth, { filters: filters as any, pageSize: 50 })).data;
      const cves: string[] = (adv.cves ?? []).filter(Boolean);
      if (cves.length) {
        const more = (await listResource(vulnDef, env.auth, { filters: { cve: cves } as any, pageSize: 50 })).data;
        for (const v of more) if (!vulns.some((x) => x.id === v.id)) vulns.push(v);
      }
      vulns.forEach((v) => citeRow(env, vulnDef, v));
      if (vulns.length) {
        const res = await listResource(vaDef, env.auth, { filters: { vulnerability_id: vulns.map((v) => v.id) } as any, pageSize: 200, sort: '-severity' });
        affected = res.data;
        if (res.total > affected.length) limitations.push(`${res.total - affected.length} additional affected-asset rows not shown.`);
      }
    }
    const assetDef = getResource('assets');
    const confirmed = affected.map((a: any) => {
      const c = citeRow(env, assetDef, { id: a.asset_id, ref: a.asset_ref, name: a.asset_name, updated_at: a.first_detected });
      return { asset_id: a.asset_id, asset: c.label, link: c.href, site: a.site_name, zone: a.zone_name, criticality: a.criticality, safety_relevant: a.safety_relevant,
        finding: a.vuln_ref, status: a.status, finding_status: a.vuln_status, detected_version: a.detected_version, evidence: sanitize(a.evidence) };
    });
    // 2) Product matches (inventory vendor/model vs advisory products) — potential, needs validation
    const potential: any[] = [];
    if (canUseModule(env.auth, env.settings, 'assets') && adv.vendor) {
      const res = await listResource(assetDef, env.auth, { filters: { vendor: { contains: String(adv.vendor).split(/\s+/)[0] } } as any, pageSize: 200 });
      const products: string[] = (adv.products ?? []).map((p: string) => String(p).toLowerCase());
      for (const a of res.data as any[]) {
        if (confirmed.some((c) => c.asset_id === a.id)) continue;
        const model = String(a.model ?? '').toLowerCase();
        if (!model || !products.some((p) => p.length > 2 && (p.includes(model) || model.includes(p)))) continue;
        const c = citeRow(env, assetDef, a);
        potential.push({ asset_id: a.id, asset: c.label, link: c.href, site: a.site_name, criticality: a.criticality, safety_relevant: a.safety_relevant, model: a.model, firmware: a.firmware, last_seen: a.last_seen });
      }
    } else if (!canUseModule(env.auth, env.settings, 'assets')) limitations.push('Asset inventory not accessible — product matching was skipped.');
    if (!confirmed.length && !potential.length) limitations.push('No linked findings or inventory matches in your scope. This does not prove the estate is unaffected: unidentified assets and missing firmware data can hide exposure.');
    if (potential.length) limitations.push('Product-name matches are potential exposure only; versions must be validated against the advisory’s affected versions.');
    return {
      data: { advisory: { ...compactRow(advDef, adv), products: adv.products, cves: adv.cves, link: advCite.href, published_at: adv.published_at },
        linkedFindings: vulns.map((v) => ({ ...compactRow(vulnDef, v), _link: recordHref(vulnDef, v) })), confirmedAffectedAssets: confirmed.slice(0, 40), potentialMatches: potential.slice(0, 25) },
      summary: `${confirmed.length} confirmed, ${potential.length} potential asset(s)`,
      citations: [advCite],
      limitations,
    };
  },
};

const compareTrend: ToolDef = {
  name: 'compare_risk_trend',
  setting: 'kpis',
  description: 'Compare posture and risk KPIs between the start and end of a period (e.g. 30d, 90d, 6m) using daily metric snapshots, plus risks opened in the period.',
  schema: z.object({ period: z.string().regex(/^\d{1,3}[dm]$/).optional() }),
  inputSchema: { type: 'object', properties: { period: str('Period such as 30d, 90d or 6m') } },
  describe: (i) => `Comparing trends over ${i.period ?? '30d'}`,
  run: async (env, i) => {
    const m = /^(\d+)([dm])$/.exec(i.period ?? '30d')!;
    const days = Math.min(m[2] === 'm' ? Number(m[1]) * 30 : Number(m[1]), 730);
    const limitations: string[] = [];
    const kpis = (await computeKpis(env.auth)).filter((k) => canUseModule(env.auth, env.settings, k.module));
    const metrics = ['posture_score', ...kpis.map((k) => k.key)];
    const labels: Record<string, string> = Object.fromEntries([['posture_score', 'Posture score'], ...kpis.map((k) => [k.key, k.label])]);
    let rows: any[] = [];
    if (env.auth.siteScope) {
      limitations.push('Historical snapshots are organisation-wide; trend comparison is not available for a site-restricted scope. Current values below reflect your scope only.');
    } else {
      rows = await q<any>(`SELECT day::text AS day, metric, value::float AS value, source FROM metric_snapshots WHERE org_id = $1 AND site_id IS NULL
        AND day >= current_date - $2::int AND metric = ANY($3::text[]) ORDER BY day`, [env.auth.orgId, days, metrics]);
      if (rows.some((r) => r.source === 'demo_backfill')) limitations.push('Part of the history is backfilled demonstration data.');
      if (!rows.length) limitations.push(`No metric snapshots exist for the last ${days} days, so a trend cannot be calculated.`);
    }
    const series = metrics.map((metric) => {
      const pts = rows.filter((r) => r.metric === metric);
      const first = pts[0], last = pts[pts.length - 1];
      const current = metric === 'posture_score' ? null : kpis.find((k) => k.key === metric)?.value ?? null;
      return { metric, label: labels[metric], from: first ? { day: first.day, value: first.value } : null, to: last ? { day: last.day, value: last.value } : null,
        change: first && last ? Math.round((last.value - first.value) * 10) / 10 : null, current, points: pts.length };
    });
    let openHighRisks: number | null = null;
    if (canUseModule(env.auth, env.settings, 'risks')) {
      try { openHighRisks = await countResource(getResource('risks'), env.auth, { filters: { status: ['identified', 'open', 'treatment_in_progress'], rating: ['critical', 'high'] } as any }); }
      catch { openHighRisks = null; }
    }
    return { data: { periodDays: days, series, openHighRisksNow: openHighRisks }, summary: `Compared ${series.filter((s) => s.change !== null).length} metric(s) over ${days} days`,
      citations: [{ label: 'Dashboard trends', href: `/?period=${days}d`, timestamp: rows.length ? rows[rows.length - 1].day : null }], limitations };
  },
};

function lineDiff(a: string, b: string) {
  const A = a.split(/\r?\n/), B = b.split(/\r?\n/);
  const setA = new Set(A), setB = new Set(B);
  const removed = A.filter((l) => l.trim() && !setB.has(l));
  const added = B.filter((l) => l.trim() && !setA.has(l));
  return { added: added.slice(0, 40).map(maskConfigText), removed: removed.slice(0, 40).map(maskConfigText), addedCount: added.length, removedCount: removed.length };
}

const configDrift: ToolDef = {
  name: 'explain_config_drift',
  setting: 'get_record',
  description: 'Explain configuration drift for a configuration item (id, CFG reference or name): latest version diff (credentials masked), failed baseline checks and detected changes with authorisation status.',
  schema: z.object({ configItemId: z.string().min(1).max(120) }),
  inputSchema: { type: 'object', properties: { configItemId: str('Configuration item id, reference or name') }, required: ['configItemId'] },
  describe: () => 'Comparing configuration versions',
  run: async (env, i) => {
    const def = resolveDef(env.auth, env.settings, 'config_items');
    const item = await findRecord(env.auth, def, i.configItemId);
    const c = citeRow(env, def, item);
    const versions = await q<any>(`SELECT version, collected_at, source, sha256, change_summary, content FROM config_versions WHERE org_id = $1 AND config_item_id = $2 ORDER BY version DESC LIMIT 2`, [env.auth.orgId, item.id]);
    const checks = await q<any>(`SELECT rule_id, result, evidence, checked_at FROM config_checks WHERE org_id = $1 AND config_item_id = $2 ORDER BY rule_id`, [env.auth.orgId, item.id]);
    const changesDef = getResource('config_changes');
    const changes = (await listResource(changesDef, env.auth, { filters: { config_item_id: item.id } as any, pageSize: 10, sort: '-detected_at' })).data;
    changes.forEach((ch: any) => citeRow(env, changesDef, ch));
    const limitations: string[] = [];
    let diff = null;
    if (versions.length >= 2) diff = { from: versions[1].version, to: versions[0].version, fromCollected: versions[1].collected_at, toCollected: versions[0].collected_at, ...lineDiff(versions[1].content, versions[0].content) };
    else limitations.push(versions.length ? 'Only one collected version exists — no diff available.' : 'No configuration versions have been collected for this item.');
    if (item.last_collected_at && Date.now() - new Date(item.last_collected_at).getTime() > 7 * 86400000) limitations.push(`Last collection was ${String(item.last_collected_at).slice(0, 10)} — the running configuration may differ.`);
    return {
      data: { item: compactRow(def, item), link: c.href, baseline: item.baseline_name ?? null, driftStatus: item.drift_status, diff,
        failedChecks: sanitize(checks.filter((x) => x.result === 'fail')), checkSummary: { total: checks.length, failed: checks.filter((x) => x.result === 'fail').length },
        detectedChanges: changes.map((ch: any) => ({ ...compactRow(changesDef, ch), authorised: ch.authorised, change_ref: ch.change_ref, from_version: ch.from_version, to_version: ch.to_version })) },
      summary: `Diff ${diff ? `v${diff.from}→v${diff.to}` : 'unavailable'}, ${checks.filter((x) => x.result === 'fail').length} failed check(s)`,
      citations: [c], limitations,
    };
  },
};

const incidentTimeline: ToolDef = {
  name: 'incident_timeline',
  setting: 'get_record',
  description: 'Chronological incident timeline with linked alerts, assets, response actions (and their approval state) and tasks.',
  schema: z.object({ incidentId: z.string().min(1).max(120) }),
  inputSchema: { type: 'object', properties: { incidentId: str('Incident id or INC reference') }, required: ['incidentId'] },
  describe: () => 'Building incident timeline',
  run: async (env, i) => {
    const def = resolveDef(env.auth, env.settings, 'incidents');
    const inc = await findRecord(env.auth, def, i.incidentId);
    const c = citeRow(env, def, inc);
    const related = def.related ? await def.related(inc, { auth: env.auth, db: { query: q } }) : {};
    const f = filterRelated(env, def, related);
    const timeline = (related.timeline ?? []).map((t: any) => ({ at: t.at, kind: t.kind, title: t.title, detail: t.detail, actor: t.actor_name }));
    const limitations: string[] = [];
    if (!timeline.length) limitations.push('No timeline entries have been recorded for this incident.');
    if (f.hidden.length) limitations.push(`Some linked information (${f.hidden.join(', ')}) is outside your permissions.`);
    return { data: { incident: sanitize(inc), link: c.href, timeline: sanitize(timeline), alerts: f.related.alerts, assets: f.related.assets, responseActions: f.related.actions, tasks: f.related.tasks },
      summary: `${timeline.length} timeline entr${timeline.length === 1 ? 'y' : 'ies'}`, citations: [c], limitations };
  },
};

// ---------------------------------- Proposers -----------------------------------------------------
const LINK_TYPE: Record<string, string> = { vulnerabilities: 'vulnerability', assets: 'asset', incidents: 'incident', alerts: 'alert', risks: 'risk',
  change_requests: 'change_request', patches: 'patch', config_items: 'config_item', audit_findings: 'finding', vendor_advisories: 'advisory', backup_records: 'backup' };

async function resolveLinks(env: ToolEnv, links: { resource: string; id: string }[] = []) {
  const out: { link: { type: string; id: string; label: string }; cite: Citation; siteId: string | null; row: any }[] = [];
  for (const l of links.slice(0, 20)) {
    const def = resolveDef(env.auth, env.settings, l.resource);
    const row = await findRecord(env.auth, def, l.id);
    const cite = citeRow(env, def, row);
    out.push({ link: { type: LINK_TYPE[def.name] ?? def.name, id: row.id, label: recordLabel(def, row) }, cite, siteId: row.site_id ?? null, row });
  }
  return out;
}

async function resolveUser(env: ToolEnv, who?: string | null) {
  if (!who) return null;
  const rows = await q<any>(`SELECT u.id, u.name, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.status = 'active' AND u.status = 'active'
    AND (u.id::text = $2 OR lower(u.email) = lower($2) OR u.name ILIKE $3) LIMIT 3`, [env.auth.orgId, who, `%${who.replace(/[%_\\]/g, '')}%`]);
  if (rows.length !== 1) throw badRequest(rows.length ? `“${who}” matches several people — use their email address` : `No active user “${who}” in this organisation`);
  return rows[0] as { id: string; name: string; email: string };
}

const proposeTask: ToolDef = {
  name: 'propose_task',
  setting: 'propose_task',
  description: 'Propose (not create) a remediation/mitigation/investigation task linked to records. Creates an action card the user must confirm/approve and then execute.',
  schema: z.object({
    title: z.string().min(3).max(200), description: z.string().max(4000).optional(),
    type: z.enum(['remediation', 'mitigation', 'investigation', 'review', 'corrective_action', 'general']).optional(),
    priority: z.enum(['critical', 'high', 'medium', 'low']).optional(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    owner: z.string().max(200).optional(), links: z.array(z.object({ resource: z.string(), id: z.string() })).max(20).optional(),
    reason: z.string().max(1000).optional(),
  }),
  inputSchema: {
    type: 'object',
    properties: {
      title: str(), description: str(), type: { type: 'string', enum: ['remediation', 'mitigation', 'investigation', 'review', 'corrective_action', 'general'] },
      priority: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] }, due_date: str('YYYY-MM-DD'), owner: str('Owner name or email (optional)'),
      links: { type: 'array', items: { type: 'object', properties: { resource: str(), id: str() }, required: ['resource', 'id'] } }, reason: str('Why this task is needed'),
    },
    required: ['title'],
  },
  describe: () => 'Preparing a task proposal',
  run: async (env, i) => {
    if (!env.auth.permissions.has('tasks:write')) throw forbidden('Your role cannot create tasks (tasks:write) — the assistant cannot propose one.');
    const links = await resolveLinks(env, i.links);
    const owner = await resolveUser(env, i.owner);
    const siteId = links.find((l) => l.siteId)?.siteId ?? (env.auth.siteScope?.length === 1 ? env.auth.siteScope[0] : null);
    const payload = { title: i.title, description: i.description ?? null, type: i.type ?? 'remediation', priority: i.priority ?? 'medium', due_date: i.due_date ?? null,
      owner_id: owner?.id ?? null, site_id: siteId, links: links.map((l) => l.link) };
    const card = await proposeAction(env.auth, env.settings, env.conversationId, {
      kind: 'create_task', intent: `Create ${payload.type} task “${i.title}”`, records: links.map((l) => l.cite),
      reason: i.reason ?? 'Requested in the assistant conversation.',
      expectedEffect: `Adds one ${payload.priority}-priority task to the task register${owner ? ` assigned to ${owner.name}` : ''}${payload.due_date ? `, due ${payload.due_date}` : ''}. No OT system is touched.`,
      requiredPermission: 'tasks:write', payload,
    });
    env.actions.push(card);
    return { data: { proposedAction: { id: card.id, status: card.status, approvalRequired: card.approval_required, payload } }, summary: 'Task proposal created (not executed)' };
  },
};

const proposeChange: ToolDef = {
  name: 'propose_change_request',
  setting: 'propose_change_request',
  description: 'Propose (not create) a DRAFT change request, e.g. for a patch or configuration change. Always requires human approval before the draft is created; it is never submitted or implemented automatically.',
  schema: z.object({
    title: z.string().min(3).max(200), change_type: z.enum(['patch', 'firmware', 'configuration', 'network', 'access', 'restore', 'other']).optional(),
    scope: z.string().max(4000).optional(), reason: z.string().max(4000).optional(), impact: z.string().max(4000).optional(),
    implementation_plan: z.string().max(6000).optional(), validation_plan: z.string().max(4000).optional(), recovery_plan: z.string().max(4000).optional(),
    risk_level: z.enum(['critical', 'high', 'medium', 'low']).optional(), asset_ids: z.array(z.string()).max(100).optional(),
    links: z.array(z.object({ resource: z.string(), id: z.string() })).max(20).optional(),
  }),
  inputSchema: {
    type: 'object',
    properties: {
      title: str(), change_type: { type: 'string', enum: ['patch', 'firmware', 'configuration', 'network', 'access', 'restore', 'other'] }, scope: str(), reason: str(), impact: str(),
      implementation_plan: str(), validation_plan: str(), recovery_plan: str(), risk_level: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
      asset_ids: { type: 'array', items: str('Asset id or AST reference') },
      links: { type: 'array', items: { type: 'object', properties: { resource: str(), id: str() }, required: ['resource', 'id'] } },
    },
    required: ['title'],
  },
  describe: () => 'Preparing a draft change request proposal',
  run: async (env, i) => {
    if (!env.auth.permissions.has('tasks:write')) throw forbidden('Your role cannot draft change requests (tasks:write).');
    const links = await resolveLinks(env, i.links);
    const assets = await resolveLinks(env, (i.asset_ids ?? []).map((id: string) => ({ resource: 'assets', id })));
    const assetIds = [...new Set([...assets.map((a) => a.row.id), ...links.filter((l) => l.cite.resource === 'assets').map((l) => l.row.id)])];
    const siteIds = [...new Set([...assets, ...links].map((x) => x.siteId).filter(Boolean))];
    const limitations = siteIds.length > 1 ? ['The affected assets span several sites; consider one change request per site.'] : [];
    const payload = {
      title: i.title, category: 'normal', change_type: i.change_type ?? 'patch', scope: i.scope ?? null, reason: i.reason ?? null, impact: i.impact ?? null,
      implementation_plan: i.implementation_plan ?? null, validation_plan: i.validation_plan ?? null,
      recovery_plan: i.recovery_plan ?? 'Rollback to the previous firmware/configuration from verified backup; vendor support on call.',
      risk_level: i.risk_level ?? 'medium', safety_review: 'required', asset_ids: assetIds, site_id: siteIds[0] ?? null,
    };
    const card = await proposeAction(env.auth, env.settings, env.conversationId, {
      kind: 'draft_change_request', intent: `Draft change request “${i.title}”`, records: [...links.map((l) => l.cite), ...assets.map((a) => a.cite)],
      reason: i.reason ?? 'Requested in the assistant conversation.',
      expectedEffect: `Creates a change request in DRAFT status covering ${assetIds.length} asset(s). It is not submitted for CAB approval, scheduled or implemented, and no OT system is changed.`,
      requiredPermission: 'tasks:write', payload,
    });
    env.actions.push(card);
    return { data: { proposedAction: { id: card.id, status: card.status, approvalRequired: true, payload } }, summary: 'Draft change request proposal created (not executed)', limitations };
  },
};

const draftReport: ToolDef = {
  name: 'draft_report',
  setting: 'draft_report',
  description: `Prepare a report draft for the report builder: report type + filters. Types: ${REPORT_TYPES.map((r) => r.key).join(', ')}.`,
  schema: z.object({ report_type: z.string().max(60), title: z.string().max(200).optional(), filters: z.record(z.string(), z.any()).optional(), period: z.string().max(10).optional() }),
  inputSchema: { type: 'object', properties: { report_type: { type: 'string', enum: REPORT_TYPES.map((r) => r.key) }, title: str(), filters: { type: 'object', additionalProperties: true }, period: str('e.g. 30d') }, required: ['report_type'] },
  describe: (i) => `Preparing ${String(i.report_type).replace(/_/g, ' ')} report draft`,
  run: async (env, i) => {
    if (!env.auth.permissions.has('reports:read')) throw forbidden('Your role cannot use reports (reports:read).');
    const type = REPORT_TYPES.find((r) => r.key === i.report_type);
    if (!type) throw badRequest(`Unknown report type. Use one of: ${REPORT_TYPES.map((r) => r.key).join(', ')}`);
    const filters = { ...(i.filters ?? {}), ...(env.auth.siteScope ? { site_ids: env.auth.siteScope } : {}) };
    const params = new URLSearchParams({ type: type.key });
    if (Object.keys(filters).length) params.set('filters', JSON.stringify(filters));
    if (i.period) params.set('period', i.period);
    if (i.title) params.set('title', i.title);
    const href = `/reports/builder?${params.toString()}`;
    const card = await proposeAction(env.auth, env.settings, env.conversationId, {
      kind: 'draft_report', intent: `Open the report builder for “${i.title ?? type.name}”`, records: [], reason: `Report type ${type.name} with the filters discussed.`,
      expectedEffect: 'Opens the report builder pre-filled. Nothing is generated or sent until you run the report.', requiredPermission: 'reports:read',
      payload: { report_type: type.key, filters, period: i.period ?? null, title: i.title ?? type.name, href },
    });
    env.actions.push(card);
    return { data: { reportType: type.key, name: type.name, filters, href }, summary: 'Report draft prepared', citations: [{ label: `Report builder · ${type.name}`, href }] };
  },
};

const proposeOwner: ToolDef = {
  name: 'propose_owner_assignment',
  setting: 'propose_owner_assignment',
  description: 'Propose (not perform) assigning an owner to a record (asset, vulnerability, risk, task, alert, incident, configuration…).',
  schema: z.object({ resource: z.string().max(60), id: z.string().max(120), owner: z.string().min(2).max(200), reason: z.string().max(1000).optional() }),
  inputSchema: { type: 'object', properties: { resource: str(), id: str('Record id or reference'), owner: str('User name or email'), reason: str() }, required: ['resource', 'id', 'owner'] },
  describe: () => 'Preparing an owner assignment proposal',
  run: async (env, i) => {
    const def = resolveDef(env.auth, env.settings, i.resource);
    if (!def.fields.owner_id?.write) throw badRequest(`${def.plural} do not have an assignable owner`);
    const perm = def.writePerm ?? `${def.module}:write`;
    if (!env.auth.permissions.has(perm)) throw forbidden(`Your role cannot edit ${def.plural} (${perm}).`);
    const row = await findRecord(env.auth, def, i.id);
    const user = await resolveUser(env, i.owner);
    const cite = citeRow(env, def, row);
    const card = await proposeAction(env.auth, env.settings, env.conversationId, {
      kind: 'assign_owner', intent: `Assign ${user!.name} as owner of ${cite.label}`, records: [cite], reason: i.reason ?? (row.owner_name ? `Currently owned by ${row.owner_name}.` : 'The record has no owner.'),
      expectedEffect: `Sets the owner of ${cite.label} to ${user!.name} (${row.owner_name ? `replacing ${row.owner_name}` : 'currently unassigned'}). Audited; no OT system is touched.`,
      requiredPermission: perm, payload: { resource: def.name, id: row.id, owner_id: user!.id, site_id: row.site_id ?? null },
    });
    env.actions.push(card);
    return { data: { proposedAction: { id: card.id, status: card.status, approvalRequired: card.approval_required } }, summary: 'Owner assignment proposal created (not executed)' };
  },
};

export const TOOLS: ToolDef[] = [searchRecords, getRecord, getKpis, getPosture, findOverdue, advisoryAssets, compareTrend, configDrift, incidentTimeline,
  proposeTask, proposeChange, draftReport, proposeOwner];

export function enabledTools(env: Pick<ToolEnv, 'settings'>) {
  return TOOLS.filter((t) => env.settings.tools?.[t.setting] !== false);
}

const TOOL_TIMEOUT_MS = 8000;

/** Run a tool with validation, timeout and cancellation. Errors become safe tool errors, never crashes. */
export async function runTool(env: ToolEnv, name: string, rawInput: unknown): Promise<{ ok: boolean; result?: ToolResult; error?: string; status: 'ok' | 'error' | 'denied' | 'timeout' }> {
  const tool = enabledTools(env).find((t) => t.name === name);
  if (!tool) return { ok: false, status: 'denied', error: `Tool “${name}” is not available (disabled by an administrator or unknown).` };
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) return { ok: false, status: 'error', error: `Invalid input for ${name}: ${parsed.error.issues.map((x: any) => `${x.path.join('.')}: ${x.message}`).join('; ')}` };
  if (env.signal.aborted) return { ok: false, status: 'error', error: 'Cancelled' };
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      tool.run(env, parsed.data),
      new Promise<never>((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error(`${name} timed out after ${TOOL_TIMEOUT_MS / 1000}s`), { timeout: true })), TOOL_TIMEOUT_MS); }),
      new Promise<never>((_, rej) => env.signal.addEventListener('abort', () => rej(new Error('Cancelled')), { once: true })),
    ]);
    return { ok: true, status: 'ok', result };
  } catch (e: any) {
    const denied = e instanceof AppError && (e.status === 403 || e.status === 404);
    return { ok: false, status: e?.timeout ? 'timeout' : denied ? 'denied' : 'error', error: e?.message ?? 'Tool failed' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export { aiResources };
