import type { AuthCtx } from '../auth/context.js';
import { assertSiteAccess } from '../auth/context.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { audit, notify, usersWithPermission } from '../lib/audit.js';
import { payloadHash } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';

export interface Stage {
  key: string;
  name: string;
  permission: string;          // e.g. patches:approve
  role?: string | null;        // optional role key restriction
  approverId?: string | null;  // optional named approver
  delegatedTo?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'skipped';
  decidedBy?: string | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  comment?: string | null;
}

/** Default multi-stage workflows; overridable per org in Administration → Approval Workflows. */
export const DEFAULT_WORKFLOWS: Record<string, { label: string; expiresHours: number; stages: Omit<Stage, 'status'>[] }> = {
  change_request: { label: 'Change request', expiresHours: 24 * 14, stages: [
    { key: 'technical', name: 'Technical review', permission: 'tasks:approve', role: null },
    { key: 'operations', name: 'Operations & safety sign-off', permission: 'tasks:approve', role: null },
  ] },
  deployment: { label: 'Patch deployment', expiresHours: 24 * 7, stages: [
    { key: 'security', name: 'Security review', permission: 'patches:approve' },
    { key: 'operations', name: 'Operations & safety sign-off', permission: 'patches:approve' },
  ] },
  assessment_job: { label: 'Active assessment', expiresHours: 24 * 7, stages: [
    { key: 'security', name: 'Security approval', permission: 'vulns:approve' },
    { key: 'operations', name: 'Plant operations approval', permission: 'vulns:approve' },
  ] },
  vuln_exception: { label: 'Vulnerability exception', expiresHours: 24 * 30, stages: [
    { key: 'risk', name: 'Risk owner approval', permission: 'vulns:approve' },
  ] },
  risk_acceptance: { label: 'Risk acceptance', expiresHours: 24 * 30, stages: [
    { key: 'owner', name: 'Risk owner', permission: 'risks:approve' },
    { key: 'executive', name: 'Executive acceptance', permission: 'risks:approve', role: 'ciso' },
  ] },
  access_request: { label: 'Access request', expiresHours: 72, stages: [
    { key: 'sponsor', name: 'Sponsor / asset owner', permission: 'access:approve' },
  ] },
  response_action: { label: 'Production-affecting response action', expiresHours: 12, stages: [
    { key: 'incident', name: 'Incident commander', permission: 'incidents:approve' },
    { key: 'safety', name: 'Operational safety review', permission: 'incidents:approve' },
  ] },
  config_restore: { label: 'Configuration write / restore', expiresHours: 72, stages: [
    { key: 'technical', name: 'Technical review', permission: 'config:approve' },
    { key: 'operations', name: 'Operations sign-off', permission: 'config:approve' },
  ] },
  detection_rule: { label: 'Detection rule deployment', expiresHours: 24 * 7, stages: [
    { key: 'review', name: 'Detection engineering review', permission: 'threats:approve' },
  ] },
  ai_action: { label: 'AI-proposed action', expiresHours: 24, stages: [
    { key: 'review', name: 'Human review', permission: 'tasks:approve' },
  ] },
  policy: { label: 'Policy publication', expiresHours: 24 * 30, stages: [
    { key: 'review', name: 'Policy approver', permission: 'compliance:approve' },
  ] },
  audit_closure: { label: 'Finding closure', expiresHours: 24 * 30, stages: [
    { key: 'review', name: 'Reviewer sign-off', permission: 'compliance:approve' },
  ] },
};

type Resolver = (approval: any, outcome: 'approved' | 'rejected' | 'invalidated' | 'expired', db: Queryable, auth: AuthCtx | null) => Promise<void>;
const resolvers = new Map<string, Resolver>();
/** Modules register what happens to their subject when an approval completes. */
export const onApprovalResolved = (subjectType: string, fn: Resolver) => resolvers.set(subjectType, fn);

async function workflowFor(orgId: string, subjectType: string, db: Queryable) {
  const s = (await db.query<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'approval_workflows'`, [orgId]))[0];
  return s?.value?.[subjectType] ?? DEFAULT_WORKFLOWS[subjectType];
}

export async function requestApproval(
  auth: AuthCtx,
  input: { subjectType: string; subjectId: string; subjectRef?: string; title: string; summary?: string; siteId?: string | null; payload: unknown },
  db: Queryable,
) {
  const wf = await workflowFor(auth.orgId, input.subjectType, db);
  if (!wf) throw badRequest(`No approval workflow configured for ${input.subjectType}`);
  const open = await db.query<any>(
    `SELECT id FROM approvals WHERE org_id = $1 AND subject_type = $2 AND subject_id = $3 AND status = 'pending'`,
    [auth.orgId, input.subjectType, input.subjectId],
  );
  if (open.length) throw conflict('An approval request is already pending for this record');
  const hash = payloadHash(input.payload);
  const stages: Stage[] = wf.stages.map((s: any) => ({ ...s, status: 'pending' }));
  const ref = await nextRef(auth.orgId, 'APR', db);
  const [row] = await db.query<any>(
    `INSERT INTO approvals (org_id, ref, subject_type, subject_id, subject_ref, title, summary, site_id, stages, requested_by, payload_hash, payload, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + ($13 || ' hours')::interval) RETURNING *`,
    [auth.orgId, ref, input.subjectType, input.subjectId, input.subjectRef ?? null, input.title, input.summary ?? null, input.siteId ?? null,
      JSON.stringify(stages), auth.userId, hash, JSON.stringify(input.payload), String(wf.expiresHours)],
  );
  await db.query(`INSERT INTO approval_events (org_id, approval_id, stage, action, actor_id, payload_hash) VALUES ($1,$2,0,'requested',$3,$4)`,
    [auth.orgId, row.id, auth.userId, hash]);
  await audit(auth, { action: 'approval.request', targetType: input.subjectType, targetId: input.subjectId, targetLabel: input.title }, db);
  const approvers = (await usersWithPermission(auth.orgId, stages[0].permission, input.siteId, db)).filter((u) => u !== auth.userId);
  await notify(auth.orgId, approvers, { kind: 'approval', title: `Approval required: ${input.title}`, body: `${ref} · ${stages[0].name}`, link: `/tasks/approvals/${row.id}`, severity: 'medium' }, db);
  return row;
}

export async function decideApproval(
  auth: AuthCtx,
  approvalId: string,
  decision: { action: 'approve' | 'reject' | 'delegate'; comment?: string; delegateTo?: string },
) {
  return tx(async (db) => {
    const ap = (await db.query<any>(`SELECT * FROM approvals WHERE id = $1 AND org_id = $2 FOR UPDATE`, [approvalId, auth.orgId]))[0];
    if (!ap) throw notFound('Approval not found');
    assertSiteAccess(auth, ap.site_id);
    if (ap.status !== 'pending') throw conflict(`This approval is already ${ap.status}`);
    if (ap.expires_at && new Date(ap.expires_at) < new Date()) {
      await finalise(db, auth, ap, 'expired');
      throw conflict('This approval request has expired');
    }
    const stages: Stage[] = ap.stages;
    const stage = stages[ap.current_stage];
    if (!auth.permissions.has(stage.permission)) throw forbidden(`Stage "${stage.name}" requires ${stage.permission}`);
    if (stage.role && auth.roleKey !== stage.role && auth.roleKey !== 'org_admin') throw forbidden(`Stage "${stage.name}" requires role ${stage.role}`);
    // Separation of duties
    if (ap.requested_by === auth.userId) throw forbidden('Separation of duties: you cannot approve your own request');
    if (stages.some((s, i) => i < ap.current_stage && s.decidedBy === auth.userId)) throw forbidden('Separation of duties: you already approved an earlier stage');
    const assignee = stage.delegatedTo || stage.approverId;
    if (assignee && assignee !== auth.userId) throw forbidden('This stage is assigned to another approver');

    if (decision.action === 'reject' && !decision.comment?.trim()) throw badRequest('A rejection reason is required');

    if (decision.action === 'delegate') {
      if (!decision.delegateTo) throw badRequest('Choose a delegate');
      const ok = await db.query(`SELECT 1 FROM memberships m JOIN roles r ON r.id = m.role_id WHERE m.org_id = $1 AND m.user_id = $2 AND $3 = ANY(r.permissions)`,
        [auth.orgId, decision.delegateTo, stage.permission]);
      if (!ok.length) throw badRequest('Delegate must hold the permission required for this stage');
      if (decision.delegateTo === ap.requested_by) throw badRequest('Cannot delegate to the requester');
      stage.delegatedTo = decision.delegateTo;
      await db.query(`UPDATE approvals SET stages = $2, updated_at = now() WHERE id = $1`, [ap.id, JSON.stringify(stages)]);
      await db.query(`INSERT INTO approval_events (org_id, approval_id, stage, action, actor_id, comment, payload_hash) VALUES ($1,$2,$3,'delegated',$4,$5,$6)`,
        [auth.orgId, ap.id, ap.current_stage, auth.userId, decision.comment ?? null, ap.payload_hash]);
      await notify(auth.orgId, [decision.delegateTo], { kind: 'approval', title: `Approval delegated to you: ${ap.title}`, link: `/tasks/approvals/${ap.id}`, severity: 'medium' }, db);
      await audit(auth, { action: 'approval.delegate', targetType: ap.subject_type, targetId: ap.subject_id, targetLabel: ap.title }, db);
      return getApproval(auth, ap.id, db);
    }

    stage.status = decision.action === 'approve' ? 'approved' : 'rejected';
    stage.decidedBy = auth.userId;
    stage.decidedByName = auth.name;
    stage.decidedAt = new Date().toISOString();
    stage.comment = decision.comment ?? null;
    await db.query(`INSERT INTO approval_events (org_id, approval_id, stage, action, actor_id, comment, payload_hash) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [auth.orgId, ap.id, ap.current_stage, decision.action === 'approve' ? 'approved' : 'rejected', auth.userId, decision.comment ?? null, ap.payload_hash]);
    await audit(auth, { action: `approval.${decision.action}`, targetType: ap.subject_type, targetId: ap.subject_id, targetLabel: ap.title, changes: { stage: stage.name, comment: decision.comment } }, db);

    if (decision.action === 'reject') {
      ap.stages = stages;
      await finalise(db, auth, ap, 'rejected');
    } else if (ap.current_stage + 1 < stages.length) {
      await db.query(`UPDATE approvals SET stages = $2, current_stage = current_stage + 1, updated_at = now() WHERE id = $1`, [ap.id, JSON.stringify(stages)]);
      const next = stages[ap.current_stage + 1];
      const approvers = (await usersWithPermission(auth.orgId, next.permission, ap.site_id, db)).filter((u) => u !== ap.requested_by && u !== auth.userId);
      await notify(auth.orgId, approvers, { kind: 'approval', title: `Approval required: ${ap.title}`, body: `${ap.ref} · ${next.name}`, link: `/tasks/approvals/${ap.id}`, severity: 'medium' }, db);
    } else {
      ap.stages = stages;
      await finalise(db, auth, ap, 'approved');
    }
    return getApproval(auth, ap.id, db);
  });
}

async function finalise(db: Queryable, auth: AuthCtx | null, ap: any, outcome: 'approved' | 'rejected' | 'expired' | 'invalidated') {
  await db.query(`UPDATE approvals SET status = $2, stages = $3, decided_at = now(), updated_at = now() WHERE id = $1`, [ap.id, outcome, JSON.stringify(ap.stages)]);
  if (outcome === 'expired' || outcome === 'invalidated') {
    await db.query(`INSERT INTO approval_events (org_id, approval_id, stage, action, actor_id, payload_hash) VALUES ($1,$2,$3,$4,$5,$6)`,
      [ap.org_id, ap.id, ap.current_stage, outcome, auth?.userId ?? null, ap.payload_hash]);
  }
  const r = resolvers.get(ap.subject_type);
  if (r) await r({ ...ap, status: outcome }, outcome, db, auth);
  if (ap.requested_by) {
    await notify(ap.org_id, [ap.requested_by], {
      kind: 'approval', title: `${ap.title} was ${outcome}`, link: `/tasks/approvals/${ap.id}`,
      severity: outcome === 'approved' ? 'info' : 'medium',
    }, db);
  }
}

/** Called when a material field of a subject changes: pending or approved (not yet executed) approvals become invalid. */
export async function invalidateApprovalsFor(auth: AuthCtx | null, subjectType: string, subjectId: string, reason: string, db: Queryable) {
  const aps = await db.query<any>(
    `SELECT * FROM approvals WHERE subject_type = $1 AND subject_id = $2 AND status IN ('pending','approved')`, [subjectType, subjectId]);
  for (const ap of aps) {
    await finalise(db, auth, ap, 'invalidated');
    await audit(auth, { action: 'approval.invalidate', targetType: subjectType, targetId: subjectId, targetLabel: ap.title, changes: { reason } }, db);
  }
  return aps.length;
}

/** Verify the approval for a subject is approved AND still bound to the current payload. */
export async function assertApproved(orgId: string, subjectType: string, subjectId: string, currentPayload: unknown, db: Queryable) {
  const ap = (await db.query<any>(
    `SELECT * FROM approvals WHERE org_id = $1 AND subject_type = $2 AND subject_id = $3 ORDER BY created_at DESC LIMIT 1`,
    [orgId, subjectType, subjectId]))[0];
  if (!ap || ap.status !== 'approved') throw forbidden('This action requires an approved request before it can run');
  if (ap.payload_hash !== payloadHash(currentPayload)) {
    await finalise(db, null, ap, 'invalidated');
    throw conflict('The approved plan has changed since approval. Approval was invalidated; please resubmit.');
  }
  return ap;
}

export async function getApproval(auth: AuthCtx, id: string, db: Queryable = { query: q }) {
  const ap = (await db.query<any>(`SELECT * FROM v_approvals WHERE id = $1 AND org_id = $2`, [id, auth.orgId]))[0];
  if (!ap) throw notFound('Approval not found');
  const events = await db.query(
    `SELECT e.*, u.name AS actor_name FROM approval_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.approval_id = $1 ORDER BY e.at`, [id]);
  const stages: Stage[] = ap.stages;
  const stage = stages[ap.current_stage];
  const canDecide = ap.status === 'pending' && !!stage && auth.permissions.has(stage.permission) && ap.requested_by !== auth.userId
    && !stages.some((s, i) => i < ap.current_stage && s.decidedBy === auth.userId)
    && (!(stage.delegatedTo || stage.approverId) || (stage.delegatedTo || stage.approverId) === auth.userId)
    && (!stage.role || stage.role === auth.roleKey || auth.roleKey === 'org_admin');
  return { ...ap, events, canDecide };
}

/** Periodic sweep: expire overdue approvals. */
export async function expireApprovals() {
  const aps = await q<any>(`SELECT * FROM approvals WHERE status = 'pending' AND expires_at < now()`);
  for (const ap of aps) await tx((db) => finalise(db, null, ap, 'expired'));
  return aps.length;
}

export async function withdrawApproval(auth: AuthCtx, id: string) {
  return tx(async (db) => {
    const ap = (await db.query<any>(`SELECT * FROM approvals WHERE id = $1 AND org_id = $2`, [id, auth.orgId]))[0];
    if (!ap) throw notFound();
    if (ap.requested_by !== auth.userId && !auth.permissions.has('admin:admin')) throw forbidden('Only the requester can withdraw');
    if (ap.status !== 'pending') throw conflict('Only pending approvals can be withdrawn');
    await db.query(`UPDATE approvals SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [id]);
    await db.query(`INSERT INTO approval_events (org_id, approval_id, stage, action, actor_id, payload_hash) VALUES ($1,$2,$3,'withdrawn',$4,$5)`,
      [auth.orgId, id, ap.current_stage, auth.userId, ap.payload_hash]);
    const r = resolvers.get(ap.subject_type);
    if (r) await r({ ...ap, status: 'withdrawn' }, 'rejected', db, auth);
    return { ok: true };
  });
}

export const approvalSummary = (orgId: string, userId: string) =>
  one<{ count: number }>(`SELECT count(*)::int AS count FROM approvals WHERE org_id = $1 AND status = 'pending' AND requested_by <> $2`, [orgId, userId]);
