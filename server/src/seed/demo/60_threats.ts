import type { DemoCtx } from '../demo.js';
import { J, addHours, ins, insMany, makeApproval, sha256, type DemoAsset } from './00_helpers.js';

const RULES = [
  { key: 's7dl', name: 'S7 program download from non-engineering host', cat: 'policy_violation', sev: 'high', ds: ['Passive collectors (S7comm/S7comm-plus DPI)'], status: 'active', fp: 2.1,
    logic: "flow.protocol IN ('S7comm','S7comm-plus')\n  AND s7.function IN ('download_block','plc_stop','plc_start')\n  AND src.asset.category NOT IN ('ews')\n=> alert(severity=high)" },
  { key: 'offhours', name: 'Engineering activity outside maintenance window', cat: 'policy_violation', sev: 'high', ds: ['Passive collectors', 'Maintenance windows'], status: 'active', fp: 6.5,
    logic: "engineering_function(flow) IN ('s7.download','cip.program_mode','umas.write','tristation.download')\n  AND NOT exists(maintenance_window WHERE site = flow.site AND now BETWEEN starts_at AND ends_at AND status IN ('scheduled','in_progress'))\n=> alert(severity = max(high, dst.criticality))" },
  { key: 'sis', name: 'Traffic to safety instrumented system zone', cat: 'suspicious_activity', sev: 'critical', ds: ['Passive collectors (SIS tap)', 'Permit-to-work register (manual)'], status: 'active', fp: 0.8,
    logic: "dst.zone.name LIKE '%Safety%'\n  AND flow.protocol IN ('TriStation','S7comm-plus','Vnet/IP')\n  AND NOT permit.active(dst, now)\n=> alert(severity=critical)" },
  { key: 'modbus', name: 'Modbus write from unauthorised source', cat: 'protocol_anomaly', sev: 'high', ds: ['Passive collectors (Modbus DPI)'], status: 'active', fp: 3.4,
    logic: "flow.protocol = 'Modbus/TCP' AND modbus.function_code IN (5,6,15,16,90)\n  AND src.ip NOT IN allowlist('modbus_writers', dst)\n=> alert(severity=high); escalate if dst.safety_relevant" },
  { key: 'dnp3', name: 'DNP3 control from non-master station', cat: 'protocol_anomaly', sev: 'critical', ds: ['Passive collectors (DNP3 DPI)'], status: 'active', fp: 1.2,
    logic: "flow.protocol = 'DNP3' AND dnp3.function IN ('DIRECT_OPERATE','SELECT','OPERATE','COLD_RESTART')\n  AND src.ip NOT IN dnp3_masters(dst.site)\n=> alert(severity=critical)" },
  { key: 'newdev', name: 'New device on control network', cat: 'asset_change', sev: 'medium', ds: ['Passive collectors', 'Asset inventory'], status: 'active', fp: 18.0,
    logic: "asset.first_seen > now() - interval '24 hours'\n  AND asset.purdue_level IN ('L0','L1','L2')\n  AND asset.management_status <> 'managed'\n=> alert(severity=medium)" },
  { key: 'mode', name: 'Controller operating mode change', cat: 'asset_change', sev: 'high', ds: ['Passive collectors', 'Vendor connector (demo)'], status: 'active', fp: 9.0,
    logic: "controller.mode CHANGED FROM 'RUN' TO ('PROG','STOP','REMOTE PROG')\n  AND NOT change_request.implementing(asset)\n=> alert(severity=high)" },
  { key: 'fwchange', name: 'Firmware or program checksum change', cat: 'asset_change', sev: 'medium', ds: ['Passive collectors', 'Configuration collection'], status: 'active', fp: 11.0,
    logic: "asset.firmware CHANGED OR config.program_checksum CHANGED\n  AND NOT change_request.linked(asset, within='72h')\n=> alert(severity=medium)" },
  { key: 'egress', name: 'Outbound connection to external address from L1/L2', cat: 'policy_violation', sev: 'critical', ds: ['Passive collectors', 'Firewall logs (import)'], status: 'active', fp: 1.5,
    logic: "src.zone.purdue_level IN ('L1','L2')\n  AND NOT is_private(dst.ip)\n=> alert(severity=critical)" },
  { key: 'ioc', name: 'Threat intelligence indicator match', cat: 'threat_intel', sev: 'high', ds: ['Threat feeds (demo)', 'Passive collectors'], status: 'active', fp: 7.5,
    logic: "flow.dst_ip IN indicators(type='ip', confidence>='medium')\n  OR dns.query IN indicators(type='domain')\n=> alert(severity = indicator.confidence = 'high' ? high : medium)" },
  { key: 'rdp', name: 'Remote desktop into L2 not via jump host', cat: 'policy_violation', sev: 'medium', ds: ['Passive collectors'], status: 'active', fp: 12.0,
    logic: "flow.protocol = 'RDP' AND dst.zone.purdue_level IN ('L1','L2')\n  AND src.name NOT LIKE '%-JMP-%'\n=> alert(severity=medium)" },
  { key: 'cleartext', name: 'Cleartext management protocol to OT device', cat: 'policy_violation', sev: 'low', ds: ['Passive collectors'], status: 'active', fp: 25.0,
    logic: "flow.protocol IN ('Telnet','FTP','HTTP') AND dst.category IN ('plc','network','rtu')\n=> alert(severity=low)" },
  { key: 'smb', name: 'SMB lateral movement between operator stations', cat: 'suspicious_activity', sev: 'high', ds: ['Passive collectors (SMB DPI)'], status: 'testing', fp: null,
    logic: "flow.protocol = 'SMB' AND src.category = 'hmi' AND dst.category = 'hmi'\n  AND smb.command IN ('TREE_CONNECT ADMIN$','CREATE *.exe')\n=> alert(severity=high)" },
  { key: 'brute', name: 'Password spraying against OT domain', cat: 'suspicious_activity', sev: 'medium', ds: ['Domain controller security logs (not connected)'], status: 'pending_approval', fp: null,
    logic: "count(event_id=4625 GROUP BY src_ip, 10m) > 20 AND distinct(target_user) > 5\n=> alert(severity=medium)" },
  { key: 'scan', name: 'Network scan from non-approved scanner', cat: 'suspicious_activity', sev: 'medium', ds: ['Passive collectors'], status: 'disabled', fp: 40.0,
    logic: "distinct(dst_ip, 60s) > 50 FROM src NOT IN approved_scanners\n=> alert(severity=medium)" },
];

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const A: Record<string, DemoAsset> = ctx.bag.assetByName;
  const assets: DemoAsset[] = ctx.bag.assets;
  const unk = (site: string, area?: string) => assets.find((a) => a.management === 'unidentified' && a.siteCode === site && (!area || a.areaCode === area))!;

  // ---- detection rules ------------------------------------------------------------------------
  const rule: Record<string, string> = {};
  for (const d of RULES) {
    const created = ctx.daysAgo(r.int(150, 500));
    const tuned = d.status === 'active' ? ctx.daysAgo(r.int(5, 90)) : null;
    const version = d.status === 'active' ? r.int(2, 5) : 1;
    const history = Array.from({ length: version }, (_, i) => ({ version: i + 1, at: i === 0 ? created : addHours(created, (i * (tuned ? (new Date(tuned).getTime() - new Date(created).getTime()) / 3600_000 : 100)) / version),
      by: i === 0 ? 'Priya Nair' : r.pick(['Priya Nair', 'Tomás Ribeiro']), change: i === 0 ? 'Created' : r.pick(['Tuned allow-list', 'Excluded approved scanner', 'Raised severity for safety-relevant targets', 'Added maintenance-window suppression']) }));
    rule[d.key] = await ins(ctx.db, 'detection_rules', { org_id: ctx.orgId, ref: await ctx.ref('RUL'), name: d.name,
      description: `Synthetic demonstration rule: ${d.name.toLowerCase()}.`, category: d.cat, severity: d.sev, data_sources: d.ds, logic: d.logic, version, status: d.status,
      false_positive_rate: d.fp, last_tuned_at: tuned, last_deployed_at: d.status === 'active' ? tuned : null, history: J(history),
      deployments: J(d.status === 'active' ? [{ version, deployedAt: tuned, approvalRef: null, approvedBy: r.pick(['Alex Morgan', 'Morgan Ellis']) }] : []),
      owner_id: ctx.users[r.chance(0.6) ? 'analyst' : 'analyst2'], created_at: created, updated_at: tuned ?? created });
  }

  const pendingRule = RULES.find((x) => x.status === 'pending_approval')!;
  await makeApproval(ctx, { subjectType: 'detection_rule', subjectId: rule[pendingRule.key], title: `Deploy detection rule: ${pendingRule.name}`,
    summary: 'Version 1 — requires domain controller log forwarding before activation.', payload: { logic: pendingRule.logic, version: 1 },
    requestedBy: 'analyst', createdAt: ctx.daysAgo(2, 6), status: 'pending' });

  // ---- alerts -----------------------------------------------------------------------------------
  interface AlertDef { key?: string; title: string; rule?: string; source?: string; cat: string; sev: string; conf: string; site: string; assets: DemoAsset[]; hoursAgo: number; status: string;
    outcome?: string; outcomeNotes?: string; suppress?: string; incident?: string; evidence?: { kind: string; detail: string }[]; deviation?: string; limits?: string; steps?: string[]; count?: number; owner?: string; related?: string[] }
  const S: AlertDef[] = [
    { key: 'a_dl', title: 'S7 program download to RX-PLC-01 outside maintenance window', rule: 'offhours', cat: 'policy_violation', sev: 'critical', conf: 'high', site: 'NFD', assets: [A['NFD-EWS-04'], A['RX-PLC-01']], hoursAgo: 74, status: 'escalated', incident: 'INC1', related: ['a_mode', 'a_chk'],
      evidence: [{ kind: 'flow', detail: 'NFD-EWS-04 (10.10.30.x) → RX-PLC-01 S7comm-plus, functions: download_block ×4, plc_stop ×1' }, { kind: 'context', detail: 'No maintenance window active for NFD; next window in 9 days' }, { kind: 'asset', detail: 'Source host is end-of-life Windows 7 EWS' }],
      deviation: 'First S7 download from NFD-EWS-04 in 90 days; never observed on a Sunday night.', limits: 'Encrypted S7comm-plus payload: block contents not inspected.',
      steps: ['Confirm with the reactor engineer whether a change was intended', 'Compare program checksum with the approved version', 'Preserve EWS memory/disk image before remediation'] },
    { key: 'a_mode', title: 'RX-PLC-01 operating mode RUN → STOP → RUN', rule: 'mode', cat: 'asset_change', sev: 'high', conf: 'high', site: 'NFD', assets: [A['RX-PLC-01']], hoursAgo: 74, status: 'escalated', incident: 'INC1', related: ['a_dl'],
      evidence: [{ kind: 'protocol', detail: 'S7comm-plus plc_stop at 02:14:07, plc_start at 02:16:41' }], deviation: 'Mode changes normally only during maintenance windows.', steps: ['Check reactor R-101 process historian for upset at 02:14'] },
    { key: 'a_chk', title: 'Program checksum change on RX-PLC-01 (FB10 Sequencer)', rule: 'fwchange', cat: 'asset_change', sev: 'high', conf: 'medium', site: 'NFD', assets: [A['RX-PLC-01']], hoursAgo: 70, status: 'investigating', incident: 'INC1', related: ['a_dl'],
      evidence: [{ kind: 'config', detail: 'Config version increased; FB10 checksum differs from approved release' }], steps: ['Diff the new version against the approved baseline', 'Restore from verified backup under emergency change if unauthorised'] },
    { key: 'a_sis', title: 'TriStation session to RX-SIS-01 without recorded permit', rule: 'sis', cat: 'suspicious_activity', sev: 'critical', conf: 'medium', site: 'NFD', assets: [A['NFD-EWS-02'], A['RX-SIS-01']], hoursAgo: 190, status: 'investigating',
      evidence: [{ kind: 'flow', detail: 'NFD-EWS-02 → RX-SIS-01 UDP/1502, 14 minutes, read-only diagnostic requests observed' }, { kind: 'context', detail: 'Permit-to-work register has no entry for SIS work this week' }],
      limits: 'TriStation decoding is partial; write operations cannot be fully excluded.', steps: ['Verify paper permit with process safety lead', 'Check keyswitch position log'] },
    { key: 'a_mb', title: 'Modbus write (FC16) from unidentified host to BH-PLC-01', rule: 'modbus', cat: 'protocol_anomaly', sev: 'critical', conf: 'high', site: 'NFD', assets: [unk('NFD', 'NFD-UTL-BH'), A['BH-PLC-01']], hoursAgo: 46, status: 'escalated', incident: 'INC4', related: ['a_newbh'],
      evidence: [{ kind: 'flow', detail: 'FC16 Write Multiple Registers to holding registers 40100–40112 (combustion air trim)' }, { kind: 'asset', detail: 'Source has no inventory record; MAC OUI locally administered' }],
      deviation: 'Only BH-DCS-01 and BH-HMI-01 have written to BH-PLC-01 in the last 90 days.', steps: ['Isolate source port at NFD-IES-02 after operations approval', 'Verify combustion setpoints'] },
    { key: 'a_newbh', title: 'New unidentified device in Boiler House L1', rule: 'newdev', cat: 'asset_change', sev: 'medium', conf: 'high', site: 'NFD', assets: [unk('NFD', 'NFD-UTL-BH')], hoursAgo: 50, status: 'escalated', incident: 'INC4' },
    { key: 'a_egress', title: 'ASH-EWS-03 connected to external address 203.0.113.45', rule: 'egress', cat: 'policy_violation', sev: 'critical', conf: 'high', site: 'ASH', assets: [A['ASH-EWS-03']], hoursAgo: 96, status: 'escalated', incident: 'INC2', related: ['a_ioc'],
      evidence: [{ kind: 'flow', detail: 'HTTPS to 203.0.113.45:443, 37 sessions, 2.4 MB outbound' }, { kind: 'ioc', detail: 'Destination matches synthetic indicator (high confidence)' }], steps: ['Block egress at ASH-FW-01', 'Collect volatile data from ASH-EWS-03', 'Check other hosts for the same destination'] },
    { key: 'a_ioc', title: 'Threat indicator match: 203.0.113.45 (synthetic loader infrastructure)', rule: 'ioc', cat: 'threat_intel', sev: 'high', conf: 'high', site: 'ASH', assets: [A['ASH-EWS-03']], hoursAgo: 95, status: 'escalated', incident: 'INC2' },
    { key: 'a_cell', title: 'Unapproved cellular router bridging S7 session to DST-PLC-01', rule: 'egress', cat: 'policy_violation', sev: 'critical', conf: 'medium', site: 'ASH', assets: [A['DST-4G-01'], A['DST-PLC-01']], hoursAgo: 60, status: 'escalated', incident: 'INC2',
      evidence: [{ kind: 'flow', detail: 'DST-4G-01 → DST-PLC-01 S7comm 102; router has LTE WAN' }], limits: 'ASH-COL-02 is degraded; packet loss on distribution SPAN.' },
    { key: 'a_dnp3', title: 'DNP3 direct-operate to DST-RTU-01 from non-master host', rule: 'dnp3', cat: 'protocol_anomaly', sev: 'critical', conf: 'medium', site: 'ASH', assets: [unk('ASH', 'ASH-INT-FL'), A['DST-RTU-01']], hoursAgo: 20, status: 'new',
      evidence: [{ kind: 'protocol', detail: 'DIRECT_OPERATE on binary output index 3 (pump P-2 start) from unknown master address' }], limits: 'Collector degraded — some frames missing.', steps: ['Confirm with control room whether pump started', 'Identify source host'] },
    { key: 'a_smb1', title: 'SMBv1 negotiation from ASH-TLM-01 to ASH-EWS-01', rule: 'smb', cat: 'suspicious_activity', sev: 'medium', conf: 'high', site: 'ASH', assets: [A['ASH-TLM-01'], A['ASH-EWS-01']], hoursAgo: 400, status: 'acknowledged' },
    { key: 'a_vssh', title: 'SSH to NFD-FW-02 from unregistered vendor laptop', rule: 'rdp', cat: 'policy_violation', sev: 'high', conf: 'high', site: 'NFD', assets: [A['RX-VLAP-01'], A['NFD-FW-02']], hoursAgo: 44, status: 'acknowledged' },
    { key: 'a_hmismb', title: 'HMI-to-HMI SMB session HAL-HMI-01 → HAL-HMI-04', rule: 'smb', cat: 'suspicious_activity', sev: 'high', conf: 'low', site: 'PKS', assets: [A['HAL-HMI-01'], A['HAL-HMI-04']], hoursAgo: 110, status: 'new',
      limits: 'PKS-COL-01 offline since 3 days ago — later activity not observed.' },
    { key: 'a_rdp', title: 'Direct RDP from NFD-HIST-01 to RX-HMI-01', rule: 'rdp', cat: 'policy_violation', sev: 'medium', conf: 'high', site: 'NFD', assets: [A['NFD-HIST-01'], A['RX-HMI-01']], hoursAgo: 140, status: 'investigating' },
    { key: 'a_telnet', title: 'Telnet management of UTL-SER-02', rule: 'cleartext', cat: 'policy_violation', sev: 'low', conf: 'high', site: 'NFD', assets: [A['NFD-EWS-01'], A['UTL-SER-02']], hoursAgo: 470, status: 'suppressed',
      suppress: 'Known behaviour covered by segmentation exception until NPort upgrade (CR scheduled for November window).', count: 37 },
    { key: 'a_ftp', title: 'FTP transfer to BH-PLC-04 (Modicon M340)', rule: 'cleartext', cat: 'policy_violation', sev: 'medium', conf: 'high', site: 'NFD', assets: [A['NFD-EWS-03'], A['BH-PLC-04']], hoursAgo: 210, status: 'acknowledged' },
    { key: 'a_col', title: 'Collector PKS-COL-01 heartbeat lost — Port Kessel unmonitored', source: 'Platform health · PKS-COL-01', cat: 'asset_change', sev: 'high', conf: 'high', site: 'PKS', assets: [], hoursAgo: 75, status: 'acknowledged', incident: 'INC6',
      limits: 'No passive visibility for Port Kessel until the collector reconnects.' },
    { key: 'a_vendor', title: 'Vendor remote session to PKS-SCADA-01 outside approved window', source: 'Secure remote access platform (demo)', cat: 'policy_violation', sev: 'high', conf: 'high', site: 'PKS', assets: [A['PKS-SCADA-01']], hoursAgo: 30, status: 'escalated', incident: 'INC3',
      evidence: [{ kind: 'session', detail: 'Session by integrator account 22:40–23:55 local; access request window ended 18:00' }] },
    { key: 'a_dns', title: 'External DNS resolver used by ASH-SCADA-01', rule: 'egress', cat: 'policy_violation', sev: 'medium', conf: 'high', site: 'ASH', assets: [A['ASH-SCADA-01']], hoursAgo: 300, status: 'closed', outcome: 'true_positive', outcomeNotes: 'Mis-configured secondary DNS after NIC replacement; corrected and egress blocked.' },
    { key: 'a_rpi', title: 'Unregistered Raspberry Pi polling PK2-PLC-01', rule: 'newdev', cat: 'asset_change', sev: 'medium', conf: 'high', site: 'NFD', assets: [A['PK2-UNK-01'], A['PK2-PLC-01']], hoursAgo: 230, status: 'investigating' },
    { key: 'a_dccip', title: 'PKS-DC-01 communicating CIP with HAL-PLC-01', rule: 's7dl', cat: 'policy_violation', sev: 'high', conf: 'medium', site: 'PKS', assets: [A['PKS-DC-01'], A['HAL-PLC-01']], hoursAgo: 160, status: 'new' },
    { key: 'a_phish', title: 'Successful logon after password spraying — svc-historian (OT domain)', source: 'Domain controller logs (manual import)', cat: 'suspicious_activity', sev: 'high', conf: 'high', site: 'NFD', assets: [A['NFD-DC-01'], A['NFD-HIST-01']], hoursAgo: 26 * 24, status: 'closed', incident: 'INC5',
      outcome: 'true_positive', outcomeNotes: 'Credential phished from engineer; account disabled and rotated. See incident.' },
    { key: 'a_xsite', title: 'Cross-site OPC UA session ASH-SCADA-01 → NFD-HIST-01', rule: 'egress', cat: 'policy_violation', sev: 'low', conf: 'high', site: 'ASH', assets: [A['ASH-SCADA-01'], A['NFD-HIST-01']], hoursAgo: 280, status: 'closed', outcome: 'benign', outcomeNotes: 'Temporary regulatory reporting feed; documented as segmentation exception.' },
  ];

  // routine alerts across 30 days, more recent days denser
  const NOISE: { title: string; rule: string; cat: string; sev: string; pick: () => DemoAsset; outcome: string; notes: string }[] = [
    { title: 'New device on control network', rule: 'newdev', cat: 'asset_change', sev: 'medium', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'iiot' || a.categoryKey === 'hmi')), outcome: 'benign', notes: 'Replacement unit installed under change; inventory updated.' },
    { title: 'Firmware change detected', rule: 'fwchange', cat: 'asset_change', sev: 'medium', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'plc' || a.categoryKey === 'network')), outcome: 'benign', notes: 'Linked to approved deployment.' },
    { title: 'Engineering activity outside maintenance window', rule: 'offhours', cat: 'policy_violation', sev: 'high', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'plc')), outcome: 'benign', notes: 'Emergency breakdown fix under verbal approval; retrospective change raised.' },
    { title: 'Threat indicator match (CDN address)', rule: 'ioc', cat: 'threat_intel', sev: 'medium', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'support_server')), outcome: 'false_positive', notes: 'Shared CDN address; indicator confidence lowered.' },
    { title: 'Controller operating mode change', rule: 'mode', cat: 'asset_change', sev: 'high', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'plc' && a.siteCode !== 'PKS')), outcome: 'benign', notes: 'Planned during maintenance; window record missing.' },
    { title: 'Remote desktop into L2 not via jump host', rule: 'rdp', cat: 'policy_violation', sev: 'medium', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'hmi' || a.categoryKey === 'scada_server')), outcome: 'true_positive', notes: 'Engineer used direct RDP; reminded of procedure.' },
    { title: 'Cleartext HTTP to controller web server', rule: 'cleartext', cat: 'policy_violation', sev: 'low', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'plc')), outcome: 'benign', notes: 'Diagnostics page viewed by engineer.' },
    { title: 'Modbus write from new source', rule: 'modbus', cat: 'protocol_anomaly', sev: 'high', pick: () => r.pick(assets.filter((a) => /Modbus/.test(a.protocols.join()))), outcome: 'false_positive', notes: 'New HMI added to allow-list.' },
    { title: 'Traffic volume deviation on historian replication', rule: 'egress', cat: 'protocol_anomaly', sev: 'low', pick: () => r.pick(assets.filter((a) => a.categoryKey === 'historian')), outcome: 'benign', notes: 'Back-fill after link outage.' },
  ];
  const noiseCount = 48;
  for (let i = 0; i < noiseCount; i++) {
    const t = r.pick(NOISE);
    const u = r.next();
    const hoursAgo = Math.max(2, Math.round(Math.pow(u, 1.8) * 30 * 24));
    const a = t.pick();
    if (!a) continue;
    let status: string;
    if (hoursAgo < 36) status = r.pick(['new', 'new', 'acknowledged', 'investigating']);
    else if (hoursAgo < 7 * 24) status = r.pick(['acknowledged', 'investigating', 'closed', 'closed', 'closed']);
    else status = r.chance(0.12) ? 'suppressed' : r.chance(0.08) ? 'acknowledged' : 'closed';
    const sev = t.sev === 'high' && r.chance(0.3) ? 'medium' : t.sev;
    S.push({ title: `${t.title}: ${a.name}`, rule: t.rule, cat: t.cat, sev, conf: r.pick(['high', 'medium', 'medium', 'low']), site: a.siteCode, assets: [a], hoursAgo, status,
      outcome: status === 'closed' ? (r.chance(0.12) ? 'duplicate' : t.outcome) : undefined, outcomeNotes: status === 'closed' ? t.notes : undefined,
      suppress: status === 'suppressed' ? 'Recurring benign pattern while rule tuning is pending.' : undefined, count: r.int(1, 12) });
  }

  const alertRecs: any[] = [];
  const ruleRef: Record<string, string> = {};
  for (const [k, id] of Object.entries(rule)) ruleRef[id] = k;
  for (const d of S) {
    const firstSeen = new Date(ctx.now.getTime() - d.hoursAgo * 3600_000).toISOString();
    const lastSeen = addHours(firstSeen, d.status === 'closed' ? r.int(0, 6) : Math.min(d.hoursAgo - 0.2, r.int(0, 30)));
    const owner = d.status === 'new' ? null : ctx.users[d.owner ?? (d.site === 'ASH' && r.chance(0.3) ? 'engineer2' : r.chance(0.6) ? 'analyst' : 'analyst2')];
    const site = ctx.sites[d.site];
    const collector = d.site === 'NFD' ? (d.assets[0]?.areaCode?.startsWith('NFD-SYN') ? 'NFD-COL-01' : 'NFD-COL-02') : d.site === 'ASH' ? (d.assets.some((a) => a?.areaCode === 'ASH-DST') ? 'ASH-COL-02' : 'ASH-COL-01') : 'PKS-COL-01';
    const evidence = (d.evidence ?? [{ kind: 'flow', detail: `${d.assets.map((a) => a?.name).filter(Boolean).join(' → ') || 'n/a'} observed by ${collector}` }])
      .map((e, i) => ({ at: addHours(firstSeen, i * 0.05), ...e }));
    const ref = await ctx.ref('ALR');
    const id = await ins(ctx.db, 'alerts', {
      org_id: ctx.orgId, ref, title: d.title, description: `${d.title}. Synthetic demonstration alert.`, category: d.cat, severity: d.sev, confidence: d.conf,
      source: d.source ?? `Rule engine · ${collector}`, rule_id: d.rule ? rule[d.rule] : null, site_id: site.id, first_seen: firstSeen, last_seen: lastSeen < ctx.now.toISOString() ? lastSeen : firstSeen,
      occurrence_count: d.count ?? r.int(1, 4), owner_id: owner, status: d.status, suppression_reason: d.suppress ?? null,
      suppressed_until: d.status === 'suppressed' ? ctx.daysAhead(r.int(7, 60)) : null, outcome: d.outcome ?? null, outcome_notes: d.outcomeNotes ?? null,
      evidence: J(evidence), baseline_deviation: d.deviation ?? (d.rule === 'newdev' || d.rule === 'fwchange' ? 'Not present in the 30-day communication baseline.' : null),
      collection_limitations: d.limits ?? (d.site === 'PKS' ? 'PKS-COL-01 offline — later activity not observed.' : null),
      recommended_steps: d.steps ?? ['Review evidence and confirm with the asset owner', 'Link to an incident if malicious activity is confirmed'],
      created_at: firstSeen, updated_at: d.status === 'new' ? firstSeen : addHours(firstSeen, Math.min(d.hoursAgo - 0.1, r.int(1, 24))),
    });
    alertRecs.push({ id, ref, key: d.key, sev: d.sev, status: d.status, site: d.site, assetIds: d.assets.filter(Boolean).map((a) => a.id), incident: d.incident, related: d.related, firstSeen });
  }
  const aa: Record<string, unknown>[] = [];
  for (const a of alertRecs) for (const asset of new Set<string>(a.assetIds)) aa.push({ org_id: ctx.orgId, alert_id: a.id, asset_id: asset });
  await insMany(ctx.db, 'alert_assets', aa, false);
  for (const a of alertRecs.filter((x) => x.related)) {
    const ids = (a.related as string[]).map((k) => alertRecs.find((x) => x.key === k)?.id).filter(Boolean);
    await ctx.db.query(`UPDATE alerts SET related_alert_ids = $2::uuid[] WHERE id = $1`, [a.id, ids]);
  }
  ctx.bag.alerts = alertRecs;

  // ---- threat feeds & indicators ------------------------------------------------------------
  const stix = (await ctx.db.query<{ id: string }>(`SELECT id FROM integrations WHERE org_id = $1 AND category = 'threat_intel' LIMIT 1`, [ctx.orgId]))[0]?.id ?? null;
  const feeds = [
    { name: 'Synthetic ICS threat feed (demo)', provider: 'OT Security Operations demo content', type: 'indicators', integ: stix },
    { name: 'Sector sharing sample indicators (demo)', provider: 'Fictional water & chemicals sharing group', type: 'mixed', integ: null },
    { name: 'Vendor advisory indicators (demo)', provider: 'Synthetic advisory feed (demo)', type: 'advisories', integ: null },
  ];
  const feedIds: string[] = [];
  for (const f of feeds) feedIds.push(await ins(ctx.db, 'threat_feeds', { org_id: ctx.orgId, ref: await ctx.ref('TIF'), name: f.name, provider: f.provider, feed_type: f.type, integration_id: f.integ,
    status: 'demo', last_refreshed: ctx.daysAgo(r.int(0, 2), 12), indicator_count: 0, created_at: ctx.daysAgo(200),
    license_note: 'Synthetic indicators generated for demonstration. Not real threat intelligence; do not use for blocking decisions.' }));
  const IND: [number, string, string, string, string, string | null, DemoAsset[]][] = [
    [0, 'ip', '203.0.113.45', 'Loader download / C2 used by a fictional ICS-focused intrusion set', 'high', 'SYNTH-KESTREL', [A['ASH-EWS-03']]],
    [0, 'ip', '203.0.113.77', 'Fictional C2 fallback address', 'high', 'SYNTH-KESTREL', []],
    [0, 'ip', '198.51.100.53', 'Open resolver abused for DNS tunnelling (synthetic)', 'medium', null, [A['ASH-SCADA-01']]],
    [0, 'ip', '198.51.100.140', 'Scanning infrastructure targeting TCP/502 (synthetic)', 'medium', 'SYNTH-GRAYHERON', []],
    [0, 'ip', '198.51.100.141', 'Scanning infrastructure targeting TCP/44818 (synthetic)', 'medium', 'SYNTH-GRAYHERON', []],
    [0, 'ip', '203.0.113.200', 'Shared CDN address (low confidence)', 'low', null, [A['NFD-WSUS-01']]],
    [0, 'domain', 'update-sync.example', 'Fake software-update domain used for staging (synthetic)', 'high', 'SYNTH-KESTREL', [A['ASH-EWS-03']]],
    [0, 'domain', 'hmi-telemetry.example.net', 'Typosquat of a vendor telemetry domain (synthetic)', 'medium', null, []],
    [0, 'domain', 'plc-license-check.example', 'Fake licence check domain (synthetic)', 'medium', 'SYNTH-GRAYHERON', []],
    [0, 'url', 'https://update-sync.example/agent/v2.bin', 'Stage-2 payload URL (synthetic)', 'high', 'SYNTH-KESTREL', []],
    [0, 'hash', sha256('synthetic-loader-1'), 'Loader executable (synthetic hash)', 'high', 'SYNTH-KESTREL', [A['ASH-EWS-03']]],
    [0, 'hash', sha256('synthetic-loader-2'), 'Credential stealer (synthetic hash)', 'high', 'SYNTH-KESTREL', []],
    [0, 'hash', sha256('synthetic-wiper'), 'Wiper component targeting HMI project files (synthetic hash)', 'medium', 'SYNTH-GRAYHERON', []],
    [0, 'hash', sha256('synthetic-usb-dropper'), 'USB dropper seen at another (fictional) utility', 'medium', null, []],
    [1, 'protocol_signature', 'S7comm-plus plc_stop followed by download_block from non-EWS host', 'Behavioural signature for unauthorised logic change', 'high', null, [A['RX-PLC-01']]],
    [1, 'protocol_signature', 'Modbus FC90 (UMAS) session reservation from unknown host', 'Authentication bypass attempt on Modicon controllers', 'high', null, [A['BH-PLC-01']]],
    [1, 'protocol_signature', 'DNP3 COLD_RESTART burst > 5/min', 'Outstation disruption pattern', 'medium', null, []],
    [1, 'protocol_signature', 'CIP Forward Open flood to port 44818', 'Controller fault-inducing request pattern', 'medium', null, []],
    [1, 'ip', '198.51.100.23', 'Compromised integrator VPN egress (synthetic)', 'medium', 'SYNTH-GRAYHERON', []],
    [1, 'ip', '198.51.100.24', 'Compromised integrator VPN egress (synthetic)', 'medium', 'SYNTH-GRAYHERON', []],
    [1, 'domain', 'water-ops-portal.example', 'Credential phishing portal themed on water utilities (synthetic)', 'high', null, []],
    [1, 'domain', 'chem-safety-update.example', 'Phishing lure domain (synthetic)', 'medium', null, [A['NFD-DC-01']]],
    [1, 'hash', sha256('synthetic-rmm-tool'), 'Unauthorised remote management tool installer', 'low', null, []],
    [1, 'url', 'https://water-ops-portal.example/login', 'Phishing landing page (synthetic)', 'high', null, []],
    [2, 'cve', 'SYN-2026-0120', 'Known-exploited (synthetic catalogue): IOS XE web UI', 'high', null, assets.filter((a) => /IE-3400|9300/.test(a.model ?? '')).slice(0, 4)],
    [2, 'cve', 'SYN-2026-0121', 'Known-exploited (synthetic catalogue): FortiOS SSL-VPN', 'high', null, assets.filter((a) => /FortiGate/.test(a.model ?? ''))],
    [2, 'cve', 'SYN-2026-0126', 'Known-exploited (synthetic catalogue): legacy SMBv1', 'high', null, assets.filter((a) => /Windows 7/.test(a.os ?? ''))],
    [2, 'cve', 'SYN-2026-0108', 'PoC published (synthetic): CIP fault', 'medium', null, []],
    [2, 'cve', 'SYN-2026-0113', 'PoC published (synthetic): UMAS bypass', 'medium', null, []],
    [2, 'cve', 'SYN-2026-0102', 'PoC published (synthetic): S7comm-plus session', 'medium', null, []],
  ];
  const rows = IND.map(([f, type, value, desc, conf, actor, matched]) => {
    const first = ctx.daysAgo(r.int(10, 200));
    return { org_id: ctx.orgId, feed_id: feedIds[f], ioc_type: type, value, description: desc, confidence: conf, threat_actor: actor, first_seen: first,
      last_seen: ctx.daysAgo(r.int(0, 9)), matched_asset_ids: matched.filter(Boolean).map((a) => a.id), created_at: first };
  });
  await insMany(ctx.db, 'indicators', rows, false);
  for (const id of feedIds) await ctx.db.query(`UPDATE threat_feeds SET indicator_count = (SELECT count(*) FROM indicators WHERE feed_id = $1) WHERE id = $1`, [id]);
}
