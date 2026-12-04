import { audit } from '../../lib/audit.js';
import { onApprovalResolved } from '../approvals.js';
import { addTimeline } from '../secops.js';

/**
 * Production-affecting response actions: approval only authorises the action. OT Security Operations never executes it;
 * the responsible engineer performs it manually (or via a connected platform) and records execution and verification.
 */
onApprovalResolved('response_action', async (ap, outcome, db, auth) => {
  const act = (await db.query<any>(`SELECT * FROM response_actions WHERE id = $1 AND org_id = $2`, [ap.subject_id, ap.org_id]))[0];
  if (!act || !['pending_approval', 'approved'].includes(act.status)) return;
  let status = act.status, safety = act.safety_review, title = '';
  if (outcome === 'approved') {
    status = 'approved';
    safety = act.affects_production ? 'approved' : safety;
    title = `Response action ${act.ref} approved — execute manually and record execution`;
  } else if (ap.status === 'withdrawn') {
    status = 'proposed'; safety = act.affects_production ? 'pending' : safety;
    title = `Approval request for ${act.ref} withdrawn`;
  } else if (outcome === 'rejected') {
    status = 'rejected';
    const rejected = (ap.stages ?? []).find((s: any) => s.status === 'rejected');
    if (rejected?.key === 'safety') safety = 'rejected';
    title = `Response action ${act.ref} rejected${rejected ? ` at “${rejected.name}”` : ''}`;
  } else {
    status = 'proposed'; safety = act.affects_production ? 'pending' : safety;
    title = `Approval for ${act.ref} ${outcome} — resubmission required`;
  }
  await db.query(`UPDATE response_actions SET status = $2, safety_review = $3, updated_at = now() WHERE id = $1`, [act.id, status, safety]);
  const comment = (ap.stages ?? []).filter((s: any) => s.comment).map((s: any) => `${s.name}: ${s.comment}`).join(' · ');
  await addTimeline(db, ap.org_id, act.incident_id, { kind: 'decision', title, detail: comment || act.title, actorId: auth?.userId ?? null });
  await audit(auth, { action: `response_actions.approval_${outcome}`, targetType: 'response_actions', targetId: act.id, targetLabel: act.title, changes: { status, approval: ap.ref }, source: auth ? 'ui' : 'system' }, db);
});
