import { audit } from '../../lib/audit.js';
import { onApprovalResolved } from '../approvals.js';

onApprovalResolved('change_request', async (ap, outcome, db, auth) => {
  const next = ap.status === 'withdrawn' ? 'draft' : outcome === 'approved' ? 'approved' : outcome === 'rejected' ? 'rejected' : 'draft';
  // Only move a change that is still waiting on (or holding) this approval.
  await db.query(
    `UPDATE change_requests SET status = $3, payload_hash = CASE WHEN $3 = 'approved' THEN $4 ELSE NULL END, updated_at = now()
     WHERE id = $1 AND org_id = $2 AND status IN ('submitted','approved','scheduled')`,
    [ap.subject_id, ap.org_id, next, ap.payload_hash],
  );
  await audit(auth ?? { orgId: ap.org_id }, {
    action: `change_requests.${ap.status === 'withdrawn' ? 'withdrawn' : outcome}`, targetType: 'change_requests', targetId: ap.subject_id, targetLabel: ap.title,
    source: auth ? undefined : 'system', changes: { approval: ap.ref, status: next },
  }, db);
});
