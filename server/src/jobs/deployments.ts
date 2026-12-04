import { createHash } from 'node:crypto';
import { q, tx, type Queryable } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { sleep } from '../lib/util.js';
import { registerJob } from './queue.js';

const hhmm = () => new Date().toISOString().slice(11, 19);

export async function appendTargetLog(db: Queryable, targetId: string, lines: string[]) {
  await db.query(`UPDATE deployment_targets SET log = CASE WHEN log = '' THEN $2 ELSE log || E'\n' || $2 END WHERE id = $1`, [targetId, lines.map((l) => `[${hhmm()}] ${l}`).join('\n')]);
}

/**
 * Once no target is still pending/in progress, settle the deployment status and propagate outcomes to the patch inventory.
 * Asset firmware/patch state is only updated for real (non-simulated) confirmations.
 */
export async function settleDeployment(db: Queryable, deploymentId: string) {
  const d = (await db.query<any>(`SELECT d.*, p.target_version, p.update_type FROM deployments d JOIN patches p ON p.id = d.patch_id WHERE d.id = $1`, [deploymentId]))[0];
  if (!d) return null;
  const targets = await db.query<any>(`SELECT * FROM deployment_targets WHERE deployment_id = $1`, [deploymentId]);
  const open = targets.filter((t) => ['pending', 'prechecks', 'running', 'manual_pending'].includes(t.status));
  if (open.length || !['running', 'queued'].includes(d.status)) return d.status;
  const failed = targets.some((t) => t.status === 'failed');
  const status = failed ? 'failed' : 'completed';
  await db.query(`UPDATE deployments SET status = $2, finished_at = now(), updated_at = now() WHERE id = $1`, [deploymentId, status]);
  for (const t of targets) {
    const ok = t.status === 'succeeded' || t.status === 'manual_confirmed';
    if (!ok && t.status !== 'failed') continue;
    await db.query(`UPDATE patch_assets SET status = $3, installed_version = CASE WHEN $3 = 'installed' THEN coalesce($4, installed_version) ELSE installed_version END
      WHERE patch_id = $1 AND asset_id = $2`, [d.patch_id, t.asset_id, ok ? 'installed' : 'failed', d.target_version]);
    if (ok && !d.simulated) {
      if (d.update_type === 'firmware' && d.target_version) await db.query(`UPDATE assets SET firmware = $2, updated_at = now() WHERE id = $1`, [t.asset_id, d.target_version]);
      else await db.query(`UPDATE assets SET patch_status = 'current', updated_at = now() WHERE id = $1 AND patch_status IN ('behind','critical_missing','unknown')`, [t.asset_id]);
    }
    if (ok) {
      // Remediation is not assumed: linked findings on these assets need a retest before they can be closed.
      await db.query(`UPDATE vulnerabilities v SET retest_status = 'pending', updated_at = now()
        WHERE v.id IN (SELECT pv.vulnerability_id FROM patch_vulnerabilities pv JOIN vulnerability_assets va ON va.vulnerability_id = pv.vulnerability_id
                       WHERE pv.patch_id = $1 AND va.asset_id = $2) AND v.status NOT IN ('remediated','false_positive') AND v.retest_status <> 'passed'`, [d.patch_id, t.asset_id]);
    }
  }
  const remaining = await db.query<any>(`SELECT count(*)::int AS n FROM patch_assets WHERE patch_id = $1 AND status IN ('missing','failed','pending')`, [d.patch_id]);
  await db.query(`UPDATE patches SET lifecycle = CASE WHEN $2 = 0 THEN 'deployed' ELSE 'approved' END, updated_at = now() WHERE id = $1 AND lifecycle IN ('deploying','approved')`, [d.patch_id, remaining[0].n]);
  await audit(null, { action: `deployments.${status}`, targetType: 'deployments', targetId: deploymentId, targetLabel: d.title, source: 'worker', changes: { simulated: d.simulated, failed } }, db);
  const notifyIds = [d.created_by, d.executed_by].filter(Boolean);
  await notify(d.org_id, notifyIds, { kind: 'deployment', title: `${d.ref} ${status}${d.simulated ? ' (simulated)' : ''}`, body: d.title, link: `/patches/deployments/${d.id}`, severity: failed ? 'high' : 'info' }, db);
  return status;
}

/** Deterministic "realistic" failure for demo simulations: roughly one target in four fails on its first attempt. */
function simulatedFailure(assetId: string, attempts: number) {
  if (attempts > 0) return false;
  return parseInt(createHash('sha256').update(assetId).digest('hex').slice(0, 4), 16) % 4 === 0;
}

registerJob('deployment.simulate', async ({ job, progress, isCancelled }) => {
  const { deploymentId } = job.payload as { deploymentId: string };
  const dep = (await q<any>(`SELECT d.*, p.target_version, p.update_type, p.title AS patch_title FROM deployments d JOIN patches p ON p.id = d.patch_id WHERE d.id = $1 AND d.org_id = $2`, [deploymentId, job.org_id]))[0];
  if (!dep) return { skipped: 'Deployment not found' };
  if (!dep.simulated) return { skipped: 'Only demo deployments are simulated' };
  if (!['queued', 'running'].includes(dep.status)) return { skipped: `Deployment is ${dep.status}` };
  await q(`UPDATE deployments SET status = 'running', started_at = coalesce(started_at, now()), updated_at = now() WHERE id = $1`, [deploymentId]);
  const targets = await q<any>(`SELECT t.*, a.name AS asset_name FROM deployment_targets t JOIN assets a ON a.id = t.asset_id
    WHERE t.deployment_id = $1 AND t.status = 'pending' ORDER BY t.position, a.name`, [deploymentId]);
  const isFw = dep.update_type === 'firmware';
  let i = 0;
  for (const t of targets) {
    const cur = (await q<any>(`SELECT status FROM deployments WHERE id = $1`, [deploymentId]))[0];
    if (!cur || cur.status !== 'running' || await isCancelled()) return { stopped: cur?.status ?? 'missing', processed: i };
    await q(`UPDATE deployment_targets SET status = 'prechecks', started_at = now() WHERE id = $1`, [t.id]);
    await appendTargetLog({ query: q }, t.id, [`SIMULATED (demo) — no commands are sent to ${t.asset_name}`, `Pre-checks: ${(dep.plan?.prechecks ?? []).slice(0, 3).join('; ') || 'none defined'}`]);
    await progress((i / targets.length) * 100, `${t.asset_name}: pre-checks`);
    await sleep(1200);
    await q(`UPDATE deployment_targets SET status = 'running' WHERE id = $1`, [t.id]);
    await appendTargetLog({ query: q }, t.id, [`${isFw ? `Transferring ${dep.target_version ?? 'firmware'} image` : `Installing ${dep.patch_title}`} (simulated)`]);
    await sleep(1500);
    const fail = simulatedFailure(t.asset_id, t.attempts);
    await tx(async (db) => {
      if (fail) {
        await db.query(`UPDATE deployment_targets SET status = 'failed', finished_at = now(), attempts = attempts + 1, postcheck = $2 WHERE id = $1`,
          [t.id, 'Simulated failure: post-check did not confirm the target version; device reported previous version.']);
        await appendTargetLog(db, t.id, ['ERROR (simulated): version verification failed after restart — device reports previous version', 'Abort criteria met for this target; remaining targets skipped']);
        const rest = targets.slice(i + 1).map((x) => x.id);
        if (rest.length) {
          await db.query(`UPDATE deployment_targets SET status = 'skipped', finished_at = now() WHERE id = ANY($1::uuid[]) AND status = 'pending'`, [rest]);
          for (const r of rest) await appendTargetLog(db, r, ['Skipped (simulated): a previous target failed and abort criteria were met']);
        }
      } else {
        await db.query(`UPDATE deployment_targets SET status = 'succeeded', finished_at = now(), attempts = attempts + 1, postcheck = $2 WHERE id = $1`,
          [t.id, `Simulated post-check: target reports ${dep.target_version ?? 'expected version'}; communications healthy. Not a real confirmation.`]);
        await appendTargetLog(db, t.id, [`Device reports ${dep.target_version ?? 'expected version'} (simulated)`, 'Post-checks passed (simulated)']);
      }
    });
    i++;
    if (fail) break;
  }
  await progress(100, 'Settling results');
  const status = await tx((db) => settleDeployment(db, deploymentId));
  return { simulated: true, processed: i, status };
});
