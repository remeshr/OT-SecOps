import { humanize, type DocColumn } from '../../exports/doc.js';
import {
  assetFilters, countBy, daysBetween, F, fetchRows, freshnessNotes, kpi, n, opts, pct, plural, SEV_ORDER, SEV4_OPTS, sinceFilter,
} from './helpers.js';
import type { ReportDefinition } from './types.js';

const c = (key: string, label: string, type?: DocColumn['type'], width?: number): DocColumn => ({ key, label, type, width });

// ------------------------------------------------------------------ Asset inventory & lifecycle
const ASSET_COLS: DocColumn[] = [
  c('ref', 'Asset ID', 'text', 62), c('name', 'Name'), c('category_name', 'Category'), c('site_name', 'Site'), c('plant_name', 'Plant'), c('zone_name', 'Zone'),
  c('vendor', 'Vendor'), c('model', 'Model'), c('firmware', 'Firmware'), c('primary_ip', 'IP address'), c('criticality', 'Criticality', 'enum', 58),
  c('safety_relevant', 'Safety', 'bool', 38), c('management_status', 'Management', 'enum'), c('lifecycle_status', 'Lifecycle', 'enum'),
  c('support_status', 'Support', 'enum'), c('eol_date', 'End of life', 'date'), c('owner_name', 'Owner'), c('last_seen', 'Last seen', 'datetime'),
  c('patch_status', 'Patch status', 'enum'), c('backup_status', 'Config backup', 'enum'), c('monitoring_coverage', 'Monitoring', 'enum'),
  c('vuln_count', 'Open vulns', 'number', 45), c('discovery_source', 'Discovery source'),
];

const assetInventory: ReportDefinition = {
  key: 'asset_inventory', name: 'Asset inventory and lifecycle', module: 'assets', category: 'assets',
  description: 'Complete OT asset register with ownership, identification, support and end-of-life status.',
  audience: 'Asset owners, plant engineers, OT security',
  filters: [F.site, F.plant, F.zone, F.group, F.category, F.vendor, F.criticality, F.owner, F.status(['planned', 'commissioning', 'active', 'end_of_support', 'end_of_life', 'retired'])],
  extraTables: [{ key: 'lifecycle', title: 'End-of-support and end-of-life assets' }, { key: 'unmanaged', title: 'Unmanaged and unidentified assets' }],
  mainTable: { key: 'assets', title: 'Asset register', columns: ASSET_COLS, defaultColumns: ['ref', 'name', 'category_name', 'site_name', 'zone_name', 'vendor', 'criticality', 'lifecycle_status', 'support_status', 'owner_name', 'last_seen'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows, truncated } = await fetchRows<any>(ctx, 'assets', {
      ...assetFilters(ctx, { zone: 'zone_id', category: 'category_id', vendor: 'vendor', criticality: 'criticality', owner: 'owner_id', plant: 'plant_id' }),
      lifecycle_status: f.status?.length ? f.status : { nin: ['retired'] },
    }, { sort: '-criticality', ids: ctx.groupAssetIds ?? undefined });
    const crit = rows.filter((r) => r.criticality === 'critical');
    const unmanaged = rows.filter((r) => ['unmanaged', 'unidentified'].includes(r.management_status));
    const eol = rows.filter((r) => ['end_of_support', 'end_of_life'].includes(r.lifecycle_status) || r.support_status === 'unsupported');
    const eolCrit = eol.filter((r) => ['critical', 'high'].includes(r.criticality));
    const eolNoPlan = eol.filter((r) => !r.replacement_plan);
    const noOwner = rows.filter((r) => !r.owner_name);
    const stale = rows.filter((r) => { const d = daysBetween(r.last_seen); return d === null || d > 7; });
    const sites = new Set(rows.map((r) => r.site_name).filter(Boolean));
    const summary = [
      `${plural(rows.length, 'asset')} in scope across ${plural(sites.size, 'site')}; ${n(crit.length)} rated critical${rows.length ? ` (${pct(crit.length, rows.length)}%)` : ''}.`,
      unmanaged.length ? `${plural(unmanaged.length, 'asset')} are unmanaged or unidentified — observed on the network without an owner record or positive identification.` : 'Every asset in scope is managed and identified.',
      eol.length ? `${plural(eol.length, 'asset')} are past end of support or life, or vendor-unsupported; ${n(eolCrit.length)} of them are critical or high criticality and ${n(eolNoPlan.length)} have no documented replacement plan.` : 'No assets in scope are recorded as end-of-support, end-of-life or unsupported.',
      noOwner.length ? `No owner is recorded for ${plural(noOwner.length, 'asset')}.` : 'All assets have a recorded owner.',
      stale.length ? `${plural(stale.length, 'asset')} have not been observed in the last 7 days (or never) — their recorded state may be out of date.` : 'All assets were observed within the last 7 days.',
    ];
    const recs: string[] = [];
    if (unmanaged.length) recs.push(`Review the ${plural(unmanaged.length, 'unmanaged/unidentified asset')} in Asset Discovery, confirm identity and assign an owner.`);
    if (eolCrit.length) recs.push(`Document replacement plans or compensating controls for the ${plural(eolCrit.length, 'critical/high end-of-life asset')}.`);
    if (noOwner.length) recs.push(`Assign primary owners to the ${plural(noOwner.length, 'asset')} without one so findings and tasks can be routed.`);
    if (stale.length > rows.length * 0.2 && rows.length) recs.push('Check collector coverage: more than 20% of assets were not observed in the last week.');
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Assets in scope', rows.length), kpi('Critical assets', crit.length),
        kpi('Unmanaged / unidentified', unmanaged.length, undefined, unmanaged.length ? 'warn' : 'good'),
        kpi('End of support / life', eol.length, `${n(eolCrit.length)} critical or high`, eol.length ? 'warn' : 'good'),
        kpi('Without owner', noOwner.length, undefined, noOwner.length ? 'warn' : 'good'),
        kpi('Not seen in 7 days', stale.length, undefined, stale.length ? 'warn' : 'good'),
      ],
      charts: [
        { title: 'Assets by category', type: 'hbar', data: countBy(rows, (r) => r.category_name ?? 'Uncategorised').slice(0, 12) },
        { title: 'Assets by criticality', type: 'donut', data: countBy(rows, (r) => r.criticality, SEV_ORDER) },
        { title: 'Lifecycle status', type: 'donut', data: countBy(rows, (r) => r.lifecycle_status) },
        { title: 'Assets by site', type: 'hbar', data: countBy(rows, (r) => r.site_name ?? 'No site').slice(0, 12) },
      ],
      tables: [
        { key: 'assets', title: 'Asset register', columns: ASSET_COLS, rows, note: truncated ? 'The dataset reached the report row limit; narrow the filters for a complete register.' : undefined },
        { key: 'lifecycle', title: 'End-of-support and end-of-life assets', columns: [c('ref', 'Asset ID', 'text', 62), c('name', 'Name'), c('site_name', 'Site'), c('vendor', 'Vendor'), c('model', 'Model'), c('criticality', 'Criticality', 'enum', 58), c('lifecycle_status', 'Lifecycle', 'enum'), c('support_status', 'Support', 'enum'), c('eol_date', 'End of life', 'date'), c('replacement_plan', 'Replacement plan')], rows: eol },
        { key: 'unmanaged', title: 'Unmanaged and unidentified assets', columns: [c('ref', 'Asset ID', 'text', 62), c('name', 'Name'), c('primary_ip', 'IP address'), c('site_name', 'Site'), c('zone_name', 'Zone'), c('management_status', 'Management', 'enum'), c('id_confidence', 'ID confidence %', 'number', 55), c('discovery_source', 'Discovery source'), c('last_seen', 'Last seen', 'datetime')], rows: unmanaged },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Retired assets are excluded unless the Status filter includes “Retired”.', ...(ctx.groupAssetIds ? ['Asset group filter uses static group membership.'] : [])],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Vulnerability exposure & ageing
const VULN_STATUSES = ['open', 'triaged', 'in_remediation', 'mitigated', 'remediated', 'risk_accepted', 'false_positive'];
const OPEN_VULN = ['open', 'triaged', 'in_remediation', 'mitigated'];
const VULN_COLS: DocColumn[] = [
  c('ref', 'Finding', 'text', 58), c('cve', 'Identifier', 'text', 72), c('title', 'Title'), c('severity', 'Severity', 'enum', 52), c('cvss_score', 'CVSS', 'number', 34),
  c('priority', 'Priority', 'enum', 42), c('exploit_status', 'Exploit', 'enum'), c('network_exposure', 'Exposure', 'enum'), c('vendor', 'Vendor'), c('product', 'Product'),
  c('affected_asset_count', 'Assets', 'number', 38), c('site_name', 'Site'), c('owner_name', 'Owner'), c('status', 'Status', 'enum'),
  c('first_detected', 'First detected', 'date'), c('age_days', 'Age (days)', 'number', 42), c('due_date', 'Due', 'date'), c('overdue', 'Overdue', 'bool', 42), c('patch_available', 'Patch available', 'bool', 45),
];
const ageBucket = (d: number | null) => (d === null ? 'Unknown' : d <= 30 ? '0–30 days' : d <= 90 ? '31–90 days' : d <= 180 ? '91–180 days' : '180+ days');

const vulnExposure: ReportDefinition = {
  key: 'vulnerability_exposure', name: 'Vulnerability exposure and ageing', module: 'vulns', category: 'vulnerabilities',
  description: 'Open vulnerability findings by severity, exploitability and age, with the assets they affect.',
  audience: 'Vulnerability managers, OT security analysts',
  filters: [F.site, F.severity(), F.vendor, F.criticality, F.owner, F.status(VULN_STATUSES), F.period],
  extraTables: [{ key: 'affected', title: 'Affected assets' }],
  mainTable: { key: 'findings', title: 'Vulnerability findings', columns: VULN_COLS, defaultColumns: ['ref', 'cve', 'title', 'severity', 'priority', 'exploit_status', 'affected_asset_count', 'status', 'age_days', 'due_date', 'owner_name'] },
  build: async (ctx) => {
    const f = ctx.filters;
    let ids: string[] | undefined;
    if (f.criticality?.length) {
      const va = await fetchRows<any>(ctx, 'vulnerability_assets', { criticality: f.criticality, status: ['affected'] });
      ids = [...new Set(va.rows.map((r) => r.vulnerability_id))];
      if (!ids.length) ids = ['00000000-0000-0000-0000-000000000000'];
    }
    const { rows } = await fetchRows<any>(ctx, 'vulnerabilities', {
      severity: f.severity, vendor: f.vendor, owner_id: f.owner, status: f.status?.length ? f.status : OPEN_VULN,
    }, { sort: '-priority_score', ids });
    const affected = rows.length ? (await fetchRows<any>(ctx, 'vulnerability_assets', { vulnerability_id: rows.map((r) => r.id), status: ['affected'], ...(f.criticality?.length ? { criticality: f.criticality } : {}) }, { sort: '-severity' })).rows : [];
    const sev = (s: string) => rows.filter((r) => r.severity === s).length;
    const kev = rows.filter((r) => r.exploit_status === 'known_exploited');
    const overdue = rows.filter((r) => r.overdue);
    const ages = rows.map((r) => r.age_days ?? daysBetween(r.first_detected)).filter((x): x is number => x !== null).sort((a, b) => a - b);
    const median = ages.length ? ages[Math.floor(ages.length / 2)] : null;
    const old = ages.filter((x) => x > 90).length;
    const newInPeriod = ctx.period.from ? rows.filter((r) => r.first_detected && new Date(r.first_detected) >= ctx.period.from!).length : null;
    const assetIds = new Set(affected.map((r) => r.asset_id));
    const safety = new Set(affected.filter((r) => r.safety_relevant).map((r) => r.asset_id));
    const kevCritAssets = affected.filter((r) => ['critical', 'high'].includes(r.criticality) && kev.some((v) => v.id === r.vulnerability_id));
    const summary = [
      `${plural(rows.length, 'finding')} in scope: ${n(sev('critical'))} critical, ${n(sev('high'))} high, ${n(sev('medium'))} medium, ${n(sev('low'))} low.`,
      kev.length ? `${plural(kev.length, 'finding')} have a known exploited vulnerability; ${plural(new Set(kevCritAssets.map((r) => r.asset_id)).size, 'critical/high-criticality asset')} are affected by them.` : 'No finding in scope is marked as known exploited.',
      overdue.length ? `${plural(overdue.length, 'finding')} are past their remediation due date.` : 'No findings in scope are past their due date.',
      median === null ? 'Finding age cannot be determined (no detection dates).' : `Median finding age is ${n(median)} days; ${plural(old, 'finding')} are older than 90 days.`,
      `${plural(assetIds.size, 'asset')} affected, ${n(safety.size)} of them safety-relevant.`,
      ...(newInPeriod !== null ? [`${plural(newInPeriod, 'finding')} were first detected in the ${ctx.period.label.toLowerCase()}.`] : []),
    ];
    const recs: string[] = [];
    if (kevCritAssets.length) recs.push('Treat known-exploited findings on critical/high-criticality assets as the first priority: patch where compatible, otherwise apply and document compensating controls.');
    if (overdue.length) recs.push(`Re-plan or raise exceptions for the ${plural(overdue.length, 'overdue finding')}; overdue items without an approved exception are SLA breaches.`);
    const unowned = rows.filter((r) => !r.owner_name).length;
    if (unowned) recs.push(`Assign owners to ${plural(unowned, 'finding')} without one.`);
    const needVal = rows.filter((r) => r.confidence && r.confidence !== 'confirmed').length;
    if (needVal) recs.push(`${plural(needVal, 'finding')} are suspected or need validation — confirm them before committing downtime.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Findings in scope', rows.length), kpi('Critical', sev('critical'), undefined, sev('critical') ? 'bad' : 'good'), kpi('Known exploited', kev.length, undefined, kev.length ? 'bad' : 'good'),
        kpi('Overdue', overdue.length, undefined, overdue.length ? 'bad' : 'good'), kpi('Median age', median === null ? null : `${median} d`), kpi('Affected assets', assetIds.size, `${n(safety.size)} safety-relevant`),
        ...(newInPeriod !== null ? [kpi(`New (${ctx.period.label.toLowerCase()})`, newInPeriod)] : []),
      ],
      charts: [
        { title: 'Findings by severity', type: 'donut', data: countBy(rows, (r) => r.severity, SEV_ORDER) },
        { title: 'Remediation ageing', type: 'bar', data: ['0–30 days', '31–90 days', '91–180 days', '180+ days'].map((b) => ({ label: b, value: rows.filter((r) => ageBucket(r.age_days ?? daysBetween(r.first_detected)) === b).length })) },
        { title: 'Exploit status', type: 'donut', data: countBy(rows, (r) => r.exploit_status) },
        { title: 'Top vendors', type: 'hbar', data: countBy(rows, (r) => r.vendor ?? 'Unknown').slice(0, 10) },
      ],
      tables: [
        { key: 'findings', title: 'Vulnerability findings', columns: VULN_COLS, rows },
        { key: 'affected', title: 'Affected assets', columns: [c('asset_ref', 'Asset ID', 'text', 62), c('asset_name', 'Asset'), c('criticality', 'Criticality', 'enum', 58), c('safety_relevant', 'Safety', 'bool', 38), c('vuln_ref', 'Finding', 'text', 58), c('cve', 'Identifier'), c('severity', 'Severity', 'enum', 52), c('vuln_status', 'Finding status', 'enum'), c('site_name', 'Site'), c('zone_name', 'Zone'), c('detected_version', 'Detected version')], rows: affected },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), f.status?.length ? 'Status filter applied as selected.' : 'By default only open findings are included (open, triaged, in remediation, mitigated).', 'Age is measured from first detection; “known exploited” reflects the exploit status recorded on the finding.'],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Remediation progress
const TASK_TYPES = ['remediation', 'mitigation', 'corrective_action'];
const TASK_COLS: DocColumn[] = [
  c('ref', 'Task', 'text', 58), c('title', 'Title'), c('type', 'Type', 'enum'), c('priority', 'Priority', 'enum', 50), c('status', 'Status', 'enum'),
  c('owner_name', 'Owner'), c('site_name', 'Site'), c('due_date', 'Due', 'date'), c('overdue', 'Overdue', 'bool', 42), c('completed_at', 'Completed', 'datetime'),
  c('requires_retest', 'Retest required', 'bool', 45),
];

const remediation: ReportDefinition = {
  key: 'remediation_progress', name: 'Remediation progress', module: 'vulns', category: 'vulnerabilities',
  description: 'Progress of remediation, mitigation and corrective-action tasks: throughput, overdue work and owner workload.',
  audience: 'Vulnerability managers, remediation owners, management',
  filters: [F.site, F.owner, F.severity(SEV4_OPTS), F.status(['todo', 'in_progress', 'blocked', 'in_review', 'done', 'cancelled']), F.period],
  extraTables: [{ key: 'owners', title: 'Workload by owner' }],
  mainTable: { key: 'tasks', title: 'Remediation tasks', columns: TASK_COLS, defaultColumns: ['ref', 'title', 'type', 'priority', 'status', 'owner_name', 'due_date', 'overdue', 'completed_at'] },
  build: async (ctx) => {
    const f = ctx.filters;
    if (!ctx.auth.permissions.has('tasks:read')) return emptyFor('Task data requires the Tasks “View” permission.', ctx);
    const { rows } = await fetchRows<any>(ctx, 'tasks', { type: TASK_TYPES, owner_id: f.owner, priority: f.severity, status: f.status }, { sort: 'due_date' });
    const from = ctx.period.from;
    const open = rows.filter((r) => !['done', 'cancelled'].includes(r.status));
    const overdue = open.filter((r) => r.overdue);
    const done = rows.filter((r) => r.status === 'done' && (!from || (r.completed_at && new Date(r.completed_at) >= from)));
    const created = from ? rows.filter((r) => new Date(r.created_at) >= from) : rows;
    const withDue = done.filter((r) => r.due_date && r.completed_at);
    const onTime = withDue.filter((r) => new Date(r.completed_at) <= new Date(`${String(r.due_date).slice(0, 10)}T23:59:59Z`));
    const onTimeRate = pct(onTime.length, withDue.length);
    const vulns = (await fetchRows<any>(ctx, 'vulnerabilities', { severity: f.severity }, { max: 20000 })).rows;
    const byOwner = new Map<string, { owner: string; open: number; overdue: number; completed: number }>();
    for (const r of rows) {
      const k = r.owner_name ?? 'Unassigned';
      const o = byOwner.get(k) ?? { owner: k, open: 0, overdue: 0, completed: 0 };
      if (!['done', 'cancelled'].includes(r.status)) o.open++;
      if (r.overdue && !['done', 'cancelled'].includes(r.status)) o.overdue++;
      if (done.includes(r)) o.completed++;
      byOwner.set(k, o);
    }
    const owners = [...byOwner.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open);
    const summary = [
      rows.length ? `${plural(open.length, 'open remediation task')}; ${n(overdue.length)} overdue.` : 'No remediation, mitigation or corrective-action tasks are recorded in scope.',
      `${plural(done.length, 'task')} completed and ${plural(created.length, 'task')} created in the ${ctx.period.label.toLowerCase()} (net ${created.length - done.length >= 0 ? '+' : ''}${n(created.length - done.length)} to the backlog).`,
      onTimeRate === null ? 'On-time completion cannot be measured: no completed tasks with due dates in the period.' : `${onTimeRate}% of tasks completed in the period met their due date (${n(onTime.length)} of ${n(withDue.length)}).`,
      `Findings by status: ${countBy(vulns, (v) => v.status).map((x) => `${humanize(x.label)} ${n(x.value)}`).join(', ') || 'none recorded'}.`,
      ...(owners[0] && owners[0].overdue ? [`Largest overdue workload: ${owners[0].owner} (${n(owners[0].overdue)} overdue).`] : []),
    ];
    const recs: string[] = [];
    if (overdue.length) recs.push(`Review the ${plural(overdue.length, 'overdue task')} with owners; re-plan, escalate, or request an exception.`);
    const blocked = open.filter((r) => r.status === 'blocked').length;
    if (blocked) recs.push(`Resolve dependencies for ${plural(blocked, 'blocked task')}.`);
    const unassigned = byOwner.get('Unassigned');
    if (unassigned?.open) recs.push(`Assign owners to ${plural(unassigned.open, 'open task')} without one.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Open tasks', open.length), kpi('Overdue', overdue.length, undefined, overdue.length ? 'bad' : 'good'),
        kpi(`Completed (${ctx.period.key})`, done.length), kpi(`Created (${ctx.period.key})`, created.length),
        kpi('On-time completion', onTimeRate === null ? null : `${onTimeRate}%`, onTimeRate === null ? 'No completed tasks with due dates' : `${n(onTime.length)} of ${n(withDue.length)}`),
        kpi('Findings remediated', vulns.filter((v) => v.status === 'remediated').length, 'All time, current status'),
      ],
      charts: [
        { title: 'Tasks by status', type: 'bar', data: countBy(rows, (r) => r.status, ['todo', 'in_progress', 'blocked', 'in_review', 'done', 'cancelled']) },
        { title: 'Open tasks by priority', type: 'donut', data: countBy(open, (r) => r.priority, SEV_ORDER) },
        { title: 'Overdue tasks by owner', type: 'hbar', data: owners.filter((o) => o.overdue).slice(0, 10).map((o) => ({ label: o.owner, value: o.overdue })) },
        { title: 'Findings by status', type: 'donut', data: countBy(vulns, (v) => v.status) },
      ],
      tables: [
        { key: 'tasks', title: 'Remediation tasks', columns: TASK_COLS, rows },
        { key: 'owners', title: 'Workload by owner', columns: [c('owner', 'Owner'), c('open', 'Open', 'number'), c('overdue', 'Overdue', 'number'), c('completed', `Completed (${ctx.period.label.toLowerCase()})`, 'number')], rows: owners },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Includes tasks of type remediation, mitigation and corrective action. Completion requires recorded evidence.'],
    };
  },
};

// ------------------------------------------------------------------ Patch readiness & deployment outcomes
const PATCH_COLS: DocColumn[] = [
  c('ref', 'ID', 'text', 52), c('patch_identifier', 'Patch'), c('title', 'Title'), c('vendor', 'Vendor'), c('update_type', 'Type', 'enum'), c('severity', 'Severity', 'enum', 52),
  c('compatibility_status', 'Compatibility', 'enum'), c('test_status', 'Testing', 'enum'), c('approval_status', 'Approval', 'enum'), c('lifecycle', 'Lifecycle', 'enum'),
  c('vendor_qualified', 'Vendor qualified', 'enum'), c('affected_asset_count', 'Applicable assets', 'number', 50), c('installed_count', 'Installed', 'number', 45),
  c('release_date', 'Released', 'date'), c('reboot_required', 'Reboot', 'bool', 40), c('owner_name', 'Owner'),
];

const patchReadiness: ReportDefinition = {
  key: 'patch_readiness', name: 'Patch readiness and deployment outcomes', module: 'patches', category: 'patches',
  description: 'Update pipeline from vendor release through compatibility testing and approval to confirmed deployment outcomes.',
  audience: 'Patch coordinators, plant engineers, change approvers',
  filters: [F.site, F.vendor, F.severity(), F.status(['available', 'under_review', 'testing', 'approved', 'deploying', 'deployed', 'superseded', 'rejected']), F.period],
  extraTables: [{ key: 'deployments', title: 'Deployments in period' }],
  mainTable: { key: 'patches', title: 'Updates', columns: PATCH_COLS, defaultColumns: ['ref', 'title', 'vendor', 'update_type', 'severity', 'compatibility_status', 'test_status', 'lifecycle', 'affected_asset_count', 'installed_count'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'patches', { vendor: f.vendor, severity: f.severity, lifecycle: f.status?.length ? f.status : { nin: ['superseded'] } }, { sort: '-severity' });
    const deps = (await fetchRows<any>(ctx, 'deployments', {}, { sort: '-created_at' })).rows.filter((d) => !ctx.period.from || new Date(d.created_at) >= ctx.period.from);
    const lc = (s: string[]) => rows.filter((r) => s.includes(r.lifecycle)).length;
    const compat = rows.filter((r) => ['compatible', 'compatible_with_conditions'].includes(r.compatibility_status)).length;
    const completed = deps.filter((d) => d.status === 'completed');
    const failed = deps.filter((d) => ['failed', 'rolled_back'].includes(d.status));
    const simulated = deps.filter((d) => d.simulated);
    const targets = completed.reduce((s, d) => s + (d.target_count ?? 0), 0);
    const succeeded = completed.reduce((s, d) => s + (d.succeeded_count ?? 0), 0);
    const successRate = pct(succeeded, targets);
    const summary = [
      `${plural(rows.length, 'update')} tracked: ${n(lc(['under_review', 'testing']))} awaiting validation, ${n(lc(['approved']))} approved for deployment, ${n(lc(['deployed']))} deployed.`,
      `${n(compat)} of ${n(rows.length)} updates have compatibility evidence (compatible or compatible with conditions); ${n(rows.filter((r) => r.compatibility_status === 'incompatible').length)} were found incompatible.`,
      deps.length ? `${plural(deps.length, 'deployment')} in the ${ctx.period.label.toLowerCase()}: ${n(completed.length)} completed, ${n(failed.length)} failed or rolled back.` : `No deployments were created in the ${ctx.period.label.toLowerCase()}.`,
      successRate === null ? 'No completed deployment targets in the period, so a target success rate cannot be stated.' : `${successRate}% of targets in completed deployments were confirmed successful (${n(succeeded)} of ${n(targets)}).`,
      ...(simulated.length ? [`${plural(simulated.length, 'deployment')} were simulated in demonstration mode; no update was installed on any device.`] : []),
    ];
    const recs: string[] = [];
    const untested = rows.filter((r) => ['critical', 'high'].includes(r.severity) && r.compatibility_status === 'untested').length;
    if (untested) recs.push(`Schedule compatibility testing for ${plural(untested, 'critical/high-severity update')} not yet tested.`);
    if (failed.length) recs.push(`Review root causes for the ${plural(failed.length, 'failed or rolled-back deployment')} before re-attempting.`);
    const approvedNotDeployed = lc(['approved']);
    if (approvedNotDeployed) recs.push(`Plan maintenance windows for ${plural(approvedNotDeployed, 'approved update')} not yet deployed.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Updates tracked', rows.length), kpi('Awaiting validation', lc(['under_review', 'testing'])), kpi('With compatibility evidence', compat),
        kpi('Approved, not deployed', approvedNotDeployed), kpi(`Deployments (${ctx.period.key})`, deps.length, `${n(completed.length)} completed`),
        kpi('Failed / rolled back', failed.length, undefined, failed.length ? 'bad' : 'good'), kpi('Target success rate', successRate === null ? null : `${successRate}%`),
      ],
      charts: [
        { title: 'Update lifecycle', type: 'bar', data: countBy(rows, (r) => r.lifecycle, ['available', 'under_review', 'testing', 'approved', 'deploying', 'deployed', 'rejected', 'superseded']) },
        { title: 'Compatibility status', type: 'donut', data: countBy(rows, (r) => r.compatibility_status) },
        { title: 'Deployment outcomes', type: 'donut', data: countBy(deps, (d) => d.status) },
        { title: 'Updates by vendor', type: 'hbar', data: countBy(rows, (r) => r.vendor).slice(0, 10) },
      ],
      tables: [
        { key: 'patches', title: 'Updates', columns: PATCH_COLS, rows },
        { key: 'deployments', title: 'Deployments in period', columns: [c('ref', 'Deployment', 'text', 62), c('title', 'Title'), c('patch_ref', 'Update', 'text', 52), c('site_name', 'Site'), c('window_start', 'Window start', 'datetime'), c('status', 'Status', 'enum'), c('simulated', 'Simulated', 'bool', 45), c('target_count', 'Targets', 'number', 40), c('succeeded_count', 'Succeeded', 'number', 45), c('failed_count', 'Failed', 'number', 40), c('finished_at', 'Finished', 'datetime')], rows: deps },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Deployment success counts only targets confirmed by the executing system or engineer; unconfirmed targets are not counted as successful.', ...(f.status?.length ? [] : ['Superseded updates are excluded by default.'])],
      landscape: true,
    };
  },
};

// ------------------------------------------------------------------ Network segmentation findings
const DEV_COLS: DocColumn[] = [
  c('ref', 'ID', 'text', 52), c('title', 'Deviation'), c('severity', 'Severity', 'enum', 52), c('policy_name', 'Violated policy'), c('src_name', 'Source'), c('dst_name', 'Destination'),
  c('protocol', 'Protocol'), c('port', 'Port', 'number', 36), c('site_name', 'Site'), c('status', 'Status', 'enum'), c('owner_name', 'Owner'), c('detected_at', 'Detected', 'datetime'),
  c('exception_expires', 'Exception expiry', 'date'), c('proposed_action', 'Proposed action'),
];

const segmentation: ReportDefinition = {
  key: 'segmentation', name: 'Network segmentation findings', module: 'network', category: 'operations',
  description: 'Segmentation policy deviations and unapproved or unusual communication flows between zones.',
  audience: 'Network and OT security engineers',
  filters: [F.site, F.severity(SEV4_OPTS), F.status(['open', 'in_progress', 'exception', 'resolved']), F.period],
  extraTables: [{ key: 'flows', title: 'Unapproved, unreviewed and unusual flows' }],
  mainTable: { key: 'deviations', title: 'Segmentation deviations', columns: DEV_COLS, defaultColumns: ['ref', 'title', 'severity', 'policy_name', 'src_name', 'dst_name', 'protocol', 'status', 'owner_name', 'detected_at'] },
  build: async (ctx) => {
    const f = ctx.filters;
    const { rows } = await fetchRows<any>(ctx, 'segmentation_deviations', { severity: f.severity, status: f.status, detected_at: sinceFilter(ctx) }, { sort: '-severity' });
    const flows = (await fetchRows<any>(ctx, 'network_flows', {}, { sort: '-last_seen' })).rows;
    const open = rows.filter((r) => ['open', 'in_progress'].includes(r.status));
    const hi = open.filter((r) => ['critical', 'high'].includes(r.severity));
    const exceptions = rows.filter((r) => r.status === 'exception');
    const expiring = exceptions.filter((r) => r.exception_expires && daysBetween(new Date(), new Date(r.exception_expires))! <= 30);
    const unappr = flows.filter((r) => ['unapproved', 'escalated'].includes(r.approval_status));
    const unrev = flows.filter((r) => r.approval_status === 'unreviewed');
    const unusual = flows.filter((r) => r.unusual);
    const flagged = flows.filter((r) => r.unusual || ['unapproved', 'escalated', 'unreviewed'].includes(r.approval_status));
    const summary = [
      `${plural(rows.length, 'segmentation deviation')} ${ctx.period.from ? `detected in the ${ctx.period.label.toLowerCase()}` : 'recorded'}; ${n(open.length)} still open, ${n(hi.length)} of them critical or high.`,
      `${plural(flows.length, 'communication flow')} known in scope: ${n(flows.filter((r) => r.approval_status === 'approved').length)} approved, ${n(unrev.length)} unreviewed, ${n(unappr.length)} unapproved or escalated; ${n(unusual.length)} flagged as unusual.`,
      exceptions.length ? `${plural(exceptions.length, 'deviation')} covered by a time-limited exception; ${n(expiring.length)} expire within 30 days.` : 'No deviations are covered by exceptions.',
      `${n(flows.filter((r) => r.origin === 'documented').length)} flows are documented rather than observed by a collector.`,
    ];
    const recs: string[] = [];
    if (hi.length) recs.push(`Implement the proposed corrective actions for the ${plural(hi.length, 'open critical/high deviation')}, or document an exception with an expiry.`);
    if (unrev.length) recs.push(`Review the ${plural(unrev.length, 'unreviewed flow')} and approve legitimate communications so that deviations stand out.`);
    if (expiring.length) recs.push(`Re-assess the ${plural(expiring.length, 'exception')} expiring within 30 days.`);
    return {
      executiveSummary: summary,
      kpis: [
        kpi('Deviations', rows.length), kpi('Open', open.length, `${n(hi.length)} critical/high`, open.length ? 'warn' : 'good'),
        kpi('Flows in scope', flows.length), kpi('Unapproved / escalated', unappr.length, undefined, unappr.length ? 'bad' : 'good'),
        kpi('Unreviewed flows', unrev.length, undefined, unrev.length ? 'warn' : 'good'), kpi('Unusual flows', unusual.length, undefined, unusual.length ? 'warn' : 'good'),
      ],
      charts: [
        { title: 'Deviations by severity', type: 'donut', data: countBy(rows, (r) => r.severity, SEV_ORDER) },
        { title: 'Flows by approval status', type: 'donut', data: countBy(flows, (r) => r.approval_status) },
        { title: 'Protocol mix (flows)', type: 'hbar', data: countBy(flows, (r) => r.protocol).slice(0, 10) },
        { title: 'Deviations by status', type: 'bar', data: countBy(rows, (r) => r.status, ['open', 'in_progress', 'exception', 'resolved']) },
      ],
      tables: [
        { key: 'deviations', title: 'Segmentation deviations', columns: DEV_COLS, rows },
        { key: 'flows', title: 'Unapproved, unreviewed and unusual flows', columns: [c('ref', 'Flow', 'text', 55), c('src_name', 'Source'), c('dst_name', 'Destination'), c('src_zone_name', 'Source zone'), c('dst_zone_name', 'Destination zone'), c('protocol', 'Protocol'), c('port', 'Port', 'number', 36), c('approval_status', 'Approval', 'enum'), c('unusual', 'Unusual', 'bool', 42), c('unusual_reason', 'Reason'), c('last_seen', 'Last seen', 'datetime')], rows: flagged },
      ],
      recommendations: recs,
      dataNotes: [...await freshnessNotes(ctx), 'Flow statistics cover flows known in scope regardless of the reporting period; the period applies to deviation detection dates.'],
      landscape: true,
    };
  },
};

async function emptyFor(reason: string, ctx: Parameters<ReportDefinition['build']>[0]) {
  return { executiveSummary: [reason], kpis: [], charts: [], tables: [], recommendations: [], dataNotes: await freshnessNotes(ctx) };
}

export const EXPOSURE_REPORTS = [assetInventory, vulnExposure, remediation, patchReadiness, segmentation];
export { emptyFor };
