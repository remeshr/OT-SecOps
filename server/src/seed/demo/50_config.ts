import type { DemoCtx } from '../demo.js';
import { J, addHours, day, ins, insMany, sha256, type DemoAsset } from './00_helpers.js';

const M = '••••••';
interface Rule { id: string; title: string; check: string; expected: string; severity: string }
const BASELINES: { key: string; name: string; cat: string; version: string; owner: string; desc: string; rules: Rule[] }[] = [
  { key: 'plc', name: 'Controller secure configuration', cat: 'plc', version: '2.1', owner: 'engineer', desc: 'Minimum security settings for PLC, DCS, RTU and SIS controllers.', rules: [
    { id: 'PLC-01', title: 'CPU / controller access protection enabled', check: 'protection_level', expected: 'Read-only or full protection with password', severity: 'high' },
    { id: 'PLC-02', title: 'Integrated web server disabled', check: 'web_server', expected: 'disabled', severity: 'medium' },
    { id: 'PLC-03', title: 'Mode switch in RUN (not REMOTE/PROG)', check: 'mode_switch', expected: 'RUN', severity: 'high' },
    { id: 'PLC-04', title: 'Unused services disabled (FTP, Telnet, SNMP v1)', check: 'services', expected: 'none enabled', severity: 'medium' },
    { id: 'PLC-05', title: 'Program checksum matches approved version', check: 'program_checksum', expected: 'matches approved', severity: 'critical' },
    { id: 'PLC-06', title: 'Firmware at approved revision', check: 'firmware', expected: 'approved list', severity: 'medium' } ] },
  { key: 'hmi', name: 'HMI project & runtime hardening', cat: 'hmi', version: '1.4', owner: 'engineer', desc: 'Operator interface runtime and project settings.', rules: [
    { id: 'HMI-01', title: 'Autologon disabled or restricted to operator role', check: 'autologon', expected: 'disabled / operator only', severity: 'medium' },
    { id: 'HMI-02', title: 'USB mass storage blocked', check: 'usb', expected: 'blocked', severity: 'high' },
    { id: 'HMI-03', title: 'Individual accounts for engineers (no shared admin)', check: 'accounts', expected: 'no shared admin', severity: 'high' },
    { id: 'HMI-04', title: 'Remote view (VNC / web) disabled', check: 'remote_view', expected: 'disabled', severity: 'medium' },
    { id: 'HMI-05', title: 'Project version matches approved release', check: 'project_version', expected: 'matches approved', severity: 'high' } ] },
  { key: 'switch', name: 'Industrial switch hardening', cat: 'network', version: '3.0', owner: 'admin', desc: 'Cisco, Hirschmann and Stratix access/distribution switches.', rules: [
    { id: 'SW-01', title: 'Web management disabled or HTTPS only', check: 'http_server', expected: 'no ip http server', severity: 'high' },
    { id: 'SW-02', title: 'SNMPv3 only (no community strings)', check: 'snmp', expected: 'v3 authPriv', severity: 'medium' },
    { id: 'SW-03', title: 'SSHv2 only, Telnet disabled', check: 'vty_transport', expected: 'ssh', severity: 'high' },
    { id: 'SW-04', title: 'Unused ports administratively down', check: 'unused_ports', expected: 'shutdown', severity: 'low' },
    { id: 'SW-05', title: 'Syslog to OT log server', check: 'logging_host', expected: 'configured', severity: 'medium' },
    { id: 'SW-06', title: 'Port security on access ports', check: 'port_security', expected: 'enabled', severity: 'medium' } ] },
  { key: 'fw', name: 'OT firewall policy baseline', cat: 'network', version: '2.3', owner: 'admin', desc: 'Boundary and internal segmentation firewalls.', rules: [
    { id: 'FW-01', title: 'No any-to-any accept rules', check: 'any_any', expected: 'none', severity: 'critical' },
    { id: 'FW-02', title: 'Administrative access only from management VLAN', check: 'trusthost', expected: 'restricted', severity: 'high' },
    { id: 'FW-03', title: 'SSL-VPN disabled on OT boundary', check: 'sslvpn', expected: 'disabled', severity: 'high' },
    { id: 'FW-04', title: 'Logging enabled on all policies', check: 'logtraffic', expected: 'all', severity: 'medium' },
    { id: 'FW-05', title: 'Rule base reviewed within 12 months', check: 'last_review', expected: '≤ 12 months', severity: 'medium' } ] },
  { key: 'win', name: 'Windows server hardening (OT profile)', cat: 'support_server', version: '1.7', owner: 'vuln', desc: 'Domain controllers, SCADA, historian and support servers.', rules: [
    { id: 'WIN-01', title: 'SMBv1 disabled', check: 'smb1', expected: 'disabled', severity: 'high' },
    { id: 'WIN-02', title: 'RDP requires Network Level Authentication', check: 'rdp_nla', expected: 'enabled', severity: 'high' },
    { id: 'WIN-03', title: 'Local administrator managed by LAPS', check: 'laps', expected: 'enabled', severity: 'medium' },
    { id: 'WIN-04', title: 'Application allow-listing enforced', check: 'applocker', expected: 'enforced', severity: 'high' },
    { id: 'WIN-05', title: 'Advanced audit policy configured', check: 'audit_policy', expected: 'OT baseline', severity: 'medium' },
    { id: 'WIN-06', title: 'Print spooler disabled', check: 'spooler', expected: 'disabled', severity: 'medium' } ] },
  { key: 'ews', name: 'Engineering workstation hardening', cat: 'ews', version: '1.2', owner: 'engineer', desc: 'Workstations with controller programming software.', rules: [
    { id: 'EWS-01', title: 'USB mass storage controlled (scanned kiosk only)', check: 'usb', expected: 'controlled', severity: 'high' },
    { id: 'EWS-02', title: 'No direct internet browsing', check: 'proxy', expected: 'deny', severity: 'high' },
    { id: 'EWS-03', title: 'Application allow-listing enforced', check: 'applocker', expected: 'enforced', severity: 'high' },
    { id: 'EWS-04', title: 'Disk encryption enabled', check: 'bitlocker', expected: 'enabled', severity: 'medium' },
    { id: 'EWS-05', title: 'Engineering software at approved versions', check: 'software', expected: 'approved list', severity: 'medium' } ] },
];

function content(a: DemoAsset, type: string, v: number, drift: boolean, at: string) {
  const hdr = `# ${a.name} — ${a.role}\n# Collected ${at.slice(0, 16).replace('T', ' ')} UTC (read-only) · version ${v}\n# Credentials masked before storage\n`;
  const fwv = v === 1 && a.firmware ? a.firmware : a.firmware ?? 'n/a';
  switch (type) {
    case 'plc_program':
      if (/Rockwell/.test(a.vendor ?? '')) return `${hdr}Controller ${a.name.replace(/-/g, '_')} (${a.model})  Revision ${fwv}\nSecurity: FactoryTalk Security ${drift ? 'DISABLED' : 'enabled'}; source protection key ${M}\nTrusted slot: ${drift ? 'none' : 'Slot 0'}\nTasks: MainTask (10 ms) → MainProgram\nRoutines: MainRoutine, Sequencer, Interlocks, Alarms${v > 1 ? ', Diagnostics' : ''}\nProgram checksum: ${sha256(a.name + v + (drift ? 'x' : '')).slice(0, 8).toUpperCase()}\nWeb server: ${drift ? 'enabled' : 'disabled'}\n`;
      if (/Siemens/.test(a.vendor ?? '')) return `${hdr}Device: ${a.model}  Firmware: ${fwv}\nProtection level: ${drift ? 'Full access (no protection)' : `Read access (password ${M})`}\nWeb server: ${drift ? 'enabled (HTTP+HTTPS)' : 'disabled'}\nOPC UA server: ${/1500/.test(a.model ?? '') ? 'enabled, SignAndEncrypt' : 'n/a'}\nBlocks:\n  OB1 Main            checksum ${sha256(a.name + 'OB1' + v).slice(0, 8).toUpperCase()}\n  FB10 Sequencer      checksum ${sha256(a.name + 'FB10' + (drift ? 'mod' : '')).slice(0, 8).toUpperCase()}\n  FB20 PID_Control    checksum ${sha256(a.name + 'FB20' + v).slice(0, 8).toUpperCase()}\nKnow-how protection: ${M}\n`;
      if (/Schneider|Honeywell/.test(a.vendor ?? '')) return `${hdr}Station: ${a.model}  OS ${fwv}\nApplication password: ${M}\nMemory protection: ${drift ? 'OFF' : 'ON'}\nFTP server: ${drift || /M340/.test(a.model ?? '') ? 'enabled' : 'disabled'}\nSections: MAST/Main, MAST/Interlocks, FAST/Trips${v > 2 ? ', MAST/Comms' : ''}\nApplication CRC: ${sha256(a.name + v).slice(0, 8).toUpperCase()}\n`;
      return `${hdr}Controller ${a.model} firmware ${fwv}\nConfiguration password: ${M}\nDNP3 outstation address: ${10 + (a.name.length % 20)}\nDNP3 secure authentication: ${drift ? 'disabled' : 'SAv5 enabled'}\nApplication checksum: ${sha256(a.name + v).slice(0, 8).toUpperCase()}\n`;
    case 'hmi_project':
      return `${hdr}Project: ${a.name}.ap  Runtime ${fwv}\nScreens: ${30 + (a.name.length * 3) % 40}  Tags: ${1200 + v * 37}  Alarms: ${400 + v * 11}\nUsers: Operators (group), Engineers (individual)${drift ? ', admin (shared, password ' + M + ')' : ''}\nAutologon: ${drift ? 'enabled (admin)' : 'operator role only'}\nRemote view: ${drift ? 'VNC enabled' : 'disabled'}\nUSB storage: ${drift ? 'allowed' : 'blocked by policy'}\n`;
    case 'switch_config':
      if (/Hirschmann/.test(a.vendor ?? '')) return `${hdr}! HiOS ${fwv}\nsystem name ${a.hostname}\nusers password admin ${M}\nsnmp access version v1 ${drift ? 'enable' : 'disable'}\nsnmp access version v3 enable\nnetwork management access web ${drift ? 'http' : 'https'}\nlogging host add 1 addr 10.10.40.21 port 514\nmrp domain modify name RING-A mode manager\n`;
      return `${hdr}hostname ${a.hostname}\n!\nenable secret 9 ${M}\nusername otadmin privilege 15 secret 9 ${M}\n${drift ? 'ip http server\nip http secure-server' : 'no ip http server\nno ip http secure-server'}\nsnmp-server group OT-RO v3 priv\n${drift ? `snmp-server community ${M} RO\n` : ''}logging host 10.${a.siteCode === 'NFD' ? 10 : a.siteCode === 'ASH' ? 20 : 30}.40.21\n!\ninterface range GigabitEthernet1/5 - 8\n shutdown\n!\nline vty 0 4\n transport input ${drift ? 'ssh telnet' : 'ssh'}\n login local\n`;
    case 'firewall_rules':
      if (/Moxa/.test(a.vendor ?? '')) return `${hdr}EDR firmware ${fwv}\nadmin password ${M}\nfirewall policy 1: allow 10.10.30.12 -> 10.10.25.0/24 udp/1502 (TriStation) log\nfirewall policy 2: allow 10.10.30.0/24 -> 10.10.25.0/24 tcp/502 read-only log\n${drift ? 'firewall policy 3: allow any -> any any (TEMP vendor) log\n' : ''}firewall policy 99: deny any any log\n`;
      return `${hdr}config system admin\n    edit "otadmin"\n        set password ENC ${M}\n        set trusthost1 10.${a.siteCode === 'NFD' ? 10 : a.siteCode === 'ASH' ? 20 : 30}.40.0 255.255.255.0\n    next\nend\nconfig vpn ssl settings\n    set status ${drift ? 'enable' : 'disable'}\nend\nconfig firewall policy\n    edit 10\n        set name "HIST-REPL-DMZ"\n        set service "PI-API"\n        set action accept\n        set logtraffic all\n    next\n    edit 20\n        set name "JUMP-RDP-L2"\n        set service "RDP"\n        set action accept\n        set logtraffic all\n    next\n${drift ? '    edit 99\n        set name "TEMP-ANY"\n        set srcaddr "all"\n        set dstaddr "all"\n        set service "ALL"\n        set action accept\n    next\n' : ''}end\n`;
    case 'os_hardening':
      return `${hdr}OS: ${a.os}\n[System Access]\nEnableAdminAccount = 0\nNewAdministratorName = "otadm"\nLAPS = ${drift ? 'not installed' : `enabled (password ${M})`}\n[Services]\nSpooler = ${drift ? 'Automatic' : 'Disabled'}\nSMB1Protocol = ${/2008|Windows 7/.test(a.os ?? '') ? 'Enabled' : '0'}\n[Terminal Services]\nUserAuthentication (NLA) = ${drift ? '0' : '1'}\n[Application Control]\nAppLocker = ${drift ? 'Audit only' : 'Enforced (rule set v12)'}\nUSBSTOR Start = ${drift ? '3' : '4'}\n`;
    default:
      return `${hdr}Configuration export\n`;
  }
}

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const assets: DemoAsset[] = (ctx.bag.assets as DemoAsset[]).filter((a) => a.management === 'managed' && a.lifecycle !== 'retired');
  const crs = ctx.bag.changeRequests;

  const bl: Record<string, { id: string; rules: Rule[] }> = {};
  for (const b of BASELINES) {
    const id = await ins(ctx.db, 'baselines', { org_id: ctx.orgId, ref: await ctx.ref('BSL'), name: b.name, category_id: ctx.categories[b.cat], version: b.version,
      description: b.desc, rules: J(b.rules), status: 'active', owner_id: ctx.users[b.owner], created_at: ctx.daysAgo(r.int(200, 500)), updated_at: ctx.daysAgo(r.int(20, 120)) });
    bl[b.key] = { id, rules: b.rules };
  }

  // pick configuration items
  const MUST = new Set(['RX-PLC-01', 'RX-PLC-03', 'BH-PLC-01', 'BH-PLC-04', 'DST-PLC-01', 'HAL-PLC-01', 'HAL-PLC-02', 'HAL-PLC-03', 'PK2-PLC-01', 'UTL-PLC-01', 'DST-RTU-04', 'RX-SIS-03',
    'FL-HMI-01', 'FL-HMI-02', 'FL-HMI-03', 'DST-HMI-01', 'PK2-HMI-02', 'HAL-HMI-01', 'NFD-IES-03', 'NFD-IES-05', 'PKS-IES-01', 'ASH-HIR-01', 'NFD-FW-02', 'NFD-SISFW-01', 'PKS-FW-01',
    'NFD-OPC-01', 'ASH-TLM-01', 'ASH-SCADA-01', 'NFD-DC-01', 'ASH-EWS-03']);
  const pick = (f: (a: DemoAsset) => boolean, n: number) => {
    const all = assets.filter(f);
    return [...all.filter((a) => MUST.has(a.name)), ...all.filter((a) => !MUST.has(a.name))].slice(0, n);
  };
  const items: { a: DemoAsset; type: string; base: string; name: string; source: string }[] = [];
  const src = (a: DemoAsset, kind: string) => kind === 'passive' ? `Passive project capture (${a.siteCode === 'NFD' ? (a.areaCode?.startsWith('NFD-SYN') ? 'NFD-COL-01' : 'NFD-COL-02') : a.siteCode === 'ASH' ? 'ASH-COL-01' : 'PKS-COL-01'})` : kind;
  for (const a of pick((a) => ['plc', 'dcs_controller', 'sis', 'rtu'].includes(a.categoryKey ?? '') && !/RIO/.test(a.name), 26))
    items.push({ a, type: 'plc_program', base: 'plc', name: `${a.name} application program`, source: a.categoryKey === 'sis' ? 'Manual upload by engineer (SIS export)' : r.chance(0.6) ? src(a, 'passive') : 'Vendor connector (demo)' });
  for (const a of pick((a) => a.categoryKey === 'hmi', 10)) items.push({ a, type: 'hmi_project', base: 'hmi', name: `${a.name} HMI project`, source: 'Manual upload by engineer' });
  for (const a of pick((a) => a.categoryKey === 'network' && /IE-3400|9300|RSP|MACH|Stratix/.test(a.model ?? ''), 13)) items.push({ a, type: 'switch_config', base: 'switch', name: `${a.name} running-config`, source: 'SSH read-only pull (collector)' });
  for (const a of pick((a) => a.categoryKey === 'network' && /FortiGate|EDR/.test(a.model ?? ''), 6)) items.push({ a, type: 'firewall_rules', base: 'fw', name: `${a.name} firewall policy`, source: 'Firewall rule import (read-only)' });
  for (const a of pick((a) => ['support_server', 'scada_server', 'historian'].includes(a.categoryKey ?? '') && /Windows/.test(a.os ?? ''), 11)) items.push({ a, type: 'os_hardening', base: 'win', name: `${a.name} OS hardening`, source: 'Agentless GPO/registry export' });
  for (const a of pick((a) => a.categoryKey === 'ews', 6)) items.push({ a, type: 'os_hardening', base: 'ews', name: `${a.name} workstation hardening`, source: 'Agentless GPO/registry export' });

  // exceptions defined up-front so checks/drift reflect them
  const EXC: { name: string; base: string; rule: string; reason: string; status: string; expires: number; approver: string }[] = [
    { name: 'ASH-HIR-01', base: 'switch', rule: 'SW-02', reason: 'SNMPv1 required by legacy ring monitoring tool until HiOS migration of the NMS.', status: 'active', expires: 60, approver: 'admin' },
    { name: 'UTL-PLC-01', base: 'plc', rule: 'PLC-03', reason: 'MicroLogix 1400 has no mode keyswitch; mode controlled by password and ACL.', status: 'active', expires: 180, approver: 'approver' },
    { name: 'NFD-OPC-01', base: 'win', rule: 'WIN-04', reason: 'Legacy OPC tunnelling software incompatible with AppLocker; host is isolated pending retirement.', status: 'active', expires: 20, approver: 'approver' },
    { name: 'PKS-FW-01', base: 'fw', rule: 'FW-05', reason: 'Annual rule review deferred until Line C commissioning.', status: 'expired', expires: -15, approver: 'admin' },
  ];
  const excBy = new Map(EXC.filter((e) => e.status === 'active').map((e) => [`${e.name}|${e.rule}`, e]));

  // which items drift (unauthorised / under investigation), which are stale/unknown
  const DRIFT = new Set(['RX-PLC-01', 'BH-PLC-04', 'NFD-IES-05', 'NFD-FW-02', 'DST-PLC-01', 'FL-HMI-03', 'ASH-EWS-03', 'NFD-SISFW-01', 'HAL-PLC-02', 'NFD-OPC-01', 'ASH-TLM-01', 'PK2-HMI-02']);
  const UNKNOWN = new Set(['HAL-PLC-01', 'HAL-HMI-01', 'PKS-IES-01', 'DST-RTU-04', 'RX-SIS-03']);

  const itemRecs: any[] = [];
  const checks: Record<string, unknown>[] = [];
  const versions: Record<string, unknown>[] = [];
  for (const it of items) {
    const a = it.a;
    const nv = r.int(2, 4);
    const drift = DRIFT.has(a.name);
    const unknown = UNKNOWN.has(a.name) || a.siteCode === 'PKS' && r.chance(0.3);
    const lastCollected = unknown ? ctx.daysAgo(r.int(9, 40), 10) : a.siteCode === 'PKS' ? ctx.daysAgo(3, 10) : ctx.daysAgo(r.int(0, 2), 10);
    const vts: string[] = [];
    for (let v = 1; v <= nv; v++) vts.push(v === nv ? lastCollected : ctx.daysAgo(r.int(40, 70) * (nv - v) + r.int(5, 30), 10));
    vts.sort();
    vts[nv - 1] = lastCollected > vts[nv - 2] ? lastCollected : addHours(vts[nv - 2], 30);
    const b = bl[it.base];
    const exceptionRule = b.rules.find((ru) => excBy.has(`${a.name}|${ru.id}`));
    // results
    const res = b.rules.map((ru) => {
      if (excBy.has(`${a.name}|${ru.id}`)) return 'exception';
      if (unknown && r.chance(0.6)) return 'not_evaluated';
      if (drift && ['PLC-01', 'PLC-05', 'HMI-03', 'HMI-05', 'SW-01', 'SW-03', 'FW-01', 'FW-03', 'WIN-02', 'WIN-04', 'EWS-02', 'EWS-03'].includes(ru.id)) return 'fail';
      if (/Windows 7|2008/.test(a.os ?? '') && ru.id === 'WIN-01') return 'fail';
      if (ru.id === 'PLC-06' && a.patchStatus !== 'current') return 'fail';
      if (ru.id === 'PLC-02' && /Rockwell|Schneider/.test(a.vendor ?? '') && r.chance(0.3)) return 'fail';
      return r.chance(0.9) ? 'pass' : 'fail';
    });
    const pass = res.filter((x) => x === 'pass').length; const fail = res.filter((x) => x === 'fail').length;
    const score = pass + fail ? Math.round((pass / (pass + fail)) * 100) : null;
    const driftStatus = exceptionRule ? 'exception' : drift ? 'drifted' : unknown ? 'unknown' : 'compliant';
    const ref = await ctx.ref('CFG');
    const id = await ins(ctx.db, 'config_items', {
      org_id: ctx.orgId, ref, asset_id: a.id, name: it.name, config_type: it.type, collection_source: it.source, current_version: nv, last_collected_at: lastCollected,
      baseline_id: b.id, drift_status: driftStatus, compliance_score: score, backup_available: !unknown || r.chance(0.5),
      restore_procedure: it.type === 'plc_program' ? 'Restore from last verified backup with vendor engineering tool under an approved change; verify checksum against approved version.'
        : it.type === 'os_hardening' ? 'Re-apply GPO baseline; restore system image if required.' : 'Restore running configuration from the last approved version via console.',
      owner_id: a.owner ? ctx.users[a.owner] : ctx.users.admin, created_at: vts[0], updated_at: lastCollected,
    });
    for (let v = 1; v <= nv; v++) {
      const isDriftVersion = drift && v === nv;
      const c = content(a, it.type, v, isDriftVersion, vts[v - 1]);
      const summary = v === 1 ? 'Initial baseline collection' : isDriftVersion
        ? r.pick(['Protection level / access settings changed', 'Program block modified outside change control', 'Management service re-enabled', 'Temporary permissive rule added'])
        : r.pick(['Firmware/runtime revision updated', 'Routine logic change (approved)', 'Alarm thresholds tuned', 'Interface description updated', 'User account rotated', 'No functional change (re-collection)']);
      versions.push({ org_id: ctx.orgId, config_item_id: id, version: v, collected_at: vts[v - 1], source: it.source, content: c, sha256: sha256(c), change_summary: summary });
    }
    b.rules.forEach((ru, i) => checks.push({ org_id: ctx.orgId, config_item_id: id, baseline_id: b.id, rule_id: ru.id, result: res[i],
      evidence: res[i] === 'pass' ? `${ru.check} = ${ru.expected}` : res[i] === 'fail' ? `${ru.check} deviates from expected "${ru.expected}"` : res[i] === 'exception' ? 'Covered by approved baseline exception' : 'Not collected in latest snapshot',
      checked_at: lastCollected }));
    itemRecs.push({ id, ref, a, nv, drift, vts, base: it.base, name: it.name });
  }
  await insMany(ctx.db, 'config_versions', versions, false);
  await insMany(ctx.db, 'config_checks', checks, false);
  ctx.bag.configItems = itemRecs.map((x) => ({ id: x.id, ref: x.ref, assetId: x.a.id, assetName: x.a.name, drift: x.drift, name: x.name }));

  // ---- baseline exceptions --------------------------------------------------------------------
  for (const e of EXC) {
    const item = itemRecs.find((x) => x.a.name === e.name && x.base === e.base);
    await ins(ctx.db, 'baseline_exceptions', { org_id: ctx.orgId, ref: await ctx.ref('BEX'), baseline_id: bl[e.base].id, config_item_id: item?.id ?? null, rule_id: e.rule,
      reason: e.reason, approver_id: ctx.users[e.approver], expires_at: day(e.expires > 0 ? ctx.daysAhead(e.expires) : ctx.daysAgo(-e.expires)), status: e.status,
      created_at: ctx.daysAgo(r.int(60, 200)) });
  }

  // ---- configuration changes ------------------------------------------------------------------
  const CH: { name: string; auth: string; cr?: string; status: string; summary?: string; owner: string }[] = [
    { name: 'RX-PLC-01', auth: 'unauthorised', status: 'investigating', summary: 'FB10 Sequencer modified and protection level lowered to full access — no change request', owner: 'engineer' },
    { name: 'BH-PLC-04', auth: 'unauthorised', cr: 'restore', status: 'reverted', summary: 'Fuel oil transfer interlock bypass inserted; reverted from verified backup under change', owner: 'engineer' },
    { name: 'NFD-IES-05', auth: 'unknown', status: 'investigating', summary: 'HTTP server re-enabled after failed IOS-XE upgrade rollback', owner: 'analyst' },
    { name: 'NFD-IES-03', auth: 'authorised', cr: 'iosxe', status: 'accepted', summary: 'IOS-XE upgraded to 17.9.5', owner: 'analyst' },
    { name: 'NFD-FW-02', auth: 'unknown', status: 'unreviewed', summary: 'Temporary any-any rule "TEMP-ANY" added', owner: 'analyst2' },
    { name: 'DST-PLC-01', auth: 'unauthorised', status: 'investigating', summary: 'Protection level changed while cellular router session active', owner: 'engineer2' },
    { name: 'FL-HMI-03', auth: 'unauthorised', status: 'unreviewed', summary: 'Shared admin account and VNC remote view enabled', owner: 'engineer2' },
    { name: 'FL-HMI-01', auth: 'authorised', cr: 'hmipw', status: 'accepted', summary: 'Shared operator password rotated', owner: 'engineer2' },
    { name: 'FL-HMI-02', auth: 'authorised', cr: 'hmipw', status: 'accepted', summary: 'Shared operator password rotated', owner: 'engineer2' },
    { name: 'DST-HMI-01', auth: 'authorised', cr: 'hmipw', status: 'accepted', summary: 'Shared operator password rotated', owner: 'engineer2' },
    { name: 'PK2-PLC-01', auth: 'authorised', cr: 'cl5380', status: 'accepted', summary: 'Firmware updated to 34.014', owner: 'engineer' },
    { name: 'ASH-EWS-03', auth: 'unauthorised', status: 'investigating', summary: 'Proxy settings removed and AppLocker switched to audit mode', owner: 'engineer2' },
    { name: 'NFD-SISFW-01', auth: 'unknown', status: 'investigating', summary: 'Temporary vendor any-any policy added to SIS boundary firewall', owner: 'approver2' },
    { name: 'HAL-PLC-02', auth: 'unknown', status: 'unreviewed', summary: 'Web server enabled; program checksum changed', owner: 'admin' },
    { name: 'NFD-OPC-01', auth: 'authorised', status: 'accepted', summary: 'Spooler service disabled per hardening task', owner: 'vuln' },
    { name: 'ASH-TLM-01', auth: 'unknown', status: 'unreviewed', summary: 'NLA disabled on RDP listener', owner: 'engineer2' },
    { name: 'PK2-HMI-02', auth: 'unauthorised', status: 'reverted', summary: 'USB storage policy disabled; reverted by GPO', owner: 'engineer' },
    { name: 'RX-PLC-03', auth: 'authorised', status: 'accepted', summary: 'Solvent recovery reflux ratio logic updated (MOC-2026-118)', owner: 'engineer' },
    { name: 'BH-PLC-01', auth: 'authorised', status: 'accepted', summary: 'Alarm thresholds tuned after combustion tuning', owner: 'engineer' },
    { name: 'ASH-SCADA-01', auth: 'authorised', status: 'accepted', summary: 'Spooler disabled; AppLocker rule set v12 applied', owner: 'engineer2' },
    { name: 'HAL-PLC-03', auth: 'unknown', status: 'unreviewed', summary: 'Routine added: Diagnostics', owner: 'admin' },
    { name: 'NFD-DC-01', auth: 'authorised', status: 'accepted', summary: 'Audit policy updated to OT baseline 1.7', owner: 'vuln' },
  ];
  const changeIds: Record<string, string> = {};
  for (const c of CH) {
    const item = itemRecs.find((x) => x.a.name === c.name);
    if (!item) continue;
    const toV = item.nv;
    const detected = addHours(item.vts[toV - 1], r.int(1, 6));
    changeIds[c.name] = await ins(ctx.db, 'config_changes', {
      org_id: ctx.orgId, ref: await ctx.ref('CHG'), config_item_id: item.id, asset_id: item.a.id, from_version: toV - 1, to_version: toV, summary: c.summary ?? 'Configuration changed',
      detected_at: detected < ctx.now.toISOString() ? detected : ctx.daysAgo(0), authorised: c.auth, change_request_id: c.cr ? crs[c.cr]?.id ?? null : null, owner_id: ctx.users[c.owner], status: c.status,
      created_at: detected < ctx.now.toISOString() ? detected : ctx.daysAgo(0),
    });
  }
  ctx.bag.configChanges = changeIds;
}
