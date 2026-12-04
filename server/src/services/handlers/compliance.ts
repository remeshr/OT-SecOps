import { audit } from '../../lib/audit.js';
import { onApprovalResolved } from '../approvals.js';
import { finalApprover } from './risks.js';

onApprovalResolved('policy', async (ap, outcome, db, auth) => {
  if (outcome === 'approved') {
    await db.query(
      `UPDATE policies SET status = 'approved', approver_id = $3, approved_at = now(), effective_date = coalesce(effective_date, current_date), updated_at = now()
       WHERE id = $1 AND org_id = $2`,
      [ap.subject_id, ap.org_id, finalApprover(ap, auth?.userId)],
    );
  } else {
    await db.query(`UPDATE policies SET status = 'draft', updated_at = now() WHERE id = $1 AND org_id = $2 AND status = 'in_review'`, [ap.subject_id, ap.org_id]);
  }
  await audit(auth ?? { orgId: ap.org_id }, {
    action: `policies.${ap.status === 'withdrawn' ? 'withdrawn' : outcome}`, targetType: 'policies', targetId: ap.subject_id, targetLabel: ap.title,
    source: auth ? undefined : 'system', changes: { approval: ap.ref },
  }, db);
});
