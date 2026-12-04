import type { DemoCtx } from '../demo.js';
import { J, addHours, day, ins, insMany, type DemoAsset } from './00_helpers.js';

const POLICIES = [
  { key: 'ctl', name: 'Controller program backups', scope: 'PLC, DCS, RTU and SIS application programs and hardware configuration', cats: ['plc', 'dcs_controller', 'rtu', 'sis'], type: 'project_file',
    freq: 'Weekly and after every approved change', days: 7, retention: 365, storage: 'Site backup server (Veeam repository) + quarterly offline copy in fire safe', offline: true, rt: 180, owner: 'engineer' },
  { key: 'img', name: 'HMI & SCADA system images', scope: 'Operator stations and SCADA servers', cats: ['hmi', 'scada_server'], type: 'system_image', freq: 'Weekly full, daily incremental', days: 7, retention: 90,
    storage: 'Site backup server (Veeam repository), replicated to DMZ', offline: false, rt: 365, owner: 'engineer' },
  { key: 'db', name: 'Historian databases', scope: 'Process and regulatory historian archives', cats: ['historian'], type: 'database', freq: 'Daily', days: 1, retention: 400,
    storage: 'Site backup server + immutable object storage (on-prem)', offline: true, rt: 365, owner: 'admin' },
  { key: 'net', name: 'Network device configurations', scope: 'Switches, firewalls, serial servers, cellular routers', cats: ['network'], type: 'configuration', freq: 'Daily (on change)', days: 1, retention: 365,
    storage: 'Configuration archive on NFD-LOG-01', offline: false, rt: 365, owner: 'admin' },
  { key: 'srv', name: 'Windows server & EWS images', scope: 'Domain controllers, support servers and engineering workstations', cats: ['ews', 'support_server'], type: 'system_image', freq: 'Weekly', days: 7, retention: 60,
    storage: 'Site backup server (Veeam repository) + offline copy monthly', offline: true, rt: 365, owner: 'admin' },
];

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const assets: DemoAsset[] = ctx.bag.assets;
  const integ = (await ctx.db.query<{ id: string }>(`SELECT id FROM integrations WHERE org_id = $1 AND category = 'backup' LIMIT 1`, [ctx.orgId]))[0]?.id ?? null;

  const pol: Record<string, any> = {};
  for (const p of POLICIES) {
    pol[p.key] = { ...p, id: await ins(ctx.db, 'backup_policies', { org_id: ctx.orgId, ref: await ctx.ref('BKP'), name: p.name, scope: p.scope, category_ids: p.cats.map((c) => ctx.categories[c]),
      backup_type: p.type, frequency: p.freq, retention_days: p.retention, storage_location: p.storage, encryption_required: true, offline_copy: p.offline, restore_test_frequency_days: p.rt,
      owner_id: ctx.users[p.owner], status: 'active', created_at: ctx.daysAgo(r.int(300, 700)) }) };
  }
  const policyFor = (a: DemoAsset) => Object.values(pol).find((p: any) => p.cats.includes(a.categoryKey));

  // which assets are in scope
  const inScope = assets.filter((a) => a.lifecycle !== 'retired' && a.management === 'managed' && policyFor(a) && !/RIO/.test(a.name));
  const FORCE: Record<string, string> = {
    'NFD-EWS-04': 'missing', 'ASH-TLM-01': 'failed', 'UTL-PLC-02': 'missing', 'DST-PLC-03': 'failed', 'RX-SIS-03': 'stale', 'BH-DCS-02': 'failed', 'NFD-OPC-01': 'stale',
    'DST-CELL-01': 'missing', 'DST-CELL-02': 'missing', 'ASH-EWS-03': 'stale', 'FL-PLC-04': 'succeeded', 'RX-PLC-01': 'succeeded', 'NFD-HIST-02': 'failed',
  };
  const FAIL_REASONS = ['Controller rejected upload: CPU access protection password changed', 'Repository full — job aborted at 87 %', 'Timeout connecting to device (no route from backup server)',
    'VSS snapshot failed (application-consistent backup not possible)', 'Credential for backup service account expired', 'Project upload incomplete: know-how protected blocks skipped'];
  const records: any[] = [];
  for (const a of inScope) {
    const p = policyFor(a);
    let status = FORCE[a.name];
    if (!status) {
      if (a.siteCode === 'PKS') status = r.pick(['unknown', 'unknown', 'stale', 'succeeded', 'succeeded']);
      else if (a.lifecycle === 'end_of_life') status = r.pick(['missing', 'failed', 'stale']);
      else status = r.next() < 0.78 ? 'succeeded' : r.pick(['stale', 'failed', 'stale', 'missing']);
    }
    const lastSuccess = status === 'succeeded' ? ctx.daysAgo(r.int(0, Math.max(1, p.days - 1)), 20) : status === 'stale' ? ctx.daysAgo(p.days * r.int(3, 9), 12)
      : status === 'failed' ? (r.chance(0.7) ? ctx.daysAgo(p.days * r.int(2, 6), 12) : null) : status === 'unknown' ? (r.chance(0.5) ? ctx.daysAgo(r.int(10, 30)) : null) : null;
    const lastAttempt = status === 'missing' ? null : status === 'failed' ? ctx.daysAgo(r.int(0, 2), 12) : status === 'unknown' ? lastSuccess : status === 'stale' ? (r.chance(0.5) ? lastSuccess : ctx.daysAgo(r.int(1, 3))) : lastSuccess;
    const source = p.key === 'net' ? 'Collector configuration pull' : a.categoryKey === 'sis' ? 'Manual upload by engineer' : a.siteCode === 'PKS' ? 'Manual upload by engineer' : 'OT backup platform (demo)';
    records.push({ a, p, status, lastSuccess, lastAttempt, source,
      integrity: status === 'succeeded' ? (r.chance(0.92) ? 'verified' : 'unknown') : status === 'failed' && r.chance(0.3) ? 'failed' : status === 'stale' ? r.pick(['verified', 'unknown']) : 'unknown',
      encryption: status === 'missing' || status === 'unknown' ? 'unknown' : p.key === 'net' && r.chance(0.3) ? 'unencrypted' : 'encrypted' });
  }

  // restore tests: choose assets
  const crit = (a: DemoAsset) => ['critical', 'high'].includes(a.criticality);
  const okRecs = records.filter((x) => x.status === 'succeeded');
  const passedRecs = [...okRecs.filter((x) => crit(x.a)).slice(0, 18), ...okRecs.filter((x) => !crit(x.a)).slice(0, 4)];
  const issueRecs = okRecs.filter((x) => !passedRecs.includes(x)).slice(0, 3);
  const failedRecs = [...records.filter((x) => x.status === 'stale' && crit(x.a)).slice(0, 2), ...okRecs.filter((x) => !passedRecs.includes(x) && !issueRecs.includes(x) && crit(x.a)).slice(0, 2)];
  const testOf = new Map<any, string>();
  for (const x of passedRecs) testOf.set(x, 'passed');
  for (const x of issueRecs) testOf.set(x, 'passed_with_issues');
  for (const x of failedRecs) testOf.set(x, 'failed');

  const bakIds = new Map<any, string>();
  for (const x of records) {
    const t = testOf.get(x);
    const testedDays = t ? r.int(10, Math.min(170, x.p.rt - 5)) : null;
    const restoreStatus = t === 'passed' || t === 'passed_with_issues' ? 'verified' : t === 'failed' ? 'failed' : crit(x.a) && x.status !== 'missing' ? 'overdue' : 'not_tested';
    x.testedDays = testedDays;
    const ref = await ctx.ref('BAK');
    bakIds.set(x, await ins(ctx.db, 'backup_records', {
      org_id: ctx.orgId, ref, asset_id: x.a.id, policy_id: x.p.id, backup_type: x.p.type, source: x.source, integration_id: x.source === 'OT backup platform (demo)' ? integ : null,
      last_attempt_at: x.lastAttempt, last_success_at: x.lastSuccess, status: x.status, failure_reason: x.status === 'failed' ? r.pick(FAIL_REASONS) : x.status === 'missing' ? 'No backup job configured for this asset' : null,
      retention_days: x.p.retention, storage_ref: x.lastSuccess ? `${x.a.siteCode === 'ASH' ? 'ASH-BKP-01' : x.a.siteCode === 'PKS' ? 'PKS-DC-01' : 'NFD-BKP-01'}:/repo/${x.p.key}/${x.a.hostname ?? x.a.name}/${day(x.lastSuccess)}` : null,
      integrity_status: x.integrity, encryption_status: x.encryption, size_bytes: x.lastSuccess ? (x.p.type === 'system_image' ? r.int(30, 220) * 1e9 : x.p.type === 'database' ? r.int(80, 900) * 1e9 : r.int(200, 9000) * 1e3) : null,
      restore_verified_at: restoreStatus === 'verified' ? ctx.daysAgo(testedDays!, 6) : null, restore_status: restoreStatus, owner_id: x.a.owner ? ctx.users[x.a.owner] : ctx.users.admin,
      created_at: ctx.daysAgo(r.int(120, 600)), updated_at: x.lastAttempt ?? ctx.daysAgo(r.int(1, 30)),
    }));
  }
  // asset backup_status consistent with records
  const map: Record<string, string> = { succeeded: 'current', stale: 'stale', failed: 'failed', missing: 'none', unknown: 'unknown' };
  for (const x of records) await ctx.db.query(`UPDATE assets SET backup_status = $2 WHERE id = $1`, [x.a.id, map[x.status]]);
  const covered = new Set(records.map((x) => x.a.id));
  await ctx.db.query(`UPDATE assets SET backup_status = CASE WHEN lifecycle_status = 'retired' OR category_id = $2 OR name LIKE '%-RIO-%' THEN 'not_applicable' ELSE 'unknown' END
    WHERE org_id = $1 AND NOT (id = ANY($3::uuid[]))`, [ctx.orgId, ctx.categories.iiot, [...covered]]);

  // restore tests
  const testers = (a: DemoAsset) => a.siteCode === 'ASH' ? 'engineer2' : a.siteCode === 'PKS' ? 'admin' : 'engineer';
  const FIND = { passed_with_issues: ['Restore succeeded but took 2× the RTO estimate; licence re-activation required.', 'HMI image restored; two trend displays needed manual reconfiguration.', 'Program restored; I/O forcing table missing from backup.'],
    failed: ['Backup archive could not be opened — project created with newer engineering software version than the restore workstation.', 'Restored image failed to boot on spare hardware (driver mismatch).', 'Know-how protected blocks missing from backup; controller could not be fully restored.', 'Checksum mismatch on backup archive; integrity check failed.'] } as const;
  const tests: Record<string, unknown>[] = [];
  let fi = 0; let ii = 0;
  for (const [x, res] of testOf) {
    const performed = ctx.daysAgo(x.testedDays, 8);
    tests.push({ org_id: ctx.orgId, ref: await ctx.ref('RST'), backup_record_id: bakIds.get(x), asset_id: x.a.id, scheduled_for: day(addHours(performed, -24 * r.int(0, 3))), performed_at: performed,
      environment: x.p.type === 'system_image' ? 'Virtual restore lab (isolated)' : 'Engineering lab spare hardware', result: res,
      actual_restore_minutes: res === 'failed' ? null : r.int(15, x.p.type === 'system_image' ? 180 : 60),
      findings: res === 'passed' ? null : res === 'failed' ? FIND.failed[fi++ % 4] : FIND.passed_with_issues[ii++ % 3], tester_id: ctx.users[testers(x.a)], created_at: addHours(performed, -24 * 7), updated_at: performed });
  }
  // a cancelled and scheduled future tests
  const futureRecs = records.filter((x) => !testOf.has(x) && crit(x.a) && x.status === 'succeeded').slice(0, 6);
  for (const x of futureRecs) tests.push({ org_id: ctx.orgId, ref: await ctx.ref('RST'), backup_record_id: bakIds.get(x), asset_id: x.a.id, scheduled_for: day(ctx.daysAhead(r.int(3, 60))), performed_at: null,
    environment: 'Virtual restore lab (isolated)', result: 'scheduled', actual_restore_minutes: null, findings: null, tester_id: ctx.users[testers(x.a)], created_at: ctx.daysAgo(r.int(2, 20)), updated_at: ctx.daysAgo(1) });
  const cx = records.find((x) => x.a.siteCode === 'PKS' && !testOf.has(x));
  if (cx) tests.push({ org_id: ctx.orgId, ref: await ctx.ref('RST'), backup_record_id: bakIds.get(cx), asset_id: cx.a.id, scheduled_for: day(ctx.daysAgo(6)), performed_at: null,
    environment: 'Engineering lab spare hardware', result: 'cancelled', actual_restore_minutes: null, findings: 'Cancelled — collector outage investigation took priority.', tester_id: ctx.users.admin, created_at: ctx.daysAgo(20), updated_at: ctx.daysAgo(6) });
  await insMany(ctx.db, 'restore_tests', tests, false);
  ctx.bag.backups = records.map((x) => ({ id: bakIds.get(x), assetId: x.a.id, assetName: x.a.name, status: x.status, site: x.a.siteCode, restore: testOf.get(x) ?? null }));

  // recovery plans
  const ids = (pred: (a: DemoAsset) => boolean) => assets.filter((a) => pred(a) && a.lifecycle !== 'retired' && a.management === 'managed').map((a) => a.id);
  const RP = [
    { name: 'Reactor Hall control system recovery', site: 'NFD', scope: 'DCS, PLCs, SIS (verification only), HMIs and 800xA servers in the Reactor Hall', rto: 8, rpo: 24, status: 'approved', owner: 'engineer', ex: 95, rev: 60,
      deps: 'OT domain controllers, NFD-BKP-01, spare controller stock, ABB service contract', assets: ids((a) => a.areaCode === 'NFD-SYN-RX' || a.plantCode === 'NFD-SYN' && a.categoryKey === 'scada_server'),
      steps: [['Declare recovery and establish command post', 'Incident commander', 15], ['Confirm process safe state (SIS healthy, reactors in safe hold)', 'Process safety lead', 30], ['Restore 800xA servers from last verified image', 'ABB service engineer', 180],
        ['Restore controller programs and compare checksums', 'Control engineer', 120], ['Restore operator stations', 'Control engineer', 90], ['Loop checks and operator acceptance', 'Shift supervisor', 120], ['Return to production', 'Operations manager', 30]] },
    { name: 'Water treatment & distribution SCADA recovery', site: 'ASH', scope: 'System Platform servers, historian, filtration PLCs and distribution RTUs', rto: 4, rpo: 12, status: 'needs_review', owner: 'engineer2', ex: 400, rev: 300,
      deps: 'ASH-BKP-01, telemetry links, Rockwell spares', assets: ids((a) => a.siteCode === 'ASH' && ['scada_server', 'historian', 'plc', 'rtu', 'sis'].includes(a.categoryKey ?? '')),
      steps: [['Switch treatment to local manual control', 'Shift operator', 15], ['Restore standby SCADA node from image', 'Site engineer', 120], ['Restore galaxy from backup', 'Site engineer', 60],
        ['Verify RTU communications', 'Telemetry engineer', 60], ['Restore historian and back-fill regulatory data', 'Site engineer', 240], ['Regulatory notification (if data gap > 24 h)', 'Operations manager', 30]] },
    { name: 'Packaging hall recovery', site: 'PKS', scope: 'Ignition gateway, packaging PLCs and HMIs', rto: 12, rpo: 48, status: 'draft', owner: 'admin', ex: null, rev: 20,
      deps: 'Ignition gateway backup (.gwbk), Studio 5000 / TIA Portal projects', assets: ids((a) => a.siteCode === 'PKS' && ['scada_server', 'plc', 'hmi'].includes(a.categoryKey ?? '')),
      steps: [['Stop lines safely', 'Line supervisor', 15], ['Restore Ignition gateway', 'Integrator', 60], ['Download controller programs', 'Site engineer', 90], ['Restore HMIs', 'Site engineer', 60], ['Line trials', 'Production', 120]] },
    { name: 'OT domain & core services recovery', site: 'NFD', scope: 'Domain controllers, DNS/NTP, WSUS, backup server', rto: 6, rpo: 24, status: 'approved', owner: 'admin', ex: 160, rev: 90,
      deps: 'Offline copies of DC system state; break-glass local admin credentials in safe', assets: ids((a) => a.siteCode === 'NFD' && a.categoryKey === 'support_server'),
      steps: [['Isolate OT domain from IT', 'OT security', 15], ['Restore primary DC from offline copy', 'Platform administrator', 120], ['Seize FSMO roles / rebuild secondary', 'Platform administrator', 60],
        ['Reset service account credentials', 'Platform administrator', 60], ['Restore backup server catalogue', 'Platform administrator', 90]] },
  ];
  for (const p of RP) await ins(ctx.db, 'recovery_plans', { org_id: ctx.orgId, ref: await ctx.ref('RCV'), name: p.name, site_id: ctx.sites[p.site].id, scope: p.scope, rto_hours: p.rto, rpo_hours: p.rpo,
    dependencies: p.deps, steps: J(p.steps.map(([title, owner, mins], i) => ({ order: i + 1, title, owner, durationMinutes: mins }))), asset_ids: p.assets, owner_id: ctx.users[p.owner],
    last_exercised: p.ex ? day(ctx.daysAgo(p.ex)) : null, last_reviewed: day(ctx.daysAgo(p.rev)), status: p.status, created_at: ctx.daysAgo(500) });
}
