/**
 * Shared helpers for the synthetic demonstration dataset. This file exports no `seed` function,
 * so the demo loader imports it without side effects.
 */
import crypto from 'node:crypto';
import type { Queryable } from '../../db/index.js';
import { DEFAULT_WORKFLOWS } from '../../services/approvals.js';
import { payloadHash } from '../../lib/crypto.js';
import { DEMO_USERS, type DemoCtx } from '../demo.js';

export const J = (v: unknown) => JSON.stringify(v);
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const day = (iso: string) => iso.slice(0, 10);
export const addHours = (iso: string, h: number) => new Date(new Date(iso).getTime() + h * 3600_000).toISOString();
export const addDays = (iso: string, d: number) => addHours(iso, d * 24);
export const minIso = (a: string, b: string) => (a < b ? a : b);
export const maxIso = (a: string, b: string) => (a > b ? a : b);
export const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export { payloadHash };

export const userNameByKey: Record<string, string> = Object.fromEntries(DEMO_USERS.map((u) => [u.key, u.name]));

export function userName(ctx: DemoCtx, id: string | null | undefined) {
  if (!id) return null;
  const key = Object.keys(ctx.users).find((k) => ctx.users[k] === id);
  return key ? userNameByKey[key] : null;
}

/** INSERT one row (keys = columns) and return its id. Values are passed as-is; stringify JSON yourself. */
export async function ins(db: Queryable, table: string, row: Record<string, unknown>): Promise<string> {
  const cols = Object.keys(row);
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`;
  const [r] = await db.query<{ id: string }>(sql, cols.map((c) => row[c]));
  return r.id;
}

/** Multi-row INSERT in chunks. All rows must share the first row's columns. Returns ids (if `returning`). */
export async function insMany(db: Queryable, table: string, rows: Record<string, unknown>[], returning = true): Promise<string[]> {
  if (!rows.length) return [];
  const cols = Object.keys(rows[0]);
  const per = Math.max(1, Math.floor(1500 / cols.length));
  const ids: string[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const params: unknown[] = [];
    const values = chunk.map((row) => `(${cols.map((c) => { params.push(row[c]); return `$${params.length}`; }).join(', ')})`);
    const res = await db.query<{ id: string }>(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES ${values.join(', ')}${returning ? ' RETURNING id' : ''}`, params);
    if (returning) ids.push(...res.map((r) => r.id));
  }
  return ids;
}

export interface DemoAsset {
  id: string; ref: string; name: string; hostname: string | null; ip: string | null; mac: string | null;
  categoryKey: string | null; siteCode: string; plantCode: string | null; areaCode: string | null; zoneKey: string;
  vendor: string | null; model: string | null; firmware: string | null; os: string | null;
  criticality: string; safety: boolean; management: string; lifecycle: string; owner: string | null;
  protocols: string[]; role: string; patchStatus: string; monitoring: string;
}

export const assetsOf = (ctx: DemoCtx): DemoAsset[] => ctx.bag.assets ?? [];
export const byCat = (ctx: DemoCtx, ...cats: string[]) => assetsOf(ctx).filter((a) => a.categoryKey && cats.includes(a.categoryKey));
export const bySite = (ctx: DemoCtx, site: string, list = assetsOf(ctx)) => list.filter((a) => a.siteCode === site);

export interface ApprovalDecision { by: string; comment?: string; reject?: boolean; hoursAfter?: number }
export interface ApprovalInput {
  subjectType: string; subjectId: string; subjectRef?: string | null; title: string; summary?: string | null;
  siteId?: string | null; payload: unknown; requestedBy: string; createdAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'invalidated' | 'expired' | 'withdrawn';
  decisions?: ApprovalDecision[]; endedAt?: string; endComment?: string;
}

/**
 * Create an approval in a coherent state: stages from the default workflow, decided stages with
 * distinct deciders (never the requester), matching approval_events and a payload hash.
 */
export async function makeApproval(ctx: DemoCtx, a: ApprovalInput): Promise<string> {
  const wf = DEFAULT_WORKFLOWS[a.subjectType];
  if (!wf) throw new Error(`No workflow for ${a.subjectType}`);
  const decisions = a.decisions ?? [];
  const requester = ctx.users[a.requestedBy];
  const stages = wf.stages.map((s, i) => {
    const d = decisions[i];
    if (!d) return { ...s, role: s.role ?? null, status: 'pending' as const };
    if (ctx.users[d.by] === requester) throw new Error(`Approval ${a.title}: decider equals requester`);
    const at = addHours(a.createdAt, d.hoursAfter ?? (i + 1) * 6);
    return { ...s, role: s.role ?? null, status: d.reject ? 'rejected' as const : 'approved' as const, decidedBy: ctx.users[d.by],
      decidedByName: userNameByKey[d.by], decidedAt: at, comment: d.comment ?? null };
  });
  const lastIdx = Math.max(0, decisions.length - 1);
  const current = a.status === 'pending' ? Math.min(decisions.length, stages.length - 1)
    : a.status === 'approved' ? stages.length - 1
    : a.status === 'rejected' ? lastIdx : Math.min(decisions.length, stages.length - 1);
  const lastDecision = decisions.length ? stages[lastIdx].decidedAt as string : null;
  const ended = a.status === 'pending' ? null
    : a.endedAt ?? (a.status === 'approved' || a.status === 'rejected' ? lastDecision : addHours(lastDecision ?? a.createdAt, 20));
  let expires = addHours(a.createdAt, wf.expiresHours);
  if (a.status === 'pending' && new Date(expires) < ctx.now) expires = addHours(ctx.now.toISOString(), Math.min(wf.expiresHours, 72));
  const hash = payloadHash(a.payload);
  const ref = await ctx.ref('APR');
  const id = await ins(ctx.db, 'approvals', {
    org_id: ctx.orgId, ref, subject_type: a.subjectType, subject_id: a.subjectId, subject_ref: a.subjectRef ?? null, title: a.title,
    summary: a.summary ?? null, site_id: a.siteId ?? null, stages: J(stages), current_stage: current, status: a.status,
    requested_by: requester, payload_hash: hash, payload: J(a.payload), expires_at: expires, decided_at: ended,
    created_at: a.createdAt, updated_at: ended ?? lastDecision ?? a.createdAt,
  });
  const events: Record<string, unknown>[] = [{ org_id: ctx.orgId, approval_id: id, stage: 0, action: 'requested', actor_id: requester, comment: null, payload_hash: hash, at: a.createdAt }];
  stages.forEach((s: any, i) => {
    if (s.decidedAt) events.push({ org_id: ctx.orgId, approval_id: id, stage: i, action: s.status, actor_id: s.decidedBy, comment: s.comment, payload_hash: hash, at: s.decidedAt });
  });
  if (['invalidated', 'expired', 'withdrawn'].includes(a.status)) {
    events.push({ org_id: ctx.orgId, approval_id: id, stage: current, action: a.status, actor_id: a.status === 'withdrawn' ? requester : null,
      comment: a.endComment ?? null, payload_hash: hash, at: ended });
  }
  await insMany(ctx.db, 'approval_events', events, false);
  (ctx.bag.approvals ??= []).push({ id, ref, subjectType: a.subjectType, subjectId: a.subjectId, title: a.title, status: a.status, requestedBy: a.requestedBy });
  return id;
}

/** Severity SLA (days) used for due dates, mirroring org risk settings. */
export const SLA_DAYS: Record<string, number> = { critical: 30, high: 60, medium: 120, low: 180, info: 365 };
