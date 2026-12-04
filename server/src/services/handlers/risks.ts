import { audit, notify } from '../../lib/audit.js';
import { onApprovalResolved } from '../approvals.js';

/** Last approver recorded on the approval stages (falls back to the deciding principal). */
export function finalApprover(ap: any, fallback?: string | null): string | null {
  const stages: any[] = Array.isArray(ap.stages) ? ap.stages : [];
  const decided = [...stages].reverse().find((s) => s.status === 'approved' && s.decidedBy);
  return decided?.decidedBy ?? fallback ?? null;
}

onApprovalResolved('risk_acceptance', async (ap, outcome, db, auth) => {
  const payload = typeof ap.payload === 'string' ? JSON.parse(ap.payload) : ap.payload ?? {};
  if (outcome === 'approved') {
    await db.query(
      `UPDATE risks SET status = 'accepted', treatment = 'accept', accepted_by = $3, acceptance_expiry = $4, acceptance_approval_id = $5, updated_at = now()
       WHERE id = $1 AND org_id = $2`,
      [ap.subject_id, ap.org_id, finalApprover(ap, auth?.userId), payload.expiry ?? null, ap.id],
    );
  } else {
    // Rejected, withdrawn, expired or invalidated: the risk returns to the open register. An earlier, still-valid
    // acceptance (bound to a different approval) is left untouched.
    await db.query(
      `UPDATE risks SET status = 'open', accepted_by = NULL, acceptance_expiry = NULL, acceptance_approval_id = NULL,
         treatment = CASE WHEN treatment = 'accept' THEN 'undecided' ELSE treatment END, updated_at = now()
       WHERE id = $1 AND org_id = $2 AND status <> 'closed' AND (acceptance_approval_id IS NULL OR acceptance_approval_id = $3)`,
      [ap.subject_id, ap.org_id, ap.id],
    );
  }
  await audit(auth ?? { orgId: ap.org_id }, {
    action: `risks.acceptance_${ap.status === 'withdrawn' ? 'withdrawn' : outcome}`, targetType: 'risks', targetId: ap.subject_id, targetLabel: ap.title,
    source: auth ? undefined : 'system', changes: { approval: ap.ref, expiry: payload.expiry },
  }, db);
  const owner = (await db.query<any>(`SELECT owner_id FROM risks WHERE id = $1`, [ap.subject_id]))[0]?.owner_id;
  if (owner && owner !== ap.requested_by) {
    await notify(ap.org_id, [owner], { kind: 'risk', title: `Risk acceptance ${ap.status === 'withdrawn' ? 'withdrawn' : outcome}: ${ap.subject_ref ?? ''}`, link: `/risks/${ap.subject_id}`, severity: outcome === 'approved' ? 'info' : 'medium' }, db);
  }
});
