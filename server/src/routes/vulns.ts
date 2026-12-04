import type { FastifyPluginAsync } from 'fastify';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { requirePerm, siteClause, assertSiteAccess, type AuthCtx } from '../auth/context.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { audit, notify, usersWithPermission } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';
import { createResource, getResource, getResourceRow } from '../resources/engine.js';
import { assertApproved, requestApproval } from '../services/approvals.js';

/* ------------------------------------------------------------------------------------------------
 * Vulnerability management workflow routes
 *   /vulns/*            triage, retest, mitigation, remediation tasks, prioritisation, import
 *   /assessment-jobs/*  submit (approval for active), start (demo: simulated only), cancel
 *   /vuln-exceptions/*  create + submit for approval, periodic review, revoke
 * ---------------------------------------------------------------------------------------------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = () => z.string().regex(UUID, 'Invalid reference');
const db0: Queryable = { query: q };
const row = (name: string, auth: AuthCtx, id: string, db: Queryable = db0) => getResourceRow(getResource(name), auth, id, db);
const stripNulls = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as T;
const today = () => new Date().toISOString().slice(0, 10);
const addDaysIso = (d: string | Date, n: number) => new Date(new Date(d).getTime() + n * 86400_000).toISOString().slice(0, 10);

async function addComment(auth: AuthCtx, type: string, id: string, body: string, db: Queryable) {
  if (!body?.trim()) return;
  await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,$2,$3,$4,$5)`, [auth.orgId, type, id, auth.userId, body.trim().slice(0, 5000)]);
}

// ---------------------------------- Priority model ------------------------------------------------

export const PRIORITY_FACTORS = {
  severity: { critical: 1, high: 0.75, medium: 0.5, low: 0.25, info: 0 } as Record<string, number>,
  criticality: { critical: 1, high: 0.75, medium: 0.5, low: 0.25, unknown: 0.5 } as Record<string, number>,
  exposure: { internet: 1, enterprise: 0.75, ot_only: 0.5, isolated: 0.2, unknown: 0.6 } as Record<string, number>,
  exploit: { known_exploited: 1, poc_available: 0.7, none_known: 0.3, unknown: 0.5 } as Record<string, number>,
  confidence: { confirmed: 1, suspected: 0.6, needs_validation: 0.4 } as Record<string, number>,
};
export const DEFAULT_WEIGHTS = { severity: 35, criticality: 25, exposure: 15, exploit: 15, confidence: 10, compensatingControlCredit: 15 };
export const PRIORITY_BANDS = [{ priority: 'p1', min: 80 }, { priority: 'p2', min: 60 }, { priority: 'p3', min: 40 }, { priority: 'p4', min: 0 }];
const CRIT_RANK = ['unknown', 'low', 'medium', 'high', 'critical'];

async function priorityWeights(orgId: string, db: Queryable = db0) {
  const s = (await db.query<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'risk'`, [orgId]))[0];
  const w = { ...DEFAULT_WEIGHTS, ...(s?.value?.vulnPriorityWeights ?? {}) };
  for (const k of Object.keys(w) as (keyof typeof w)[]) w[k] = Math.max(0, Number(w[k]) || 0);
  return w;
}

/**
 * Deterministic priority score (0–100):
 *   raw = Ws·S(severity) + Wc·C(max affected asset criticality) + We·E(exposure) + Wx·X(exploit) + Wf·F(confidence) − credit
 *   credit = Wcc × 1.0 when the finding is mitigated (controls verified), × 0.5 when controls are only documented, else 0
 * Unknown inputs are scored conservatively (never as "low risk"). Bands: ≥80 P1, ≥60 P2, ≥40 P3, else P4.
 */
export function computePriority(v: { severity: string; network_exposure: string; exploit_status: string; confidence: string; compensating_controls?: string | null; status: string },
  maxCriticality: string, w: typeof DEFAULT_WEIGHTS) {
  const F = PRIORITY_FACTORS;
  const controls = v.status === 'mitigated' && v.compensating_controls ? 'verified' : v.compensating_controls?.trim() ? 'documented' : 'none';
  const contributions = {
    severity: w.severity * (F.severity[v.severity] ?? 0.5),
    criticality: w.criticality * (F.criticality[maxCriticality] ?? 0.5),
    exposure: w.exposure * (F.exposure[v.network_exposure] ?? F.exposure.unknown),
    exploit: w.exploit * (F.exploit[v.exploit_status] ?? F.exploit.unknown),
    confidence: w.confidence * (F.confidence[v.confidence] ?? 0.4),
    compensatingControls: -(controls === 'verified' ? w.compensatingControlCredit : controls === 'documented' ? w.compensatingControlCredit * 0.5 : 0),
  };
  const raw = Object.values(contributions).reduce((a, b) => a + b, 0);
  const score = Math.max(0, Math.min(100, Math.round(raw)));
  const priority = PRIORITY_BANDS.find((b) => score >= b.min)!.priority;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    score, priority,
    factors: {
      model: 'weighted-v1', severity: v.severity, criticality: maxCriticality, exposure: v.network_exposure, exploit: v.exploit_status, confidence: v.confidence,
      compensatingControls: controls !== 'none', controlsState: controls, weights: w,
      contributions: Object.fromEntries(Object.entries(contributions).map(([k, n]) => [k, round1(n)])),
      explanation: `${v.severity} severity, ${maxCriticality} asset criticality, ${v.network_exposure.replace('_', ' ')} exposure, exploit ${v.exploit_status.replace(/_/g, ' ')}, ${v.confidence.replace('_', ' ')} confidence${controls !== 'none' ? `, compensating controls ${controls}` : ''}. Score ${score} → ${priority.toUpperCase()}.`,
      computedAt: new Date().toISOString(),
    },
  };
}

async function recomputePriorities(orgId: string, db: Queryable, ids?: string[]) {
  const w = await priorityWeights(orgId, db);
  const rows = await db.query<any>(
    `SELECT v.id, v.severity, v.network_exposure, v.exploit_status, v.confidence, v.compensating_controls, v.status, v.priority_score, v.priority,
       (SELECT max(CASE a.criticality WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END)
          FROM vulnerability_assets x JOIN assets a ON a.id = x.asset_id WHERE x.vulnerability_id = v.id AND x.status IN ('affected','mitigated')) AS crit_open,
       (SELECT max(CASE a.criticality WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END)
          FROM vulnerability_assets x JOIN assets a ON a.id = x.asset_id WHERE x.vulnerability_id = v.id) AS crit_any
     FROM vulnerabilities v WHERE v.org_id = $1 ${ids ? 'AND v.id = ANY($2::uuid[])' : ''}`, ids ? [orgId, ids] : [orgId]);
  let changed = 0;
  for (const r of rows) {
    const rank = r.crit_open ?? r.crit_any ?? 0;
    const p = computePriority(r, CRIT_RANK[rank] ?? 'unknown', w);
    if (p.score !== r.priority_score || p.priority !== r.priority) changed++;
    await db.query(`UPDATE vulnerabilities SET priority_score = $2, priority = $3, priority_factors = $4 WHERE id = $1`, [r.id, p.score, p.priority, JSON.stringify(p.factors)]);
  }
  return { evaluated: rows.length, changed, weights: w };
}

// ---------------------------------- Import parsing ------------------------------------------------

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') inQ = false; else field += c;
      continue;
    }
    if (c === '"') inQ = true;
    else if (c === ',' || c === ';' || c === '\t') { cur.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      cur.push(field); field = '';
      if (cur.some((x) => x.trim() !== '')) rows.push(cur);
      cur = [];
    } else field += c;
  }
  cur.push(field);
  if (cur.some((x) => x.trim() !== '')) rows.push(cur);
  return rows;
}

async function parseXlsx(buf: Buffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const out: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    const vals = (r.values as any[]).slice(1).map((v) => {
      if (v === null || v === undefined) return '';
      if (v instanceof Date) return v.toISOString();
      if (typeof v === 'object') return String(v.text ?? v.result ?? v.richText?.map((t: any) => t.text).join('') ?? '');
      return String(v);
    });
    out.push(vals);
  });
  return out;
}

const HEADER_ALIASES: Record<string, string[]> = {
  identifier: ['identifier', 'cve', 'cve id', 'vulnerability id', 'id', 'advisory'],
  title: ['title', 'name', 'vulnerability', 'finding', 'summary'],
  severity: ['severity', 'risk', 'rating'],
  cvss_score: ['cvss', 'cvss score', 'score', 'base score'],
  vendor: ['vendor', 'manufacturer'],
  product: ['product', 'software', 'component'],
  affected_versions: ['affected versions', 'affected version'],
  fixed_versions: ['fixed versions', 'fixed version', 'solution version'],
  asset: ['asset', 'asset id', 'host', 'hostname', 'ip', 'ip address', 'device', 'target'],
  detected_version: ['detected version', 'version', 'installed version', 'firmware'],
  evidence: ['evidence', 'output', 'plugin output', 'details', 'proof'],
  confidence: ['confidence', 'validation'],
  description: ['description'],
  remediation: ['remediation', 'solution', 'fix', 'recommendation'],
};
const IMPORT_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

function mapHeaders(header: string[]) {
  const map: Record<string, number> = {};
  header.forEach((h, i) => {
    const n = h.trim().toLowerCase().replace(/[_-]+/g, ' ');
    for (const [k, aliases] of Object.entries(HEADER_ALIASES)) if (map[k] === undefined && aliases.includes(n)) map[k] = i;
  });
  return map;
}

function normSeverity(s: string, cvss: number | null) {
  const v = s.trim().toLowerCase();
  if (IMPORT_SEVERITIES.includes(v)) return v;
  if (v === 'informational' || v === 'none') return 'info';
  if (v === 'moderate') return 'medium';
  if (cvss !== null) return cvss >= 9 ? 'critical' : cvss >= 7 ? 'high' : cvss >= 4 ? 'medium' : cvss > 0 ? 'low' : 'info';
  return null;
}

// ---------------------------------- Assessment job validation --------------------------------------

function ipInCidr(ip: string, cidr: string) {
  const [net, bitsS] = cidr.split('/');
  const bits = Number(bitsS);
  const toInt = (s: string) => s.split('.').reduce((a, o) => (a << 8) + (Number(o) & 255), 0) >>> 0;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(net) || !(bits >= 0 && bits <= 32)) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (toInt(ip) & mask) === (toInt(net) & mask);
}

/** Resolve the free-text target scope of a job into concrete assets (by ref, name, hostname, IP, CIDR or "name..range"). */
async function resolveTargets(auth: AuthCtx, job: any, db: Queryable = db0) {
  if (!job.site_id) return { assets: [] as any[], tokens: [] as string[] };
  const assets = await db.query<any>(
    `WITH RECURSIVE s AS (SELECT id FROM sites WHERE id = $2 AND org_id = $1 UNION ALL SELECT x.id FROM sites x JOIN s ON x.parent_id = s.id)
     SELECT a.id, a.ref, a.name, a.hostname, a.ip_addresses, a.safety_relevant, a.criticality, c.key AS category_key, c.name AS category_name, z.name AS zone_name
     FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id LEFT JOIN zones z ON z.id = a.zone_id
     WHERE a.org_id = $1 AND (a.site_id IN (SELECT id FROM s) OR a.plant_id IN (SELECT id FROM s) OR a.area_id IN (SELECT id FROM s)) AND a.lifecycle_status <> 'retired'`,
    [auth.orgId, job.site_id]);
  const tokens = String(job.target_scope ?? '').split(/[\s,;()]+/).map((t) => t.trim()).filter((t) => t.length >= 3);
  const matched = new Map<string, any>();
  for (const t of tokens) {
    const tl = t.toLowerCase();
    const range = /^(.+?)(\d+)\.\.(\d+)$/.exec(t); // e.g. RX-HMI-01..04
    for (const a of assets) {
      const names = [a.ref, a.name, a.hostname].filter(Boolean).map((s: string) => s.toLowerCase());
      let hit = names.includes(tl) || a.ip_addresses?.includes(t) || (t.includes('/') && a.ip_addresses?.some((ip: string) => ipInCidr(ip, t)));
      if (!hit && /\/\d+$/.test(t) && !t.includes('.')) hit = false;
      if (!hit && /^[a-z0-9-]+\/\d+$/i.test(t)) { // NFD-DC-01/02 shorthand
        const [base, alt] = t.split('/');
        const alt2 = base.slice(0, base.length - alt.length) + alt;
        hit = names.includes(base.toLowerCase()) || names.includes(alt2.toLowerCase());
      }
      if (!hit && range) {
        const [, prefix, from, to] = range;
        for (let n = Number(from); n <= Number(to); n++) if (names.includes(`${prefix}${String(n).padStart(from.length, '0')}`.toLowerCase())) hit = true;
      }
      if (hit) matched.set(a.id, a);
    }
  }
  return { assets: [...matched.values()], tokens };
}

async function validateAssessmentJob(auth: AuthCtx, job: any, db: Queryable) {
  const problems: string[] = [];
  const policy = job.policy_id ? (await db.query<any>(`SELECT * FROM assessment_policies WHERE id = $1 AND org_id = $2`, [job.policy_id, auth.orgId]))[0] : null;
  const discovery = (await db.query<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'discovery'`, [auth.orgId]))[0]?.value ?? {};
  if (job.method === 'active' && !policy) problems.push('Active assessments must be governed by an assessment policy.');
  if (policy) {
    if (policy.status !== 'active') problems.push(`Policy "${policy.name}" is ${policy.status}; only active policies may be used.`);
    if (!policy.allowed_methods.includes(job.method)) problems.push(`Policy "${policy.name}" does not allow the ${job.method} method (allowed: ${policy.allowed_methods.join(', ')}).`);
  }
  if (job.method === 'active') {
    if (!job.site_id) problems.push('Choose the site the assessment applies to.');
    if (!job.target_scope?.trim()) problems.push('Define the exact target scope (asset IDs, names or IP ranges).');
    if (!job.exclusions?.trim()) problems.push('Document exclusions explicitly (e.g. controllers, SIS, fragile devices).');
  }
  const needsWindow = job.method === 'active' && (policy?.requires_maintenance_window ?? true);
  let window: any = null;
  if (job.window_id) window = (await db.query<any>(`SELECT * FROM maintenance_windows WHERE id = $1 AND org_id = $2`, [job.window_id, auth.orgId]))[0];
  if (needsWindow && !window) problems.push('An approved maintenance window is required for active assessments under this policy.');
  if (window) {
    if (window.kind !== 'maintenance') problems.push(`"${window.title}" is a ${window.kind} period, not a maintenance window.`);
    if (window.status === 'cancelled') problems.push(`Maintenance window "${window.title}" is cancelled.`);
    if (new Date(window.ends_at) <= new Date()) problems.push(`Maintenance window "${window.title}" has already ended.`);
    if (job.site_id && window.site_id !== job.site_id) {
      const sameTree = await db.query(`WITH RECURSIVE s AS (SELECT id FROM sites WHERE id = $1 UNION ALL SELECT x.id FROM sites x JOIN s ON x.parent_id = s.id) SELECT 1 FROM s WHERE id = $2`, [window.site_id, job.site_id]);
      if (!sameTree.length) problems.push('The maintenance window belongs to a different site.');
    }
    const blackout = await db.query<any>(`SELECT ref, title FROM maintenance_windows WHERE org_id = $1 AND site_id = $2 AND kind = 'blackout' AND status <> 'cancelled'
      AND tstzrange(starts_at, ends_at) && tstzrange($3::timestamptz, $4::timestamptz)`, [auth.orgId, window.site_id, window.starts_at, window.ends_at]);
    if (blackout.length) problems.push(`The window overlaps blackout period ${blackout.map((b) => `${b.ref} "${b.title}"`).join(', ')}.`);
  }
  const resolved = await resolveTargets(auth, job, db);
  if (job.method === 'active') {
    const excludedCats = new Set<string>([...(policy?.excluded_categories ?? []), ...(discovery.excludedCategories ?? [])]);
    const blocked = resolved.assets.filter((a) => excludedCats.has(a.category_key) || ((policy?.exclude_safety_systems ?? true) && a.safety_relevant));
    if (blocked.length) {
      problems.push(`Target scope includes excluded or safety-relevant assets: ${blocked.slice(0, 8).map((a) => `${a.name} (${a.safety_relevant ? 'safety' : a.category_name})`).join(', ')}${blocked.length > 8 ? ` and ${blocked.length - 8} more` : ''}.`);
    }
    if (job.target_scope?.trim() && !resolved.assets.length) problems.push('The target scope does not match any known asset at this site. Use asset IDs, names, IP addresses or CIDR ranges.');
  }
  return { problems, policy, window, resolved };
}

const assessmentPayload = (job: any) => stripNulls({ name: job.name, method: job.method, scope: job.target_scope, exclusions: job.exclusions, windowId: job.window_id });

// ---------------------------------- Routes ---------------------------------------------------------

const routes: FastifyPluginAsync = async (app) => {
  // ---- summary KPIs for list pages ---------------------------------------------------------------
  app.get('/vulns/summary', async (req) => {
    const a = requirePerm(req, 'vulns:read');
    const params: unknown[] = [a.orgId];
    const sc = siteClause(a, 'v.site_id', params);
    const r = await one<any>(`SELECT
        count(*) FILTER (WHERE v.status NOT IN ('remediated','false_positive'))::int AS open,
        count(*) FILTER (WHERE v.status NOT IN ('remediated','false_positive','risk_accepted','mitigated') AND v.severity = 'critical')::int AS critical,
        count(*) FILTER (WHERE v.status NOT IN ('remediated','false_positive','risk_accepted','mitigated') AND v.priority = 'p1')::int AS p1,
        count(*) FILTER (WHERE v.due_date < current_date AND v.status NOT IN ('remediated','mitigated','risk_accepted','false_positive'))::int AS overdue,
        count(*) FILTER (WHERE v.confidence = 'confirmed' AND v.status NOT IN ('remediated','false_positive'))::int AS confirmed,
        count(*) FILTER (WHERE v.confidence = 'suspected' AND v.status NOT IN ('remediated','false_positive'))::int AS suspected,
        count(*) FILTER (WHERE v.confidence = 'needs_validation' AND v.status NOT IN ('remediated','false_positive'))::int AS needs_validation,
        count(*) FILTER (WHERE v.exploit_status = 'known_exploited' AND v.exploit_source IS NOT NULL AND v.status NOT IN ('remediated','false_positive'))::int AS known_exploited,
        count(*) FILTER (WHERE v.status = 'risk_accepted')::int AS risk_accepted,
        count(*) FILTER (WHERE v.retest_status = 'pending')::int AS retest_pending
      FROM vulnerabilities v WHERE v.org_id = $1 AND ${sc}`, params);
    return r;
  });

  // ---- prioritisation -------------------------------------------------------------------------------
  app.get('/vulns/prioritisation/model', async (req) => {
    const a = requirePerm(req, 'vulns:read');
    const weights = await priorityWeights(a.orgId);
    const last = await one<any>(`SELECT at, actor_label FROM audit_events WHERE org_id = $1 AND action = 'vulnerabilities.prioritise' ORDER BY at DESC LIMIT 1`, [a.orgId]);
    return {
      model: 'weighted-v1',
      weights, factors: PRIORITY_FACTORS, bands: PRIORITY_BANDS,
      formula: 'score = Ws·S(severity) + Wc·C(highest affected-asset criticality) + We·E(network exposure) + Wx·X(exploit status) + Wf·F(evidence confidence) − credit; credit = Wcc when mitigated (controls verified), Wcc × 0.5 when controls are only documented. Clamped 0–100 and rounded.',
      notes: [
        'Weights come from the organisation setting risk.vulnPriorityWeights (Administration › Risk settings).',
        'Unknown asset criticality, exposure or exploit status are scored conservatively (mid-to-high), never as low risk.',
        'Exploit status is only as current as its recorded source; findings without a connected exploit source keep the analyst-entered value.',
        'Recalculation is deterministic: the same data and weights always produce the same score.',
      ],
      lastRecalculated: last ? { at: last.at, by: last.actor_label } : null,
    };
  });

  app.post('/vulns/prioritise', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const res = await tx(async (db) => {
      const r = await recomputePriorities(a.orgId, db);
      await audit(a, { action: 'vulnerabilities.prioritise', targetType: 'vulnerabilities', changes: { evaluated: r.evaluated, changed: r.changed, weights: r.weights } }, db);
      return r;
    });
    return res;
  });

  // ---- finding actions -----------------------------------------------------------------------------
  app.post('/vulns/:id/triage', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      confidence: z.enum(['confirmed', 'suspected', 'needs_validation']).optional(),
      network_exposure: z.enum(['internet', 'enterprise', 'ot_only', 'isolated', 'unknown']).optional(),
      owner_id: uuid().nullable().optional(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      status: z.enum(['triaged', 'false_positive']).default('triaged'),
      note: z.string().max(5000).optional(),
    }).parse(req.body ?? {});
    return tx(async (db) => {
      const v = await row('vulnerabilities', a, id, db);
      if (['remediated', 'risk_accepted'].includes(v.status)) throw conflict(`This finding is ${v.status.replace('_', ' ')}; it cannot be re-triaged.`);
      if (b.status === 'false_positive' && !b.note?.trim()) throw badRequest('Explain why the finding is a false positive (evidence is required).');
      if (b.owner_id) {
        const m = await db.query(`SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2 AND status = 'active'`, [a.orgId, b.owner_id]);
        if (!m.length) throw badRequest('Owner must be an active member of this organisation');
      }
      await db.query(`UPDATE vulnerabilities SET status = $3, confidence = coalesce($4, confidence), network_exposure = coalesce($5, network_exposure),
          owner_id = CASE WHEN $6::boolean THEN $7::uuid ELSE owner_id END, due_date = CASE WHEN $8::boolean THEN $9::date ELSE due_date END,
          last_verified = now(), updated_at = now() WHERE id = $1 AND org_id = $2`,
        [id, a.orgId, b.status, b.confidence ?? null, b.network_exposure ?? null, b.owner_id !== undefined, b.owner_id ?? null, b.due_date !== undefined, b.due_date ?? null]);
      if (b.status === 'false_positive') await db.query(`UPDATE vulnerability_assets SET status = 'not_affected' WHERE vulnerability_id = $1`, [id]);
      await recomputePriorities(a.orgId, db, [id]);
      await addComment(a, 'vulnerabilities', id, b.note ? `Triage: ${b.note}` : '', db);
      await audit(a, { action: 'vulnerabilities.triage', targetType: 'vulnerabilities', targetId: id, targetLabel: v.title, changes: { status: { from: v.status, to: b.status }, confidence: b.confidence, owner_id: b.owner_id, due_date: b.due_date } }, db);
      if (b.owner_id && b.owner_id !== a.userId) await notify(a.orgId, [b.owner_id], { kind: 'assignment', title: `Vulnerability assigned to you: ${v.ref}`, body: v.title, link: `/vulnerabilities/${id}`, severity: v.severity === 'critical' ? 'high' : 'medium' }, db);
      return row('vulnerabilities', a, id, db);
    });
  });

  app.post('/vulns/:id/request-retest', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = z.object({ note: z.string().max(5000).optional() }).parse(req.body ?? {});
    return tx(async (db) => {
      const v = await row('vulnerabilities', a, id, db);
      if (['remediated', 'false_positive'].includes(v.status)) throw conflict('This finding is already closed.');
      await db.query(`UPDATE vulnerabilities SET retest_status = 'pending', updated_at = now() WHERE id = $1`, [id]);
      await addComment(a, 'vulnerabilities', id, `Retest requested${b.note ? `: ${b.note}` : '.'}`, db);
      await audit(a, { action: 'vulnerabilities.request_retest', targetType: 'vulnerabilities', targetId: id, targetLabel: v.title }, db);
      if (v.owner_id && v.owner_id !== a.userId) await notify(a.orgId, [v.owner_id], { kind: 'task', title: `Retest requested: ${v.ref}`, body: b.note, link: `/vulnerabilities/${id}`, severity: 'medium' }, db);
      return row('vulnerabilities', a, id, db);
    });
  });

  app.post('/vulns/:id/retest-result', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      result: z.enum(['passed', 'failed']),
      evidence: z.string().trim().min(10, 'Describe the retest evidence (method, date, outcome)').max(10_000),
      closeAsRemediated: z.boolean().default(false),
    }).parse(req.body ?? {});
    return tx(async (db) => {
      const v = await row('vulnerabilities', a, id, db);
      if (b.closeAsRemediated && b.result !== 'passed') throw badRequest('A finding can only be closed as remediated when the retest passed.');
      const status = b.closeAsRemediated ? 'remediated' : v.status;
      await db.query(`UPDATE vulnerabilities SET retest_status = $2, retest_evidence = $3, last_verified = now(), status = $4, updated_at = now() WHERE id = $1`,
        [id, b.result, b.evidence, status]);
      if (b.closeAsRemediated) await db.query(`UPDATE vulnerability_assets SET status = 'remediated' WHERE vulnerability_id = $1 AND status IN ('affected','mitigated')`, [id]);
      await audit(a, { action: 'vulnerabilities.retest', targetType: 'vulnerabilities', targetId: id, targetLabel: v.title, changes: { result: b.result, status: { from: v.status, to: status } } }, db);
      return row('vulnerabilities', a, id, db);
    });
  });

  app.post('/vulns/:id/mitigate', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = z.object({ compensating_controls: z.string().trim().min(10, 'Describe the compensating controls in place').max(10_000), note: z.string().max(5000).optional() }).parse(req.body ?? {});
    return tx(async (db) => {
      const v = await row('vulnerabilities', a, id, db);
      if (['remediated', 'false_positive', 'risk_accepted'].includes(v.status)) throw conflict(`This finding is ${v.status.replace('_', ' ')}.`);
      await db.query(`UPDATE vulnerabilities SET status = 'mitigated', compensating_controls = $2, last_verified = now(), updated_at = now() WHERE id = $1`, [id, b.compensating_controls]);
      await db.query(`UPDATE vulnerability_assets SET status = 'mitigated' WHERE vulnerability_id = $1 AND status = 'affected'`, [id]);
      await recomputePriorities(a.orgId, db, [id]);
      await addComment(a, 'vulnerabilities', id, b.note ? `Marked mitigated: ${b.note}` : '', db);
      await audit(a, { action: 'vulnerabilities.mitigate', targetType: 'vulnerabilities', targetId: id, targetLabel: v.title, changes: { status: { from: v.status, to: 'mitigated' } } }, db);
      return row('vulnerabilities', a, id, db);
    });
  });

  const taskBody = z.object({
    title: z.string().trim().min(3).max(300).optional(),
    description: z.string().max(10_000).optional(),
    owner_id: uuid().nullable().optional(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
    asset_ids: z.array(uuid()).max(200).optional(),
    dependencies: z.array(uuid()).max(50).optional(),
    requires_retest: z.boolean().default(true),
    checklist: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  });

  async function createRemediationTask(a: AuthCtx, v: any, b: z.infer<typeof taskBody>, db: Queryable) {
    if (b.owner_id) {
      const m = await db.query(`SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2 AND status = 'active'`, [a.orgId, b.owner_id]);
      if (!m.length) throw badRequest('Owner must be an active member of this organisation');
    }
    const linked = await db.query<any>(`SELECT a.id, a.ref, a.name FROM vulnerability_assets x JOIN assets a ON a.id = x.asset_id WHERE x.vulnerability_id = $1 ${b.asset_ids?.length ? 'AND a.id = ANY($2::uuid[])' : ''}`,
      b.asset_ids?.length ? [v.id, b.asset_ids] : [v.id]);
    if (b.asset_ids?.length && linked.length !== b.asset_ids.length) throw badRequest('Assets must be affected by this vulnerability');
    if (b.dependencies?.length) {
      const deps = await db.query(`SELECT id FROM tasks WHERE org_id = $1 AND id = ANY($2::uuid[])`, [a.orgId, b.dependencies]);
      if (deps.length !== b.dependencies.length) throw badRequest('Dependency task not found');
    }
    const ref = await nextRef(a.orgId, 'TSK', db);
    const sevToPri: Record<string, string> = { critical: 'critical', high: 'high', medium: 'medium', low: 'low', info: 'low' };
    const links = [{ type: 'vulnerability', id: v.id, label: `${v.ref} ${v.title}`.slice(0, 200) }, ...linked.map((x) => ({ type: 'asset', id: x.id, label: `${x.ref} ${x.name}` }))];
    const checklist = (b.checklist ?? []).map((t, i) => ({ id: `c${i + 1}`, text: t, done: false }));
    const [t] = await db.query<any>(`INSERT INTO tasks (org_id, ref, title, description, type, priority, status, owner_id, site_id, due_date, checklist, dependencies, links, requires_retest, created_by)
      VALUES ($1,$2,$3,$4,'remediation',$5,'todo',$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id, ref, title`,
    [a.orgId, ref, b.title ?? `Remediate ${v.ref}: ${v.title}`.slice(0, 300), b.description ?? v.remediation ?? null, b.priority ?? sevToPri[v.severity] ?? 'medium',
      b.owner_id ?? v.owner_id ?? null, v.site_id, b.due_date ?? v.due_date ?? null, JSON.stringify(checklist), b.dependencies ?? [], JSON.stringify(links), b.requires_retest, a.userId]);
    if (['open', 'triaged'].includes(v.status)) await db.query(`UPDATE vulnerabilities SET status = 'in_remediation', updated_at = now() WHERE id = $1`, [v.id]);
    await audit(a, { action: 'tasks.create', targetType: 'tasks', targetId: t.id, targetLabel: t.title, changes: { type: 'remediation', vulnerability: v.ref } }, db);
    await audit(a, { action: 'vulnerabilities.create_task', targetType: 'vulnerabilities', targetId: v.id, targetLabel: v.title, changes: { task: t.ref } }, db);
    const owner = b.owner_id ?? v.owner_id;
    if (owner && owner !== a.userId) await notify(a.orgId, [owner], { kind: 'task', title: `Remediation task assigned: ${t.ref}`, body: t.title, link: `/vulnerabilities/remediation?task=${t.id}`, severity: 'medium' }, db);
    return t;
  }

  app.post('/vulns/:id/tasks', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = taskBody.parse(req.body ?? {});
    return tx(async (db) => {
      const v = await row('vulnerabilities', a, id, db);
      if (['remediated', 'false_positive'].includes(v.status)) throw conflict('This finding is closed; no remediation task is needed.');
      return createRemediationTask(a, v, b, db);
    });
  });

  app.post('/vulns/tasks/bulk', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const b = z.object({ ids: z.array(uuid()).min(1).max(200), owner_id: uuid().nullable().optional(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).parse(req.body);
    const created: any[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const id of b.ids) {
      try {
        created.push(await tx(async (db) => {
          const v = await row('vulnerabilities', a, id, db);
          if (['remediated', 'false_positive'].includes(v.status)) throw conflict(`${v.ref} is closed`);
          const existing = await db.query(`SELECT ref FROM tasks WHERE org_id = $1 AND type = 'remediation' AND status NOT IN ('done','cancelled') AND links @> $2::jsonb`,
            [a.orgId, JSON.stringify([{ type: 'vulnerability', id }])]);
          if (existing.length) throw conflict(`${v.ref} already has open remediation task ${existing[0].ref}`);
          return createRemediationTask(a, v, { owner_id: b.owner_id, due_date: b.due_date, requires_retest: true }, db);
        }));
      } catch (e: any) { failed.push({ id, error: e.message }); }
    }
    return { created: created.length, tasks: created, failed };
  });

  // ---- import ----------------------------------------------------------------------------------------
  app.get('/vulns/import/template', async (req, reply) => {
    requirePerm(req, 'vulns:read');
    const csv = 'identifier,title,severity,cvss_score,vendor,product,affected_versions,fixed_versions,asset,detected_version,evidence,confidence,remediation\n'
      + 'CVE-2026-0001,Example controller web server overflow,high,8.1,Example Vendor,Controller X,< 2.4,2.4,AST-00001,2.3.1,"Version banner 2.3.1 from authenticated check",needs_validation,Upgrade firmware to 2.4\n';
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="vulnerability-import-template.csv"');
    return csv;
  });

  app.post('/vulns/import', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const file = await req.file();
    if (!file) throw badRequest('Attach a CSV or XLSX file');
    if (!/\.(csv|xlsx)$/i.test(file.filename)) throw badRequest('Only .csv and .xlsx files are supported');
    const fields = Object.fromEntries(Object.entries(file.fields).map(([k, v]: any) => [k, v?.value]));
    const buf = await file.toBuffer();
    let table: string[][];
    try { table = /\.xlsx$/i.test(file.filename) ? await parseXlsx(buf) : parseCsv(buf.toString('utf8').replace(/^﻿/, '')); }
    catch { throw badRequest('The file could not be read. Check that it is a valid CSV or XLSX file.'); }
    if (table.length < 2) throw badRequest('The file has no data rows');
    if (table.length > 2001) throw badRequest('Imports are limited to 2,000 rows per file');
    const map = mapHeaders(table[0]);
    if (map.title === undefined && map.identifier === undefined) throw badRequest('Missing a "title" or "identifier" column. Download the template for the expected columns.');
    if (map.asset === undefined) throw badRequest('Missing an "asset" column (asset ID, name, hostname or IP address).');
    const jobId = fields.job_id && UUID.test(fields.job_id) ? fields.job_id : null;
    if (jobId) await row('assessment_jobs', a, jobId);
    const assets = await q<any>(`SELECT id, ref, name, hostname, ip_addresses, site_id FROM assets WHERE org_id = $1`, [a.orgId]);
    const findAsset = (t: string) => {
      const s = t.trim().toLowerCase();
      if (!s) return null;
      return assets.find((x) => x.ref.toLowerCase() === s) ?? assets.find((x) => x.name.toLowerCase() === s) ?? assets.find((x) => x.hostname?.toLowerCase() === s)
        ?? assets.find((x) => x.ip_addresses?.includes(t.trim())) ?? null;
    };
    const seen = new Set<string>();
    const preview: any[] = [];
    const errors: any[] = [];
    let valid = 0, dup = 0, bad = 0;
    for (let i = 1; i < table.length; i++) {
      const cells = table[i];
      const g = (k: string) => (map[k] !== undefined ? String(cells[map[k]] ?? '').trim() : '');
      const msgs: string[] = [];
      const cvssRaw = g('cvss_score');
      const cvss = cvssRaw ? Number(cvssRaw) : null;
      if (cvssRaw && (Number.isNaN(cvss) || cvss! < 0 || cvss! > 10)) msgs.push('CVSS must be between 0 and 10');
      const severity = normSeverity(g('severity'), cvss !== null && !Number.isNaN(cvss) ? cvss : null);
      if (!severity) msgs.push('Severity missing or not recognised (critical, high, medium, low, info)');
      const title = g('title') || g('identifier');
      if (!title) msgs.push('Title or identifier required');
      const asset = findAsset(g('asset'));
      if (!asset) msgs.push(`Asset "${g('asset')}" not found in inventory`);
      else if (a.siteScope && !a.siteScope.includes(asset.site_id)) msgs.push('Asset is outside your site scope');
      const confRaw = g('confidence').toLowerCase().replace(/\s+/g, '_');
      const confidence = confRaw === 'confirmed' ? 'confirmed' : 'needs_validation';
      const key = `${(g('identifier') || title).toLowerCase()}|${asset?.id ?? g('asset')}`;
      let status = msgs.length ? 'error' : 'valid';
      if (status === 'valid' && seen.has(key)) { status = 'duplicate'; msgs.push('Duplicate of an earlier row in this file'); }
      seen.add(key);
      if (status === 'valid') valid++; else if (status === 'duplicate') dup++; else bad++;
      if (status === 'error') errors.push({ row: i + 1, messages: msgs });
      preview.push({
        row: i + 1, status, messages: msgs, identifier: g('identifier') || null, title, severity, cvss_score: cvss !== null && !Number.isNaN(cvss) ? cvss : null,
        vendor: g('vendor') || null, product: g('product') || null, affected_versions: g('affected_versions') || null, fixed_versions: g('fixed_versions') || null,
        asset_input: g('asset'), asset_id: asset?.id ?? null, asset_label: asset ? `${asset.ref} ${asset.name}` : null, site_id: asset?.site_id ?? null,
        detected_version: g('detected_version') || null, evidence: g('evidence').slice(0, 4000) || null, confidence, description: g('description') || null, remediation: g('remediation') || null,
      });
    }
    const ref = await nextRef(a.orgId, 'IMP');
    const run = await one<any>(`INSERT INTO import_runs (org_id, ref, resource, filename, status, total_rows, valid_rows, error_rows, duplicate_rows, errors, preview, created_by)
      VALUES ($1,$2,'vulnerabilities',$3,'ready',$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [a.orgId, ref, file.filename.slice(0, 200), table.length - 1, valid, bad, dup, JSON.stringify(errors.slice(0, 500)), JSON.stringify({ rows: preview, jobId, columns: Object.keys(map) }), a.userId]);
    await audit(a, { action: 'vulnerabilities.import_validate', targetType: 'import_runs', targetId: run.id, targetLabel: file.filename, changes: { total: table.length - 1, valid, errors: bad, duplicates: dup } });
    return { id: run.id, ref, filename: run.filename, status: run.status, total: table.length - 1, valid, errors: bad, duplicates: dup, columns: Object.keys(map), rows: preview.slice(0, 500) };
  });

  app.get('/vulns/import/:runId', async (req) => {
    const a = requirePerm(req, 'vulns:read');
    const { runId } = req.params as { runId: string };
    if (!UUID.test(runId)) throw notFound();
    const run = await one<any>(`SELECT * FROM import_runs WHERE id = $1 AND org_id = $2 AND resource = 'vulnerabilities'`, [runId, a.orgId]);
    if (!run) throw notFound('Import not found');
    return { ...run, rows: run.preview?.rows?.slice(0, 500) ?? [] };
  });

  app.post('/vulns/import/:runId/commit', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { runId } = req.params as { runId: string };
    if (!UUID.test(runId)) throw notFound();
    return tx(async (db) => {
      const run = (await db.query<any>(`SELECT * FROM import_runs WHERE id = $1 AND org_id = $2 AND resource = 'vulnerabilities' FOR UPDATE`, [runId, a.orgId]))[0];
      if (!run) throw notFound('Import not found');
      if (run.status !== 'ready') throw conflict(`This import is already ${run.status}`);
      if (run.created_by !== a.userId && !a.permissions.has('vulns:approve')) throw forbidden('Only the person who validated the file can commit it');
      const rows = (run.preview?.rows ?? []).filter((r: any) => r.status === 'valid');
      const sla = (await db.query<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'risk'`, [a.orgId]))[0]?.value?.slaDays ?? { critical: 30, high: 60, medium: 120, low: 180 };
      const source = `Import — ${run.filename}`;
      let created = 0, merged = 0;
      const touched: string[] = [];
      for (const r of rows) {
        const ident = r.identifier;
        const existing = (await db.query<any>(`SELECT id FROM vulnerabilities WHERE org_id = $1 AND status NOT IN ('remediated','false_positive')
            AND coalesce(site_id::text,'') = coalesce($2::text,'') AND (($3::text IS NOT NULL AND cve = $3) OR ($3::text IS NULL AND lower(title) = lower($4))) LIMIT 1`,
          [a.orgId, r.site_id, ident, r.title]))[0];
        let vid: string;
        if (existing) { vid = existing.id; merged++; }
        else {
          const ref = await nextRef(a.orgId, 'VUL', db);
          const due = addDaysIso(new Date(), Number(sla[r.severity] ?? 180));
          const [v] = await db.query<any>(`INSERT INTO vulnerabilities (org_id, ref, cve, title, description, severity, cvss_score, scoring_source, vendor, product, affected_versions, fixed_versions,
              discovery_source, confidence, exploit_status, network_exposure, remediation, patch_available, site_id, due_date, status, first_detected, last_verified)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'unknown','unknown',$15,$16,$17,$18,'open',now(),now()) RETURNING id`,
          [a.orgId, ref, ident, r.title, r.description, r.severity, r.cvss_score, r.cvss_score !== null ? 'Imported CVSS (source file)' : 'Imported severity (source file)', r.vendor, r.product,
            r.affected_versions, r.fixed_versions, source, r.confidence, r.remediation, !!r.fixed_versions, r.site_id, due]);
          vid = v.id; created++;
        }
        await db.query(`INSERT INTO vulnerability_assets (org_id, vulnerability_id, asset_id, status, evidence, detected_version) VALUES ($1,$2,$3,'affected',$4,$5)
          ON CONFLICT (vulnerability_id, asset_id) DO UPDATE SET evidence = coalesce(EXCLUDED.evidence, vulnerability_assets.evidence), detected_version = coalesce(EXCLUDED.detected_version, vulnerability_assets.detected_version)`,
        [a.orgId, vid, r.asset_id, r.evidence ? `${r.evidence} (${source})` : `Listed in ${source}`, r.detected_version]);
        touched.push(vid);
      }
      if (touched.length) await recomputePriorities(a.orgId, db, [...new Set(touched)]);
      await db.query(`UPDATE import_runs SET status = 'completed', created_rows = $2, updated_rows = $3, finished_at = now() WHERE id = $1`, [runId, created, merged]);
      const jobId = run.preview?.jobId;
      if (jobId) {
        await db.query(`UPDATE assessment_jobs SET status = 'completed', started_at = coalesce(started_at, now()), finished_at = now(), updated_at = now(),
            result_summary = $3 WHERE id = $1 AND org_id = $2 AND method = 'import' AND status NOT IN ('completed','cancelled')`,
        [jobId, a.orgId, JSON.stringify({ rows: run.total_rows, findingsNew: created, merged, duplicates: run.duplicate_rows, rejected: run.error_rows, importRef: run.ref })]);
      }
      await audit(a, { action: 'vulnerabilities.import', targetType: 'import_runs', targetId: runId, targetLabel: run.filename, changes: { created, merged, skipped: run.error_rows + run.duplicate_rows } }, db);
      return { created, merged, skipped: run.error_rows + run.duplicate_rows };
    });
  });

  // ---- remediation tracking ------------------------------------------------------------------------
  app.get('/vulns/remediation', async (req) => {
    const a = requirePerm(req, 'vulns:read');
    const qs = z.object({ q: z.string().max(200).optional(), owner: z.string().optional(), status: z.string().optional(), includeClosed: z.coerce.boolean().optional() }).parse(req.query ?? {});
    const params: unknown[] = [a.orgId];
    const where = [`t.org_id = $1`, `t.type = 'remediation'`, siteClause(a, 't.site_id', params)];
    if (qs.q) { params.push(`%${qs.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`); where.push(`(t.title ILIKE $${params.length} OR t.ref ILIKE $${params.length} OR v.ref ILIKE $${params.length})`); }
    if (qs.owner && UUID.test(qs.owner)) { params.push(qs.owner); where.push(`t.owner_id = $${params.length}`); }
    if (qs.status) { params.push(qs.status.split(',')); where.push(`t.status = ANY($${params.length}::text[])`); }
    if (!qs.includeClosed) where.push(`(t.status NOT IN ('done','cancelled') OR t.completed_at > now() - interval '30 days' OR t.updated_at > now() - interval '30 days')`);
    const rows = await q<any>(`SELECT t.id, t.ref, t.title, t.description, t.status, t.priority, t.owner_id, t.owner_name, t.site_name, t.due_date, t.overdue, t.dependencies,
        t.completion_evidence, t.requires_retest, t.closure_approved_by, cu.name AS closure_approved_by_name, t.completed_at, t.created_by, t.created_by_name, t.created_at, t.updated_at,
        t.checklist_total, t.checklist_done, t.links,
        v.id AS vuln_id, v.ref AS vuln_ref, v.title AS vuln_title, v.severity AS vuln_severity, v.priority AS vuln_priority, v.retest_status, v.status AS vuln_status,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'ref', d.ref, 'status', d.status)), '[]'::jsonb) FROM tasks d WHERE d.id = ANY(t.dependencies)) AS dependency_tasks,
        (SELECT count(*) FROM evidence e WHERE e.org_id = t.org_id AND e.record_type = 'tasks' AND e.record_id = t.id)::int AS evidence_count
      FROM v_tasks t
      LEFT JOIN LATERAL (SELECT (l->>'id')::uuid AS vid FROM jsonb_array_elements(t.links) l WHERE l->>'type' = 'vulnerability' LIMIT 1) lk ON true
      LEFT JOIN vulnerabilities v ON v.id = lk.vid
      LEFT JOIN users cu ON cu.id = t.closure_approved_by
      WHERE ${where.join(' AND ')}
      ORDER BY CASE t.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.due_date NULLS LAST, t.ref LIMIT 500`, params);
    return { data: rows, refreshedAt: new Date().toISOString() };
  });

  app.post('/vulns/remediation/:taskId/move', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { taskId } = req.params as { taskId: string };
    const b = z.object({ status: z.enum(['todo', 'in_progress', 'blocked', 'in_review', 'done', 'cancelled']), evidence: z.string().trim().max(10_000).optional(), note: z.string().max(5000).optional() }).parse(req.body);
    return tx(async (db) => {
      const t = await row('tasks', a, taskId, db);
      if (t.type !== 'remediation') throw badRequest('Not a remediation task');
      if (t.status === 'done' && !a.permissions.has('vulns:approve')) throw forbidden('Reopening a closed remediation task requires vulns:approve');
      let target = b.status;
      let closureRequested = false;
      const evidence = b.evidence || t.completion_evidence;
      if (target === 'done' || target === 'in_review') {
        if (target === 'done' && t.status === 'done') return { task: t, closureRequested: false };
        if (!evidence?.trim()) throw badRequest('Closure requires completion evidence (what was done, how it was verified).');
        // Moving to done is a closure request: an independent holder of vulns:approve must approve closure.
        if (target === 'done') { target = 'in_review'; closureRequested = true; }
      }
      if (target === 'cancelled' && !b.note?.trim()) throw badRequest('Give a reason for cancelling the task');
      await db.query(`UPDATE tasks SET status = $2, completion_evidence = $3, closure_approved_by = CASE WHEN $2 = 'done' THEN closure_approved_by ELSE NULL END,
          completed_at = CASE WHEN $2 = 'done' THEN completed_at ELSE NULL END, updated_at = now() WHERE id = $1`, [taskId, target, evidence ?? null]);
      await addComment(a, 'tasks', taskId, b.note ?? '', db);
      await audit(a, { action: closureRequested ? 'tasks.request_closure' : 'tasks.update', targetType: 'tasks', targetId: taskId, targetLabel: t.title, changes: { status: { from: t.status, to: target } } }, db);
      if (closureRequested || target === 'in_review') {
        const approvers = (await usersWithPermission(a.orgId, 'vulns:approve', t.site_id, db)).filter((u) => u !== a.userId && u !== t.owner_id);
        await notify(a.orgId, approvers, { kind: 'approval', title: `Remediation closure awaiting approval: ${t.ref}`, body: t.title, link: `/vulnerabilities/remediation?task=${taskId}`, severity: 'medium' }, db);
      }
      return { task: await row('tasks', a, taskId, db), closureRequested };
    });
  });

  app.post('/vulns/remediation/:taskId/approve-closure', async (req) => {
    const a = requirePerm(req, 'vulns:approve');
    const { taskId } = req.params as { taskId: string };
    const b = z.object({ comment: z.string().max(5000).optional() }).parse(req.body ?? {});
    return tx(async (db) => {
      const t = await row('tasks', a, taskId, db);
      if (t.type !== 'remediation') throw badRequest('Not a remediation task');
      if (t.status !== 'in_review') throw conflict('Only tasks in review (with completion evidence) can be approved for closure');
      if (!t.completion_evidence?.trim()) throw badRequest('Completion evidence is missing');
      // created_by is not exposed through the tasks resource row; read it from the table so the creator check is effective.
      const creator = (await db.query<any>(`SELECT created_by FROM tasks WHERE id = $1 AND org_id = $2`, [taskId, a.orgId]))[0]?.created_by;
      if (t.owner_id === a.userId || creator === a.userId) throw forbidden('Separation of duties: the task owner or creator cannot approve its closure');
      const lastSubmit = await db.query<any>(`SELECT actor_id FROM audit_events WHERE org_id = $1 AND target_type = 'tasks' AND target_id = $2 AND action IN ('tasks.request_closure','tasks.update') ORDER BY at DESC LIMIT 1`, [a.orgId, taskId]);
      if (lastSubmit[0]?.actor_id === a.userId) throw forbidden('Separation of duties: you submitted this task for closure');
      if (t.dependencies?.length) {
        const open = await db.query<any>(`SELECT ref FROM tasks WHERE id = ANY($1::uuid[]) AND status NOT IN ('done','cancelled')`, [t.dependencies]);
        if (open.length) throw conflict(`Blocked by unfinished dependencies: ${open.map((r) => r.ref).join(', ')}`);
      }
      if ((t.checklist ?? []).some((c: any) => !c.done)) throw conflict('All checklist items must be completed first');
      if (t.requires_retest) {
        const vids = (t.links ?? []).filter((l: any) => l.type === 'vulnerability').map((l: any) => l.id);
        if (vids.length) {
          const notPassed = await db.query<any>(`SELECT ref, retest_status FROM vulnerabilities WHERE id = ANY($1::uuid[]) AND retest_status <> 'passed'`, [vids]);
          if (notPassed.length) throw conflict(`Retest evidence required: ${notPassed.map((v) => `${v.ref} retest is ${v.retest_status.replace('_', ' ')}`).join('; ')}. Record a passed retest on the finding first.`);
        }
      }
      await db.query(`UPDATE tasks SET status = 'done', closure_approved_by = $2, completed_at = now(), updated_at = now() WHERE id = $1`, [taskId, a.userId]);
      await addComment(a, 'tasks', taskId, `Closure approved${b.comment ? `: ${b.comment}` : '.'}`, db);
      await audit(a, { action: 'tasks.approve_closure', targetType: 'tasks', targetId: taskId, targetLabel: t.title, changes: { status: { from: t.status, to: 'done' } } }, db);
      if (t.owner_id) await notify(a.orgId, [t.owner_id], { kind: 'task', title: `Closure approved: ${t.ref}`, link: `/vulnerabilities/remediation?task=${taskId}`, severity: 'info' }, db);
      return row('tasks', a, taskId, db);
    });
  });

  // ---- exceptions -------------------------------------------------------------------------------------
  async function submitException(a: AuthCtx, exc: any, db: Queryable) {
    const v = await row('vulnerabilities', a, exc.vulnerability_id, db);
    const ap = await requestApproval(a, {
      subjectType: 'vuln_exception', subjectId: exc.id, subjectRef: v.ref, title: `Exception for ${v.ref}: ${v.title}`.slice(0, 300),
      summary: exc.reason, siteId: v.site_id,
      payload: { vulnerabilityId: v.id, reason: exc.reason, compensatingControls: exc.compensating_controls, expires: String(exc.expires_at).slice(0, 10), owner: exc.owner_id },
    }, db);
    await db.query(`UPDATE vuln_exceptions SET approval_id = $2, status = 'pending', updated_at = now() WHERE id = $1`, [exc.id, ap.id]);
    return ap;
  }

  app.post('/vuln-exceptions', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const vid = String(body.vulnerability_id ?? '');
    if (!UUID.test(vid)) throw badRequest('Choose the vulnerability this exception applies to');
    const v = await row('vulnerabilities', a, vid);
    if (['remediated', 'false_positive'].includes(v.status)) throw conflict('Closed findings do not need an exception');
    const active = await q<any>(`SELECT ref, status FROM vuln_exceptions WHERE org_id = $1 AND vulnerability_id = $2 AND status IN ('pending','approved')`, [a.orgId, vid]);
    if (active.length) throw conflict(`Exception ${active[0].ref} is already ${active[0].status} for this finding`);
    const exc = await createResource(getResource('vuln_exceptions'), a, body);
    const ap = await tx((db) => submitException(a, exc, db));
    return { data: await row('vuln_exceptions', a, exc.id), approvalId: ap.id };
  });

  app.post('/vuln-exceptions/:id/submit', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    return tx(async (db) => {
      const exc = await row('vuln_exceptions', a, id, db);
      if (exc.status !== 'pending') throw conflict(`Exception is ${exc.status}; create a new exception instead`);
      if (new Date(exc.expires_at) <= new Date()) throw badRequest('Expiry is in the past; update it before resubmitting');
      const ap = await submitException(a, exc, db);
      return { data: await row('vuln_exceptions', a, id, db), approvalId: ap.id };
    });
  });

  app.post('/vuln-exceptions/:id/review', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = z.object({ outcome: z.enum(['continue', 'revoke']), notes: z.string().trim().min(5, 'Record the review notes').max(5000) }).parse(req.body);
    return tx(async (db) => {
      const exc = await row('vuln_exceptions', a, id, db);
      if (exc.status !== 'approved') throw conflict('Only approved (active) exceptions are periodically reviewed');
      if (b.outcome === 'revoke') {
        if (!a.permissions.has('vulns:approve')) throw forbidden('Revoking an exception requires vulns:approve');
        await db.query(`UPDATE vuln_exceptions SET status = 'revoked', next_review = NULL, updated_at = now() WHERE id = $1`, [id]);
        await db.query(`UPDATE vulnerabilities SET status = 'triaged', updated_at = now() WHERE id = $1 AND status = 'risk_accepted'`, [exc.vulnerability_id]);
      } else {
        const next = addDaysIso(new Date(), exc.review_frequency_days || 90);
        const capped = exc.expires_at && next > String(exc.expires_at).slice(0, 10) ? String(exc.expires_at).slice(0, 10) : next;
        await db.query(`UPDATE vuln_exceptions SET next_review = $2, updated_at = now() WHERE id = $1`, [id, capped]);
      }
      await addComment(a, 'vuln_exceptions', id, `Periodic review — ${b.outcome === 'revoke' ? 'revoked' : 'continued'}: ${b.notes}`, db);
      await audit(a, { action: `vuln_exceptions.review`, targetType: 'vuln_exceptions', targetId: id, targetLabel: exc.vuln_title, changes: { outcome: b.outcome } }, db);
      return row('vuln_exceptions', a, id, db);
    });
  });

  app.get('/vuln-exceptions/:id/approvals', async (req) => {
    const a = requirePerm(req, 'vulns:read');
    const { id } = req.params as { id: string };
    await row('vuln_exceptions', a, id);
    return q(`SELECT id, ref, status, current_stage_name, created_at, decided_at, requested_by_name FROM v_approvals WHERE org_id = $1 AND subject_type = 'vuln_exception' AND subject_id = $2 ORDER BY created_at DESC`, [a.orgId, id]);
  });

  // ---- assessment jobs ---------------------------------------------------------------------------------
  app.get('/assessment-jobs/:id/targets', async (req) => {
    const a = requirePerm(req, 'vulns:read');
    const { id } = req.params as { id: string };
    const job = await row('assessment_jobs', a, id);
    const v = await validateAssessmentJob(a, job, db0);
    const excluded = new Set<string>([...(v.policy?.excluded_categories ?? [])]);
    return {
      problems: ['draft'].includes(job.status) ? v.problems : [],
      policy: v.policy ? { id: v.policy.id, name: v.policy.name, allowed_methods: v.policy.allowed_methods, excluded_categories: v.policy.excluded_categories, exclude_safety_systems: v.policy.exclude_safety_systems, approval_rule: v.policy.approval_rule, requires_maintenance_window: v.policy.requires_maintenance_window } : null,
      window: v.window ? { id: v.window.id, ref: v.window.ref, title: v.window.title, kind: v.window.kind, starts_at: v.window.starts_at, ends_at: v.window.ends_at, status: v.window.status } : null,
      targets: v.resolved.assets.map((x) => ({ ...x, blocked: excluded.has(x.category_key) || ((v.policy?.exclude_safety_systems ?? true) && x.safety_relevant) })),
      approvalRequired: job.method === 'active',
    };
  });

  app.post('/assessment-jobs/:id/submit', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    return tx(async (db) => {
      const job = await row('assessment_jobs', a, id, db);
      if (job.status !== 'draft') throw conflict(`Only draft jobs can be submitted (this job is ${job.status.replace('_', ' ')})`);
      assertSiteAccess(a, job.site_id);
      const v = await validateAssessmentJob(a, job, db);
      if (v.problems.length) throw badRequest(v.problems.join(' '), { problems: v.problems });
      if (job.method === 'active') {
        const ap = await requestApproval(a, {
          subjectType: 'assessment_job', subjectId: id, subjectRef: job.ref, title: `Active assessment: ${job.name}`.slice(0, 300),
          summary: `${job.target_scope}. Exclusions: ${job.exclusions}. Resolved targets: ${v.resolved.assets.map((x) => x.name).join(', ')}`.slice(0, 2000),
          siteId: job.site_id, payload: assessmentPayload(job),
        }, db);
        await db.query(`UPDATE assessment_jobs SET status = 'awaiting_approval', approval_id = $2, updated_at = now() WHERE id = $1`, [id, ap.id]);
      } else {
        await db.query(`UPDATE assessment_jobs SET status = 'scheduled', updated_at = now() WHERE id = $1`, [id]);
      }
      await audit(a, { action: 'assessment_jobs.submit', targetType: 'assessment_jobs', targetId: id, targetLabel: job.name, changes: { method: job.method } }, db);
      return row('assessment_jobs', a, id, db);
    });
  });

  app.post('/assessment-jobs/:id/cancel', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().min(3, 'Give a reason for cancelling').max(2000) }).parse(req.body ?? {});
    return tx(async (db) => {
      const job = await row('assessment_jobs', a, id, db);
      if (!['draft', 'awaiting_approval', 'approved', 'scheduled'].includes(job.status)) throw conflict(`A ${job.status} job cannot be cancelled`);
      await db.query(`UPDATE assessment_jobs SET status = 'cancelled', finished_at = now(), updated_at = now(), result_summary = result_summary || $2::jsonb WHERE id = $1`,
        [id, JSON.stringify({ cancelled: true, cancelReason: b.reason, cancelledBy: a.name })]);
      const pending = await db.query<any>(`SELECT id, current_stage, payload_hash FROM approvals WHERE org_id = $1 AND subject_type = 'assessment_job' AND subject_id = $2 AND status = 'pending'`, [a.orgId, id]);
      for (const ap of pending) {
        await db.query(`UPDATE approvals SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [ap.id]);
        await db.query(`INSERT INTO approval_events (org_id, approval_id, stage, action, actor_id, comment, payload_hash) VALUES ($1,$2,$3,'withdrawn',$4,$5,$6)`,
          [a.orgId, ap.id, ap.current_stage, a.userId, `Job cancelled: ${b.reason}`, ap.payload_hash]);
      }
      await audit(a, { action: 'assessment_jobs.cancel', targetType: 'assessment_jobs', targetId: id, targetLabel: job.name, changes: { reason: b.reason } }, db);
      return row('assessment_jobs', a, id, db);
    });
  });

  app.post('/assessment-jobs/:id/start', async (req) => {
    const a = requirePerm(req, 'vulns:execute');
    const { id } = req.params as { id: string };
    const b = z.object({ simulateNow: z.boolean().default(false) }).parse(req.body ?? {});
    return tx(async (db) => {
      const job = (await db.query<any>(`SELECT * FROM assessment_jobs WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, a.orgId]))[0];
      if (!job) throw notFound();
      await row('assessment_jobs', a, id, db); // site scope
      if (!['approved', 'scheduled'].includes(job.status)) throw conflict(`Only approved or scheduled jobs can start (this job is ${job.status.replace('_', ' ')})`);
      if (job.method === 'import') throw badRequest('Import jobs complete when a results file is validated and committed. Use “Import findings”.');
      if (job.method === 'active') await assertApproved(a.orgId, 'assessment_job', id, assessmentPayload(job), db);
      const v = await validateAssessmentJob(a, job, db);
      const window = v.window;
      const now = new Date();
      const inWindow = window && new Date(window.starts_at) <= now && now < new Date(window.ends_at);
      if (job.method === 'active' && !inWindow) {
        if (!(a.isDemo && b.simulateNow)) {
          throw conflict(window && new Date(window.starts_at) > now
            ? `The maintenance window starts ${new Date(window.starts_at).toISOString().slice(0, 16).replace('T', ' ')} UTC. Active assessments may only start inside the approved window.`
            : 'The approved maintenance window has ended. Reschedule (this invalidates the approval) and resubmit.');
        }
      }
      if (!a.isDemo) {
        throw badRequest(job.method === 'active'
          ? 'No validated active-assessment integration is connected. OT Security Operations never sends scan traffic itself: run the approved assessment with your authorised tool inside the window, then import the results against this job.'
          : 'Connector synchronisation is performed by the configured integration. Trigger it from Integrations; results are linked to this job automatically.');
      }
      // Demo organisation: simulate execution. Nothing is scanned or contacted.
      const targets = v.resolved.assets.filter((x) => !(x.safety_relevant || (v.policy?.excluded_categories ?? []).includes(x.category_key)));
      const summary = {
        simulated: true, mode: job.method === 'active' ? 'credentialed check (simulated)' : 'connector sync (simulated)',
        hostsInScope: v.resolved.assets.length, hostsAssessed: targets.length, hostsExcluded: v.resolved.assets.length - targets.length,
        findingsNew: 0, findingsClosed: 0, durationMinutes: Math.max(2, targets.length * 6),
        note: 'Simulated in demo mode — no packets were sent and no system was contacted. No findings were fabricated.',
        windowBypassed: job.method === 'active' && !inWindow ? 'Demo “simulate now” — outside the approved window' : undefined,
      };
      await db.query(`UPDATE assessment_jobs SET status = 'completed', started_at = now(), finished_at = now(), result_summary = $2, updated_at = now() WHERE id = $1`, [id, JSON.stringify(summary)]);
      await audit(a, { action: 'assessment_jobs.execute', targetType: 'assessment_jobs', targetId: id, targetLabel: job.name, changes: { simulated: true, hosts: targets.length } }, db);
      return row('assessment_jobs', a, id, db);
    });
  });
};

export default routes;
