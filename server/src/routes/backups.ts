import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, siteClause } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { badRequest, conflict } from '../lib/errors.js';
import { getResource, getResourceRow, updateResource } from '../resources/engine.js';

/** Categories whose configuration backups are tracked on the "PLC & Device Backups" page. */
export const DEVICE_CATEGORIES = ['plc', 'rtu', 'dcs_controller', 'sis', 'hmi', 'network'];

/**
 * An asset "requires backup" when an active backup policy covers its category, or when it is critical/high.
 * It is "covered" only with a succeeded backup record; unknown, missing, failed or stale is NOT covered.
 */
const REQUIRES = `(a.backup_status <> 'not_applicable' AND (a.criticality IN ('critical','high') OR EXISTS (
  SELECT 1 FROM backup_policies p WHERE p.org_id = a.org_id AND p.status = 'active' AND a.category_id = ANY(p.category_ids))))`;

const routes: FastifyPluginAsync = async (app) => {
  app.get('/backups/coverage', async (req) => {
    const a = requirePerm(req, 'backups:read');
    const { categories } = req.query as { categories?: string };
    const cats = categories ? String(categories).split(',').filter((c) => /^[a-z_]+$/.test(c)) : null;
    const params: unknown[] = [a.orgId];
    const sc = siteClause(a, 'a.site_id', params);
    let catClause = 'TRUE';
    if (cats?.length) { params.push(cats); catClause = `c.key = ANY($${params.length}::text[])`; }
    const base = `FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id
      WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND ${sc} AND ${catClause}`;
    // Per-asset best known backup state
    const perAsset = `SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_id, c.name AS category_name, c.key AS category_key, ${REQUIRES} AS requires,
        (SELECT count(*) FROM backup_records b WHERE b.asset_id = a.id)::int AS records,
        EXISTS (SELECT 1 FROM backup_records b WHERE b.asset_id = a.id AND b.status = 'succeeded') AS covered,
        EXISTS (SELECT 1 FROM backup_records b WHERE b.asset_id = a.id AND b.restore_status = 'verified') AS restore_verified,
        (SELECT max(b.last_success_at) FROM backup_records b WHERE b.asset_id = a.id) AS last_success_at,
        (SELECT string_agg(DISTINCT b.status, ',') FROM backup_records b WHERE b.asset_id = a.id) AS statuses
      ${base}`;
    const totals = await one<any>(`WITH x AS (${perAsset}) SELECT
        count(*) FILTER (WHERE requires)::int AS required,
        count(*) FILTER (WHERE requires AND covered)::int AS covered,
        count(*) FILTER (WHERE requires AND NOT covered)::int AS not_covered,
        count(*) FILTER (WHERE requires AND records = 0)::int AS no_record,
        count(*) FILTER (WHERE requires AND restore_verified)::int AS restore_verified,
        count(*) FILTER (WHERE requires AND covered AND NOT restore_verified)::int AS backed_up_not_verified,
        count(*) FILTER (WHERE NOT requires)::int AS not_required
      FROM x`, params);
    const recParams: unknown[] = [a.orgId];
    const rsc = siteClause(a, 't.site_id', recParams);
    let rcat = 'TRUE';
    if (cats?.length) { recParams.push(cats); rcat = `t.category_key = ANY($${recParams.length}::text[])`; }
    const records = await one<any>(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE status = 'succeeded')::int AS succeeded,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status = 'stale')::int AS stale,
        count(*) FILTER (WHERE status = 'missing')::int AS missing,
        count(*) FILTER (WHERE status = 'unknown')::int AS unknown,
        count(*) FILTER (WHERE restore_status = 'verified')::int AS restore_verified,
        count(*) FILTER (WHERE restore_status = 'failed')::int AS restore_failed,
        count(*) FILTER (WHERE restore_status IN ('not_tested','overdue'))::int AS restore_untested,
        count(*) FILTER (WHERE integrity_status = 'unknown')::int AS integrity_unknown,
        count(*) FILTER (WHERE integrity_status = 'failed')::int AS integrity_failed,
        count(*) FILTER (WHERE encryption_status = 'unencrypted')::int AS unencrypted,
        count(*) FILTER (WHERE encryption_status = 'unknown')::int AS encryption_unknown
      FROM v_backup_records t WHERE t.org_id = $1 AND ${rsc} AND ${rcat}`, recParams);
    // Restore tests that are due under the policy frequency (verified longer ago than the policy allows, or never)
    const restoreDue = await one<any>(`SELECT count(*)::int AS n FROM v_backup_records t JOIN backup_policies p ON p.id = t.policy_id
      WHERE t.org_id = $1 AND ${rsc} AND ${rcat} AND p.restore_test_frequency_days IS NOT NULL
        AND (t.restore_verified_at IS NULL OR t.restore_verified_at < now() - (p.restore_test_frequency_days || ' days')::interval)`, recParams);
    const uncovered = await q(`WITH x AS (${perAsset}) SELECT x.*, s.name AS site_name FROM x LEFT JOIN sites s ON s.id = x.site_id
      WHERE requires AND NOT covered
      ORDER BY CASE criticality WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, safety_relevant DESC, name LIMIT 100`, params);
    const bySite = await q(`WITH x AS (${perAsset}) SELECT coalesce(s.name, 'Unassigned') AS site, count(*) FILTER (WHERE requires)::int AS required,
        count(*) FILTER (WHERE requires AND covered)::int AS covered, count(*) FILTER (WHERE requires AND restore_verified)::int AS verified
      FROM x LEFT JOIN sites s ON s.id = x.site_id GROUP BY 1 ORDER BY 2 DESC`, params);
    const failures = await q(`SELECT t.id, t.ref, t.asset_id, t.asset_name, t.asset_ref, t.site_name, t.status, t.failure_reason, t.last_attempt_at, t.last_success_at, t.days_since_success, t.criticality
      FROM v_backup_records t WHERE t.org_id = $1 AND ${rsc} AND ${rcat} AND t.status IN ('failed','stale','missing')
      ORDER BY CASE t.status WHEN 'failed' THEN 0 WHEN 'missing' THEN 1 ELSE 2 END, t.last_attempt_at DESC NULLS LAST LIMIT 25`, recParams);
    return { assets: totals, records, restoreDue: restoreDue?.n ?? 0, uncovered, bySite, failures, refreshedAt: new Date().toISOString() };
  });

  /** Record the result of a scheduled restore test. "Restore verified" on the backup is derived from this only. */
  app.post('/restore-tests/:id/result', async (req) => {
    const a = requirePerm(req, 'backups:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      result: z.enum(['passed', 'passed_with_issues', 'failed', 'cancelled']),
      findings: z.string().trim().max(20_000).optional(),
      actual_restore_minutes: z.number().int().min(0).max(100_000).nullable().optional(),
      performed_at: z.string().datetime({ offset: true }).optional(),
      environment: z.string().trim().max(200).optional(),
    }).parse(req.body);
    const def = getResource('restore_tests');
    const test = await getResourceRow(def, a, id);
    if (test.result !== 'scheduled') throw conflict(`This test already has a recorded result (${test.result}). Schedule a new test to re-verify.`);
    if (b.result !== 'cancelled' && (!b.findings || b.findings.length < 10)) throw badRequest('Record the findings and evidence of the restore test (at least 10 characters)');
    if (b.performed_at && new Date(b.performed_at) > new Date(Date.now() + 5 * 60_000)) throw badRequest('A restore test cannot be performed in the future');
    const row = await updateResource(def, a, id, {
      result: b.result, findings: b.findings ?? test.findings ?? null, actual_restore_minutes: b.actual_restore_minutes ?? null,
      performed_at: b.result === 'cancelled' ? null : (b.performed_at ?? new Date().toISOString()), environment: b.environment ?? test.environment ?? null,
      tester_id: test.tester_id ?? a.userId,
    });
    if (b.result === 'failed' && row.backup_record_id) {
      const owner = await one<any>(`SELECT owner_id FROM backup_records WHERE id = $1`, [row.backup_record_id]);
      if (owner?.owner_id) await notify(a.orgId, [owner.owner_id], { kind: 'backup', title: `Restore test failed: ${row.asset_name}`, body: `${row.ref}`, link: `/backups/status/${row.backup_record_id}`, severity: 'high' });
    }
    await audit(a, { action: 'restore_tests.result', targetType: 'restore_tests', targetId: id, targetLabel: row.asset_name, changes: { result: b.result } });
    return row;
  });

  /** Mark a backup "restore overdue" sweep is derived on read; this lists upcoming tests for calendars. */
  app.get('/restore-tests/calendar', async (req) => {
    const a = requirePerm(req, 'backups:read');
    const { from, to } = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
    const params: unknown[] = [a.orgId, from, to];
    const sc = siteClause(a, 't.site_id', params);
    return q(`SELECT t.id, t.ref, t.asset_name, t.asset_ref, t.site_name, t.scheduled_for, t.result, t.tester_name, t.backup_ref
      FROM v_restore_tests t WHERE t.org_id = $1 AND t.scheduled_for BETWEEN $2::date AND $3::date AND ${sc} ORDER BY t.scheduled_for`, params);
  });

  /** Recovery plan summary for one plan: objectives vs evidence of the latest restore tests of its assets. */
  app.get('/recovery-plans/:id/readiness', async (req) => {
    const a = requirePerm(req, 'backups:read');
    const { id } = req.params as { id: string };
    const plan = await getResourceRow(getResource('recovery_plans'), a, id);
    const ids: string[] = plan.asset_ids ?? [];
    if (!ids.length) return { assets: [] };
    const assets = await q(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.category_name,
        (SELECT max(b.last_success_at) FROM backup_records b WHERE b.asset_id = a.id) AS last_success_at,
        EXISTS (SELECT 1 FROM backup_records b WHERE b.asset_id = a.id AND b.status = 'succeeded') AS backup_ok,
        (SELECT max(b.restore_verified_at) FROM backup_records b WHERE b.asset_id = a.id AND b.restore_status = 'verified') AS restore_verified_at,
        (SELECT rt.actual_restore_minutes FROM restore_tests rt WHERE rt.asset_id = a.id AND rt.result IN ('passed','passed_with_issues') ORDER BY rt.performed_at DESC NULLS LAST LIMIT 1) AS last_restore_minutes
      FROM v_assets a WHERE a.org_id = $1 AND a.id = ANY($2::uuid[]) ORDER BY a.name`, [a.orgId, ids]);
    return { assets };
  });
};

export default routes;
