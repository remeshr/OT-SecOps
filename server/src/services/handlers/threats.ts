import { audit } from '../../lib/audit.js';
import { onApprovalResolved } from '../approvals.js';

/**
 * Detection rule approval: on approval the rule becomes active in the OT Security Operations rule catalogue and a
 * deployment record is appended. Distribution to connected detection sensors is performed by the integration
 * (and is labelled simulated in demonstration organisations).
 */
onApprovalResolved('detection_rule', async (ap, outcome, db, auth) => {
  const rule = (await db.query<any>(`SELECT * FROM detection_rules WHERE id = $1 AND org_id = $2`, [ap.subject_id, ap.org_id]))[0];
  if (!rule) return;
  if (outcome === 'approved') {
    if (ap.payload?.version !== undefined && ap.payload.version !== rule.version) return; // stale approval; a newer version needs its own approval
    const org = (await db.query<any>(`SELECT is_demo FROM organizations WHERE id = $1`, [ap.org_id]))[0];
    const approvers = (ap.stages ?? []).filter((s: any) => s.status === 'approved').map((s: any) => s.decidedByName).filter(Boolean);
    const entry = {
      version: rule.version, deployedAt: new Date().toISOString(), approvalRef: ap.ref, approvedBy: approvers.join(', ') || null,
      target: 'OT Security Operations rule catalogue', simulated: !!org?.is_demo,
    };
    await db.query(
      `UPDATE detection_rules SET status = 'active', last_deployed_at = now(), deployments = deployments || $2::jsonb, updated_at = now() WHERE id = $1`,
      [rule.id, JSON.stringify([entry])],
    );
    await audit(auth, { action: 'detection_rules.activate', targetType: 'detection_rules', targetId: rule.id, targetLabel: rule.name, changes: { version: rule.version, approval: ap.ref }, source: auth ? 'ui' : 'system' }, db);
    return;
  }
  if (rule.status === 'pending_approval') {
    await db.query(`UPDATE detection_rules SET status = $2, updated_at = now() WHERE id = $1`, [rule.id, outcome === 'rejected' ? 'testing' : 'draft']);
    await audit(auth, { action: `detection_rules.approval_${ap.status === 'withdrawn' ? 'withdrawn' : outcome}`, targetType: 'detection_rules', targetId: rule.id, targetLabel: rule.name, source: auth ? 'ui' : 'system' }, db);
  }
});
