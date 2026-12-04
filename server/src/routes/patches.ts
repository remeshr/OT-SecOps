import type { FastifyPluginAsync } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { requirePerm, siteClause, assertSiteAccess, type AuthCtx } from '../auth/context.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { payloadHash } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';
import { cancelJob, enqueue } from '../jobs/queue.js';
import { appendTargetLog, settleDeployment } from '../jobs/deployments.js';
import { getResource, getResourceRow } from '../resources/engine.js';
import { assertApproved, invalidateApprovalsFor, requestApproval } from '../services/approvals.js';

/* ------------------------------------------------------------------------------------------------
 * Patch & update management workflow routes
 *   /patches/*               summary
 *   /patch-tests/:id/sign-off
 *   /deployments/*           create/edit draft plan, submit for approval, execute, guided manual confirmation,
 *                            pause/resume/cancel/retry, plan check
 *   /maintenance-windows/*   calendar with conflicts
 * ---------------------------------------------------------------------------------------------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = () => z.string().regex(UUID, 'Invalid reference');
const db0: Queryable = { query: q };
const row = (name: string, auth: AuthCtx, id: string, db: Queryable = db0) => getResourceRow(getResource(name), auth, id, db);
const ELIGIBLE_PATCH_ASSET = ['missing', 'failed', 'pending'];
const COMPATIBLE = ['compatible', 'compatible_with_conditions'];

const planSchema = z.object({
  prechecks: z.array(z.string().trim().min(1).max(500)).max(40).default([]),
  steps: z.array(z.string().trim().min(1).max(500)).max(60).default([]),
  successCriteria: z.array(z.string().trim().min(1).max(500)).max(40).default([]),
  abortCriteria: z.array(z.string().trim().min(1).max(500)).max(40).default([]),
  backupConfirmed: z.boolean().default(false),
  expectedDowntimeMinutes: z.number().int().min(0).max(100_000).nullable().default(null),
  dependencies: z.string().max(5000).default(''),
});
type Plan = z.infer<typeof planSchema> & { package?: { targetVersion: string | null; checksum: string | null; source: string | null; integrity: string } };

const depBody = z.object({
  patch_id: uuid(),
  title: z.string().trim().min(3).max(300).optional(),
  window_id: uuid(),
  method: z.enum(['automated', 'manual', 'vendor_assisted']),
  target_asset_ids: z.array(uuid()).min(1, 'Choose at least one target asset').max(500),
  rollback_plan_id: uuid().nullable().optional(),
  change_request_id: uuid().nullable().optional(),
  plan: planSchema,
});

async function siteTree(db: Queryable, siteId: string) {
  return (await db.query<{ id: string }>(`WITH RECURSIVE s AS (SELECT id FROM sites WHERE id = $1 UNION ALL SELECT x.id FROM sites x JOIN s ON x.parent_id = s.id) SELECT id FROM s`, [siteId])).map((r) => r.id);
}

async function checkWindow(auth: AuthCtx, windowId: string, db: Queryable, opts: { requireFuture: boolean }) {
  const w = (await db.query<any>(`SELECT w.*, s.timezone AS site_timezone, s.name AS site_name FROM maintenance_windows w JOIN sites s ON s.id = w.site_id WHERE w.id = $1 AND w.org_id = $2`, [windowId, auth.orgId]))[0];
  if (!w) throw badRequest('Maintenance window not found');
  assertSiteAccess(auth, w.site_id);
  const problems: string[] = [];
  if (w.kind !== 'maintenance') problems.push(`"${w.title}" is a ${w.kind} period — deployments are only permitted in maintenance windows.`);
  if (w.status === 'cancelled') problems.push(`Window "${w.title}" is cancelled.`);
  if (opts.requireFuture && new Date(w.starts_at) <= new Date()) problems.push(`Window "${w.title}" has already started or passed; choose a future window.`);
  if (!opts.requireFuture && new Date(w.ends_at) <= new Date()) problems.push(`Window "${w.title}" has ended.`);
  const blackouts = await db.query<any>(`SELECT ref, title FROM maintenance_windows WHERE org_id = $1 AND site_id = $2 AND id <> $3 AND kind = 'blackout' AND status <> 'cancelled'
    AND tstzrange(starts_at, ends_at) && tstzrange($4::timestamptz, $5::timestamptz)`, [auth.orgId, w.site_id, w.id, w.starts_at, w.ends_at]);
  if (blackouts.length) problems.push(`The window overlaps blackout ${blackouts.map((b) => `${b.ref} "${b.title}"`).join(', ')}.`);
  return { window: w, problems };
}

async function loadTargets(db: Queryable, deploymentId: string) {
  return db.query<any>(`SELECT t.*, a.ref AS asset_ref, a.name AS asset_name, a.criticality, a.safety_relevant, a.firmware, a.os, a.site_id AS asset_site_id,
      z.name AS zone_name, u.name AS confirmed_by_name,
      (SELECT count(*) FROM asset_relationships r WHERE r.target_asset_id = t.asset_id AND r.kind IN ('depends_on','supervises','controls'))::int AS dependent_count
    FROM deployment_targets t JOIN assets a ON a.id = t.asset_id LEFT JOIN zones z ON z.id = a.zone_id LEFT JOIN users u ON u.id = t.confirmed_by
    WHERE t.deployment_id = $1 ORDER BY t.position, a.name`, [deploymentId]);
}

/** The exact payload bound by a deployment approval (same shape as when it was requested). */
async function deploymentPayload(db: Queryable, dep: any) {
  const targets = await db.query<any>(`SELECT asset_id FROM deployment_targets WHERE deployment_id = $1 ORDER BY position`, [dep.id]);
  let ids = targets.map((t) => t.asset_id);
  // Target order is not material: adopt the approved order when the set of targets is identical.
  const ap = (await db.query<any>(`SELECT payload FROM approvals WHERE org_id = $1 AND subject_type = 'deployment' AND subject_id = $2 ORDER BY created_at DESC LIMIT 1`, [dep.org_id, dep.id]))[0];
  const approvedIds: string[] | undefined = ap?.payload?.targetAssetIds;
  if (approvedIds && approvedIds.length === ids.length && approvedIds.every((x) => ids.includes(x))) ids = approvedIds;
  return { patchId: dep.patch_id, targetAssetIds: ids, windowId: dep.window_id, method: dep.method, plan: dep.plan };
}

/** Validation used by submit and shown on the review step / detail page. */
async function planProblems(auth: AuthCtx, dep: any, db: Queryable, forSubmit: boolean) {
  const problems: string[] = [];
  const warnings: string[] = [];
  const patch = (await db.query<any>(`SELECT * FROM patches WHERE id = $1 AND org_id = $2`, [dep.patch_id, auth.orgId]))[0];
  if (!patch) { problems.push('Update not found'); return { problems, warnings }; }
  if (!COMPATIBLE.includes(patch.compatibility_status)) problems.push(`Compatibility is "${patch.compatibility_status.replace(/_/g, ' ')}" — a signed-off compatibility test (compatible or compatible with conditions) is required.`);
  if (patch.integrity_status !== 'verified') problems.push(`Package integrity is ${patch.integrity_status} — verify the vendor checksum before deployment.`);
  const plan: Plan = dep.plan ?? {};
  if (plan.package && (plan.package.checksum !== patch.checksum || plan.package.targetVersion !== patch.target_version)) {
    problems.push('The update package (version or checksum) changed after this plan was prepared. Edit and resubmit the plan.');
  }
  if (!plan.backupConfirmed) problems.push('Backup of the current configuration/program has not been confirmed.');
  if (!plan.steps?.length) problems.push('Execution steps are missing.');
  if (!plan.successCriteria?.length) problems.push('Success criteria are missing.');
  if (!plan.abortCriteria?.length) problems.push('Abort criteria are missing.');
  if (!plan.prechecks?.length) warnings.push('No pre-checks defined.');
  let rollback: any = null;
  if (dep.rollback_plan_id) rollback = (await db.query<any>(`SELECT * FROM rollback_plans WHERE id = $1 AND org_id = $2`, [dep.rollback_plan_id, auth.orgId]))[0];
  if (!rollback) problems.push('No rollback plan is linked to this deployment.');
  else {
    if (!rollback.steps?.trim()) problems.push(`Rollback plan ${rollback.ref} has no recovery steps.`);
    if (rollback.rollback_supported === 'no') warnings.push(`Rollback plan ${rollback.ref} states rollback is NOT supported — recovery relies on restore/replacement.`);
    if (rollback.rollback_supported === 'unknown') warnings.push(`Rollback support for ${rollback.ref} is unknown — confirm with the vendor.`);
    if (patch.update_type === 'firmware' && rollback.rollback_supported !== 'no') warnings.push('Firmware downgrade is not assumed to be possible; confirm the vendor supports it on these targets.');
  }
  if (dep.window_id) {
    const w = await checkWindow(auth, dep.window_id, db, { requireFuture: false });
    problems.push(...w.problems);
    if (forSubmit && new Date(w.window.ends_at) <= new Date()) problems.push('The maintenance window has ended.');
  } else problems.push('No maintenance window selected.');
  const targets = await loadTargets(db, dep.id);
  if (!targets.length) problems.push('No target assets.');
  const notEligible = await db.query<any>(`SELECT a.name FROM deployment_targets t JOIN assets a ON a.id = t.asset_id
    LEFT JOIN patch_assets pa ON pa.asset_id = t.asset_id AND pa.patch_id = $2
    WHERE t.deployment_id = $1 AND (pa.asset_id IS NULL OR (pa.status NOT IN ('missing','failed','pending') AND t.status = 'pending'))`, [dep.id, dep.patch_id]);
  if (notEligible.length) problems.push(`Not affected by this update (or already installed): ${notEligible.map((r) => r.name).join(', ')}.`);
  const safety = targets.filter((t) => t.safety_relevant);
  if (safety.length) warnings.push(`Safety-relevant targets: ${safety.map((t) => t.asset_name).join(', ')} — operations & safety sign-off is mandatory.`);
  if (dep.method === 'automated' && !auth.isDemo) problems.push('Automated deployment requires a validated integration for these assets; none is connected. Use the manual or vendor-assisted method (guided checklist).');
  return { problems, warnings, patch, rollback };
}

async function saveTargets(db: Queryable, auth: AuthCtx, depId: string, assetIds: string[]) {
  await db.query(`DELETE FROM deployment_targets WHERE deployment_id = $1 AND NOT (asset_id = ANY($2::uuid[]))`, [depId, assetIds]);
  for (let i = 0; i < assetIds.length; i++) {
    await db.query(`INSERT INTO deployment_targets (org_id, deployment_id, asset_id, position) VALUES ($1,$2,$3,$4)
      ON CONFLICT (deployment_id, asset_id) DO UPDATE SET position = EXCLUDED.position`, [auth.orgId, depId, assetIds[i], i]);
  }
}

async function validateDraft(auth: AuthCtx, b: z.infer<typeof depBody>, db: Queryable) {
  const patch = (await db.query<any>(`SELECT * FROM patches WHERE id = $1 AND org_id = $2`, [b.patch_id, auth.orgId]))[0];
  if (!patch) throw badRequest('Update not found');
  const { window, problems } = await checkWindow(auth, b.window_id, db, { requireFuture: true });
  if (problems.length) throw badRequest(problems.join(' '), { problems });
  const tree = await siteTree(db, window.site_id);
  const eligible = await db.query<any>(`SELECT a.id, a.site_id, a.name, a.plant_id, a.area_id FROM patch_assets pa JOIN assets a ON a.id = pa.asset_id
    WHERE pa.patch_id = $1 AND pa.status = ANY($2::text[]) AND a.id = ANY($3::uuid[])`, [b.patch_id, ELIGIBLE_PATCH_ASSET, b.target_asset_ids]);
  if (eligible.length !== new Set(b.target_asset_ids).size) throw badRequest('Only assets affected by this update (not yet installed) can be targeted');
  const outside = eligible.filter((x) => !tree.includes(x.site_id));
  if (outside.length) throw badRequest(`Targets must be at the window's site (${window.site_name}): ${outside.map((x) => x.name).join(', ')}`);
  for (const x of eligible) assertSiteAccess(auth, x.site_id);
  if (b.rollback_plan_id) {
    const rb = await db.query<any>(`SELECT patch_id FROM rollback_plans WHERE id = $1 AND org_id = $2`, [b.rollback_plan_id, auth.orgId]);
    if (!rb.length) throw badRequest('Rollback plan not found');
    if (rb[0].patch_id && rb[0].patch_id !== b.patch_id) throw badRequest('The rollback plan belongs to a different update');
  }
  if (b.change_request_id && !(await db.query(`SELECT 1 FROM change_requests WHERE id = $1 AND org_id = $2`, [b.change_request_id, auth.orgId])).length) throw badRequest('Change request not found');
  const plan: Plan = { ...b.plan, package: { targetVersion: patch.target_version, checksum: patch.checksum, source: patch.package_source, integrity: patch.integrity_status } };
  return { patch, window, plan };
}

const routes: FastifyPluginAsync = async (app) => {
  // ---- summary --------------------------------------------------------------------------------------
  app.get('/patches/summary', async (req) => {
    const a = requirePerm(req, 'patches:read');
    const params: unknown[] = [a.orgId];
    const sc = siteClause(a, 'p.site_id', params);
    const types = await q<any>(`SELECT p.update_type, count(*)::int AS total,
        count(*) FILTER (WHERE p.affected_asset_count > 0)::int AS outstanding,
        count(*) FILTER (WHERE p.compatibility_status IN ('compatible','compatible_with_conditions') AND p.test_status = 'passed')::int AS validated
      FROM v_patches p WHERE p.org_id = $1 AND ${sc} AND p.lifecycle NOT IN ('superseded','rejected') GROUP BY p.update_type`, params);
    const params2: unknown[] = [a.orgId];
    const sc2 = siteClause(a, 'd.site_id', params2);
    const deps = await one<any>(`SELECT count(*) FILTER (WHERE d.status = 'pending_approval')::int AS awaiting_approval,
        count(*) FILTER (WHERE d.status IN ('queued','running','paused'))::int AS in_progress,
        count(*) FILTER (WHERE d.status = 'failed')::int AS failed,
        count(*) FILTER (WHERE d.status = 'approved')::int AS ready
      FROM v_deployments d WHERE d.org_id = $1 AND ${sc2}`, params2);
    const params3: unknown[] = [a.orgId];
    const sc3 = siteClause(a, 'p.site_id', params3);
    const totals = await one<any>(`SELECT
        count(*) FILTER (WHERE p.affected_asset_count > 0 AND p.lifecycle NOT IN ('superseded','rejected'))::int AS outstanding,
        count(*) FILTER (WHERE p.affected_asset_count > 0 AND p.lifecycle NOT IN ('superseded','rejected') AND NOT (p.compatibility_status IN ('compatible','compatible_with_conditions') AND p.test_status = 'passed'))::int AS not_validated,
        coalesce(sum(p.affected_asset_count) FILTER (WHERE p.lifecycle NOT IN ('superseded','rejected')), 0)::int AS missing_installs,
        count(*) FILTER (WHERE p.severity = 'critical' AND p.affected_asset_count > 0)::int AS critical_outstanding
      FROM v_patches p WHERE p.org_id = $1 AND ${sc3}`, params3);
    return { types, deployments: deps, ...totals };
  });

  // ---- compatibility test sign-off -------------------------------------------------------------------------
  app.post('/patch-tests/:id/sign-off', async (req) => {
    const a = requirePerm(req, 'patches:approve');
    const { id } = req.params as { id: string };
    const b = z.object({ decision: z.enum(['accept', 'reject']), comment: z.string().trim().max(5000).optional() }).parse(req.body ?? {});
    return tx(async (db) => {
      const t = await row('patch_tests', a, id, db);
      if (t.signed_off_at) throw conflict(`Already signed off by ${t.signed_off_by_name ?? 'another user'}`);
      if (!['passed', 'passed_with_issues', 'failed'].includes(t.outcome)) throw conflict('Only completed tests (passed, passed with issues or failed) can be signed off');
      if (t.tested_by === a.userId) throw forbidden('Separation of duties: the tester cannot sign off their own test');
      if (b.decision === 'reject' && !b.comment) throw badRequest('Give a reason for rejecting operational acceptance');
      if (!t.findings?.trim() && b.decision === 'accept') throw badRequest('The test has no recorded findings/evidence; record evidence before sign-off');
      await db.query(`UPDATE patch_tests SET signed_off_by = $2, signed_off_at = now(), operational_acceptance = $3, updated_at = now() WHERE id = $1`,
        [id, a.userId, b.decision === 'accept' ? 'accepted' : 'rejected']);
      const accepted = b.decision === 'accept' && t.outcome !== 'failed';
      const compat = !accepted ? 'incompatible' : t.outcome === 'passed_with_issues' ? 'compatible_with_conditions' : 'compatible';
      await db.query(`UPDATE patches SET test_status = $2, compatibility_status = $3, lifecycle = CASE WHEN lifecycle IN ('available','under_review','testing') THEN $4 ELSE lifecycle END, updated_at = now()
        WHERE id = $1`, [t.patch_id, accepted ? 'passed' : 'failed', compat, accepted ? 'under_review' : 'testing']);
      if (b.comment) await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'patch_tests',$2,$3,$4)`, [a.orgId, id, a.userId, `Sign-off (${b.decision}): ${b.comment}`]);
      await audit(a, { action: 'patch_tests.sign_off', targetType: 'patch_tests', targetId: id, targetLabel: t.patch_title, changes: { decision: b.decision, compatibility: compat } }, db);
      return row('patch_tests', a, id, db);
    });
  });

  // ---- deployments ---------------------------------------------------------------------------------------
  app.get('/deployments/eligible-targets', async (req) => {
    const a = requirePerm(req, 'patches:read');
    const { patch_id } = z.object({ patch_id: uuid() }).parse(req.query);
    const params: unknown[] = [a.orgId, patch_id];
    const sc = siteClause(a, 'a.site_id', params);
    return q(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.firmware, a.os, a.site_id, a.site_name, a.zone_name, a.category_name, pa.status AS patch_status, pa.installed_version,
        (SELECT count(*) FROM asset_relationships r WHERE r.target_asset_id = a.id AND r.kind IN ('depends_on','supervises','controls'))::int AS dependent_count,
        (SELECT string_agg(s.name, ', ') FROM asset_relationships r JOIN assets s ON s.id = r.source_asset_id WHERE r.target_asset_id = a.id AND r.kind IN ('depends_on','supervises','controls')) AS dependents
      FROM patch_assets pa JOIN v_assets a ON a.id = pa.asset_id JOIN patches p ON p.id = pa.patch_id
      WHERE p.org_id = $1 AND pa.patch_id = $2 AND pa.status IN ('missing','failed','pending') AND ${sc} ORDER BY a.site_name, a.name`, params);
  });

  app.post('/deployments', async (req) => {
    const a = requirePerm(req, 'patches:write');
    const b = depBody.parse(req.body);
    return tx(async (db) => {
      const { patch, window, plan } = await validateDraft(a, b, db);
      const ref = await nextRef(a.orgId, 'DEP', db);
      const [d] = await db.query<any>(`INSERT INTO deployments (org_id, ref, title, patch_id, change_request_id, window_id, rollback_plan_id, site_id, method, plan, status, idempotency_key, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11,$12) RETURNING id`,
      [a.orgId, ref, b.title ?? `${patch.title} — ${window.site_name}`.slice(0, 300), b.patch_id, b.change_request_id ?? null, b.window_id, b.rollback_plan_id ?? null,
        window.site_id, b.method, JSON.stringify(plan), `dep-${ref.toLowerCase()}-${randomBytes(6).toString('hex')}`, a.userId]);
      await saveTargets(db, a, d.id, b.target_asset_ids);
      await audit(a, { action: 'deployments.create', targetType: 'deployments', targetId: d.id, targetLabel: ref, changes: { patch: patch.ref, targets: b.target_asset_ids.length, method: b.method } }, db);
      return row('deployments', a, d.id, db);
    });
  });

  app.patch('/deployments/:id', async (req) => {
    const a = requirePerm(req, 'patches:write');
    const { id } = req.params as { id: string };
    const b = depBody.parse(req.body);
    return tx(async (db) => {
      const dep = await row('deployments', a, id, db);
      if (!['draft', 'pending_approval', 'approved'].includes(dep.status)) throw conflict(`A ${dep.status.replace('_', ' ')} deployment cannot be edited`);
      if (b.patch_id !== dep.patch_id) throw badRequest('The update of an existing deployment cannot be changed; create a new deployment');
      const before = await deploymentPayload(db, { ...dep, org_id: a.orgId });
      const { window, plan } = await validateDraft(a, b, db);
      await db.query(`UPDATE deployments SET title = coalesce($2, title), window_id = $3, rollback_plan_id = $4, change_request_id = $5, site_id = $6, method = $7, plan = $8, updated_at = now() WHERE id = $1`,
        [id, b.title ?? null, b.window_id, b.rollback_plan_id ?? null, b.change_request_id ?? null, window.site_id, b.method, JSON.stringify(plan)]);
      await saveTargets(db, a, id, b.target_asset_ids);
      const fresh = await row('deployments', a, id, db);
      const after = await deploymentPayload(db, { ...fresh, org_id: a.orgId });
      const material = payloadHash(before) !== payloadHash(after) || dep.rollback_plan_id !== (b.rollback_plan_id ?? null);
      if (material && dep.status !== 'draft') {
        await invalidateApprovalsFor(a, 'deployment', id, 'Deployment plan or targets edited after submission', db);
        await db.query(`UPDATE deployments SET status = 'draft' WHERE id = $1`, [id]);
      }
      await audit(a, { action: 'deployments.update', targetType: 'deployments', targetId: id, targetLabel: dep.ref, changes: { material, approvalInvalidated: material && dep.status !== 'draft' } }, db);
      return row('deployments', a, id, db);
    });
  });

  app.get('/deployments/:id/plan-check', async (req) => {
    const a = requirePerm(req, 'patches:read');
    const { id } = req.params as { id: string };
    const dep = await row('deployments', a, id);
    const res = await planProblems(a, dep, db0, false);
    const ap = await one<any>(`SELECT id, status, payload_hash FROM approvals WHERE org_id = $1 AND subject_type = 'deployment' AND subject_id = $2 ORDER BY created_at DESC LIMIT 1`, [a.orgId, id]);
    const current = await deploymentPayload(db0, { ...dep, org_id: a.orgId });
    const now = new Date();
    const w = dep.window_id ? await one<any>(`SELECT starts_at, ends_at FROM maintenance_windows WHERE id = $1`, [dep.window_id]) : null;
    return {
      problems: res.problems, warnings: res.warnings,
      approval: ap ? { id: ap.id, status: ap.status, bound: ap.payload_hash === payloadHash(current), fingerprint: ap.payload_hash.slice(0, 12) } : null,
      currentFingerprint: payloadHash(current).slice(0, 12),
      window: w ? { open: new Date(w.starts_at) <= now && now < new Date(w.ends_at), startsAt: w.starts_at, endsAt: w.ends_at } : null,
      canSimulateNow: a.isDemo,
      automatedSupported: a.isDemo ? 'simulated' : 'unavailable',
    };
  });

  app.post('/deployments/:id/submit', async (req) => {
    const a = requirePerm(req, 'patches:write');
    const { id } = req.params as { id: string };
    return tx(async (db) => {
      const dep = await row('deployments', a, id, db);
      if (dep.status !== 'draft') throw conflict(`Only draft deployments can be submitted (this one is ${dep.status.replace('_', ' ')})`);
      const res = await planProblems(a, dep, db, true);
      if (res.problems.length) throw badRequest(`This deployment cannot be submitted: ${res.problems.join(' ')}`, { problems: res.problems });
      const payload = await deploymentPayload(db, { ...dep, org_id: a.orgId });
      const targets = await loadTargets(db, id);
      const ap = await requestApproval(a, {
        subjectType: 'deployment', subjectId: id, subjectRef: dep.ref, title: `${dep.ref}: ${dep.title}`.slice(0, 300),
        summary: `${targets.length} target(s) · ${dep.method.replace('_', ' ')} · ${dep.window_title ?? 'no window'} · ${res.patch.title} ${res.patch.target_version ?? ''} (SHA-256 ${String(res.patch.checksum ?? 'n/a').slice(0, 12)}…)`.slice(0, 2000),
        siteId: dep.site_id, payload,
      }, db);
      await db.query(`UPDATE deployments SET status = 'pending_approval', approval_id = $2, updated_at = now() WHERE id = $1`, [id, ap.id]);
      await db.query(`UPDATE patches SET approval_status = 'pending', updated_at = now() WHERE id = $1 AND approval_status <> 'approved'`, [dep.patch_id]);
      await audit(a, { action: 'deployments.submit', targetType: 'deployments', targetId: id, targetLabel: dep.ref, changes: { approval: ap.ref, warnings: res.warnings } }, db);
      return row('deployments', a, id, db);
    });
  });

  app.post('/deployments/:id/execute', async (req) => {
    const a = requirePerm(req, 'patches:execute');
    const { id } = req.params as { id: string };
    const b = z.object({ simulateNow: z.boolean().default(false) }).parse(req.body ?? {});
    const result = await tx(async (db) => {
      const dep = (await db.query<any>(`SELECT * FROM deployments WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, a.orgId]))[0];
      if (!dep) throw notFound();
      await row('deployments', a, id, db);
      assertSiteAccess(a, dep.site_id);
      // Idempotency: a deployment runs at most once; retries go through /retry.
      if (['queued', 'running', 'paused', 'completed', 'failed', 'rolled_back'].includes(dep.status)) throw conflict(`This deployment is already ${dep.status}. Duplicate executions are refused.`);
      if (dep.status !== 'approved') throw forbidden('This deployment requires an approved change plan before it can run');
      await assertApproved(a.orgId, 'deployment', id, await deploymentPayload(db, dep), db);
      const check = await planProblems(a, dep, db, false);
      const hard = check.problems.filter((p) => !/has ended|already started/.test(p));
      if (hard.length) throw conflict(`Pre-execution checks failed: ${hard.join(' ')}`);
      const w = (await db.query<any>(`SELECT * FROM maintenance_windows WHERE id = $1`, [dep.window_id]))[0];
      const now = new Date();
      const inWindow = w && new Date(w.starts_at) <= now && now < new Date(w.ends_at);
      if (!inWindow) {
        if (!(a.isDemo && b.simulateNow)) {
          throw conflict(w && new Date(w.starts_at) > now
            ? `Execution is only permitted inside the approved maintenance window (starts ${new Date(w.starts_at).toISOString().slice(0, 16).replace('T', ' ')} UTC).`
            : 'The approved maintenance window has ended. Edit the deployment to choose a new window and resubmit for approval.');
        }
      }
      if (dep.method === 'automated' && !a.isDemo) {
        throw badRequest('Automated deployment is only available through validated integrations for supported assets, and none is connected. Change the method to manual or vendor-assisted (requires re-approval).');
      }
      const simulated = a.isDemo;
      const bypass = !inWindow ? ' — demo “simulate now” outside the approved window' : '';
      if (dep.method === 'automated') {
        await db.query(`UPDATE deployments SET status = 'queued', simulated = true, executed_by = $2, updated_at = now() WHERE id = $1 AND status = 'approved'`, [id, a.userId]);
        await db.query(`UPDATE deployment_targets SET status = 'pending' WHERE deployment_id = $1 AND status NOT IN ('succeeded','manual_confirmed')`, [id]);
      } else {
        await db.query(`UPDATE deployments SET status = 'running', simulated = $3, executed_by = $2, started_at = now(), updated_at = now() WHERE id = $1 AND status = 'approved'`, [id, a.userId, simulated]);
        await db.query(`UPDATE deployment_targets SET status = 'manual_pending' WHERE deployment_id = $1 AND status = 'pending'`, [id]);
        const ts = await db.query<any>(`SELECT id FROM deployment_targets WHERE deployment_id = $1`, [id]);
        for (const t of ts) await appendTargetLog(db, t.id, [`Guided ${dep.method.replace('_', '-')} execution started by ${a.name}${simulated ? ' (demo — confirmations are simulated records)' : ''}${bypass}`]);
      }
      await db.query(`UPDATE patches SET lifecycle = 'deploying', updated_at = now() WHERE id = $1 AND lifecycle IN ('approved','under_review','available','testing')`, [dep.patch_id]);
      await audit(a, { action: 'deployments.execute', targetType: 'deployments', targetId: id, targetLabel: dep.ref, changes: { method: dep.method, simulated, outsideWindow: !inWindow } }, db);
      return { dep, simulated };
    });
    if (result.dep.method === 'automated') {
      const job = await enqueue({ orgId: a.orgId, userId: a.userId, type: 'deployment.simulate', title: `Simulated deployment ${result.dep.ref}`, payload: { deploymentId: id } });
      await q(`UPDATE deployments SET job_id = $2 WHERE id = $1`, [id, job.id]);
    }
    return row('deployments', a, id);
  });

  app.post('/deployments/:id/targets/:targetId/confirm', async (req) => {
    const a = requirePerm(req, 'patches:execute');
    const { id, targetId } = req.params as { id: string; targetId: string };
    const b = z.object({
      outcome: z.enum(['succeeded', 'failed']),
      stepsConfirmed: z.array(z.string()).max(60),
      postcheck: z.string().trim().min(5, 'Record the post-check result').max(5000),
      notes: z.string().max(5000).optional(),
    }).parse(req.body);
    return tx(async (db) => {
      const dep = await row('deployments', a, id, db);
      if (dep.status !== 'running') throw conflict(dep.status === 'paused' ? 'The deployment is paused; resume it before confirming targets.' : `The deployment is ${dep.status}.`);
      if (dep.method === 'automated') throw badRequest('Automated deployments report target results themselves');
      const t = (await db.query<any>(`SELECT t.*, a.name AS asset_name FROM deployment_targets t JOIN assets a ON a.id = t.asset_id WHERE t.id = $1 AND t.deployment_id = $2 FOR UPDATE`, [targetId, id]))[0];
      if (!t) throw notFound('Target not found');
      if (!['manual_pending', 'running', 'prechecks'].includes(t.status)) throw conflict(`This target is already ${t.status.replace('_', ' ')}`);
      const steps: string[] = dep.plan?.steps ?? [];
      if (b.outcome === 'succeeded') {
        const missing = steps.filter((s) => !b.stepsConfirmed.includes(s));
        if (missing.length) throw badRequest(`Confirm every execution step before recording success (${missing.length} unconfirmed).`);
      }
      const status = b.outcome === 'succeeded' ? 'manual_confirmed' : 'failed';
      await db.query(`UPDATE deployment_targets SET status = $2, steps_confirmed = $3, postcheck = $4, confirmed_by = $5, started_at = coalesce(started_at, now()), finished_at = now(), attempts = attempts + 1 WHERE id = $1`,
        [targetId, status, JSON.stringify(b.stepsConfirmed.filter((s) => steps.includes(s))), b.postcheck, a.userId]);
      await appendTargetLog(db, targetId, [
        ...b.stepsConfirmed.filter((s) => steps.includes(s)).map((s) => `Step confirmed by ${a.name}: ${s}`),
        `${b.outcome === 'succeeded' ? 'Completed' : 'FAILED'} — post-check: ${b.postcheck}${dep.simulated ? ' (demo record)' : ''}`,
        ...(b.notes ? [`Note: ${b.notes}`] : []),
      ]);
      await audit(a, { action: 'deployments.confirm_target', targetType: 'deployments', targetId: id, targetLabel: `${dep.ref} · ${t.asset_name}`, changes: { outcome: b.outcome } }, db);
      const settled = await settleDeployment(db, id);
      return { target: (await loadTargets(db, id)).find((x) => x.id === targetId), deploymentStatus: settled };
    });
  });

  const transition = (name: 'pause' | 'resume' | 'cancel') => async (req: any) => {
    const a = requirePerm(req, 'patches:execute');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().max(2000).optional() }).parse(req.body ?? {});
    let enqueueJob = false;
    let cancelJobId: string | null = null;
    const res = await tx(async (db) => {
      const dep = await row('deployments', a, id, db);
      if (name === 'pause') {
        if (!['queued', 'running'].includes(dep.status)) throw conflict(`Only queued or running deployments can be paused (this one is ${dep.status})`);
        await db.query(`UPDATE deployments SET status = 'paused', updated_at = now() WHERE id = $1`, [id]);
      } else if (name === 'resume') {
        if (dep.status !== 'paused') throw conflict('Only paused deployments can be resumed');
        const w = (await db.query<any>(`SELECT * FROM maintenance_windows WHERE id = $1`, [dep.window_id]))[0];
        const now = new Date();
        const inWindow = w && new Date(w.starts_at) <= now && now < new Date(w.ends_at);
        if (!inWindow && !dep.simulated) throw conflict('The maintenance window is not open; the deployment cannot resume outside it.');
        await assertApproved(a.orgId, 'deployment', id, await deploymentPayload(db, { ...dep, org_id: a.orgId }), db);
        await db.query(`UPDATE deployments SET status = $2, updated_at = now() WHERE id = $1`, [id, dep.method === 'automated' ? 'queued' : 'running']);
        enqueueJob = dep.method === 'automated';
      } else {
        if (!['approved', 'queued', 'running', 'paused', 'draft', 'pending_approval'].includes(dep.status)) throw conflict(`A ${dep.status} deployment cannot be cancelled`);
        if (!b.reason) throw badRequest('Give a reason for cancelling');
        await db.query(`UPDATE deployments SET status = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1`, [id]);
        cancelJobId = dep.job_id ?? null;
        await db.query(`UPDATE deployment_targets SET status = 'cancelled', finished_at = now() WHERE deployment_id = $1 AND status IN ('pending','prechecks','manual_pending','running')`, [id]);
        const pending = await db.query<any>(`SELECT id, current_stage, payload_hash FROM approvals WHERE org_id = $1 AND subject_type = 'deployment' AND subject_id = $2 AND status = 'pending'`, [a.orgId, id]);
        for (const ap of pending) {
          await db.query(`UPDATE approvals SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [ap.id]);
          await db.query(`INSERT INTO approval_events (org_id, approval_id, stage, action, actor_id, comment, payload_hash) VALUES ($1,$2,$3,'withdrawn',$4,$5,$6)`,
            [a.orgId, ap.id, ap.current_stage, a.userId, `Deployment cancelled: ${b.reason}`, ap.payload_hash]);
        }
      }
      const ts = await db.query<any>(`SELECT id FROM deployment_targets WHERE deployment_id = $1 AND status NOT IN ('succeeded','manual_confirmed','failed','skipped')`, [id]);
      for (const t of ts) await appendTargetLog(db, t.id, [`Deployment ${name === 'pause' ? 'paused' : name === 'resume' ? 'resumed' : 'cancelled'} by ${a.name}${b.reason ? `: ${b.reason}` : ''}`]);
      await audit(a, { action: `deployments.${name}`, targetType: 'deployments', targetId: id, targetLabel: dep.ref, changes: { reason: b.reason } }, db);
      return dep;
    });
    if (cancelJobId) await cancelJob(a.orgId, cancelJobId).catch(() => null); // outside the transaction (single-connection PGlite)
    if (enqueueJob) {
      const job = await enqueue({ orgId: a.orgId, userId: a.userId, type: 'deployment.simulate', title: `Simulated deployment ${res.ref} (resumed)`, payload: { deploymentId: id } });
      await q(`UPDATE deployments SET job_id = $2 WHERE id = $1`, [id, job.id]);
    }
    return row('deployments', a, id);
  };
  app.post('/deployments/:id/pause', transition('pause'));
  app.post('/deployments/:id/resume', transition('resume'));
  app.post('/deployments/:id/cancel', transition('cancel'));

  app.post('/deployments/:id/retry', async (req) => {
    const a = requirePerm(req, 'patches:execute');
    const { id } = req.params as { id: string };
    const b = z.object({ simulateNow: z.boolean().default(false) }).parse(req.body ?? {});
    const dep = await tx(async (db) => {
      const d = (await db.query<any>(`SELECT * FROM deployments WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, a.orgId]))[0];
      if (!d) throw notFound();
      await row('deployments', a, id, db);
      if (d.status !== 'failed') throw conflict('Only failed deployments can retry their failed targets');
      await assertApproved(a.orgId, 'deployment', id, await deploymentPayload(db, d), db);
      const w = (await db.query<any>(`SELECT * FROM maintenance_windows WHERE id = $1`, [d.window_id]))[0];
      const now = new Date();
      const inWindow = w && new Date(w.starts_at) <= now && now < new Date(w.ends_at);
      if (!inWindow && !(a.isDemo && b.simulateNow)) throw conflict('Retries are only permitted inside the approved maintenance window.');
      const failed = await db.query<any>(`SELECT id FROM deployment_targets WHERE deployment_id = $1 AND status IN ('failed','skipped')`, [id]);
      if (!failed.length) throw conflict('There are no failed or skipped targets to retry');
      const next = d.method === 'automated' ? 'pending' : 'manual_pending';
      await db.query(`UPDATE deployment_targets SET status = $2, finished_at = NULL WHERE deployment_id = $1 AND status IN ('failed','skipped')`, [id, next]);
      for (const t of failed) await appendTargetLog(db, t.id, [`Retry requested by ${a.name}`]);
      await db.query(`UPDATE deployments SET status = $2, finished_at = NULL, updated_at = now() WHERE id = $1`, [id, d.method === 'automated' ? 'queued' : 'running']);
      await audit(a, { action: 'deployments.retry', targetType: 'deployments', targetId: id, targetLabel: d.ref, changes: { targets: failed.length } }, db);
      return d;
    });
    if (dep.method === 'automated') {
      const job = await enqueue({ orgId: a.orgId, userId: a.userId, type: 'deployment.simulate', title: `Simulated deployment ${dep.ref} (retry)`, payload: { deploymentId: id } });
      await q(`UPDATE deployments SET job_id = $2 WHERE id = $1`, [id, job.id]);
    }
    return row('deployments', a, id);
  });

  // ---- maintenance window calendar --------------------------------------------------------------------------
  app.get('/maintenance-windows/calendar', async (req) => {
    const a = requirePerm(req, 'patches:read');
    const qs = z.object({ from: z.string().min(8), to: z.string().min(8), site_id: uuid().optional() }).parse(req.query);
    const from = new Date(qs.from), to = new Date(qs.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw badRequest('Invalid date range');
    if (to.getTime() - from.getTime() > 400 * 86400_000) throw badRequest('Range too large (max ~13 months)');
    const params: unknown[] = [a.orgId, from.toISOString(), to.toISOString()];
    const where = [`w.org_id = $1`, `tstzrange(w.starts_at, w.ends_at) && tstzrange($2::timestamptz, $3::timestamptz)`, siteClause(a, 'w.site_id', params, false)];
    if (qs.site_id) { params.push(qs.site_id); where.push(`w.site_id = $${params.length}`); }
    const windows = await q<any>(`SELECT w.id, w.ref, w.title, w.kind, w.status, w.starts_at, w.ends_at, w.site_id, w.site_name, w.site_timezone, w.production_constraints, w.owner_name,
        w.approved_change_count, w.deployment_count,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'ref', d.ref, 'title', d.title, 'status', d.status, 'simulated', d.simulated) ORDER BY d.ref), '[]'::jsonb) FROM deployments d WHERE d.window_id = w.id) AS deployments,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'ref', c.ref, 'title', c.title, 'status', c.status) ORDER BY c.ref), '[]'::jsonb) FROM change_requests c WHERE c.window_id = w.id) AS changes,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'ref', j.ref, 'name', j.name, 'status', j.status)), '[]'::jsonb) FROM assessment_jobs j WHERE j.window_id = w.id) AS assessments
      FROM v_maintenance_windows w WHERE ${where.join(' AND ')} ORDER BY w.starts_at`, params);
    // Conflicts: overlapping periods at the same site (maintenance vs blackout, or concurrent maintenance windows).
    const conflicts: any[] = [];
    const active = windows.filter((w) => w.status !== 'cancelled');
    for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
      const x = active[i], y = active[j];
      if (x.site_id !== y.site_id) continue;
      if (new Date(x.starts_at) < new Date(y.ends_at) && new Date(y.starts_at) < new Date(x.ends_at)) {
        const kinds = [x.kind, y.kind].sort().join('+');
        conflicts.push({ a: x.id, b: y.id, aRef: x.ref, bRef: y.ref, site: x.site_name, severity: kinds.includes('blackout') && kinds.includes('maintenance') ? 'high' : 'medium',
          reason: kinds.includes('blackout') ? `${x.kind === 'blackout' ? x.ref : y.ref} is a blackout period overlapping ${x.kind === 'blackout' ? y.ref : x.ref}` : `${x.ref} and ${y.ref} overlap at ${x.site_name}` });
      }
    }
    return { windows, conflicts, range: { from: from.toISOString(), to: to.toISOString() } };
  });

  // ---- advisories → matched assets ----------------------------------------------------------------------------
  app.post('/patches/advisories/:id/review', async (req) => {
    const a = requirePerm(req, 'vulns:write');
    const { id } = req.params as { id: string };
    const b = z.object({ review_status: z.enum(['reviewed', 'not_applicable', 'actioned']), note: z.string().trim().max(5000).optional() }).parse(req.body);
    if (b.review_status === 'not_applicable' && !b.note) throw badRequest('Explain why the advisory is not applicable');
    return tx(async (db) => {
      const adv = await row('vendor_advisories', a, id, db);
      await db.query(`UPDATE vendor_advisories SET review_status = $2, updated_at = now() WHERE id = $1`, [id, b.review_status]);
      if (b.note) await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'vendor_advisories',$2,$3,$4)`, [a.orgId, id, a.userId, `Review (${b.review_status.replace('_', ' ')}): ${b.note}`]);
      await audit(a, { action: 'vendor_advisories.review', targetType: 'vendor_advisories', targetId: id, targetLabel: adv.title, changes: { review_status: { from: adv.review_status, to: b.review_status } } }, db);
      return row('vendor_advisories', a, id, db);
    });
  });
};

export default routes;
