import type { DemoCtx } from '../demo.js';
import { J, addHours, day, ins, insMany, type DemoAsset } from './00_helpers.js';

/** Live KPI / posture values computed exactly like services/metrics.ts (organisation-wide, no site restriction). */
async function liveMetrics(ctx: DemoCtx) {
  const [r] = await ctx.db.query<any>(`SELECT
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired')::int AS total_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.criticality = 'critical')::int AS critical_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.management_status IN ('unmanaged','unidentified'))::int AS unmanaged,
    (SELECT count(DISTINCT va.asset_id) FROM vulnerability_assets va JOIN vulnerabilities v ON v.id = va.vulnerability_id JOIN assets a ON a.id = va.asset_id
       WHERE v.org_id = $1 AND va.status = 'affected' AND v.severity = 'critical' AND v.status NOT IN ('remediated','false_positive','risk_accepted'))::int AS assets_crit_vulns,
    (SELECT count(*) FROM alerts WHERE org_id = $1 AND severity = 'critical' AND status NOT IN ('closed','suppressed'))::int AS open_crit_alerts,
    (SELECT count(*) FROM patches WHERE org_id = $1 AND lifecycle IN ('under_review','testing'))::int AS patches_validation,
    (SELECT count(*) FROM deployments WHERE org_id = $1 AND status IN ('approved','queued'))::int AS deployments_pending,
    (SELECT count(*) FROM tasks WHERE org_id = $1 AND type IN ('remediation','mitigation','corrective_action') AND status NOT IN ('done','cancelled') AND due_date < current_date)::int AS overdue_tasks,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND (a.lifecycle_status IN ('end_of_support','end_of_life') OR (a.support_status = 'unsupported' AND a.lifecycle_status <> 'retired')))::int AS eol_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.backup_status <> 'not_applicable')::int AS backup_applicable,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND a.backup_status = 'current')::int AS backup_current,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable')::int AS controls_applicable,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable' AND assessment_status IN ('effective','partially_effective') AND implementation_status IN ('implemented','partially_implemented'))::int AS controls_covered,
    (SELECT count(*) FROM v_risks WHERE org_id = $1 AND status NOT IN ('closed','accepted') AND rating IN ('critical','high'))::int AS high_risks,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.lifecycle_status <> 'retired')::int AS key_assets,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.lifecycle_status <> 'retired' AND NOT EXISTS (
       SELECT 1 FROM vulnerability_assets va JOIN vulnerabilities v ON v.id = va.vulnerability_id
       WHERE va.asset_id = a.id AND va.status = 'affected' AND v.severity IN ('critical','high') AND v.status IN ('open','triaged','in_remediation')))::int AS key_assets_clean,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.patch_status <> 'not_applicable' AND a.lifecycle_status <> 'retired')::int AS patch_applicable,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.patch_status = 'current' AND a.lifecycle_status <> 'retired')::int AS patch_current,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired')::int AS assets,
    (SELECT coalesce(sum(CASE a.monitoring_coverage WHEN 'full' THEN 1 WHEN 'partial' THEN 0.5 ELSE 0 END), 0) FROM assets a WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired')::float AS monitored,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.backup_status <> 'not_applicable' AND a.lifecycle_status <> 'retired')::int AS key_backup_applicable,
    (SELECT count(*) FROM assets a WHERE a.org_id = $1 AND a.criticality IN ('critical','high') AND a.backup_status = 'current' AND a.lifecycle_status <> 'retired'
       AND EXISTS (SELECT 1 FROM backup_records b WHERE b.asset_id = a.id AND b.restore_status = 'verified'))::int AS backup_verified,
    (SELECT count(*) FROM alerts WHERE org_id = $1 AND severity IN ('critical','high') AND first_seen > now() - interval '30 days')::int AS alerts_30d,
    (SELECT count(*) FROM alerts WHERE org_id = $1 AND severity IN ('critical','high') AND first_seen > now() - interval '30 days' AND status <> 'new')::int AS alerts_triaged,
    (SELECT count(*) FROM controls WHERE org_id = $1 AND applicability = 'applicable' AND implementation_status = 'implemented' AND assessment_status = 'effective')::int AS controls_effective,
    (SELECT count(*) FROM ot_accounts WHERE org_id = $1 AND privilege IN ('administrator','engineer') AND status = 'active')::int AS priv_accounts,
    (SELECT count(*) FROM ot_accounts WHERE org_id = $1 AND privilege IN ('administrator','engineer') AND status = 'active' AND mfa_status IN ('enforced','enabled'))::int AS priv_mfa`, [ctx.orgId]);
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
  const sc = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : null);
  const comps: [string, number, number | null][] = [
    ['vuln', 25, sc(r.key_assets_clean, r.key_assets)], ['patch', 15, sc(r.patch_current, r.patch_applicable)], ['monitoring', 15, sc(r.monitored, r.assets)],
    ['backup', 15, sc(r.backup_verified, r.key_backup_applicable)], ['detection', 10, sc(r.alerts_triaged, r.alerts_30d)], ['compliance', 10, sc(r.controls_effective, r.controls_applicable)],
    ['access', 10, sc(r.priv_mfa, r.priv_accounts)],
  ];
  const usable = comps.filter((c) => c[2] !== null);
  const tw = usable.reduce((s, c) => s + c[1], 0);
  const out: Record<string, number | null> = {
    total_assets: r.total_assets, critical_assets: r.critical_assets, unmanaged: r.unmanaged, assets_crit_vulns: r.assets_crit_vulns, open_crit_alerts: r.open_crit_alerts,
    patches_validation: r.patches_validation, deployments_pending: r.deployments_pending, overdue_tasks: r.overdue_tasks, eol_assets: r.eol_assets,
    backup_coverage: pct(r.backup_current, r.backup_applicable), compliance_coverage: pct(r.controls_covered, r.controls_applicable), high_risks: r.high_risks,
    posture_score: tw ? Math.round(usable.reduce((s, c) => s + c[2]! * c[1], 0) / tw) : null,
  };
  for (const [k, , v] of comps) out[`posture_${k}`] = v;
  return out;
}

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const A: Record<string, DemoAsset> = ctx.bag.assetByName;
  const hAgo = (h: number) => new Date(ctx.now.getTime() - h * 3600_000).toISOString();

  // ---- collectors ------------------------------------------------------------------------------
  const COL = [
    { name: 'NFD-COL-01', site: 'NFD', ver: '3.4.2', status: 'online', hb: 0.01, upd: 'current', mode: 'passive', scope: ['10.10.20.0/24', '10.10.30.0/24', '10.10.10.0/24', 'SPAN: NFD-IES-01 Gi1/10', 'TAP: SIS segment 10.10.25.0/24'], stats: { packetsPerSec: 4210, dropsPct: 0.1, cpuPct: 22, memPct: 41, flowsPerMin: 380 } },
    { name: 'NFD-COL-02', site: 'NFD', ver: '3.4.1', status: 'online', hb: 0.02, upd: 'available', mode: 'active_capable', scope: ['10.10.40.0/24', '10.10.50.0/24', 'SPAN: NFD-CORE-01 Te1/1/4'], stats: { packetsPerSec: 9800, dropsPct: 0.4, cpuPct: 35, memPct: 52, flowsPerMin: 910 } },
    { name: 'ASH-COL-01', site: 'ASH', ver: '3.4.2', status: 'online', hb: 0.01, upd: 'current', mode: 'passive', scope: ['10.20.20.0/24', '10.20.30.0/24', '10.20.10.0/24'], stats: { packetsPerSec: 2900, dropsPct: 0.2, cpuPct: 18, memPct: 37, flowsPerMin: 240 } },
    { name: 'ASH-COL-02', site: 'ASH', ver: '3.3.9', status: 'degraded', hb: 0.05, upd: 'available', mode: 'passive', scope: ['Distribution ring (SPAN ASH-HIR-01)', 'Telemetry VLAN 220'], stats: { packetsPerSec: 1500, dropsPct: 7.8, cpuPct: 91, memPct: 88, flowsPerMin: 75, warning: 'Packet drops above 5 % — SPAN oversubscribed' } },
    { name: 'PKS-COL-01', site: 'PKS', ver: '3.3.9', status: 'offline', hb: 75, upd: 'available', mode: 'passive', scope: ['10.30.20.0/24', '10.30.30.0/24', '10.30.10.0/24'], stats: { packetsPerSec: 0, dropsPct: null, cpuPct: null, memPct: null, flowsPerMin: 0, lastKnown: 'Uplink down' } },
  ];
  const col: Record<string, string> = {};
  for (const c of COL) {
    col[c.name] = await ins(ctx.db, 'collectors', { org_id: ctx.orgId, site_id: ctx.sites[c.site].id, name: c.name, version: c.ver, latest_version: '3.4.2', mode: c.mode, status: c.status,
      is_demo: true, last_heartbeat: hAgo(c.hb), protocols: ['S7comm', 'S7comm-plus', 'EtherNet/IP', 'Modbus/TCP', 'DNP3', 'OPC UA', 'PROFINET', 'MMS', 'IEC 60870-5-104', 'TriStation', 'SMB', 'RDP', 'DNS'],
      scope: c.scope, update_status: c.upd, enrollment_token_hash: null, enrolled_at: ctx.daysAgo(r.int(200, 500)), connectivity: 'outbound', token_issued_at: ctx.daysAgo(r.int(200, 500)),
      last_heartbeat_ip: `10.${c.site === 'NFD' ? 10 : c.site === 'ASH' ? 20 : 30}.40.${r.int(200, 220)}`, heartbeat_stats: J(c.stats), created_at: ctx.daysAgo(520), updated_at: hAgo(c.hb) });
  }
  for (const [name, id] of Object.entries(col)) {
    await ctx.db.query(`UPDATE asset_observations SET collector_id = $2 WHERE org_id = $1 AND source LIKE '%' || $3`, [ctx.orgId, id, name]);
  }
  await ctx.db.query(`UPDATE network_flows f SET collector_id = c.id FROM collectors c WHERE f.org_id = $1 AND c.org_id = $1 AND c.site_id = f.site_id AND f.origin = 'observed'
    AND c.name = CASE WHEN f.site_id = $2 THEN 'NFD-COL-01' WHEN f.site_id = $3 THEN 'ASH-COL-01' ELSE 'PKS-COL-01' END`, [ctx.orgId, ctx.sites.NFD.id, ctx.sites.ASH.id]);

  // ---- discovery jobs -----------------------------------------------------------------------------
  const DJ = [
    { c: 'NFD-COL-01', site: 'NFD', kind: 'passive', status: 'running', start: 24 * 30, end: null, sum: { assetsSeen: 58, newAssets: 1, flows: 164, mode: 'continuous' } },
    { c: 'NFD-COL-02', site: 'NFD', kind: 'passive', status: 'running', start: 24 * 30, end: null, sum: { assetsSeen: 31, newAssets: 1, flows: 88, mode: 'continuous' } },
    { c: 'ASH-COL-01', site: 'ASH', kind: 'passive', status: 'running', start: 24 * 30, end: null, sum: { assetsSeen: 40, newAssets: 1, flows: 71, mode: 'continuous' } },
    { c: 'ASH-COL-02', site: 'ASH', kind: 'passive', status: 'running', start: 24 * 12, end: null, sum: { assetsSeen: 16, newAssets: 2, flows: 22, mode: 'continuous', warning: 'degraded capture' } },
    { c: 'PKS-COL-01', site: 'PKS', kind: 'passive', status: 'failed', start: 24 * 30, end: 75, sum: { assetsSeen: 30, error: 'Collector offline — heartbeat lost' } },
    { c: null, site: 'NFD', kind: 'import', status: 'completed', start: 24 * 45, end: 24 * 45 - 0.2, sum: { file: 'engineering-asset-register-NFD.csv', created: 3, updated: 89, duplicates: 4 } },
    { c: null, site: 'ASH', kind: 'import', status: 'completed', start: 24 * 20, end: 24 * 20 - 0.1, sum: { file: 'ash-asset-list-2026.xlsx', created: 2, updated: 53, errors: 6 } },
    { c: null, site: 'NFD', kind: 'connector', status: 'completed', start: 24 * 6, end: 24 * 6 - 0.1, sum: { source: 'Vendor asset management (demo)', updated: 64, firmwareChanges: 3 } },
    { c: null, site: 'ASH', kind: 'connector', status: 'completed', start: 24 * 6, end: 24 * 6 - 0.1, sum: { source: 'Vendor asset management (demo)', updated: 39, firmwareChanges: 1 } },
    { c: 'NFD-COL-02', site: 'NFD', kind: 'active', status: 'completed', start: 24 * 34 - 2, end: 24 * 34 - 3, sum: { targets: 'L3 Windows servers', hostsScanned: 5, method: 'credentialed WMI', window: 'Utilities firmware window' } },
    { c: 'NFD-COL-02', site: 'NFD', kind: 'active', status: 'awaiting_approval', start: null, end: null, sum: { targets: 'Reactor Hall operator stations (Windows only)', exclusions: 'controllers, SIS' } },
    { c: 'ASH-COL-01', site: 'ASH', kind: 'active', status: 'cancelled', start: null, end: null, sum: { targets: 'Intake RTUs', reason: 'Cancelled — policy excludes RTUs from active scanning' } },
  ];
  for (const j of DJ) {
    const created = j.start ? hAgo(j.start + 1) : ctx.daysAgo(r.int(1, 4));
    await ins(ctx.db, 'discovery_jobs', { org_id: ctx.orgId, ref: await ctx.ref('DSC'), collector_id: j.c ? col[j.c] : null, site_id: ctx.sites[j.site].id, kind: j.kind, status: j.status,
      started_at: j.start ? hAgo(j.start) : null, finished_at: j.end ? hAgo(j.end) : null, summary: J(j.sum), requested_by: ctx.users[j.kind === 'active' ? 'vuln' : j.site === 'ASH' ? 'engineer2' : 'admin'], created_at: created });
  }

  // ---- import runs -------------------------------------------------------------------------------
  await ins(ctx.db, 'import_runs', { org_id: ctx.orgId, ref: await ctx.ref('IMP'), resource: 'assets', filename: 'engineering-asset-register-NFD.csv', status: 'completed', total_rows: 96, valid_rows: 96,
    error_rows: 0, duplicate_rows: 4, created_rows: 3, updated_rows: 89, errors: J([]), preview: J([{ name: 'RX-PLC-01', vendor: 'Siemens', model: 'SIMATIC S7-1500 CPU 1516-3 PN/DP', criticality: 'critical' }]),
    created_by: ctx.users.engineer, created_at: ctx.daysAgo(45, 4), finished_at: addHours(ctx.daysAgo(45, 0), 0.2) });
  await ins(ctx.db, 'import_runs', { org_id: ctx.orgId, ref: await ctx.ref('IMP'), resource: 'assets', filename: 'ash-asset-list-2026.xlsx', status: 'completed', total_rows: 61, valid_rows: 55,
    error_rows: 6, duplicate_rows: 0, created_rows: 2, updated_rows: 53,
    errors: J([{ row: 7, field: 'criticality', message: 'Value "very high" is not one of critical, high, medium, low, unknown' }, { row: 12, field: 'site', message: 'Unknown site code "ASH-WTW"' },
      { row: 19, field: 'ip_addresses', message: 'Invalid IPv4 address "10.20.300.14"' }, { row: 33, field: 'serial_number', message: 'Duplicate serial number within file (row 32)' },
      { row: 48, field: 'owner', message: 'No user matches "j.smith@ashby.local"' }, { row: 57, field: 'category', message: 'Category "PLC/RTU" not recognised' }]),
    preview: J([{ name: 'DST-RTU-01', vendor: 'Schneider Electric', model: 'SCADAPack 570' }]), created_by: ctx.users.engineer2, created_at: ctx.daysAgo(20, 4), finished_at: addHours(ctx.daysAgo(20, 0), 0.1) });

  // ---- integrations (demo connectors only) -------------------------------------------------------
  const INTEG: [string, string, string, number | null, number][] = [
    // category, new status, message, last success hours ago, error count
    ['backup', 'connected', 'Imported 140 backup job results and 36 restore tests', 2, 0],
    ['remote_access', 'connected', 'Imported 6 session records and 2 recording links', 1, 0],
    ['vendor:Vendor asset management platform', 'connected', 'Updated firmware for 103 assets', 144, 0],
    ['threat_intel', 'degraded', 'TAXII collection returned partial results (HTTP 206); 30 indicators current', 30, 2],
    ['firewall:Firewall rule import', 'error', 'Authentication failed: API token expired', 190, 7],
  ];
  const integIds: Record<string, string> = {};
  for (const [key, status, msg, okH, errs] of INTEG) {
    const [cat, name] = key.split(':');
    const row = (await ctx.db.query<any>(`SELECT id FROM integrations WHERE org_id = $1 AND category = $2 ${name ? 'AND name = $3' : ''} AND support_level IN ('demo','beta') LIMIT 1`,
      name ? [ctx.orgId, cat, name] : [ctx.orgId, cat]))[0];
    if (!row) continue;
    integIds[key] = row.id;
    await ctx.db.query(`UPDATE integrations SET support_level = 'demo', status = $2, config = $3, sync_frequency_minutes = $4, last_sync_at = $5, last_success_at = $6, error_count = $7,
      scope = $8, updated_at = $5 WHERE id = $1`,
      [row.id, status, J({ baseUrl: `https://${cat.replace('_', '-')}.demo.otsentinel.local/api`, mode: 'demo (simulated responses)', verifyTls: true }), cat === 'threat_intel' ? 360 : 60,
        hAgo(status === 'error' ? 1 : okH ? Math.min(okH, 1) : 1), okH ? hAgo(okH) : null, errs, J({ sites: ['NFD', 'ASH', 'PKS'] })]);
    const events: Record<string, unknown>[] = [];
    for (let i = 0; i < 6; i++) {
      const at = hAgo(i * (cat === 'threat_intel' ? 6 : 24) + r.int(0, 3));
      const bad = (status === 'error' && i < 4) || (status === 'degraded' && i < 2);
      events.push({ org_id: ctx.orgId, integration_id: row.id, level: bad ? (status === 'error' ? 'error' : 'warning') : 'info', kind: i === 5 ? 'config_change' : 'sync',
        message: i === 5 ? 'Configuration updated (demo connector)' : bad ? msg : `Sync completed — ${msg.split(';')[0].replace(/^Authentication failed.*/, 'ok')}`, at });
    }
    await insMany(ctx.db, 'integration_events', events, false);
  }

  // ---- notifications -----------------------------------------------------------------------------
  const alerts: any[] = ctx.bag.alerts; const vulns: any[] = ctx.bag.vulns; const tasks: string[] = ctx.bag.tasks; const approvals: any[] = ctx.bag.approvals;
  const inc: Record<string, any> = ctx.bag.incidents; const deps: Record<string, any> = ctx.bag.deployments; const backups: any[] = ctx.bag.backups;
  const pendingAp = approvals.filter((a) => a.status === 'pending');
  const critAlerts = alerts.filter((a) => a.sev === 'critical');
  const notes: Record<string, unknown>[] = [];
  const N = (user: string, kind: string, sev: string, title: string, body: string | null, link: string, hours: number, mandatory = false) => {
    const created = hAgo(hours);
    notes.push({ org_id: ctx.orgId, user_id: ctx.users[user], kind, severity: sev, title, body, link, mandatory, read_at: hours > 30 && r.chance(0.75) ? addHours(created, r.int(1, 12)) : null, created_at: created });
  };
  for (const u of Object.keys(ctx.users)) {
    const isApprover = ['approver', 'approver2', 'admin'].includes(u);
    const ap = pendingAp.filter((a) => a.requestedBy !== u);
    if (isApprover) for (const a of ap.slice(0, 3)) N(u, 'approval', 'medium', `Approval required: ${a.title}`, 'Awaiting your decision', `/tasks/approvals/${a.id}`, r.int(1, 40), true);
    for (const a of critAlerts.slice(0, ['analyst', 'analyst2', 'ciso', 'admin'].includes(u) ? 3 : 1)) N(u, 'alert', 'critical', `Critical alert: ${a.ref}`, null, `/threats/alerts/${a.id}`, r.int(1, 90), true);
    const v = vulns.filter((x) => x.owner === u || (u === 'vuln' && x.severity === 'critical')).slice(0, 2);
    for (const x of v) N(u, 'assignment', 'high', `Vulnerability assigned: ${x.ref}`, x.title, `/vulnerabilities/${x.id}`, r.int(20, 300));
    for (const t of r.sample(tasks, 2)) N(u, 'task', 'medium', 'Task due soon', 'A task assigned to you is due within 3 days', `/tasks/${t}`, r.int(2, 200));
    if (['engineer', 'engineer2', 'admin'].includes(u)) {
      const b = backups.find((x) => x.status === 'failed' && (u === 'admin' || (u === 'engineer' ? x.site === 'NFD' : x.site === 'ASH')));
      if (b) N(u, 'backup', 'high', `Backup failed: ${b.assetName}`, 'Latest backup attempt failed', `/backups/status/${b.id}`, r.int(5, 60));
      N(u, 'approval', 'info', `Deployment ${deps.cl5380_pk2.ref} approved`, 'Operations sign-off complete', `/patches/deployments/${deps.cl5380_pk2.id}`, r.int(100, 200));
    }
    if (['analyst', 'analyst2', 'ciso', 'admin', 'viewer'].includes(u)) N(u, 'incident', 'high', `Incident ${inc.INC2.ref} escalated to critical`, inc.INC2.title, `/incidents/${inc.INC2.id}`, 94);
    if (u === 'admin') N(u, 'security', 'high', 'Collector PKS-COL-01 offline', 'No heartbeat for more than 15 minutes', `/integrations/collectors/${col['PKS-COL-01']}`, 75, true);
    N(u, 'report', 'info', 'Weekly executive posture report ready', 'Generated in demo mode (not emailed)', '/reports', r.int(30, 170));
  }
  await insMany(ctx.db, 'notifications', notes, false);

  // ---- report schedules -----------------------------------------------------------------------------
  const tpl = async (type: string) => (await ctx.db.query<{ id: string }>(`SELECT id FROM report_templates WHERE org_id = $1 AND report_type = $2 LIMIT 1`, [ctx.orgId, type]))[0]?.id ?? null;
  const nextAt = (days: number, hour: number) => { const d = new Date(ctx.now.getTime() + days * 86400_000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
  const SCH = [
    { name: 'Weekly executive OT posture', type: 'executive_posture', freq: 'weekly', dow: 1, dom: null, time: '07:00', tz: 'Europe/London', formats: ['pdf'], to: ['ciso@demo.otsentinel.local', 'leadership@demo.otsentinel.local'], owner: 'ciso', status: 'active', next: nextAt(((8 - ctx.now.getUTCDay()) % 7) || 7, 6), last: 'succeeded' },
    { name: 'Vulnerability exposure & ageing — weekly', type: 'vulnerability_exposure', freq: 'weekly', dow: 3, dom: null, time: '08:00', tz: 'Europe/London', formats: ['pdf', 'xlsx'], to: ['vuln@demo.otsentinel.local', 'ot-security@demo.otsentinel.local'], owner: 'vuln', status: 'active', next: nextAt(2, 7), last: 'succeeded' },
    { name: 'Monthly backup coverage & restore testing', type: 'backup_coverage', freq: 'monthly', dow: null, dom: 1, time: '06:30', tz: 'Europe/London', formats: ['pdf'], to: ['engineering-leads@demo.otsentinel.local'], owner: 'engineer', status: 'failing', next: nextAt(12, 5), last: 'failed: recipient domain not in allow-list (demo)' },
    { name: 'Daily alerts digest — Port Kessel', type: 'alerts_incidents', freq: 'daily', dow: null, dom: null, time: '06:00', tz: 'Europe/Amsterdam', formats: ['pdf'], to: ['pks-shift@demo.otsentinel.local'], owner: 'admin', status: 'paused', next: nextAt(1, 4), last: 'succeeded' },
  ];
  for (const s of SCH) await ins(ctx.db, 'report_schedules', { org_id: ctx.orgId, ref: await ctx.ref('SCH'), name: s.name, template_id: await tpl(s.type), report_type: s.type,
    filters: J(s.type === 'alerts_incidents' ? { site_id: [ctx.sites.PKS.id] } : {}), frequency: s.freq, day_of_week: s.dow, day_of_month: s.dom, time_of_day: s.time, timezone: s.tz,
    formats: s.formats, recipients: s.to, link_expiry_days: 7, owner_id: ctx.users[s.owner], status: s.status, next_run_at: s.next,
    last_run_at: s.freq === 'daily' ? ctx.daysAgo(1) : s.freq === 'weekly' ? ctx.daysAgo(5) : ctx.daysAgo(19), last_status: s.last, created_at: ctx.daysAgo(r.int(60, 200)) });

  // ---- saved views ---------------------------------------------------------------------------------
  const SV: [string, string, string, unknown, boolean, boolean][] = [
    ['analyst', 'alerts', 'Open critical & high', { filters: { severity: ['critical', 'high'], status: ['new', 'acknowledged', 'investigating', 'escalated'] }, sort: '-severity' }, true, true],
    ['analyst', 'network_flows', 'Unusual flows', { filters: { unusual: true }, sort: '-last_seen' }, true, false],
    ['vuln', 'vulnerabilities', 'P1/P2 overdue', { filters: { priority: ['p1', 'p2'], overdue: true }, sort: '-priority_score' }, true, true],
    ['vuln', 'vulnerabilities', 'Known exploited', { filters: { exploit_status: ['known_exploited'] }, sort: '-severity' }, false, false],
    ['engineer', 'assets', 'Northfield critical controllers', { filters: { site_id: [ctx.sites.NFD.id], criticality: ['critical'], category_key: ['plc', 'dcs_controller', 'sis'] }, sort: 'name' }, false, true],
    ['engineer2', 'backup_records', 'Ashby failed or stale', { filters: { site_id: [ctx.sites.ASH.id], status: ['failed', 'stale', 'missing'] }, sort: '-days_since_success' }, false, false],
    ['ciso', 'risks', 'Critical & high open risks', { filters: { rating: ['critical', 'high'], status: ['identified', 'open', 'treatment_in_progress'] }, sort: '-inherent_score' }, true, true],
    ['admin', 'assets', 'Unmanaged & unidentified', { filters: { management_status: ['unmanaged', 'unidentified'] }, sort: '-first_seen' }, true, false],
    ['auditor', 'evidence', 'Expired or expiring evidence', { filters: { status: ['expired', 'expiring'] }, sort: 'valid_until' }, false, false],
  ];
  for (const [u, res, name, state, shared, def] of SV) await ins(ctx.db, 'saved_views', { org_id: ctx.orgId, user_id: ctx.users[u], resource: res, name, state: J(state), shared, is_default: def, created_at: ctx.daysAgo(r.int(10, 120)) });

  // ---- audit log history ---------------------------------------------------------------------------
  const names: Record<string, string> = { admin: 'Alex Morgan', ciso: 'Jordan Hale', analyst: 'Priya Nair', analyst2: 'Tomás Ribeiro', engineer: 'Sam Okafor', engineer2: 'Elena Kowalski',
    vuln: 'Chris Delaney', approver: 'Morgan Ellis', approver2: 'Dana Whitfield', auditor: 'Ravi Shah', viewer: 'Lee Carter' };
  const assets: DemoAsset[] = ctx.bag.assets;
  const risks: any[] = ctx.bag.risks;
  type Gen = () => [string | null, string, string | null, string | null, string | null, string, string, unknown];
  const GENS: Gen[] = [
    () => { const u = r.pick(Object.keys(names)); return [u, 'auth.login', 'user', ctx.users[u], names[u], 'ui', r.chance(0.05) ? 'failure' : 'success', null]; },
    () => { const a = r.pick(alerts); return [r.pick(['analyst', 'analyst2']), 'alerts.update', 'alert', a.id, a.ref, 'ui', 'success', { status: a.status }]; },
    () => { const v = r.pick(vulns); return [r.pick(['vuln', 'analyst']), 'vulnerabilities.triage', 'vulnerability', v.id, v.ref, 'ui', 'success', { priority: v.priority }]; },
    () => { const a = r.pick(assets); return [r.pick(['engineer', 'engineer2', 'admin']), 'assets.update', 'asset', a.id, a.name, 'ui', 'success', { owner_id: 'assigned' }]; },
    () => { const a = r.pick(approvals); return [r.pick(['approver', 'approver2', 'admin']), `approval.${a.status === 'rejected' ? 'reject' : 'approve'}`, a.subjectType, a.subjectId, a.title, 'ui', 'success', null]; },
    () => [null, 'collector.heartbeat_lost', 'collector', col['PKS-COL-01'], 'PKS-COL-01', 'system', 'failure', null],
    () => { const k = r.pick(Object.keys(integIds)); return [null, 'integration.sync', 'integration', integIds[k], k, 'integration', k.startsWith('firewall') ? 'failure' : 'success', null]; },
    () => [null, 'report_schedule.run', 'report_schedule', null, 'Weekly executive OT posture', 'worker', 'success', { format: 'pdf', simulatedEmail: true }],
    () => { const u = r.pick(['analyst', 'engineer', 'vuln', 'ciso']); return [u, 'ai.query', 'ai_conversation', null, 'Assistant question', 'ai', 'success', { tokens: r.int(800, 4000) }]; },
    () => { const t = r.pick(tasks); return [r.pick(['engineer', 'analyst', 'vuln']), 'tasks.update', 'task', t, 'Task status change', 'ui', 'success', { status: 'in_progress' }]; },
    () => { const x = r.pick(risks); return [r.pick(['analyst', 'ciso']), 'risks.update', 'risk', x.id, x.ref, 'ui', 'success', { review_date: 'updated' }]; },
    () => [r.pick(['viewer', 'auditor']), 'deployments.execute', 'deployment', deps.cl5380_pk2.id, deps.cl5380_pk2.ref, 'ui', 'denied', { reason: 'missing permission patches:execute' }],
    () => [r.pick(['analyst', 'ciso', 'auditor']), 'export.create', 'export', null, r.pick(['assets.xlsx', 'vulnerabilities.csv', 'alerts.pdf']), 'ui', 'success', null],
    () => [null, 'retention.run', 'system', null, 'Retention job', 'worker', 'success', { purged: 0, legalHold: false }],
    () => { const k = r.pick(Object.keys(deps)); return [r.pick(['engineer', 'engineer2']), 'deployments.update', 'deployment', deps[k].id, deps[k].ref, 'ui', 'success', null]; },
  ];
  const audits: Record<string, unknown>[] = [];
  for (let i = 0; i < 210; i++) {
    const [actor, action, ttype, tid, tlabel, source, outcome, changes] = r.pick(GENS)();
    const at = hAgo(Math.round(Math.pow(r.next(), 1.2) * 30 * 24 * 10) / 10 + 0.1);
    audits.push({ org_id: ctx.orgId, actor_id: actor ? ctx.users[actor] : null, actor_label: actor ? names[actor] : source === 'integration' ? 'Integration (demo)' : 'System', action,
      target_type: ttype, target_id: tid, target_label: tlabel, source, outcome, ip: actor ? `10.99.${r.int(0, 3)}.${r.int(10, 250)}` : null, changes: changes ? J(changes) : null, at });
  }
  audits.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  await insMany(ctx.db, 'audit_events', audits, false);

  // ---- metric snapshots backfill -----------------------------------------------------------------
  const live = await liveMetrics(ctx);
  const START: Record<string, (e: number) => number> = {
    total_assets: (e) => e - 16, critical_assets: (e) => e - 2, unmanaged: (e) => e + 9, assets_crit_vulns: (e) => e + 7, open_crit_alerts: (e) => Math.max(0, e - 3),
    patches_validation: (e) => e + 3, deployments_pending: (e) => e + 1, overdue_tasks: (e) => Math.max(0, e - 4), eol_assets: (e) => e + 2, backup_coverage: (e) => Math.max(0, e - 14),
    compliance_coverage: (e) => Math.max(0, e - 17), high_risks: (e) => e + 3, posture_score: (e) => e - 10, posture_vuln: (e) => e - 12, posture_patch: (e) => e - 6,
    posture_monitoring: (e) => e - 9, posture_backup: (e) => e - 15, posture_detection: (e) => e + 5, posture_compliance: (e) => e - 8, posture_access: (e) => e - 11,
  };
  const pctKeys = new Set(['backup_coverage', 'compliance_coverage']);
  const noisy = new Set(['open_crit_alerts', 'patches_validation', 'deployments_pending', 'posture_detection']);
  const snaps: Record<string, unknown>[] = [];
  for (const [metric, end] of Object.entries(live)) {
    if (end === null || !START[metric]) continue;
    const start = START[metric](end);
    for (let d = 120; d >= 0; d--) {
      if (d >= 39 && d <= 41) continue;                 // deliberate 3-day gap (collector maintenance) — rendered as a gap
      const t = d / 120;
      let v = end + (start - end) * Math.pow(t, 0.9);
      if (noisy.has(metric)) v += (r.next() - 0.5) * (metric === 'posture_detection' ? 14 : 3);
      else if (d > 0) v += (r.next() - 0.5) * (metric.startsWith('posture') || pctKeys.has(metric) ? 2.5 : 1.2);
      if (d === 0) v = end;
      v = pctKeys.has(metric) ? Math.round(Math.min(100, Math.max(0, v)) * 10) / 10 : Math.round(metric.startsWith('posture') ? Math.min(100, Math.max(0, v)) : Math.max(0, v));
      snaps.push({ org_id: ctx.orgId, day: day(ctx.daysAgo(d)), site_id: null, metric, value: v, detail: null, source: 'demo_backfill' });
    }
  }
  await insMany(ctx.db, 'metric_snapshots', snaps, false);
  ctx.bag.liveMetrics = live;
}
