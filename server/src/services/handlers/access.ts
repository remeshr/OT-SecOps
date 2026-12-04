import { audit } from '../../lib/audit.js';
import { onApprovalResolved } from '../approvals.js';

/**
 * OT access requests. Approval records the authorisation decision only — accounts, privileges and remote access
 * are provisioned or removed in the target OT system (or by a connected PAM platform), never by OT Security Operations.
 */
onApprovalResolved('access_request', async (ap, outcome, db, auth) => {
  const req = (await db.query<any>(`SELECT * FROM access_requests WHERE id = $1 AND org_id = $2`, [ap.subject_id, ap.org_id]))[0];
  if (!req || !['pending', 'approved'].includes(req.status)) return;
  let status: string;
  if (outcome === 'approved') status = req.ends_at && new Date(req.ends_at) < new Date() ? 'expired' : 'approved';
  else if (ap.status === 'withdrawn' || outcome === 'invalidated' || outcome === 'expired') status = 'draft';
  else status = 'rejected';
  await db.query(`UPDATE access_requests SET status = $2, updated_at = now() WHERE id = $1`, [req.id, status]);

  // A rejected / withdrawn revocation returns the account to its previous state.
  if (req.request_type === 'revocation' && req.ot_account_id && status !== 'approved') {
    await db.query(
      `UPDATE ot_accounts SET status = CASE WHEN last_used_at IS NULL OR last_used_at < now() - interval '90 days' THEN 'dormant' ELSE 'active' END, updated_at = now()
       WHERE id = $1 AND org_id = $2 AND status = 'pending_revocation'`, [req.ot_account_id, ap.org_id]);
  }
  await audit(auth, { action: `access_requests.approval_${ap.status === 'withdrawn' ? 'withdrawn' : outcome}`, targetType: 'access_requests', targetId: req.id, targetLabel: req.ref, changes: { status, approval: ap.ref }, source: auth ? 'ui' : 'system' }, db);
});
