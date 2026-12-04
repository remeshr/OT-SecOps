import type { Queryable } from '../db/index.js';

/**
 * Shared helpers for threat monitoring, incident response and OT access management.
 * Approval payloads are the exact plan a decision is bound to (hashed by services/approvals.ts):
 * the same builder is used when requesting approval and when asserting it before recording execution.
 */

export type TimelineKind = 'detection' | 'observation' | 'action' | 'decision' | 'communication' | 'evidence' | 'status_change' | 'milestone';

export async function addTimeline(
  db: Queryable,
  orgId: string,
  incidentId: string,
  e: { kind: TimelineKind; title: string; detail?: string | null; at?: string | Date | null; actorId?: string | null },
) {
  const [row] = await db.query<any>(
    `INSERT INTO incident_timeline (org_id, incident_id, at, kind, title, detail, actor_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [orgId, incidentId, e.at ? new Date(e.at).toISOString() : new Date().toISOString(), e.kind, e.title.slice(0, 500), e.detail ?? null, e.actorId ?? null],
  );
  await db.query(`UPDATE incidents SET updated_at = now() WHERE id = $1`, [incidentId]);
  return row;
}

export const responseActionPayload = (r: any) => ({
  id: r.id,
  incidentId: r.incident_id,
  title: r.title,
  actionType: r.action_type,
  affectsProduction: !!r.affects_production,
  scope: r.scope ?? null,
  assetIds: [...(r.asset_ids ?? [])].sort(),
  operationalImpact: r.operational_impact ?? null,
});

export const accessRequestPayload = (r: any) => ({
  id: r.id,
  type: r.request_type,
  requester: r.requester_name,
  otAccountId: r.ot_account_id ?? null,
  vendorIdentityId: r.vendor_identity_id ?? null,
  siteId: r.site_id ?? null,
  assetIds: [...(r.asset_ids ?? [])].sort(),
  privilege: r.privilege ?? null,
  startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : null,
  endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : null,
});

export const detectionRulePayload = (r: any) => ({
  id: r.id,
  version: r.version,
  logic: r.logic,
  category: r.category,
  severity: r.severity,
  dataSources: [...(r.data_sources ?? [])].sort(),
});

/** Allowed incident status transitions. Forward progress plus a single step back (re-opening requires a reason). */
export const INCIDENT_FLOW: Record<string, string[]> = {
  open: ['triage', 'investigating'],
  triage: ['investigating', 'open'],
  investigating: ['containment', 'triage'],
  containment: ['eradication', 'investigating'],
  eradication: ['recovery', 'containment'],
  recovery: ['closed', 'eradication'],
  closed: ['recovery'],
};
export const INCIDENT_ORDER = ['open', 'triage', 'investigating', 'containment', 'eradication', 'recovery', 'closed'];
export const isBackward = (from: string, to: string) => INCIDENT_ORDER.indexOf(to) < INCIDENT_ORDER.indexOf(from);
