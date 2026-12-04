import type { DocColumn } from '../../exports/doc.js';
import { dashboardData, type Comparison } from '../../routes/dashboard.js';
import { F, fmtD, freshnessNotes, kpi, n, SEV_ORDER, snapshotNote } from './helpers.js';
import type { ReportDefinition } from './types.js';

const c = (key: string, label: string, type?: DocColumn['type'], width?: number): DocColumn => ({ key, label, type, width });
const IND: DocColumn[] = [c('label', 'Indicator'), c('value', 'Current value'), c('comparison', 'Change vs comparison'), c('definition', 'Definition')];

/** Dashboard export: the same dataset the dashboard renders (dashboardData), as a PDF/Excel snapshot. */
const dashboardSnapshot: ReportDefinition = {
  key: 'dashboard_snapshot', name: 'Dashboard snapshot', module: 'dashboard', category: 'dashboard', hidden: true,
  description: 'Point-in-time export of the security dashboard for the selected scope, period and comparison.',
  audience: 'Dashboard users',
  filters: [F.site, F.period],
  extraTables: [
    { key: 'components', title: 'Posture score calculation' }, { key: 'exposed', title: 'Most exposed critical assets' },
    { key: 'maintenance', title: 'Upcoming maintenance windows' }, { key: 'approvals', title: 'Pending approvals' }, { key: 'compliance', title: 'Compliance progress' },
  ],
  mainTable: { key: 'indicators', title: 'Key indicators', columns: IND, defaultColumns: IND.map((x) => x.key) },
  build: async (ctx) => {
    const period = ctx.filters.period && ctx.filters.period !== 'all' ? ctx.filters.period : '30d';
    const cmp: Comparison = ctx.filters.comparison ?? 'previous';
    const d = await dashboardData(ctx.auth, period, cmp);
    const w = d.widgets as Record<string, any>;
    const cmpLabel = cmp === 'none' ? 'off' : cmp === 'yoy' ? `same date last year (${d.comparison.date})` : `start of period (${d.comparison.date})`;
    const indicators = d.kpis.map((k) => {
      const dl = d.deltas[k.key];
      return {
        label: k.label, value: k.value === null ? 'No data' : k.unit === '%' ? `${k.value}%` : n(k.value),
        comparison: dl?.value == null ? (dl?.reason ?? 'No comparison data') : `${dl.value > 0 ? '+' : ''}${dl.value}${k.unit === '%' ? ' pts' : ''}`,
        definition: k.definition,
      };
    });
    const ps = d.series.posture_score ?? [];
    const pts = d.days.map((day, i) => ({ label: fmtD(day).slice(0, 6), value: ps[i] })).filter((x) => x.value !== null) as { label: string; value: number }[];
    const step = Math.max(1, Math.ceil(pts.length / 12));
    const summary: string[] = [
      d.posture.score === null ? 'No posture score: no component has data for this scope.' : `Posture score ${d.posture.score}/100${d.posture.excluded.length ? `; excluded for lack of data: ${d.posture.excluded.join(', ')}` : ''}.`,
      `Comparison: ${cmpLabel}. Changes are shown only where recorded snapshots exist at both dates.`,
      d.freshness.collectors ? `${d.freshness.online} of ${d.freshness.collectors} collectors online${d.freshness.demoCount ? ` (${d.freshness.demoCount} demonstration)` : ''}; ${d.freshness.sitesCovered} of ${d.freshness.sites} sites have an online collector.` : 'No collectors are registered for this scope.',
    ];
    return {
      executiveSummary: summary,
      kpis: [kpi('Posture score', d.posture.score === null ? null : `${d.posture.score}/100`), ...d.kpis.map((k) => kpi(k.label, k.value === null ? null : k.unit === '%' ? `${k.value}%` : k.value, d.deltas[k.key]?.value != null ? `${d.deltas[k.key].value! > 0 ? '+' : ''}${d.deltas[k.key].value} vs comparison` : undefined, k.tone))],
      charts: [
        { title: 'Posture components (score %)', type: 'hbar', data: d.posture.components.filter((x) => x.score !== null).map((x) => ({ label: x.label, value: x.score! })), note: d.posture.method },
        ...(d.snapshots.scoped || pts.length < 2 ? [] : [{ title: 'Posture score trend', type: 'line' as const, data: pts.filter((_, i) => i % step === 0 || i === pts.length - 1), note: pts.length < 2 ? 'Not enough recorded snapshots for a trend.' : 'Recorded daily snapshots only.' }]),
        ...(w.vulnSeverity ? [{ title: 'Open vulnerabilities by severity', type: 'donut' as const, data: [...w.vulnSeverity].sort((x: any, y: any) => SEV_ORDER.indexOf(x.label) - SEV_ORDER.indexOf(y.label)) }] : []),
        ...(w.assetsByCategory ? [{ title: 'Assets by category', type: 'hbar' as const, data: w.assetsByCategory.slice(0, 10).map((x: any) => ({ label: x.label, value: x.value })) }] : []),
        ...(w.alertTrend ? [{ title: `Alerts per ${w.alertTrendUnit}`, type: 'bar' as const, data: w.alertTrend.slice(-16).map((x: any) => ({ label: fmtD(x.day).slice(0, 6), value: x.alerts })) }] : []),
        ...(w.backups ? [{ title: 'Backups: completed vs restore verified', type: 'bar' as const, data: [{ label: 'Backup completed', value: w.backups.succeeded }, { label: 'Restore verified', value: w.backups.restore_verified }, { label: 'Failed', value: w.backups.failed }, { label: 'Stale / missing', value: w.backups.stale }] }] : []),
      ],
      tables: [
        { key: 'indicators', title: 'Key indicators', columns: IND, rows: indicators },
        { key: 'components', title: 'Posture score calculation', columns: [c('label', 'Component'), c('weight', 'Weight', 'number', 45), c('score', 'Score %', 'number', 50), c('numerator', 'Numerator', 'number', 60), c('denominator', 'Denominator', 'number', 65), c('explanation', 'How it is measured')], rows: d.posture.components, note: d.posture.method },
        { key: 'exposed', title: 'Most exposed critical assets', columns: [c('ref', 'Asset', 'text', 62), c('name', 'Name'), c('criticality', 'Criticality', 'enum', 58), c('site_name', 'Site'), c('vuln_count', 'Open vulns', 'number', 50), c('critical_vuln_count', 'Critical', 'number', 45), c('open_alerts', 'Open alerts', 'number', 50)], rows: w.topExposed ?? [] },
        { key: 'maintenance', title: 'Upcoming maintenance windows', columns: [c('ref', 'ID', 'text', 45), c('title', 'Title'), c('kind', 'Type', 'enum'), c('site_name', 'Site'), c('starts_at', 'Starts', 'datetime'), c('ends_at', 'Ends', 'datetime'), c('site_timezone', 'Site timezone'), c('status', 'Status', 'enum')], rows: w.maintenance ?? [] },
        { key: 'approvals', title: 'Pending approvals', columns: [c('ref', 'ID', 'text', 50), c('title', 'Title'), c('subject_type', 'Type', 'enum'), c('current_stage_name', 'Stage'), c('requested_by_name', 'Requested by'), c('created_at', 'Requested', 'datetime'), c('expires_at', 'Expires', 'datetime')], rows: w.approvals ?? [] },
        { key: 'compliance', title: 'Compliance progress (not a certification)', columns: [c('name', 'Framework'), c('applicable_count', 'Applicable', 'number'), c('assessed_count', 'Assessed', 'number'), c('effective_count', 'Effective / partial', 'number'), c('implemented_count', 'Implemented', 'number')], rows: w.compliance ?? [] },
      ],
      recommendations: [],
      dataNotes: [...await freshnessNotes(ctx), d.snapshots.scoped ? 'Trends and comparisons are not shown for site-scoped views: snapshots are recorded organisation-wide.' : await snapshotNote(ctx.auth.orgId)],
      landscape: false,
    };
  },
};

export const DASHBOARD_REPORTS = [dashboardSnapshot];
