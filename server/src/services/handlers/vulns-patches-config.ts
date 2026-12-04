import { audit, notify } from '../../lib/audit.js';
import { nextRef } from '../../lib/util.js';
import { onApprovalResolved } from '../approvals.js';

/**
 * Approval resolvers for vulnerability, patch and configuration workflows.
 * Outcome 'rejected' is also used when a requester withdraws (approval status 'withdrawn').
 */

const lastApprover = (ap: any): string | null => {
  const decided = (ap.stages ?? []).filter((s: any) => s.status === 'approved' && s.decidedBy);
  return decided.length ? decided[decided.length - 1].decidedBy : null;
};

// ---- Active assessment jobs -------------------------------------------------------------------------
onApprovalResolved('assessment_job', async (ap, outcome, db, auth) => {
  if (outcome === 'approved') {
    await db.query(`UPDATE assessment_jobs SET status = 'approved', updated_at = now() WHERE id = $1 AND status = 'awaiting_approval'`, [ap.subject_id]);
  } else {
    // Rejected, withdrawn, expired or invalidated by a material change: back to draft (unless already run or cancelled).
    await db.query(`UPDATE assessment_jobs SET status = 'draft', updated_at = now() WHERE id = $1 AND status IN ('awaiting_approval','approved','scheduled')`, [ap.subject_id]);
  }
  await audit(auth, { action: `assessment_jobs.approval_${ap.status ?? outcome}`, targetType: 'assessment_jobs', targetId: ap.subject_id, targetLabel: ap.title, source: auth ? undefined : 'system' }, db);
});

// ---- Vulnerability exceptions -------------------------------------------------------------------------
onApprovalResolved('vuln_exception', async (ap, outcome, db, auth) => {
  const exc = (await db.query<any>(`SELECT * FROM vuln_exceptions WHERE id = $1`, [ap.subject_id]))[0];
  if (!exc) return;
  if (outcome === 'approved') {
    const freq = exc.review_frequency_days || 90;
    await db.query(`UPDATE vuln_exceptions SET status = 'approved', approver_id = $2, approval_id = $3,
        next_review = LEAST(current_date + $4::int, expires_at), updated_at = now() WHERE id = $1`, [exc.id, lastApprover(ap), ap.id, freq]);
    await db.query(`UPDATE vulnerabilities SET status = 'risk_accepted', updated_at = now() WHERE id = $1 AND status NOT IN ('remediated','false_positive')`, [exc.vulnerability_id]);
  } else if (outcome === 'rejected') {
    if (ap.status === 'withdrawn') {
      // Withdrawn by the requester: stays pending (not submitted) so it can be edited and resubmitted.
      await db.query(`UPDATE vuln_exceptions SET updated_at = now() WHERE id = $1`, [exc.id]);
    } else {
      await db.query(`UPDATE vuln_exceptions SET status = 'rejected', approver_id = $2, updated_at = now() WHERE id = $1 AND status = 'pending'`,
        [exc.id, (ap.stages ?? []).find((s: any) => s.status === 'rejected')?.decidedBy ?? null]);
    }
  } else {
    // expired / invalidated: an approved exception whose terms changed is no longer in force.
    if (exc.status === 'approved') {
      await db.query(`UPDATE vuln_exceptions SET status = 'pending', next_review = NULL, updated_at = now() WHERE id = $1`, [exc.id]);
      await db.query(`UPDATE vulnerabilities SET status = 'triaged', updated_at = now() WHERE id = $1 AND status = 'risk_accepted'`, [exc.vulnerability_id]);
    }
  }
  await audit(auth, { action: `vuln_exceptions.approval_${ap.status ?? outcome}`, targetType: 'vuln_exceptions', targetId: exc.id, targetLabel: ap.title, source: auth ? undefined : 'system' }, db);
});

// ---- Patch deployments ---------------------------------------------------------------------------------
onApprovalResolved('deployment', async (ap, outcome, db, auth) => {
  if (outcome === 'approved') {
    await db.query(`UPDATE deployments SET status = 'approved', approval_id = $2, updated_at = now() WHERE id = $1 AND status = 'pending_approval'`, [ap.subject_id, ap.id]);
    const d = (await db.query<any>(`SELECT patch_id FROM deployments WHERE id = $1`, [ap.subject_id]))[0];
    if (d) await db.query(`UPDATE patches SET approval_status = 'approved', updated_at = now() WHERE id = $1`, [d.patch_id]);
  } else {
    // Rejected / withdrawn / expired / invalidated before execution: back to draft for revision.
    await db.query(`UPDATE deployments SET status = 'draft', updated_at = now() WHERE id = $1 AND status IN ('pending_approval','approved')`, [ap.subject_id]);
  }
  await audit(auth, { action: `deployments.approval_${ap.status ?? outcome}`, targetType: 'deployments', targetId: ap.subject_id, targetLabel: ap.title, source: auth ? undefined : 'system' }, db);
});

// ---- Configuration restore ------------------------------------------------------------------------------
onApprovalResolved('config_restore', async (ap, outcome, db, auth) => {
  const r = (await db.query<any>(`SELECT r.*, ci.name AS config_name, ci.asset_id, ci.restore_procedure, a.site_id, a.name AS asset_name
    FROM config_restore_requests r JOIN config_items ci ON ci.id = r.config_item_id JOIN assets a ON a.id = ci.asset_id WHERE r.id = $1`, [ap.subject_id]))[0];
  if (!r) return;
  if (outcome === 'approved') {
    // The platform never writes configuration to devices in this release: create a guided manual task.
    const ref = await nextRef(r.org_id, 'TSK', db);
    const checklist = [
      'Confirm permit-to-work and operations hand-over for the device',
      `Take a fresh backup of the current configuration of ${r.asset_name}`,
      `Restore version ${r.version} (SHA-256 ${String(r.version_sha256).slice(0, 12)}…) using the vendor engineering tool`,
      'Verify the device returns to its normal operating state',
      'Collect the configuration again and confirm it matches the approved version hash',
    ].map((text, i) => ({ id: `c${i + 1}`, text, done: false }));
    const [t] = await db.query<any>(`INSERT INTO tasks (org_id, ref, title, description, type, priority, status, owner_id, site_id, checklist, links, requires_retest, created_by)
      VALUES ($1,$2,$3,$4,'change','high','todo',$5,$6,$7,$8,false,$5) RETURNING id`,
    [r.org_id, ref, `Manual restore: ${r.config_name} → version ${r.version}`.slice(0, 300),
      `Approved restore request ${r.ref}. Execution is manual — OT Security Operations does not write configuration to devices.\n\nReason: ${r.reason}\n\nRestore procedure reference: ${r.restore_procedure ?? 'Not recorded — use the vendor procedure for this device.'}`,
      r.requested_by, r.site_id, JSON.stringify(checklist),
      JSON.stringify([{ type: 'config_item', id: r.config_item_id, label: r.config_name }, ...(r.change_request_id ? [{ type: 'change_request', id: r.change_request_id, label: 'Change request' }] : [])])]);
    await db.query(`UPDATE config_restore_requests SET status = 'approved_manual', task_id = $2, approval_id = $3, updated_at = now() WHERE id = $1`, [r.id, t.id, ap.id]);
    if (r.change_request_id) await db.query(`UPDATE change_requests SET status = 'approved', updated_at = now() WHERE id = $1 AND status IN ('draft','submitted')`, [r.change_request_id]);
    if (r.requested_by) await notify(r.org_id, [r.requested_by], { kind: 'task', title: `Restore approved — manual task ${ref} created`, link: `/configuration/${r.config_item_id}?tab=restore`, severity: 'info' }, db);
  } else {
    const st = ap.status === 'withdrawn' ? 'withdrawn' : outcome === 'rejected' ? 'rejected' : 'invalidated';
    await db.query(`UPDATE config_restore_requests SET status = $2, updated_at = now() WHERE id = $1 AND status = 'pending_approval'`, [r.id, st]);
    if (r.change_request_id) await db.query(`UPDATE change_requests SET status = $2, updated_at = now() WHERE id = $1 AND status IN ('draft','submitted')`,
      [r.change_request_id, st === 'rejected' ? 'rejected' : 'cancelled']);
  }
  await audit(auth, { action: `config_restore.approval_${ap.status ?? outcome}`, targetType: 'config_items', targetId: r.config_item_id, targetLabel: ap.title, source: auth ? undefined : 'system' }, db);
});
