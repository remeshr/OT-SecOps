import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, type AuthCtx } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { computeKpis, computePosture } from '../services/metrics.js';

/** Period helpers: "7d" | "30d" | "90d" | "12m". */
export function periodDays(p?: string) {
  const m = /^(\d+)([dm])$/.exec(p ?? '30d');
  if (!m) return 30;
  const v = m[2] === 'm' ? (Number(m[1]) === 12 ? 365 : Number(m[1]) * 30) : Number(m[1]);
  return Math.min(Math.max(v, 1), 366);
}

export type Comparison = 'previous' | 'yoy' | 'none';
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Dashboard dataset. Every aggregate respects the tenant ($1) and, when scoped, the site scope ($2).
 * Trends come only from recorded daily snapshots (organisation-level); days without a snapshot are gaps.
 */
export async function dashboardData(a: AuthCtx, period = '30d', comparison: Comparison = 'previous') {
  const days = periodDays(period);
  const can = (perm: string) => a.permissions.has(perm);
  // One shared parameter list: $1 = org, $2 = site scope (when scoped), next = period days.
  const base: unknown[] = a.siteScope ? [a.orgId, a.siteScope] : [a.orgId];
  const sc = (col: string) => (a.siteScope ? `(${col} IS NULL OR ${col} = ANY($2::uuid[]))` : 'TRUE');
  const sa = sc('a.site_id'), st = sc('site_id'), s = sc('s.id');
  const p = [...base, days];
  const dIdx = p.length;

  const [kpis, posture] = await Promise.all([computeKpis(a), computePosture(a)]);

  // ---- Snapshot series (organisation-wide; withheld for site-scoped views so other sites' data never leaks into a trend)
  const today = new Date();
  const dayList = Array.from({ length: days }, (_, i) => isoDay(new Date(today.getTime() - (days - 1 - i) * 86400_000)));
  const metrics = ['posture_score', ...posture.components.map((c) => `posture_${c.key}`), ...kpis.map((k) => k.key)];
  const compTarget = comparison === 'none' ? null : new Date(today.getTime() - (comparison === 'yoy' ? 365 : days) * 86400_000);
  let trend: any[] = [];
  const series: Record<string, (number | null)[]> = {};
  const deltas: Record<string, { value: number | null; current: number | null; previous: number | null; previousDay: string | null; reason?: string }> = {};
  let snapshotInfo: { recordedDays: number; firstDay: string | null; lastDay: string | null; scoped: boolean } = { recordedDays: 0, firstDay: null, lastDay: null, scoped: !!a.siteScope };
  if (!a.siteScope) {
    trend = await q<any>(`SELECT day::text AS day, metric, value::float AS value, source FROM metric_snapshots WHERE org_id = $1 AND site_id IS NULL
        AND day > current_date - $2::int AND metric = ANY($3::text[]) ORDER BY day`, [a.orgId, days, metrics]);
    const byMetric = new Map<string, Map<string, number>>();
    for (const r of trend) {
      const d = String(r.day).slice(0, 10);
      if (!byMetric.has(r.metric)) byMetric.set(r.metric, new Map());
      byMetric.get(r.metric)!.set(d, Number(r.value));
    }
    for (const m of metrics) series[m] = dayList.map((d) => byMetric.get(m)?.get(d) ?? null);
    const recorded = new Set(trend.filter((r) => r.metric === 'posture_score').map((r) => String(r.day).slice(0, 10)));
    snapshotInfo = { recordedDays: recorded.size, firstDay: [...recorded].sort()[0] ?? null, lastDay: [...recorded].sort().pop() ?? null, scoped: false };

    // Comparison endpoints: latest snapshot within the last 2 days vs a snapshot within ±1 day of the comparison date.
    const cur = await q<any>(`SELECT DISTINCT ON (metric) metric, day::text AS day, value::float AS value FROM metric_snapshots
        WHERE org_id = $1 AND site_id IS NULL AND metric = ANY($2::text[]) AND day >= current_date - 1 ORDER BY metric, day DESC`, [a.orgId, metrics]);
    const prev = compTarget ? await q<any>(`SELECT DISTINCT ON (metric) metric, day::text AS day, value::float AS value FROM metric_snapshots
        WHERE org_id = $1 AND site_id IS NULL AND metric = ANY($2::text[]) AND day BETWEEN $3::date - 1 AND $3::date + 1
        ORDER BY metric, abs(day - $3::date), day DESC`, [a.orgId, metrics, isoDay(compTarget)]) : [];
    for (const m of metrics) {
      const c = cur.find((r) => r.metric === m);
      const pv = prev.find((r) => r.metric === m);
      deltas[m] = {
        current: c ? Number(c.value) : null, previous: pv ? Number(pv.value) : null, previousDay: pv ? String(pv.day).slice(0, 10) : null,
        value: c && pv ? Math.round((Number(c.value) - Number(pv.value)) * 10) / 10 : null,
        reason: comparison === 'none' ? 'Comparison off' : !c ? 'No current snapshot' : !pv ? 'No snapshot for comparison date' : undefined,
      };
    }
  } else {
    for (const m of metrics) { series[m] = dayList.map(() => null); deltas[m] = { value: null, current: null, previous: null, previousDay: null, reason: 'Trends are recorded organisation-wide only' }; }
  }

  const collectors = await q<any>(`SELECT c.id, c.name, c.status, c.last_heartbeat, c.is_demo, c.site_id, s.name AS site_name FROM collectors c LEFT JOIN sites s ON s.id = c.site_id
    WHERE c.org_id = $1 AND ${sc('c.site_id')} ORDER BY c.name`, base);
  const latestObs = await one<any>(`SELECT max(a.last_seen) AS last_seen FROM assets a WHERE a.org_id = $1 AND ${sa}`, base);
  const siteCount = await one<any>(`SELECT count(*)::int AS n, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM collectors c WHERE c.site_id = s.id AND c.status = 'online'))::int AS covered
    FROM sites s WHERE s.org_id = $1 AND s.kind = 'site' AND ${s}`, base);

  const widgets: Record<string, unknown> = {};
  if (can('assets:read')) {
    widgets.assetsByCategory = await q(`SELECT coalesce(c.name, 'Uncategorised') AS label, c.key, c.id, count(*)::int AS value FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id
      WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND ${sa} GROUP BY c.name, c.key, c.id ORDER BY value DESC`, base);
    widgets.assetsBySite = await q(`SELECT s.name AS label, s.id, count(a.id)::int AS value,
        count(a.id) FILTER (WHERE a.criticality = 'critical')::int AS critical
      FROM sites s LEFT JOIN assets a ON a.site_id = s.id AND a.lifecycle_status <> 'retired' WHERE s.org_id = $1 AND s.kind = 'site' AND ${s}
      GROUP BY s.id, s.name ORDER BY value DESC`, base);
    widgets.topExposed = await q(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.zone_name, a.category_name, a.vuln_count, a.critical_vuln_count,
        (SELECT count(*) FROM alert_assets aa JOIN alerts al ON al.id = aa.alert_id WHERE aa.asset_id = a.id AND al.status NOT IN ('closed','suppressed'))::int AS open_alerts,
        (a.critical_vuln_count * 10 + a.vuln_count * 2 + CASE a.criticality WHEN 'critical' THEN 15 WHEN 'high' THEN 8 ELSE 0 END + CASE WHEN a.safety_relevant THEN 10 ELSE 0 END) AS exposure_score
      FROM v_assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.vuln_count > 0 AND ${sa} ORDER BY exposure_score DESC LIMIT 8`, base);
  }
  if (can('vulns:read')) {
    widgets.vulnSeverity = await q(`SELECT severity AS label, count(*)::int AS value FROM vulnerabilities WHERE org_id = $1 AND status IN ('open','triaged','in_remediation','mitigated') AND ${st}
      GROUP BY severity`, base);
    widgets.vulnAgeing = await q(`SELECT severity,
        count(*) FILTER (WHERE now() - first_detected <= interval '30 days')::int AS d0_30,
        count(*) FILTER (WHERE now() - first_detected > interval '30 days' AND now() - first_detected <= interval '90 days')::int AS d31_90,
        count(*) FILTER (WHERE now() - first_detected > interval '90 days' AND now() - first_detected <= interval '180 days')::int AS d91_180,
        count(*) FILTER (WHERE now() - first_detected > interval '180 days')::int AS d180_plus,
        count(*) FILTER (WHERE due_date < current_date)::int AS overdue
      FROM vulnerabilities WHERE org_id = $1 AND status IN ('open','triaged','in_remediation') AND ${st} GROUP BY severity`, base);
    widgets.advisories = await q(`SELECT id, advisory_id, vendor, title, severity, published_at, matched_asset_count, review_status, source FROM vendor_advisories
      WHERE org_id = $1 ORDER BY published_at DESC LIMIT 6`, [a.orgId]);
  }
  if (can('patches:read')) {
    widgets.patchReadiness = await q(`SELECT lifecycle AS label, count(*)::int AS value FROM v_patches WHERE org_id = $1 AND lifecycle NOT IN ('superseded') AND ${st} GROUP BY lifecycle`, base);
    widgets.patchCompatibility = await q(`SELECT compatibility_status AS label, count(*)::int AS value FROM v_patches WHERE org_id = $1 AND lifecycle NOT IN ('superseded','deployed','rejected') AND ${st} GROUP BY compatibility_status`, base);
    widgets.deploymentStatus = await q(`SELECT status AS label, count(*)::int AS value, count(*) FILTER (WHERE simulated)::int AS simulated FROM deployments WHERE org_id = $1 AND ${st} AND created_at > now() - ($${dIdx}::int || ' days')::interval GROUP BY status`, p);
    widgets.maintenance = await q(`SELECT id, ref, title, kind, starts_at, ends_at, site_name, site_timezone, approved_change_count, deployment_count, status FROM v_maintenance_windows
      WHERE org_id = $1 AND ends_at > now() AND status <> 'cancelled' AND ${st} ORDER BY starts_at LIMIT 6`, base);
  }
  if (can('risks:read')) {
    // Inherent likelihood × impact so each cell's drill-down filter reproduces exactly the same records.
    widgets.riskHeatmap = await q(`SELECT likelihood, impact, count(*)::int AS value,
        count(*) FILTER (WHERE residual_score IS NOT NULL AND residual_score < likelihood * impact)::int AS reduced
      FROM risks WHERE org_id = $1 AND status NOT IN ('closed') AND ${st} GROUP BY 1, 2`, base);
    widgets.riskThresholds = (await one<any>(`SELECT value->'thresholds' AS t FROM org_settings WHERE org_id = $1 AND key = 'risk'`, [a.orgId]))?.t ?? { critical: 15, high: 10, medium: 5 };
  }
  if (can('network:read')) {
    widgets.network = await one(`SELECT count(*)::int AS flows,
        count(*) FILTER (WHERE approval_status = 'approved')::int AS approved,
        count(*) FILTER (WHERE approval_status IN ('unreviewed'))::int AS unreviewed,
        count(*) FILTER (WHERE approval_status IN ('unapproved','escalated'))::int AS unapproved,
        count(*) FILTER (WHERE unusual)::int AS unusual,
        count(DISTINCT protocol)::int AS protocols,
        count(*) FILTER (WHERE origin = 'documented')::int AS documented
      FROM network_flows WHERE org_id = $1 AND ${st}`, base);
    widgets.protocols = await q(`SELECT protocol AS label, count(*)::int AS value FROM network_flows WHERE org_id = $1 AND ${st} GROUP BY protocol ORDER BY value DESC LIMIT 8`, base);
  }
  if (can('threats:read')) {
    const unit = days > 31 ? 'week' : 'day';
    const rows = await q<any>(`SELECT date_trunc('${unit}', first_seen)::date::text AS bucket, count(*)::int AS alerts,
        count(*) FILTER (WHERE severity IN ('critical','high'))::int AS high
      FROM alerts WHERE org_id = $1 AND ${st} AND first_seen >= current_date - ($${dIdx}::int - 1) GROUP BY 1`, p);
    const inc = can('incidents:read') ? await q<any>(`SELECT date_trunc('${unit}', detected_at)::date::text AS bucket, count(*)::int AS incidents
      FROM incidents WHERE org_id = $1 AND ${st} AND detected_at >= current_date - ($${dIdx}::int - 1) GROUP BY 1`, p) : [];
    const buckets: string[] = [];
    if (unit === 'day') buckets.push(...dayList);
    else {
      const start = new Date(`${dayList[0]}T00:00:00Z`);
      start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7)); // Monday
      for (let d = start; d <= today; d = new Date(d.getTime() + 7 * 86400_000)) buckets.push(isoDay(d));
    }
    widgets.alertTrend = buckets.map((b) => {
      const r = rows.find((x) => String(x.bucket).slice(0, 10) === b);
      const i = inc.find((x) => String(x.bucket).slice(0, 10) === b);
      return { day: b, alerts: r?.alerts ?? 0, high: r?.high ?? 0, incidents: can('incidents:read') ? i?.incidents ?? 0 : null };
    });
    widgets.alertTrendUnit = unit;
    widgets.alertTotals = await one(`SELECT
        count(*) FILTER (WHERE status NOT IN ('closed','suppressed'))::int AS open,
        count(*) FILTER (WHERE status = 'new')::int AS untriaged,
        count(*) FILTER (WHERE severity = 'critical' AND status NOT IN ('closed','suppressed'))::int AS open_critical
      FROM alerts WHERE org_id = $1 AND ${st}`, base);
    if (can('incidents:read')) widgets.openIncidents = (await one<any>(`SELECT count(*)::int AS n FROM incidents WHERE org_id = $1 AND status <> 'closed' AND ${st}`, base))?.n ?? 0;
  }
  if (can('tasks:read')) {
    widgets.approvals = await q(`SELECT id, ref, title, subject_type, current_stage_name, created_at, expires_at, requested_by_name, site_name FROM v_approvals
      WHERE org_id = $1 AND status = 'pending' AND ${st} ORDER BY created_at LIMIT 6`, base);
    widgets.approvalsPending = (await one<any>(`SELECT count(*)::int AS n FROM approvals WHERE org_id = $1 AND status = 'pending' AND ${st}`, base))?.n ?? 0;
  }
  if (can('config:read')) {
    widgets.configChanges = await q(`SELECT id, ref, summary, asset_name, asset_id, site_name, detected_at, authorised, status FROM v_config_changes
      WHERE org_id = $1 AND ${st} ORDER BY detected_at DESC LIMIT 6`, base);
  }
  if (can('backups:read')) {
    widgets.backups = await one(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE status = 'succeeded')::int AS succeeded,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status IN ('missing','stale'))::int AS stale,
        count(*) FILTER (WHERE status = 'unknown')::int AS unknown,
        count(*) FILTER (WHERE restore_status = 'verified')::int AS restore_verified,
        count(*) FILTER (WHERE restore_status IN ('failed','overdue'))::int AS restore_problem,
        count(*) FILTER (WHERE restore_status = 'not_tested' OR restore_status IS NULL)::int AS restore_not_tested
      FROM v_backup_records WHERE org_id = $1 AND ${st}`, base);
    widgets.restoreTests = await q(`SELECT id, ref, asset_name, scheduled_for, performed_at, result FROM v_restore_tests WHERE org_id = $1 AND ${st} ORDER BY scheduled_for DESC LIMIT 5`, base);
  }
  if (can('compliance:read')) {
    widgets.compliance = await q(`SELECT id, name, version, control_count, applicable_count, assessed_count, implemented_count, content_source,
        (SELECT count(*) FROM controls c WHERE c.framework_id = f.id AND c.applicability = 'applicable' AND c.assessment_status IN ('effective','partially_effective'))::int AS effective_count
      FROM v_frameworks f WHERE org_id = $1 AND status = 'active' ORDER BY name`, [a.orgId]);
  }

  // ---- Recent operational activity from scoped operational records (not the audit log, which is not site-scoped)
  const parts: string[] = [];
  if (can('threats:read')) parts.push(`SELECT 'alert' AS kind, id, ref, title AS label, severity AS detail, first_seen AS at, site_name, '/threats/alerts/' || id AS href FROM v_alerts WHERE org_id = $1 AND ${st} AND first_seen IS NOT NULL`);
  if (can('incidents:read')) parts.push(`SELECT 'incident', id, ref, title, status, detected_at, site_name, '/incidents/' || id FROM v_incidents WHERE org_id = $1 AND ${st}`);
  if (can('patches:read')) parts.push(`SELECT 'deployment', id, ref, title, status, coalesce(finished_at, started_at, created_at), site_name, '/patches/deployments/' || id FROM v_deployments WHERE org_id = $1 AND ${st}`);
  if (can('config:read')) parts.push(`SELECT 'config_change', id, ref, summary, authorised, detected_at, site_name, '/configuration/changes' FROM v_config_changes WHERE org_id = $1 AND ${st} AND detected_at IS NOT NULL`);
  if (can('tasks:read')) parts.push(`SELECT 'task_completed', id, ref, title, type, completed_at, site_name, '/tasks/' || id FROM v_tasks WHERE org_id = $1 AND ${st} AND status = 'done' AND completed_at IS NOT NULL`);
  if (can('backups:read')) parts.push(`SELECT 'restore_test', id, ref, asset_name, result, performed_at, site_name, '/backups/restore-tests' FROM v_restore_tests WHERE org_id = $1 AND ${st} AND performed_at IS NOT NULL`);
  widgets.activity = parts.length ? await q(`SELECT * FROM (${parts.join(' UNION ALL ')}) x WHERE at <= now() ORDER BY at DESC LIMIT 10`, base) : [];

  const staleCollectors = collectors.filter((c) => c.status !== 'online');
  return {
    generatedAt: new Date().toISOString(),
    period: { key: period, days, from: dayList[0], to: dayList[dayList.length - 1] },
    comparison: { key: comparison, date: compTarget ? isoDay(compTarget) : null },
    kpis, posture, trend, days: dayList, series, deltas, snapshots: snapshotInfo,
    freshness: {
      collectors: collectors.length,
      online: collectors.filter((c) => c.status === 'online').length,
      stale: staleCollectors.map((c) => ({ id: c.id, name: c.name, status: c.status, lastHeartbeat: c.last_heartbeat, isDemo: c.is_demo, site: c.site_name })),
      list: collectors.map((c) => ({ id: c.id, name: c.name, status: c.status, lastHeartbeat: c.last_heartbeat, isDemo: c.is_demo, site: c.site_name })),
      demo: collectors.some((c) => c.is_demo),
      demoCount: collectors.filter((c) => c.is_demo).length,
      lastObservation: latestObs?.last_seen ?? null,
      sites: siteCount?.n ?? 0,
      sitesCovered: siteCount?.covered ?? 0,
    },
    widgets,
  };
}

const LAYOUT_ITEM = z.object({ widget: z.string().max(60), size: z.enum(['sm', 'md', 'lg', 'xl']).optional() });

const routes: FastifyPluginAsync = async (app) => {
  app.get('/dashboard', async (req) => {
    const a = requirePerm(req, 'dashboard:read');
    const { period, comparison } = req.query as { period?: string; comparison?: string };
    const per = ['7d', '30d', '90d', '12m'].includes(period ?? '') ? period! : '30d';
    const cmp = (['previous', 'yoy', 'none'].includes(comparison ?? '') ? comparison : 'previous') as Comparison;
    return dashboardData(a, per, cmp);
  });

  app.get('/dashboard/layout', async (req) => {
    const a = requirePerm(req, 'dashboard:read');
    return q(`SELECT id, name, preset, layout, is_default, updated_at FROM dashboards WHERE org_id = $1 AND user_id = $2 ORDER BY is_default DESC, updated_at DESC`, [a.orgId, a.userId]);
  });

  app.put('/dashboard/layout', async (req) => {
    const a = requirePerm(req, 'dashboard:read');
    const b = z.object({ name: z.string().min(1).max(80), preset: z.string().max(40).nullable().optional(), layout: z.array(LAYOUT_ITEM).max(40), is_default: z.boolean().default(true) }).parse(req.body);
    if (b.is_default) await q(`UPDATE dashboards SET is_default = false WHERE org_id = $1 AND user_id = $2`, [a.orgId, a.userId]);
    const existing = await one<any>(`SELECT id FROM dashboards WHERE org_id = $1 AND user_id = $2 AND name = $3`, [a.orgId, a.userId, b.name]);
    const row = existing
      ? await one(`UPDATE dashboards SET preset = $2, layout = $3, is_default = $4, updated_at = now() WHERE id = $1 RETURNING *`, [existing.id, b.preset ?? null, JSON.stringify(b.layout), b.is_default])
      : await one(`INSERT INTO dashboards (org_id, user_id, name, preset, layout, is_default) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [a.orgId, a.userId, b.name, b.preset ?? null, JSON.stringify(b.layout), b.is_default]);
    await audit(a, { action: 'dashboard.save', targetLabel: b.name, changes: { preset: b.preset, widgets: b.layout.length } });
    return row;
  });

  app.delete('/dashboard/layout/:id', async (req) => {
    const a = requirePerm(req, 'dashboard:read');
    const { id } = req.params as { id: string };
    const row = await one(`DELETE FROM dashboards WHERE id = $1 AND org_id = $2 AND user_id = $3 RETURNING id, name`, [id, a.orgId, a.userId]);
    if (row) await audit(a, { action: 'dashboard.reset', targetLabel: (row as any).name });
    return { deleted: !!row };
  });
};

export default routes;
