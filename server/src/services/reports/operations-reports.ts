import { q } from '../../db/index.js';
import { humanize, type DocColumn } from '../../exports/doc.js';
import { countBy, CRIT_OPTS, daysBetween, F, fetchRows, fmtD, freshnessNotes, kpi, n, pct, plural, SEV_ORDER, sinceFilter } from './helpers.js';
import type { BuildCtx, ReportDefinition } from './types.js';

const c = (key: string, label: string, type?: DocColumn['type'], width?: number): DocColumn => ({ key, label, type, width });

/** Bucket timestamps into days (≤ 31 days) or ISO weeks; empty buckets are real zeros because every event is counted. */
function timeBuckets(ctx: BuildCtx, dates: (string | null)[]) {
  const days = ctx.period.days ?? 365;
  const weekly = days > 31;
  const start = ctx.period.from ?? new Date(Date.now() - 365 * 86400_000);
  const step = (weekly ? 7 : 1) * 86400_000;
  const count = Math.ceil((Date.now() - start.getTime()) / step);
  const buckets = Array.from({ length: Math.min(count, 60) }, (_, i) => ({ label: fmtD(new Date(start.getTime() + i * step)).slice(0, 6), value: 0 }));
  for (const d of dates) {
    if (!d) continue;
    const i = Math.floor((new Date(d).getTime() - start.getTime()) / step);
    if (i >= 0 && i < buckets.length) buckets[i].value++;
  }
  return { data: buckets, weekly };
}

// ------------------------------------------------------------------ Alerts & incidents
const ALERT_COLS: DocColumn[] = [
  c('ref', 'Alert', 'text', 58), c('title', 'Title'), c('severity', 'Severity', 'enum', 52), c('category', 'Category', 'enum'), c('status', 'Status', 'enum'),
  c('site_name', 'Site'), c('asset_names', 'Affected assets'), c('first_seen', 'First seen', 'datetime'), c('last_seen', 'Last seen', 'datetime'),
  c('occurrence_count', 'Occurrences', 'number', 50), c('owner_name', 'Owner'), c('outcome', 'Outcome', 'enum'), c('incident_ref', 'Incident', 'text', 58),
];

const alertsIncidents: ReportDefinition = {
  key: 'alerts_incidents', name: 'Alerts and incidents', module: 'threats', category: 'operations',
  description: 'Detection activity, triage outcomes and incidents with their operational and safety impact.',
  audience: 'SOC, OT security operations, incident managers',
  filters: [F.site, F.severity(), F.status(['new', 'acknowledged', 'investigating', 'escalated', 'suppressed', 'closed']), F.period],
  extraTables: [{ key: 'incidents', title: 'Incidents' }],
  mainTable: { key: 'alerts', title: 'Alerts', columns: ALERT_COLS, defaultColumns: ['ref', 'title', 'severity', 'category', 'status', 'site_name', 'first_seen', 'owner_name', 'outcome'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'alerts', { severity: f.severity, status: f.status, first_seen: sinceFilter(ctx) }, { sort: '-first_seen' });
    const canInc = ctx.auth.permissions.has('incidents:read');
    const incidents = canInc ? (await fetchRows<any>(ctx, 'incidents', { detected_at: sinceFilter(ctx), ...(f.severity?.length ? { severity: f.severity.filter((s) => s !== 'info') } : {}) }, { sort: '-detected_at' })).rows : [];
    const hi = rows.filter((r) => ['critical', 'high'].includes(r.severity));
    const open = rows.filter((r) => !['closed', 'suppressed'].includes(r.status));
    const untriaged = rows.filter((r) => r.status === 'new');
    const closed = rows.filter((r) => r.status === 'closed');
    const tp = closed.filter((r) => r.outcome === 'true_positive').length;
    const fp = closed.filter((r) => ['false_positive', 'benign'].includes(r.outcome)).length;
    const openInc = incidents.filter((r) => r.status !== 'closed');
    const opImpact = incidents.filter((r) => ['degraded', 'partial_outage', 'full_outage'].includes(r.operational_impact));
    const safety = incidents.filter((r) => ['potential', 'actual'].includes(r.safety_impact));
    const tb = timeBuckets(ctx, rows.map((r) => r.first_seen));
    const summary = [
      `${plural(rows.length, 'alert')} raised in the ${ctx.period.label.toLowerCase()}; ${n(hi.length)} critical or high. ${n(open.length)} remain open and ${n(untriaged.length)} have not been triaged.`,
      closed.length ? `${plural(closed.length, 'alert')} closed: ${n(tp)} true positive, ${n(fp)} benign or false positive.` : 'No alerts in the period have been closed with a documented outcome.',
      ...(canInc ? [incidents.length ? `${plural(incidents.length, 'incident')} declared; ${n(openInc.length)} still open, ${n(opImpact.length)} with operational impact and ${n(safety.length)} with potential or actual safety impact.` : 'No incidents were declared in the period.'] : ['Incident data is not included (requires the Incidents “View” permission).']),
    ];
    const recs: string[] = [];
    if (untriaged.filter((r) => ['critical', 'high'].includes(r.severity)).length) recs.push(`Triage the ${plural(untriaged.filter((r) => ['critical', 'high'].includes(r.severity)).length, 'critical/high alert')} still in “new” state.`);
    if (closed.length >= 10 && fp / closed.length > 0.5) recs.push('More than half of closed alerts were benign or false positives — review detection rule tuning and suppression rules.');
    if (openInc.length) recs.push(`Track recovery milestones for the ${plural(openInc.length, 'open incident')}.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Alerts', rows.length), kpi('Critical / high', hi.length, undefined, hi.length ? 'warn' : 'good'), kpi('Open', open.length), kpi('Untriaged', untriaged.length, undefined, untriaged.length ? 'warn' : 'good'),
        ...(canInc ? [kpi('Incidents', incidents.length), kpi('Open incidents', openInc.length, undefined, openInc.length ? 'warn' : 'good'), kpi('Safety impact', safety.length, 'Potential or actual', safety.length ? 'bad' : 'good')] : []),
      ],
      charts: [
        { title: `Alerts per ${tb.weekly ? 'week' : 'day'}`, type: 'bar', data: tb.data },
        { title: 'Alerts by severity', type: 'donut', data: countBy(rows, (r) => r.severity, SEV_ORDER) },
        { title: 'Alerts by category', type: 'donut', data: countBy(rows, (r) => r.category) },
        { title: 'Outcomes of closed alerts', type: 'donut', data: countBy(closed, (r) => r.outcome) },
      ],
      tables: [
        { key: 'alerts', title: 'Alerts', columns: ALERT_COLS, rows },
        { key: 'incidents', title: 'Incidents', columns: [c('ref', 'Incident', 'text', 58), c('title', 'Title'), c('severity', 'Severity', 'enum', 52), c('status', 'Status', 'enum'), c('site_name', 'Site'), c('operational_impact', 'Operational impact', 'enum'), c('safety_impact', 'Safety impact', 'enum'), c('detected_at', 'Detected', 'datetime'), c('contained_at', 'Contained', 'datetime'), c('closed_at', 'Closed', 'datetime'), c('owner_name', 'Owner')], rows: incidents },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Alerts are counted by first-seen date; incidents by detection date.'],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Access reviews & vendor sessions
const ACC_COLS: DocColumn[] = [
  c('ref', 'ID', 'text', 52), c('username', 'Account'), c('display_name', 'Display name'), c('account_type', 'Type', 'enum'), c('privilege', 'Privilege', 'enum'),
  c('system', 'System'), c('site_name', 'Site'), c('owner_name', 'Owner'), c('mfa_status', 'MFA', 'enum'), c('status', 'Status', 'enum'),
  c('last_used_at', 'Last used', 'datetime'), c('dormant_candidate', 'Dormant 90d+', 'bool', 45), c('last_recertified', 'Last recertified', 'date'),
  c('next_recertification', 'Next recertification', 'date'), c('recert_overdue', 'Recert overdue', 'bool', 48), c('recert_outcome', 'Outcome', 'enum'),
];
const PRIV = ['administrator', 'engineer'];

const accessReviews: ReportDefinition = {
  key: 'access_reviews', name: 'Access reviews and vendor sessions', module: 'access', category: 'operations',
  description: 'Privileged and shared OT accounts, MFA coverage, recertification status and vendor remote-access activity.',
  audience: 'Access reviewers, auditors, OT security',
  filters: [F.site, F.owner, F.status(['active', 'dormant', 'disabled', 'pending_revocation', 'revoked']), F.period],
  extraTables: [{ key: 'vendors', title: 'Vendor identities' }, { key: 'sessions', title: 'Remote sessions in period' }],
  mainTable: { key: 'accounts', title: 'OT accounts', columns: ACC_COLS, defaultColumns: ['ref', 'username', 'account_type', 'privilege', 'system', 'site_name', 'mfa_status', 'status', 'last_used_at', 'recert_overdue'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'ot_accounts', { owner_id: f.owner, status: f.status }, { sort: 'username' });
    const vendors = (await fetchRows<any>(ctx, 'vendor_identities', {}, { sort: 'access_expires' })).rows;
    const sessions = (await fetchRows<any>(ctx, 'access_sessions', { started_at: sinceFilter(ctx) }, { sort: '-started_at' })).rows;
    const active = rows.filter((r) => r.status === 'active');
    const priv = active.filter((r) => PRIV.includes(r.privilege));
    const privNoMfa = priv.filter((r) => !['enforced', 'enabled'].includes(r.mfa_status));
    const shared = active.filter((r) => ['shared', 'default'].includes(r.account_type));
    const dormant = active.filter((r) => r.dormant_candidate);
    const overdue = rows.filter((r) => r.recert_overdue);
    const vendorActive = vendors.filter((v) => v.status === 'active');
    const vendorExpiredActive = vendors.filter((v) => v.status === 'active' && v.expired);
    const vendorSessions = sessions.filter((s) => s.identity_type === 'vendor');
    const flagged = sessions.filter((s) => ['flagged', 'terminated'].includes(s.outcome));
    const summary = [
      `${plural(active.length, 'active OT account')} in scope; ${n(priv.length)} privileged (administrator or engineer).`,
      priv.length ? `${n(privNoMfa.length)} of ${n(priv.length)} active privileged accounts are not protected by MFA (${pct(priv.length - privNoMfa.length, priv.length)}% covered).` : 'No active privileged accounts are recorded.',
      `${plural(shared.length, 'shared or default account')} active; ${plural(dormant.length, 'account')} unused for 90+ days; ${plural(overdue.length, 'account')} overdue for recertification.`,
      `${plural(vendorActive.length, 'vendor identity', 'vendor identities')} active${vendorExpiredActive.length ? `, ${n(vendorExpiredActive.length)} past their access expiry date but still active` : ''}.`,
      `${plural(sessions.length, 'remote session')} in the ${ctx.period.label.toLowerCase()} (${n(vendorSessions.length)} by vendors); ${n(flagged.length)} flagged or terminated.`,
    ];
    const recs: string[] = [];
    if (privNoMfa.length) recs.push(`Enable MFA (or document compensating controls where the system cannot support it) for ${plural(privNoMfa.length, 'privileged account')}.`);
    if (dormant.length) recs.push(`Disable or justify the ${plural(dormant.length, 'dormant account')}.`);
    if (overdue.length) recs.push(`Complete overdue recertification for ${plural(overdue.length, 'account')}.`);
    if (vendorExpiredActive.length) recs.push(`Suspend vendor identities whose approved access has expired (${n(vendorExpiredActive.length)}).`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Active accounts', active.length), kpi('Privileged', priv.length), kpi('Privileged without MFA', privNoMfa.length, undefined, privNoMfa.length ? 'bad' : 'good'),
        kpi('Shared / default', shared.length, undefined, shared.length ? 'warn' : 'good'), kpi('Recert overdue', overdue.length, undefined, overdue.length ? 'warn' : 'good'),
        kpi('Vendor sessions', vendorSessions.length, ctx.period.label), kpi('Flagged sessions', flagged.length, undefined, flagged.length ? 'warn' : 'good'),
      ],
      charts: [
        { title: 'Active accounts by privilege', type: 'donut', data: countBy(active, (r) => r.privilege) },
        { title: 'MFA status (active privileged)', type: 'donut', data: countBy(priv, (r) => r.mfa_status) },
        { title: 'Sessions by identity type', type: 'bar', data: countBy(sessions, (r) => r.identity_type) },
        { title: 'Recertification outcome', type: 'donut', data: countBy(rows.filter((r) => r.recert_outcome), (r) => r.recert_outcome) },
      ],
      tables: [
        { key: 'accounts', title: 'OT accounts', columns: ACC_COLS, rows },
        { key: 'vendors', title: 'Vendor identities', columns: [c('ref', 'ID', 'text', 52), c('vendor', 'Vendor'), c('name', 'Name'), c('sponsor_name', 'Sponsor'), c('site_name', 'Site'), c('asset_count', 'Assets in scope', 'number', 50), c('mfa_status', 'MFA', 'enum'), c('access_expires', 'Access expires', 'date'), c('nda_on_file', 'NDA', 'bool', 36), c('status', 'Status', 'enum')], rows: vendors },
        { key: 'sessions', title: 'Remote sessions in period', columns: [c('ref', 'Session', 'text', 58), c('identity_label', 'Identity'), c('identity_type', 'Type', 'enum'), c('asset_name', 'Asset'), c('site_name', 'Site'), c('protocol', 'Protocol'), c('source_platform', 'Platform'), c('started_at', 'Started', 'datetime'), c('duration_minutes', 'Minutes', 'number', 42), c('outcome', 'Outcome', 'enum')], rows: sessions },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Session metadata is imported from connected remote-access platforms; OT Security Operations does not broker or record sessions itself.'],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Configuration drift
const CFG_COLS: DocColumn[] = [
  c('ref', 'ID', 'text', 52), c('name', 'Configuration'), c('asset_name', 'Asset'), c('config_type', 'Type', 'enum'), c('site_name', 'Site'), c('baseline_name', 'Baseline'),
  c('drift_status', 'Drift', 'enum'), c('compliance_score', 'Compliance %', 'number', 50), c('current_version', 'Version', 'number', 40),
  c('last_collected_at', 'Last collected', 'datetime'), c('backup_available', 'Backup', 'bool', 40), c('owner_name', 'Owner'),
];

const configDrift: ReportDefinition = {
  key: 'config_drift', name: 'Configuration drift', module: 'config', category: 'operations',
  description: 'Configuration baseline compliance, drift and the authorisation status of detected changes.',
  audience: 'Plant engineers, change managers, auditors',
  filters: [F.site, F.owner, F.status(['compliant', 'drifted', 'unknown', 'exception']), F.period],
  extraTables: [{ key: 'changes', title: 'Detected changes in period' }],
  mainTable: { key: 'items', title: 'Configuration items', columns: CFG_COLS, defaultColumns: ['ref', 'name', 'asset_name', 'config_type', 'baseline_name', 'drift_status', 'compliance_score', 'last_collected_at', 'backup_available'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'config_items', { owner_id: f.owner, drift_status: f.status }, { sort: '-last_collected_at' });
    const changes = (await fetchRows<any>(ctx, 'config_changes', { detected_at: sinceFilter(ctx) }, { sort: '-detected_at' })).rows;
    const drifted = rows.filter((r) => r.drift_status === 'drifted');
    const compliant = rows.filter((r) => r.drift_status === 'compliant');
    const unknown = rows.filter((r) => r.drift_status === 'unknown' || !r.drift_status);
    const noBackup = rows.filter((r) => !r.backup_available);
    const stale = rows.filter((r) => { const d = daysBetween(r.last_collected_at); return d === null || d > 30; });
    const unauth = changes.filter((r) => r.authorised === 'unauthorised');
    const unrev = changes.filter((r) => r.status === 'unreviewed');
    const assessed = rows.length - unknown.length;
    const summary = [
      `${plural(rows.length, 'configuration item')} tracked: ${n(compliant.length)} compliant with baseline, ${n(drifted.length)} drifted, ${n(unknown.length)} unknown${assessed ? ` (${pct(compliant.length, assessed)}% compliant of those assessed)` : ''}.`,
      `${plural(changes.length, 'configuration change')} detected in the ${ctx.period.label.toLowerCase()}: ${n(unauth.length)} unauthorised, ${n(changes.filter((r) => r.authorised === 'unknown').length)} with unknown authorisation, ${n(unrev.length)} not yet reviewed.`,
      `${plural(noBackup.length, 'configuration')} without an available backup; ${plural(stale.length, 'configuration')} not collected in the last 30 days.`,
    ];
    const recs: string[] = [];
    if (unauth.length) recs.push(`Investigate the ${plural(unauth.length, 'unauthorised change')} and either link an approved change request or revert.`);
    if (drifted.length) recs.push(`Remediate drift on ${plural(drifted.length, 'configuration')} or record a time-limited baseline exception.`);
    if (noBackup.length) recs.push(`Capture backups for ${plural(noBackup.length, 'configuration')} without one.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Configurations', rows.length), kpi('Drifted', drifted.length, undefined, drifted.length ? 'warn' : 'good'), kpi('Unknown drift', unknown.length),
        kpi(`Changes (${ctx.period.key})`, changes.length), kpi('Unauthorised changes', unauth.length, undefined, unauth.length ? 'bad' : 'good'),
        kpi('Unreviewed changes', unrev.length, undefined, unrev.length ? 'warn' : 'good'), kpi('No backup', noBackup.length, undefined, noBackup.length ? 'warn' : 'good'),
      ],
      charts: [
        { title: 'Drift status', type: 'donut', data: countBy(rows, (r) => r.drift_status) },
        { title: 'Change authorisation', type: 'donut', data: countBy(changes, (r) => r.authorised) },
        { title: 'Change review status', type: 'bar', data: countBy(changes, (r) => r.status, ['unreviewed', 'investigating', 'accepted', 'reverted']) },
        { title: 'Drifted configurations by type', type: 'hbar', data: countBy(drifted, (r) => r.config_type) },
      ],
      tables: [
        { key: 'items', title: 'Configuration items', columns: CFG_COLS, rows },
        { key: 'changes', title: 'Detected changes in period', columns: [c('ref', 'ID', 'text', 52), c('summary', 'Change'), c('asset_name', 'Asset'), c('site_name', 'Site'), c('from_version', 'From', 'number', 34), c('to_version', 'To', 'number', 34), c('detected_at', 'Detected', 'datetime'), c('authorised', 'Authorisation', 'enum'), c('change_ref', 'Change request'), c('status', 'Review', 'enum'), c('owner_name', 'Owner')], rows: changes },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Drift is evaluated against the assigned secure baseline at the latest collection; items without a baseline are reported as unknown.'],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Backup coverage & restore testing
const BAK_COLS: DocColumn[] = [
  c('ref', 'ID', 'text', 52), c('asset_name', 'Asset'), c('category_name', 'Category'), c('criticality', 'Criticality', 'enum', 58), c('site_name', 'Site'),
  c('backup_type', 'Backup type', 'enum'), c('source', 'Source'), c('last_success_at', 'Last successful backup', 'datetime'), c('days_since_success', 'Days since', 'number', 42),
  c('status', 'Backup status', 'enum'), c('integrity_status', 'Integrity', 'enum'), c('encryption_status', 'Encryption', 'enum'),
  c('restore_status', 'Restore verified', 'enum'), c('restore_verified_at', 'Restore verified at', 'datetime'), c('owner_name', 'Owner'),
];

const backupCoverage: ReportDefinition = {
  key: 'backup_coverage', name: 'Backup coverage and restore testing', module: 'backups', category: 'operations',
  description: 'Backup completion versus verified restore capability, with restore test results and gaps on critical assets.',
  audience: 'Plant engineers, recovery owners, auditors',
  filters: [F.site, { key: 'criticality', label: 'Asset criticality', options: CRIT_OPTS }, F.owner, F.status(['succeeded', 'failed', 'missing', 'stale', 'unknown']), F.period],
  extraTables: [{ key: 'tests', title: 'Restore tests in period' }],
  mainTable: { key: 'backups', title: 'Backup records', columns: BAK_COLS, defaultColumns: ['asset_name', 'criticality', 'site_name', 'backup_type', 'last_success_at', 'status', 'integrity_status', 'restore_status', 'restore_verified_at'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'backup_records', { criticality: f.criticality, owner_id: f.owner, status: f.status }, { sort: 'last_success_at' });
    const tests = (await fetchRows<any>(ctx, 'restore_tests', ctx.period.from ? { scheduled_for: { gte: ctx.period.from.toISOString().slice(0, 10) } } : {}, { sort: '-scheduled_for' })).rows;
    const ok = rows.filter((r) => r.status === 'succeeded');
    const failed = rows.filter((r) => r.status === 'failed');
    const staleMissing = rows.filter((r) => ['stale', 'missing'].includes(r.status));
    const unknown = rows.filter((r) => r.status === 'unknown');
    const verified = rows.filter((r) => r.restore_status === 'verified');
    const notTested = rows.filter((r) => r.restore_status === 'not_tested' || !r.restore_status);
    const restoreProblem = rows.filter((r) => ['failed', 'overdue'].includes(r.restore_status));
    const critRows = rows.filter((r) => ['critical', 'high'].includes(r.criticality));
    const critGap = critRows.filter((r) => r.status !== 'succeeded' || r.restore_status !== 'verified');
    const unenc = rows.filter((r) => r.encryption_status === 'unencrypted');
    const performed = tests.filter((t) => ['passed', 'passed_with_issues', 'failed'].includes(t.result));
    const summary = [
      `${plural(rows.length, 'backup record')} in scope: backup completed for ${n(ok.length)} (${pct(ok.length, rows.length) ?? 0}%), failed for ${n(failed.length)}, stale or missing for ${n(staleMissing.length)}, unknown for ${n(unknown.length)}.`,
      `Restore verified for ${n(verified.length)} (${pct(verified.length, rows.length) ?? 0}%) — a completed backup is not evidence that it can be restored. ${n(notTested.length)} have never been restore-tested; ${n(restoreProblem.length)} have a failed or overdue restore test.`,
      critRows.length ? `${n(critGap.length)} of ${n(critRows.length)} critical/high-criticality backups lack either a current successful backup or a verified restore.` : 'No critical or high-criticality backups are in scope.',
      `${plural(performed.length, 'restore test')} performed in the ${ctx.period.label.toLowerCase()}: ${n(performed.filter((t) => t.result === 'passed').length)} passed, ${n(performed.filter((t) => t.result === 'passed_with_issues').length)} passed with issues, ${n(performed.filter((t) => t.result === 'failed').length)} failed.`,
      ...(unenc.length ? [`${plural(unenc.length, 'backup')} stored unencrypted.`] : []),
    ];
    const recs: string[] = [];
    if (critGap.length) recs.push(`Close backup or restore-verification gaps on the ${plural(critGap.length, 'critical/high asset')} first.`);
    if (failed.length) recs.push(`Investigate the ${plural(failed.length, 'failed backup')} (see failure reasons in the detailed data).`);
    if (notTested.length) recs.push(`Schedule restore tests for ${plural(notTested.length, 'backup')} never tested.`);
    if (unenc.length) recs.push(`Encrypt the ${plural(unenc.length, 'unencrypted backup')} at rest.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Backup records', rows.length), kpi('Backup completed', ok.length, `${pct(ok.length, rows.length) ?? 0}%`, 'good'),
        kpi('Failed / stale / missing', failed.length + staleMissing.length, undefined, failed.length + staleMissing.length ? 'bad' : 'good'),
        kpi('Restore verified', verified.length, `${pct(verified.length, rows.length) ?? 0}% — reported separately`), kpi('Never restore-tested', notTested.length, undefined, notTested.length ? 'warn' : 'good'),
        kpi('Critical/high gaps', critGap.length, undefined, critGap.length ? 'bad' : 'good'),
      ],
      charts: [
        { title: 'Backup status (completed)', type: 'donut', data: countBy(rows, (r) => r.status) },
        { title: 'Restore verification', type: 'donut', data: countBy(rows, (r) => r.restore_status) },
        { title: 'Restore test results', type: 'bar', data: countBy(tests, (t) => t.result, ['scheduled', 'passed', 'passed_with_issues', 'failed', 'cancelled']) },
        { title: 'Days since last successful backup', type: 'bar', data: ['≤ 7', '8–30', '31–90', '> 90', 'Never'].map((b) => ({ label: b, value: rows.filter((r) => { const d = r.last_success_at ? daysBetween(r.last_success_at)! : null; return b === 'Never' ? d === null : d !== null && (b === '≤ 7' ? d <= 7 : b === '8–30' ? d > 7 && d <= 30 : b === '31–90' ? d > 30 && d <= 90 : d > 90); }).length })) },
      ],
      tables: [
        { key: 'backups', title: 'Backup records', columns: BAK_COLS, rows },
        { key: 'tests', title: 'Restore tests in period', columns: [c('ref', 'Test', 'text', 52), c('asset_name', 'Asset'), c('site_name', 'Site'), c('scheduled_for', 'Scheduled', 'date'), c('performed_at', 'Performed', 'datetime'), c('result', 'Result', 'enum'), c('actual_restore_minutes', 'Restore minutes', 'number', 50), c('tester_name', 'Tester')], rows: tests },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), '“Backup completed” and “Restore verified” are separate measures; restore verification is set only by a passed restore test.'],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Platform & collector health
const COL_COLS: DocColumn[] = [
  c('name', 'Collector'), c('site_name', 'Site'), c('status', 'Status', 'enum'), c('is_demo', 'Demonstration', 'bool', 55), c('version', 'Version'), c('latest_version', 'Latest'),
  c('update_status', 'Update', 'enum'), c('last_heartbeat', 'Last heartbeat', 'datetime'), c('mode', 'Mode', 'enum'), c('connectivity', 'Connectivity', 'enum'),
];

const platformHealth: ReportDefinition = {
  key: 'platform_health', name: 'Platform and collector health', module: 'integrations', category: 'operations',
  description: 'Collector heartbeat and version status, integration health, background job failures and email delivery.',
  audience: 'Platform administrators',
  filters: [F.site, F.period],
  extraTables: [{ key: 'integrations', title: 'Integrations' }],
  mainTable: { key: 'collectors', title: 'Collectors', columns: COL_COLS, defaultColumns: COL_COLS.map((x) => x.key) },
  build: async (ctx) => {
    const a = ctx.auth;
    const { rows } = await fetchRows<any>(ctx, 'collectors', {}, { sort: 'name' });
    const integrations = (await fetchRows<any>(ctx, 'integrations', {}, { sort: 'name' })).rows;
    const online = rows.filter((r) => r.status === 'online');
    const down = rows.filter((r) => ['offline', 'degraded'].includes(r.status));
    const demo = rows.filter((r) => r.is_demo);
    const outdated = rows.filter((r) => r.latest_version && r.version && r.version !== r.latest_version);
    const configured = integrations.filter((i) => i.status !== 'not_configured' && i.status !== 'disabled');
    const errored = integrations.filter((i) => ['error', 'degraded'].includes(i.status));
    const admin = a.permissions.has('admin:read');
    let jobs: { label: string; value: number }[] = [];
    let email: { label: string; value: number }[] = [];
    if (admin) {
      const since = (ctx.period.from ?? new Date(0)).toISOString();
      jobs = (await q<any>(`SELECT status AS label, count(*)::int AS value FROM jobs WHERE org_id = $1 AND created_at >= $2 GROUP BY status`, [a.orgId, since])).map((r) => ({ ...r, value: Number(r.value) }));
      email = (await q<any>(`SELECT status AS label, count(*)::int AS value FROM email_log WHERE org_id = $1 AND created_at >= $2 GROUP BY status`, [a.orgId, since])).map((r) => ({ ...r, value: Number(r.value) }));
    }
    const failedJobs = jobs.find((j) => j.label === 'failed')?.value ?? 0;
    const summary = [
      rows.length ? `${n(online.length)} of ${plural(rows.length, 'collector')} online; ${n(down.length)} offline or degraded${demo.length ? `; ${n(demo.length)} are demonstration collectors producing synthetic data` : ''}.` : 'No collectors are registered in scope.',
      ...(rows.length ? [outdated.length ? `${plural(outdated.length, 'collector')} run an older version than the latest available.` : 'All collectors with version information are on the latest version.'] : []),
      `${plural(configured.length, 'integration')} configured; ${n(errored.length)} reporting errors or degraded operation.`,
      admin ? `${plural(failedJobs, 'background job')} failed in the ${ctx.period.label.toLowerCase()}; email delivery: ${email.map((e) => `${humanize(e.label)} ${n(e.value)}`).join(', ') || 'no emails'}.` : 'Job and email statistics require the Administration “View” permission and are not included.',
    ];
    const recs: string[] = [];
    if (down.length) recs.push(`Restore connectivity for ${down.map((d) => d.name).join(', ')}; data from these sites may be stale.`);
    if (outdated.length) recs.push(`Plan collector updates for ${plural(outdated.length, 'collector')}.`);
    if (errored.length) recs.push(`Review errors on ${errored.map((i) => i.name).join(', ')}.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Collectors online', rows.length ? `${online.length} / ${rows.length}` : null), kpi('Offline / degraded', down.length, undefined, down.length ? 'bad' : 'good'),
        kpi('Demonstration collectors', demo.length), kpi('Integrations configured', configured.length), kpi('Integration errors', errored.length, undefined, errored.length ? 'warn' : 'good'),
        ...(admin ? [kpi(`Failed jobs (${ctx.period.key})`, failedJobs, undefined, failedJobs ? 'warn' : 'good')] : []),
      ],
      charts: [
        { title: 'Collectors by status', type: 'donut', data: countBy(rows, (r) => r.status) },
        { title: 'Integrations by status', type: 'donut', data: countBy(integrations, (r) => r.status) },
        ...(admin ? [{ title: 'Background jobs', type: 'bar' as const, data: jobs }, { title: 'Email delivery', type: 'donut' as const, data: email }] : []),
      ],
      tables: [
        { key: 'collectors', title: 'Collectors', columns: COL_COLS, rows },
        { key: 'integrations', title: 'Integrations', columns: [c('name', 'Integration'), c('category', 'Category', 'enum'), c('provider', 'Provider'), c('support_level', 'Support', 'enum'), c('status', 'Status', 'enum'), c('last_sync_at', 'Last sync', 'datetime'), c('last_success_at', 'Last success', 'datetime'), c('error_count', 'Errors', 'number', 40)], rows: integrations },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Collector status is derived from heartbeats; a collector that has not sent a heartbeat for 15 minutes is marked offline.'],
      landscape: true,
    };
  },
};

export const OPERATIONS_REPORTS = [alertsIncidents, accessReviews, configDrift, backupCoverage, platformHealth];
