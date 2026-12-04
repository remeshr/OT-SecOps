import type { AuthCtx } from '../auth/context.js';
import { siteClause } from '../auth/context.js';
import { one, q } from '../db/index.js';

/**
 * KPI and posture calculations shared by the dashboard, reports, snapshots and the AI assistant.
 * Every KPI has a definition and a drill-down that reproduces the same set of records.
 */
export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  unit?: '%' | '';
  definition: string;
  drilldown: string;           // frontend path with filters (?f=...)
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
  denominator?: number;
  module: string;
}

const enc = (filters: Record<string, unknown>) => `?f=${encodeURIComponent(JSON.stringify(filters))}`;

export async function computeKpis(a: AuthCtx): Promise<Kpi[]> {
  const p: unknown[] = [a.orgId];
  const s = (col = 'site_id') => siteClause(a, col, p);
  const sa = s('a.site_id');
  // (No separate clause for v.site_id: an unused pushed parameter makes PostgreSQL fail to type it when site-scoped.)
  const st = s('site_id');
  const r = await one<any>(`SELECT
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND ${sa})::int AS total_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.criticality = 'critical' AND ${sa})::int AS critical_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.management_status IN ('unmanaged','unidentified') AND ${sa})::int AS unmanaged,
    (SELECT count(DISTINCT va.asset_id) FROM vulnerability_assets va JOIN vulnerabilities v ON v.id = va.vulnerability_id JOIN assets a ON a.id = va.asset_id
       WHERE v.org_id = $1 AND va.status = 'affected' AND v.severity = 'critical' AND v.status NOT IN ('remediated','false_positive','risk_accepted') AND ${sa})::int AS assets_crit_vulns,
    (SELECT count(*) FROM alerts WHERE org_id = $1 AND severity = 'critical' AND status NOT IN ('closed','suppressed') AND ${st})::int AS open_crit_alerts,
    (SELECT count(*) FROM patches WHERE org_id = $1 AND lifecycle IN ('under_review','testing') )::int AS patches_validation,
    (SELECT count(*) FROM deployments WHERE org_id = $1 AND status IN ('approved','queued') AND ${st})::int AS deployments_pending,
    (SELECT count(*) FROM tasks WHERE org_id = $1 AND type IN ('remediation','mitigation','corrective_action') AND status NOT IN ('done','cancelled') AND due_date < current_date AND ${st})::int AS overdue_tasks,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND ${sa} AND (a.lifecycle_status IN ('end_of_support','end_of_life') OR (a.support_status = 'unsupported' AND a.lifecycle_status <> 'retired')))::int AS eol_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.backup_status <> 'not_applicable' AND ${sa})::int AS backup_applicable,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.backup_status = 'current' AND ${sa})::int AS backup_current,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable')::int AS controls_applicable,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable' AND assessment_status IN ('effective','partially_effective') AND implementation_status IN ('implemented','partially_implemented'))::int AS controls_covered,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable' AND assessment_status = 'not_assessed')::int AS controls_unassessed,
    (SELECT count(*) FROM v_risks WHERE org_id = $1 AND status NOT IN ('closed','accepted') AND rating IN ('critical','high') AND ${st})::int AS high_risks`, p);

  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
  return [
    { key: 'total_assets', module: 'assets', label: 'Discovered assets', value: r.total_assets, definition: 'All non-retired assets in scope, from every discovery source.', drilldown: '/assets', tone: 'neutral' },
    { key: 'critical_assets', module: 'assets', label: 'Critical assets', value: r.critical_assets, definition: 'Assets rated “critical” operational criticality.', drilldown: `/assets${enc({ criticality: ['critical'] })}` },
    { key: 'unmanaged', module: 'assets', label: 'Unmanaged / unidentified', value: r.unmanaged, definition: 'Assets observed on the network without an owner record or positive identification.', drilldown: `/assets${enc({ management_status: ['unmanaged', 'unidentified'] })}`, tone: r.unmanaged ? 'warn' : 'good' },
    { key: 'assets_crit_vulns', module: 'vulns', label: 'Assets with critical vulns', value: r.assets_crit_vulns, definition: 'Distinct assets affected by at least one open critical-severity finding (excludes accepted risk).', drilldown: `/vulnerabilities/affected-assets${enc({ severity: ['critical'], status: ['affected'], vuln_status: ['open', 'triaged', 'in_remediation', 'mitigated'] })}`, tone: r.assets_crit_vulns ? 'bad' : 'good' },
    { key: 'open_crit_alerts', module: 'threats', label: 'Open critical alerts', value: r.open_crit_alerts, definition: 'Critical alerts not closed or suppressed.', drilldown: `/threats/alerts${enc({ severity: ['critical'], status: ['new', 'acknowledged', 'investigating', 'escalated'] })}`, tone: r.open_crit_alerts ? 'bad' : 'good' },
    { key: 'patches_validation', module: 'patches', label: 'Patches awaiting validation', value: r.patches_validation, definition: 'Updates under review or in compatibility testing — not yet approved for deployment.', drilldown: `/patches${enc({ lifecycle: ['under_review', 'testing'] })}`, tone: 'neutral' },
    { key: 'deployments_pending', module: 'patches', label: 'Approved deployments pending', value: r.deployments_pending, definition: 'Deployments approved or queued but not yet executed.', drilldown: `/patches/deployments${enc({ status: ['approved', 'queued'] })}` },
    { key: 'overdue_tasks', module: 'tasks', label: 'Overdue remediation tasks', value: r.overdue_tasks, definition: 'Remediation, mitigation and corrective-action tasks past their due date.', drilldown: `/tasks${enc({ overdue: true, type: ['remediation', 'mitigation', 'corrective_action'] })}`, tone: r.overdue_tasks ? 'bad' : 'good' },
    { key: 'eol_assets', module: 'assets', label: 'Unsupported / end-of-life', value: r.eol_assets, definition: 'Assets past end of support or end of life, or flagged unsupported by the vendor.', drilldown: `/assets/lifecycle${enc({ lifecycle_status: ['end_of_support', 'end_of_life'] })}`, tone: r.eol_assets ? 'warn' : 'good' },
    { key: 'backup_coverage', module: 'backups', label: 'Backup coverage', value: pct(r.backup_current, r.backup_applicable), unit: '%', denominator: r.backup_applicable, definition: 'Share of assets requiring backup whose latest backup is current. Unknown status counts as not covered.', drilldown: `/assets${enc({ backup_status: ['stale', 'failed', 'none', 'unknown'] })}` },
    { key: 'compliance_coverage', module: 'compliance', label: 'Control coverage (assessed)', value: pct(r.controls_covered, r.controls_applicable), unit: '%', denominator: r.controls_applicable, definition: `Applicable controls assessed as effective or partially effective. ${r.controls_unassessed} applicable control(s) are not yet assessed and count as not covered. This is not a certification.`, drilldown: `/compliance/frameworks` },
    { key: 'high_risks', module: 'risks', label: 'Open high-priority risks', value: r.high_risks, definition: 'Open risks with a critical or high current rating (residual if assessed, otherwise inherent).', drilldown: `/risks${enc({ rating: ['critical', 'high'], status: ['identified', 'open', 'treatment_in_progress'] })}`, tone: r.high_risks ? 'warn' : 'good' },
  ].filter((k) => a.permissions.has(`${k.module}:read`)) as Kpi[];
}

export interface PostureComponent { key: string; label: string; weight: number; score: number | null; numerator: number; denominator: number; explanation: string }

/** Explainable posture score: weighted components; components without data are excluded (never assumed healthy). */
export async function computePosture(a: AuthCtx) {
  const p: unknown[] = [a.orgId];
  const sa = siteClause(a, 'a.site_id', p);
  const st = siteClause(a, 'site_id', p);
  const r = await one<any>(`SELECT
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.lifecycle_status <> 'retired' AND ${sa})::int AS key_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.lifecycle_status <> 'retired' AND ${sa} AND NOT EXISTS (
       SELECT 1 FROM vulnerability_assets va JOIN vulnerabilities v ON v.id = va.vulnerability_id
       WHERE va.asset_id = a.id AND va.status = 'affected' AND v.severity IN ('critical','high') AND v.status IN ('open','triaged','in_remediation')))::int AS key_assets_clean,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.patch_status <> 'not_applicable' AND a.lifecycle_status <> 'retired' AND ${sa})::int AS patch_applicable,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.patch_status = 'current' AND a.lifecycle_status <> 'retired' AND ${sa})::int AS patch_current,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND ${sa})::int AS assets,
    (SELECT coalesce(sum(CASE a.monitoring_coverage WHEN 'full' THEN 1 WHEN 'partial' THEN 0.5 ELSE 0 END), 0) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND ${sa})::float AS monitored,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.backup_status <> 'not_applicable' AND a.lifecycle_status <> 'retired' AND ${sa})::int AS backup_applicable,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.backup_status = 'current' AND a.lifecycle_status <> 'retired' AND ${sa}
       AND EXISTS (SELECT 1 FROM backup_records b WHERE b.asset_id = a.id AND b.restore_status = 'verified'))::int AS backup_verified,
    (SELECT count(*) FROM alerts WHERE org_id = $1 AND severity IN ('critical','high') AND first_seen > now() - interval '30 days' AND ${st})::int AS alerts_30d,
    (SELECT count(*) FROM alerts WHERE org_id = $1 AND severity IN ('critical','high') AND first_seen > now() - interval '30 days' AND status <> 'new' AND ${st})::int AS alerts_triaged,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable')::int AS controls,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable' AND implementation_status = 'implemented' AND assessment_status = 'effective')::int AS controls_effective,
    (SELECT count(*) FROM ot_accounts WHERE org_id = $1 AND privilege IN ('administrator','engineer') AND status = 'active' AND ${st})::int AS priv_accounts,
    (SELECT count(*) FROM ot_accounts WHERE org_id = $1 AND privilege IN ('administrator','engineer') AND status = 'active' AND mfa_status IN ('enforced','enabled') AND ${st})::int AS priv_mfa`, p);

  const comp = (key: string, label: string, weight: number, n: number, d: number, explanation: string): PostureComponent =>
    ({ key, label, weight, numerator: n, denominator: d, score: d > 0 ? Math.round((n / d) * 100) : null, explanation });
  const components = [
    comp('vuln', 'Vulnerability exposure', 25, r.key_assets_clean, r.key_assets, 'Critical/high-criticality assets without open critical or high vulnerabilities.'),
    comp('patch', 'Patch currency', 15, r.patch_current, r.patch_applicable, 'Assets with current patch status. Unknown patch status counts against the score.'),
    comp('monitoring', 'Monitoring coverage', 15, r.monitored, r.assets, 'Assets with full passive monitoring (partial counts as half).'),
    comp('backup', 'Backup & verified restore', 15, r.backup_verified, r.backup_applicable, 'Critical/high assets with a current backup AND a verified restore test.'),
    comp('detection', 'Alert triage', 10, r.alerts_triaged, r.alerts_30d, 'Critical/high alerts in the last 30 days that have been triaged (not left “new”).'),
    comp('compliance', 'Control effectiveness', 10, r.controls_effective, r.controls, 'Applicable controls implemented and assessed effective. Unassessed controls do not count.'),
    comp('access', 'Privileged access MFA', 10, r.priv_mfa, r.priv_accounts, 'Active privileged OT accounts protected by MFA.'),
  ];
  const usable = components.filter((c) => c.score !== null);
  const totalWeight = usable.reduce((s, c) => s + c.weight, 0);
  const score = totalWeight ? Math.round(usable.reduce((s, c) => s + (c.score! * c.weight), 0) / totalWeight) : null;
  return {
    score,
    components,
    excluded: components.filter((c) => c.score === null).map((c) => c.label),
    method: 'Weighted average of component scores. Components with no data are excluded and weights renormalised; the score is withheld if no component has data.',
  };
}

/** Write today's snapshot for the whole organisation (used by trends). */
export async function snapshotOrg(orgId: string) {
  const { loadPrincipalForSystem } = await import('./system-principal.js');
  const a = await loadPrincipalForSystem(orgId);
  const kpis = await computeKpis(a);
  const posture = await computePosture(a);
  const day = new Date().toISOString().slice(0, 10);
  const rows: [string, number | null][] = [...kpis.map((k) => [k.key, k.value] as [string, number | null]), ['posture_score', posture.score],
    ...posture.components.map((c) => [`posture_${c.key}`, c.score] as [string, number | null])];
  for (const [metric, value] of rows) {
    if (value === null) continue;
    await q(`INSERT INTO metric_snapshots (org_id, day, site_id, metric, value) VALUES ($1,$2,NULL,$3,$4)
      ON CONFLICT (org_id, day, coalesce(site_id::text, 'all'), metric) DO UPDATE SET value = EXCLUDED.value, source = 'snapshot'`, [orgId, day, metric, value]);
  }
}
