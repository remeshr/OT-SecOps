import type { AuthCtx } from '../auth/context.js';
import { assertSiteAccess } from '../auth/context.js';
import { one, q, tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { createResource, getResource, getResourceRow, updateResource } from '../resources/engine.js';
import { assertApproved, decideApproval, requestApproval, withdrawApproval } from '../services/approvals.js';
import { recordHref } from './records.js';
import type { AiSettings } from './settings.js';
import type { ActionCard, Citation } from './types.js';

/**
 * AI-proposed actions. Proposals NEVER execute. Execution is a separate, explicit user step that re-checks permissions,
 * requires an approved request where configured, performs only safe application-level changes and then verifies the result.
 */
export type ActionKind = 'create_task' | 'draft_change_request' | 'draft_report' | 'assign_owner';

/** Kinds that relate to production change and therefore always go through the approval workflow. */
const PRODUCTION_AFFECTING = new Set<ActionKind>(['draft_change_request']);
/** Kinds that change nothing in the application (no approval needed). */
const NO_STATE_CHANGE = new Set<ActionKind>(['draft_report']);

export function approvalRequiredFor(kind: ActionKind, s: AiSettings) {
  if (NO_STATE_CHANGE.has(kind)) return false;
  if (PRODUCTION_AFFECTING.has(kind)) return true;
  const mode = String(s.actionApproval ?? 'always');
  return mode !== 'never' && mode !== 'none' && mode !== 'production_only' && mode !== 'production';
}

export async function proposeAction(auth: AuthCtx, s: AiSettings, conversationId: string | null, p: {
  kind: ActionKind; intent: string; records: Citation[]; reason: string; expectedEffect: string; requiredPermission: string; payload: Record<string, unknown>;
}): Promise<ActionCard> {
  const approvalRequired = approvalRequiredFor(p.kind, s);
  const row = await one<any>(
    `INSERT INTO ai_actions (org_id, conversation_id, user_id, kind, intent, records, reason, expected_effect, required_permission, approval_required, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [auth.orgId, conversationId, auth.userId, p.kind, p.intent.slice(0, 500), JSON.stringify(p.records), p.reason.slice(0, 2000), p.expectedEffect.slice(0, 2000),
      p.requiredPermission, approvalRequired, JSON.stringify(p.payload)],
  );
  await audit(auth, { action: 'ai.action.propose', targetType: 'ai_action', targetId: row.id, targetLabel: p.intent.slice(0, 120), source: 'ai',
    changes: { kind: p.kind, records: p.records.map((r) => `${r.resource}:${r.id}`), approvalRequired } });
  return toCard(row, null);
}

export function toCard(row: any, approval: { id: string; ref: string; status: string } | null): ActionCard {
  return {
    id: row.id, kind: row.kind, intent: row.intent, records: row.records ?? [], reason: row.reason, expected_effect: row.expected_effect,
    required_permission: row.required_permission, approval_required: row.approval_required, status: row.status, verification: row.verification,
    result: row.result ?? null, approval, created_at: row.created_at,
  };
}

async function loadAction(auth: AuthCtx, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Action not found');
  const row = await one<any>(`SELECT * FROM ai_actions WHERE id = $1 AND org_id = $2`, [id, auth.orgId]);
  if (!row) throw notFound('Action not found');
  return row;
}

async function latestApproval(orgId: string, id: string) {
  return (await one<any>(`SELECT id, ref, status, requested_by FROM approvals WHERE org_id = $1 AND subject_type = 'ai_action' AND subject_id = $2 ORDER BY created_at DESC LIMIT 1`, [orgId, id])) ?? null;
}

export async function getActionView(auth: AuthCtx, id: string) {
  const row = await loadAction(auth, id);
  const isOwner = row.user_id === auth.userId;
  if (!isOwner && !auth.permissions.has('tasks:approve') && !auth.permissions.has('admin:admin')) throw notFound('Action not found');
  const ap = await latestApproval(auth.orgId, id);
  const card = toCard(row, ap ? { id: ap.id, ref: ap.ref, status: ap.status } : null);
  const hasPerm = auth.permissions.has(row.required_permission);
  return {
    ...card,
    permissions: {
      // "approve" = confirm (no approval workflow) or submit for approval (workflow) — by the proposer
      approve: isOwner && hasPerm && row.status === 'proposed' && (!row.approval_required || !ap || !['pending'].includes(ap.status)),
      reject: row.status === 'proposed' && (isOwner || (ap?.status === 'pending' && auth.permissions.has('tasks:approve') && ap.requested_by !== auth.userId)),
      execute: isOwner && hasPerm && row.status === 'approved',
      cancel: isOwner && ['proposed', 'approved'].includes(row.status),
      hasPermission: hasPerm,
    },
  };
}

/** Confirm a proposal (no workflow) or submit it to the `ai_action` approval workflow. */
export async function approveAction(auth: AuthCtx, id: string) {
  const row = await loadAction(auth, id);
  if (row.user_id !== auth.userId) throw forbidden('Only the user who asked for this proposal can confirm or submit it. Approvers decide in the approval request.');
  if (row.status !== 'proposed') throw conflict(`This action is already ${row.status}`);
  if (!auth.permissions.has(row.required_permission)) throw forbidden(`This action requires ${row.required_permission}`);
  if (!row.approval_required) {
    await q(`UPDATE ai_actions SET status = 'approved', updated_at = now() WHERE id = $1`, [id]);
    await audit(auth, { action: 'ai.action.confirm', targetType: 'ai_action', targetId: id, targetLabel: row.intent.slice(0, 120), source: 'ai' });
    return getActionView(auth, id);
  }
  const ap = await latestApproval(auth.orgId, id);
  if (ap?.status === 'pending') throw conflict('An approval request is already pending for this action');
  const siteId = (row.payload?.site_id as string) ?? null;
  await tx((db) => requestApproval(auth, {
    subjectType: 'ai_action', subjectId: id, subjectRef: undefined, title: `AI-proposed: ${row.intent.slice(0, 160)}`,
    summary: `${row.reason ?? ''}\nExpected effect: ${row.expected_effect ?? ''}`.slice(0, 1000), siteId, payload: approvalPayload(row),
  }, db));
  await audit(auth, { action: 'ai.action.submit', targetType: 'ai_action', targetId: id, targetLabel: row.intent.slice(0, 120), source: 'ai' });
  return getActionView(auth, id);
}

const day = (v: unknown) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10));
const approvalPayload = (row: any) => ({ kind: row.kind, payload: row.payload, records: (row.records ?? []).map((r: any) => `${r.resource}:${r.id}`) });

export async function rejectAction(auth: AuthCtx, id: string, comment?: string) {
  const row = await loadAction(auth, id);
  if (row.status !== 'proposed') throw conflict(`This action is already ${row.status}`);
  const ap = await latestApproval(auth.orgId, id);
  if (row.user_id !== auth.userId) {
    if (ap?.status !== 'pending') throw forbidden('Only the requester can dismiss this proposal');
    await decideApproval(auth, ap.id, { action: 'reject', comment: comment?.trim() || 'Rejected from the AI action card' });
    return getActionView(auth, id);
  }
  if (ap?.status === 'pending') await withdrawApproval(auth, ap.id);
  await q(`UPDATE ai_actions SET status = 'rejected', updated_at = now() WHERE id = $1`, [id]);
  await audit(auth, { action: 'ai.action.reject', targetType: 'ai_action', targetId: id, targetLabel: row.intent.slice(0, 120), source: 'ai' });
  return getActionView(auth, id);
}

export async function cancelAction(auth: AuthCtx, id: string) {
  const row = await loadAction(auth, id);
  if (row.user_id !== auth.userId) throw forbidden('Only the requester can cancel this action');
  if (!['proposed', 'approved'].includes(row.status)) throw conflict(`This action is already ${row.status}`);
  const ap = await latestApproval(auth.orgId, id);
  if (ap?.status === 'pending') await withdrawApproval(auth, ap.id);
  await q(`UPDATE ai_actions SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id]);
  await audit(auth, { action: 'ai.action.cancel', targetType: 'ai_action', targetId: id, targetLabel: row.intent.slice(0, 120), source: 'ai' });
  return getActionView(auth, id);
}

/** Execute an approved action with the current user's principal, then verify by re-reading what was written. */
export async function executeAction(auth: AuthCtx, id: string) {
  const row = await loadAction(auth, id);
  if (row.user_id !== auth.userId) throw forbidden('Only the requester can execute this action');
  if (row.status !== 'approved') throw conflict(row.status === 'proposed' ? (row.approval_required ? 'This action needs an approved request before it can run' : 'Confirm the action first') : `This action is already ${row.status}`);
  if (!auth.permissions.has(row.required_permission)) throw forbidden(`You no longer hold ${row.required_permission}`);
  if (row.approval_required) await tx((db) => assertApproved(auth.orgId, 'ai_action', id, approvalPayload(row), db));
  // Claim it atomically to prevent double execution.
  const claimed = await one<any>(`UPDATE ai_actions SET status = 'executing', updated_at = now() WHERE id = $1 AND status = 'approved' RETURNING id`, [id]);
  if (!claimed) throw conflict('This action is already being executed');

  let result: Record<string, unknown> = {};
  let verification = '';
  let status: 'completed' | 'failed' = 'completed';
  try {
    const p = row.payload ?? {};
    // Re-check access to every referenced record at execution time.
    for (const r of row.records ?? []) {
      if (!r.resource || !r.id) continue;
      const def = getResource(r.resource);
      if (!auth.permissions.has(`${def.module}:read`)) throw forbidden(`You can no longer read ${def.plural}`);
      await getResourceRow(def, auth, r.id);
    }
    if (row.kind === 'create_task') {
      const def = getResource('tasks');
      if (p.site_id) assertSiteAccess(auth, p.site_id);
      const created = await createResource(def, auth, { ...p, status: 'todo' });
      const check = await getResourceRow(def, auth, created.id);
      const ok = check.title === p.title && check.status === 'todo';
      result = { created: { resource: 'tasks', id: check.id, ref: check.ref, label: `${check.ref} · ${check.title}`, href: recordHref(def, check) } };
      verification = ok
        ? `Verified: ${check.ref} exists with status “to do”${check.owner_name ? `, owner ${check.owner_name}` : ''}${check.due_date ? `, due ${day(check.due_date)}` : ''} and ${(check.links ?? []).length} linked record(s).`
        : `Created ${check.ref}, but the re-read did not match the proposal — review the task.`;
      if (!ok) status = 'failed';
    } else if (row.kind === 'draft_change_request') {
      const def = getResource('change_requests');
      if (p.site_id) assertSiteAccess(auth, p.site_id);
      const created = await createResource(def, auth, p);
      const check = await getResourceRow(def, auth, created.id);
      const ok = check.status === 'draft' && check.title === p.title;
      result = { created: { resource: 'change_requests', id: check.id, ref: check.ref, label: `${check.ref} · ${check.title}`, href: recordHref(def, check) } };
      verification = ok
        ? `Verified: ${check.ref} saved in DRAFT status with ${check.asset_count ?? (check.asset_ids ?? []).length} asset(s). It has not been submitted for change approval and nothing was changed on any OT system.`
        : `Created ${check.ref}, but its status is “${check.status}” — review it before continuing.`;
      if (!ok) status = 'failed';
    } else if (row.kind === 'assign_owner') {
      const def = getResource(String(p.resource));
      const before = await getResourceRow(def, auth, String(p.id));
      await updateResource(def, auth, String(p.id), { owner_id: p.owner_id });
      const check = await getResourceRow(def, auth, String(p.id));
      const ok = check.owner_id === p.owner_id;
      result = { updated: { resource: def.name, id: check.id, label: `${check.ref ?? ''} ${check[def.titleField] ?? ''}`.trim(), href: recordHref(def, check) }, previousOwner: before.owner_name ?? null };
      verification = ok ? `Verified: owner is now ${check.owner_name ?? 'the selected user'} (previously ${before.owner_name ?? 'unassigned'}).` : 'The owner did not change — the record may have been modified concurrently.';
      if (!ok) status = 'failed';
    } else if (row.kind === 'draft_report') {
      if (!auth.permissions.has('reports:read')) throw forbidden('Reports permission required');
      result = { href: p.href };
      verification = 'Report builder link prepared with the proposed type and filters. No report has been generated yet — open the builder to review and run it.';
    } else {
      throw badRequest(`Unsupported action kind ${row.kind}`);
    }
  } catch (e: any) {
    status = 'failed';
    verification = `Execution failed: ${e?.message ?? 'unknown error'}. Nothing was reported as completed.`;
    result = { error: e?.message ?? 'error' };
  }
  await q(`UPDATE ai_actions SET status = $2, result = $3, verification = $4, updated_at = now() WHERE id = $1`, [id, status, JSON.stringify(result), verification]);
  await audit(auth, { action: 'ai.action.execute', targetType: 'ai_action', targetId: id, targetLabel: row.intent.slice(0, 120), source: 'ai',
    outcome: status === 'completed' ? 'success' : 'failure', changes: { kind: row.kind, result: status } });
  return getActionView(auth, id);
}

/** Current state of action cards referenced by stored message blocks. */
export async function cardsByIds(auth: AuthCtx, ids: string[]) {
  if (!ids.length) return new Map<string, ActionCard>();
  const rows = await q<any>(`SELECT * FROM ai_actions WHERE org_id = $1 AND id = ANY($2::uuid[])`, [auth.orgId, ids]);
  const aps = await q<any>(`SELECT DISTINCT ON (subject_id) subject_id, id, ref, status FROM approvals WHERE org_id = $1 AND subject_type = 'ai_action' AND subject_id = ANY($2::uuid[]) ORDER BY subject_id, created_at DESC`, [auth.orgId, ids]);
  const apMap = new Map(aps.map((a: any) => [String(a.subject_id), { id: a.id, ref: a.ref, status: a.status }]));
  return new Map(rows.map((r: any) => [r.id, toCard(r, apMap.get(String(r.id)) ?? null)]));
}
