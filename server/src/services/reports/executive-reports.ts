import { siteClause } from '../../auth/context.js';
import { q } from '../../db/index.js';
import type { DocColumn } from '../../exports/doc.js';
import { computeKpis, computePosture } from '../metrics.js';
import { F, fetchRows, fmtD, freshnessNotes, kpi, n, plural, snapshotNote, countBy, SEV_ORDER } from './helpers.js';
import type { BuildCtx, ReportDefinition } from './types.js';

const INDICATOR_COLUMNS: DocColumn[] = [
  { key: 'label', label: 'Indicator' },
  { key: 'value', label: 'Current value' },
  { key: 'denominator', label: 'Base (records)', type: 'number' },
  { key: 'definition', label: 'Definition' },
];
const COMPONENT_COLUMNS: DocColumn[] = [
  { key: 'label', label: 'Component' },
  { key: 'weight', label: 'Weight', type: 'number', width: 45 },
  { key: 'score', label: 'Score', type: 'text', width: 50 },
  { key: 'numerator', label: 'Numerator', type: 'number', width: 60 },
  { key: 'denominator', label: 'Denominator', type: 'number', width: 65 },
  { key: 'explanation', label: 'How it is measured' },
];

export async function postureSection(ctx: BuildCtx) {
  const posture = await computePosture(ctx.auth);
  const components = posture.components.map((c) => ({ ...c, score: c.score === null ? 'No data (excluded)' : `${c.score}%` }));
  return { posture, components };
}

/** Org-wide posture trend from recorded snapshots. Not shown for site-scoped reports (snapshots are organisation-level). */
async function postureTrend(ctx: BuildCtx) {
  if (ctx.auth.siteScope) return null;
  const days = Math.min(ctx.period.days ?? 365, 365);
  const rows = await q<any>(`SELECT day, value FROM metric_snapshots WHERE org_id = $1 AND site_id IS NULL AND metric = 'posture_score' AND day > current_date - $2::int ORDER BY day`, [ctx.auth.orgId, days]);
  if (rows.length < 2) return [];
  // Down-sample to at most 12 points so labels stay readable; only recorded days are plotted.
  const step = Math.max(1, Math.ceil(rows.length / 12));
  return rows.filter((_, i) => i % step === 0 || i === rows.length - 1).map((r) => ({ label: fmtD(r.day).slice(0, 6), value: Number(r.value) }));
}

const executive: ReportDefinition = {
  key: 'executive_posture', name: 'Executive OT security posture', module: 'dashboard', category: 'executive',
  description: 'Board-level summary of OT security posture: explainable posture score, headline indicators, top risks and exposed critical assets.',
  audience: 'CISO, executive leadership, board',
  filters: [F.site, F.period],
  extraTables: [{ key: 'components', title: 'Posture score calculation' }, { key: 'risks', title: 'Top open risks' }, { key: 'exposed', title: 'Most exposed critical assets' }],
  mainTable: { key: 'indicators', title: 'Headline indicators', columns: INDICATOR_COLUMNS, defaultColumns: ['label', 'value', 'definition'] },
  build: async (ctx) => {
    const a = ctx.auth;
    const [kpis, { posture, components }] = await Promise.all([computeKpis(a), postureSection(ctx)]);
    const k = Object.fromEntries(kpis.map((x) => [x.key, x]));
    const p: unknown[] = [a.orgId];
    const st = siteClause(a, 'site_id', p);
    const sevCounts = a.permissions.has('vulns:read')
      ? await q<any>(`SELECT severity AS label, count(*)::int AS value FROM vulnerabilities WHERE org_id = $1 AND status IN ('open','triaged','in_remediation','mitigated') AND ${st} GROUP BY severity`, p) : [];
    const risks = a.permissions.has('risks:read')
      ? (await fetchRows(ctx, 'risks', { status: ['identified', 'open', 'treatment_in_progress'] }, { sort: '-inherent_score' })).rows : [];
    const exposed = a.permissions.has('assets:read') && a.permissions.has('vulns:read')
      ? (await fetchRows(ctx, 'assets', { criticality: ['critical', 'high'], vuln_count: { gt: 0 } }, { sort: '-critical_vuln_count', max: 10 })).rows : [];
    const alerts = a.permissions.has('threats:read') && ctx.period.from
      ? (await q<any>(`SELECT count(*)::int AS n, count(*) FILTER (WHERE severity IN ('critical','high'))::int AS hi FROM alerts WHERE org_id = $1 AND ${st} AND first_seen >= $${p.length + 1}`, [...p, ctx.period.from.toISOString()]))[0] : null;
    const trend = await postureTrend(ctx);

    const summary: string[] = [];
    if (posture.score === null) summary.push('A posture score cannot be calculated: none of the score components has data for this scope.');
    else summary.push(`Overall OT security posture score is ${posture.score}/100 (weighted across ${posture.components.length - posture.excluded.length} of ${posture.components.length} components${posture.excluded.length ? `; excluded for lack of data: ${posture.excluded.join(', ')}` : ''}).`);
    const scored = posture.components.filter((c) => c.score !== null).sort((x, y) => x.score! - y.score!);
    if (scored.length) summary.push(`Weakest area: ${scored[0].label} at ${scored[0].score}% (${n(scored[0].numerator)} of ${n(scored[0].denominator)}). Strongest: ${scored[scored.length - 1].label} at ${scored[scored.length - 1].score}%.`);
    if (k.assets_crit_vulns) summary.push(`${plural(k.assets_crit_vulns.value ?? 0, 'asset')} affected by open critical vulnerabilities; ${plural(k.open_crit_alerts?.value ?? 0, 'critical alert')} currently open.`);
    if (alerts) summary.push(`${plural(alerts.n, 'alert')} raised in the ${ctx.period.label.toLowerCase()}, ${n(alerts.hi)} of them critical or high severity.`);
    if (k.overdue_tasks?.value) summary.push(`${plural(k.overdue_tasks.value, 'remediation task')} past due.`);
    if (k.high_risks) summary.push(`${plural(k.high_risks.value ?? 0, 'open risk')} rated critical or high.`);
    if (k.compliance_coverage) summary.push(k.compliance_coverage.value === null ? 'No applicable controls are recorded, so control coverage cannot be stated.' : `Control coverage (assessed effective or partially effective) is ${k.compliance_coverage.value}% of applicable controls — a self-assessment indicator, not a certification.`);
    if (k.backup_coverage) summary.push(k.backup_coverage.value === null ? 'Backup coverage is unknown (no assets require backup or none are recorded).' : `Backup coverage is ${k.backup_coverage.value}% of assets requiring backup (restore verification is reported separately).`);

    const recs: string[] = [];
    if (scored.length && scored[0].score! < 60) recs.push(`Improve ${scored[0].label.toLowerCase()}: ${n(scored[0].denominator - scored[0].numerator)} of ${n(scored[0].denominator)} measured items do not meet the criterion (${scored[0].explanation.replace(/.$/, '').toLowerCase()}).`);
    if ((k.assets_crit_vulns?.value ?? 0) > 0) recs.push(`Plan remediation or compensating controls for the ${plural(k.assets_crit_vulns!.value!, 'asset')} with open critical vulnerabilities.`);
    if ((k.open_crit_alerts?.value ?? 0) > 0) recs.push(`Ensure the ${plural(k.open_crit_alerts!.value!, 'open critical alert')} are triaged and owned.`);
    if ((k.overdue_tasks?.value ?? 0) > 0) recs.push(`Review the ${plural(k.overdue_tasks!.value!, 'overdue remediation task')} with owners and re-plan or escalate.`);
    if (posture.excluded.length) recs.push(`Close data gaps so these components can be measured: ${posture.excluded.join(', ')}.`);

    const charts = [
      { title: 'Posture components (score %)', type: 'hbar' as const, data: posture.components.filter((c) => c.score !== null).map((c) => ({ label: c.label, value: c.score! })), note: posture.method },
      ...(trend === null ? [] : [{ title: 'Posture score trend', type: 'line' as const, data: trend, note: trend.length ? 'Recorded daily snapshots only.' : 'Not enough recorded snapshots to show a trend.' }]),
      ...(a.permissions.has('vulns:read') ? [{ title: 'Open vulnerabilities by severity', type: 'donut' as const, data: sevCounts.sort((x, y) => SEV_ORDER.indexOf(x.label) - SEV_ORDER.indexOf(y.label)) }] : []),
      ...(risks.length ? [{ title: 'Open risks by rating', type: 'donut' as const, data: countBy(risks, (r: any) => r.rating, SEV_ORDER) }] : []),
    ];
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Posture score', posture.score === null ? null : `${posture.score}/100`, posture.excluded.length ? `${posture.excluded.length} component(s) excluded` : 'All components measured', posture.score === null ? 'neutral' : posture.score >= 75 ? 'good' : posture.score >= 50 ? 'warn' : 'bad'),
        ...kpis.slice(0, 11).map((x) => kpi(x.label, x.value === null ? null : x.unit === '%' ? `${x.value}%` : x.value, x.denominator !== undefined ? `of ${n(x.denominator)}` : undefined, x.tone)),
      ],
      charts,
      tables: [
        { key: 'indicators', title: 'Headline indicators', columns: INDICATOR_COLUMNS, rows: kpis.map((x) => ({ label: x.label, value: x.value === null ? 'No data' : x.unit === '%' ? `${x.value}%` : n(x.value), denominator: x.denominator ?? null, definition: x.definition })) },
        { key: 'components', title: 'Posture score calculation', columns: COMPONENT_COLUMNS, rows: components, note: posture.method },
        { key: 'risks', title: 'Top open risks', columns: [{ key: 'ref', label: 'Risk', width: 60 }, { key: 'title', label: 'Title' }, { key: 'category', label: 'Category' }, { key: 'rating', label: 'Rating', type: 'enum', width: 55 }, { key: 'residual_score', label: 'Residual', type: 'number', width: 50 }, { key: 'treatment', label: 'Treatment', type: 'enum' }, { key: 'owner_name', label: 'Owner' }], rows: risks.slice(0, 10) },
        { key: 'exposed', title: 'Most exposed critical assets', columns: [{ key: 'ref', label: 'Asset', width: 65 }, { key: 'name', label: 'Name' }, { key: 'criticality', label: 'Criticality', type: 'enum', width: 60 }, { key: 'site_name', label: 'Site' }, { key: 'vuln_count', label: 'Open vulns', type: 'number', width: 55 }, { key: 'critical_vuln_count', label: 'Critical', type: 'number', width: 45 }, { key: 'safety_relevant', label: 'Safety', type: 'bool', width: 40 }], rows: exposed },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), ctx.auth.siteScope ? 'Posture trend is not shown for site-scoped reports because daily snapshots are recorded organisation-wide.' : await snapshotNote(a.orgId)],
    };
  },
};

const SITE_COLUMNS: DocColumn[] = [
  { key: 'site_name', label: 'Site' },
  { key: 'assets', label: 'Assets', type: 'number' },
  { key: 'critical_assets', label: 'Critical assets', type: 'number' },
  { key: 'unmanaged', label: 'Unmanaged', type: 'number' },
  { key: 'open_vulns', label: 'Open vulns', type: 'number' },
  { key: 'critical_vulns', label: 'Critical vulns', type: 'number' },
  { key: 'open_alerts', label: 'Open alerts', type: 'number' },
  { key: 'high_risks', label: 'High risks', type: 'number' },
  { key: 'backup_coverage', label: 'Backup coverage', type: 'text' },
  { key: 'monitoring', label: 'Full monitoring', type: 'text' },
  { key: 'collectors', label: 'Collectors online', type: 'text' },
];

const siteSecurity: ReportDefinition = {
  key: 'site_security', name: 'Site or plant security', module: 'assets', category: 'executive',
  description: 'Security posture of one site or plant, or a side-by-side comparison of every site in scope.',
  audience: 'Site managers, plant engineers, OT security leads',
  filters: [F.site, F.plant, F.period],
  extraTables: [{ key: 'components', title: 'Posture score calculation' }, { key: 'exposed', title: 'Most exposed critical assets' }],
  mainTable: { key: 'sites', title: 'Site comparison', columns: SITE_COLUMNS, defaultColumns: SITE_COLUMNS.map((c) => c.key) },
  build: async (ctx) => {
    const a = ctx.auth;
    const p: unknown[] = [a.orgId];
    const ss = siteClause(a, 's.id', p, false);
    let plantCond = '';
    if (ctx.plantId) { p.push(ctx.plantId); plantCond = `AND a.plant_id = $${p.length}::uuid`; }
    const sites = await q<any>(`SELECT s.id, s.name AS site_name,
        (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.lifecycle_status <> 'retired' ${plantCond})::int AS assets,
        (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.lifecycle_status <> 'retired' AND a.criticality = 'critical' ${plantCond})::int AS critical_assets,
        (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.lifecycle_status <> 'retired' AND a.management_status IN ('unmanaged','unidentified') ${plantCond})::int AS unmanaged,
        (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.lifecycle_status <> 'retired' AND a.monitoring_coverage = 'full' ${plantCond})::int AS monitored,
        (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.lifecycle_status <> 'retired' AND a.backup_status <> 'not_applicable' ${plantCond})::int AS backup_app,
        (SELECT count(*) FROM assets a WHERE a.site_id = s.id AND a.lifecycle_status <> 'retired' AND a.backup_status = 'current' ${plantCond})::int AS backup_cur,
        (SELECT count(*) FROM vulnerabilities v WHERE v.site_id = s.id AND v.status IN ('open','triaged','in_remediation','mitigated'))::int AS open_vulns,
        (SELECT count(*) FROM vulnerabilities v WHERE v.site_id = s.id AND v.severity = 'critical' AND v.status IN ('open','triaged','in_remediation','mitigated'))::int AS critical_vulns,
        (SELECT count(*) FROM alerts al WHERE al.site_id = s.id AND al.status NOT IN ('closed','suppressed'))::int AS open_alerts,
        (SELECT count(*) FROM v_risks r WHERE r.site_id = s.id AND r.status NOT IN ('closed','accepted') AND r.rating IN ('critical','high'))::int AS high_risks,
        (SELECT count(*) FROM collectors c WHERE c.site_id = s.id)::int AS col_total,
        (SELECT count(*) FROM collectors c WHERE c.site_id = s.id AND c.status = 'online')::int AS col_online
      FROM sites s WHERE s.org_id = $1 AND s.kind = 'site' AND ${ss} ORDER BY s.name`, p);
    const can = (m: string) => a.permissions.has(`${m}:read`);
    const rows = sites.map((s) => ({
      ...s,
      open_vulns: can('vulns') ? s.open_vulns : null, critical_vulns: can('vulns') ? s.critical_vulns : null,
      open_alerts: can('threats') ? s.open_alerts : null, high_risks: can('risks') ? s.high_risks : null,
      backup_coverage: s.backup_app ? `${Math.round((s.backup_cur / s.backup_app) * 100)}%` : 'No data',
      monitoring: s.assets ? `${Math.round((s.monitored / s.assets) * 100)}%` : 'No data',
      collectors: s.col_total ? `${s.col_online} of ${s.col_total}` : 'None registered',
    }));
    const [kpis, { posture, components }] = await Promise.all([computeKpis(a), postureSection(ctx)]);
    const exposed = can('vulns') ? (await fetchRows(ctx, 'assets', { criticality: ['critical', 'high'], vuln_count: { gt: 0 }, ...(ctx.plantId ? { plant_id: [ctx.plantId] } : {}) }, { sort: '-critical_vuln_count', max: 10 })).rows : [];
    const assets = (await fetchRows(ctx, 'assets', { lifecycle_status: { nin: ['retired'] }, ...(ctx.plantId ? { plant_id: [ctx.plantId] } : {}) })).rows;
    const one = rows.length === 1 ? rows[0] : null;
    const summary: string[] = [];
    summary.push(one ? `${one.site_name}: ${plural(one.assets, 'asset')} (${n(one.critical_assets)} critical), ${one.collectors === 'None registered' ? 'no collectors registered' : `${one.collectors} collectors online`}.`
      : `${plural(rows.length, 'site')} in scope with ${plural(rows.reduce((s, r) => s + r.assets, 0), 'asset')} in total.`);
    if (posture.score !== null) summary.push(`Posture score for this scope: ${posture.score}/100${posture.excluded.length ? ` (excluded for lack of data: ${posture.excluded.join(', ')})` : ''}.`);
    else summary.push('No posture score can be calculated for this scope: no component has data.');
    const worst = [...rows].filter((r) => r.critical_vulns !== null).sort((x, y) => (y.critical_vulns ?? 0) - (x.critical_vulns ?? 0))[0];
    if (!one && worst && worst.critical_vulns) summary.push(`${worst.site_name} carries the most open critical vulnerabilities (${n(worst.critical_vulns)}).`);
    const noCollectors = rows.filter((r) => r.col_total === 0 || r.col_online === 0);
    if (noCollectors.length) summary.push(`${plural(noCollectors.length, 'site')} without an online collector: ${noCollectors.map((r) => r.site_name).join(', ')} — passive visibility there may be incomplete.`);
    const recs: string[] = [];
    if (noCollectors.length) recs.push(`Restore or deploy passive collection at ${noCollectors.map((r) => r.site_name).join(', ')}.`);
    const unmanaged = rows.reduce((s, r) => s + r.unmanaged, 0);
    if (unmanaged) recs.push(`Identify and assign owners for ${plural(unmanaged, 'unmanaged or unidentified asset')}.`);
    if (exposed.length) recs.push(`Prioritise the ${plural(exposed.length, 'critical/high asset')} with open vulnerabilities listed below.`);
    return {
      subtitle: one ? one.site_name : undefined,
      executiveSummary: summary,
      kpis: [kpi('Posture score', posture.score === null ? null : `${posture.score}/100`), ...kpis.slice(0, 7).map((x) => kpi(x.label, x.value === null ? null : x.unit === '%' ? `${x.value}%` : x.value, undefined, x.tone))],
      charts: [
        { title: 'Posture components (score %)', type: 'hbar', data: posture.components.filter((c) => c.score !== null).map((c) => ({ label: c.label, value: c.score! })) },
        { title: 'Assets by category', type: 'hbar', data: countBy(assets, (r: any) => r.category_name ?? 'Uncategorised').slice(0, 10) },
        { title: 'Assets by criticality', type: 'donut', data: countBy(assets, (r: any) => r.criticality, SEV_ORDER) },
        ...(rows.length > 1 ? [{ title: 'Assets by site', type: 'hbar' as const, data: rows.map((r) => ({ label: r.site_name, value: r.assets })) }] : []),
      ],
      tables: [
        { key: 'sites', title: 'Site comparison', columns: SITE_COLUMNS, rows },
        { key: 'components', title: 'Posture score calculation', columns: COMPONENT_COLUMNS, rows: components, note: posture.method },
        { key: 'exposed', title: 'Most exposed critical assets', columns: [{ key: 'ref', label: 'Asset', width: 65 }, { key: 'name', label: 'Name' }, { key: 'criticality', label: 'Criticality', type: 'enum', width: 60 }, { key: 'zone_name', label: 'Zone' }, { key: 'vuln_count', label: 'Open vulns', type: 'number', width: 55 }, { key: 'critical_vuln_count', label: 'Critical', type: 'number', width: 45 }], rows: exposed },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), ...(ctx.plantId ? ['Plant filter: asset counts are limited to the plant; vulnerabilities, alerts and risks are counted for the plant’s site.'] : []),
        ...(['vulns', 'threats', 'risks'].filter((m) => !can(m)).length ? ['Columns for modules you cannot read are left blank.'] : [])],
      landscape: true,
    };
  },
};

export const EXECUTIVE_REPORTS = [executive, siteSecurity];
