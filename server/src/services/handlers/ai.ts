import { onApprovalResolved } from '../approvals.js';

/**
 * AI-proposed actions (`ai_action`): the approval outcome only changes the proposal's status.
 * Execution is always a separate, explicit step by the requester (POST /ai/actions/:id/execute).
 * Runs inside the approval transaction — use the supplied `db` only.
 */
onApprovalResolved('ai_action', async (ap, outcome, db) => {
  if (outcome === 'approved') {
    await db.query(`UPDATE ai_actions SET status = 'approved', updated_at = now() WHERE id = $1 AND org_id = $2 AND status = 'proposed'`, [ap.subject_id, ap.org_id]);
  } else if (outcome === 'rejected') {
    // A withdrawal also arrives as 'rejected'; the action route sets the final status (cancelled/rejected) afterwards.
    await db.query(`UPDATE ai_actions SET status = 'rejected', updated_at = now() WHERE id = $1 AND org_id = $2 AND status IN ('proposed','approved')`, [ap.subject_id, ap.org_id]);
  } else {
    // expired / invalidated: back to proposed so the requester can resubmit; record why.
    await db.query(`UPDATE ai_actions SET status = 'proposed', verification = $3, updated_at = now() WHERE id = $1 AND org_id = $2 AND status IN ('proposed','approved')`,
      [ap.subject_id, ap.org_id, `Approval ${outcome}; resubmit for approval if still needed.`]);
  }
});
