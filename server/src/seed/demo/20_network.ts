import type { DemoCtx } from '../demo.js';
import { addHours, day, ins, insMany, type DemoAsset } from './00_helpers.js';

interface P { protocol: string; port: number | null; transport: string }
const p = (protocol: string, port: number | null, transport = 'tcp'): P => ({ protocol, port, transport });

/** Control protocol a peer would use to talk to this controller. */
function controlProto(a: DemoAsset): P {
  const v = a.vendor ?? '';
  if (a.categoryKey === 'rtu') return /ABB/.test(v) ? p('IEC 60870-5-104', 2404) : p('DNP3', 20000);
  if (/Triconex/.test(a.model ?? '')) return p('TriStation', 1502, 'udp');
  if (/Yokogawa/.test(v)) return p('Vnet/IP', 5313, 'udp');
  if (/Siemens/.test(v)) return a.categoryKey === 'sis' || /1500/.test(a.model ?? '') ? p('S7comm-plus', 102) : p('S7comm', 102);
  if (/Rockwell/.test(v)) return p('EtherNet/IP', 44818);
  if (/Emerson/.test(v)) return p('DeltaV ACN', 18507, 'udp');
  if (/ABB/.test(v)) return p('MMS', 102);
  return p('Modbus/TCP', 502);
}

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const assets: DemoAsset[] = ctx.bag.assets;
  const byId = new Map(assets.map((a) => [a.id, a]));
  const byName: Record<string, DemoAsset> = ctx.bag.assetByName;
  const owner = (site: string) => ctx.users[site === 'ASH' ? 'engineer2' : site === 'PKS' ? 'admin' : 'engineer'];

  // ---- conduits -----------------------------------------------------------------------------
  const conduitRows: { from: string; to: string; name: string; protos: string[]; ports: number[]; dir: string; ep: string; status: string; desc: string }[] = [];
  for (const s of ['NFD', 'ASH', 'PKS']) {
    conduitRows.push(
      { from: `${s}:L3.5 DMZ`, to: `${s}:L3`, name: `${s} DMZ ↔ site operations`, protos: ['HTTPS', 'PI-API', 'RDP'], ports: [443, 5450, 3389], dir: 'bidirectional', ep: `${s}-FW-01`, status: 'approved', desc: 'Historian replication, patch staging and brokered remote access.' },
      { from: `${s}:L3.5 DMZ`, to: `${s}:L2`, name: `${s} jump host → supervisory`, protos: ['RDP'], ports: [3389], dir: 'outbound', ep: `${s}-FW-01`, status: 'approved', desc: 'Brokered remote desktop from the DMZ jump host only.' },
      { from: `${s}:L3`, to: `${s}:L2`, name: `${s} site operations → supervisory`, protos: ['OPC UA', 'LDAP', 'DNS', 'SMB', 'PI-API'], ports: [4840, 389, 53, 445, 5450], dir: 'bidirectional', ep: s === 'NFD' ? 'NFD-FW-02' : `${s}-IES-03`, status: 'approved', desc: 'Data collection, authentication and backups.' },
      { from: `${s}:L2`, to: `${s}:L1`, name: `${s} supervisory → basic control`, protos: ['S7comm', 'S7comm-plus', 'EtherNet/IP', 'Modbus/TCP', 'DNP3', 'MMS'], ports: [102, 44818, 502, 20000], dir: 'bidirectional', ep: s === 'NFD' ? 'NFD-FW-02' : `${s}-IES-02`, status: 'approved', desc: 'Operator and engineering access to controllers.' },
      { from: `${s}:L1`, to: `${s}:L0`, name: `${s} controllers → field I/O`, protos: ['PROFINET', 'Modbus/TCP', 'EtherNet/IP'], ports: [502, 44818], dir: 'bidirectional', ep: 'Cell/area switches (VLAN)', status: 'approved', desc: 'Controller to remote I/O and smart instruments.' },
    );
  }
  conduitRows.push(
    { from: 'NFD:L2', to: 'NFD:SIS', name: 'NFD engineering → safety systems', protos: ['TriStation', 'S7comm-plus', 'Vnet/IP'], ports: [1502, 102, 5313], dir: 'outbound', ep: 'NFD-SISFW-01', status: 'under_review', desc: 'SIS engineering only under a process-safety permit. Rule set under review after audit finding.' },
    { from: 'ASH:L3', to: 'ASH:L1', name: 'ASH telemetry front-end → RTUs', protos: ['DNP3'], ports: [20000], dir: 'outbound', ep: 'ASH-IES-04', status: 'draft', desc: 'Legacy direct polling path, to be retired with the telemetry front-end.' },
  );
  const conduits: { id: string; from: string; to: string }[] = [];
  for (const c of conduitRows) {
    const id = await ins(ctx.db, 'conduits', {
      org_id: ctx.orgId, ref: await ctx.ref('CND'), name: c.name, from_zone_id: ctx.zones[c.from].id, to_zone_id: ctx.zones[c.to].id,
      allowed_protocols: c.protos, allowed_ports: c.ports, direction: c.dir, owner_id: owner(c.from.slice(0, 3)), enforcement_point: c.ep,
      description: c.desc, status: c.status, created_at: ctx.daysAgo(r.int(200, 600)),
    });
    conduits.push({ id, from: c.from, to: c.to });
  }
  const conduitFor = (a: DemoAsset, b: DemoAsset) => {
    if (a.zoneKey === b.zoneKey) return null;
    return conduits.find((c) => (c.from === a.zoneKey && c.to === b.zoneKey) || (c.from === b.zoneKey && c.to === a.zoneKey))?.id ?? null;
  };

  // ---- flows from relationships + infrastructure ----------------------------------------------
  interface F { src: DemoAsset | null; dst: DemoAsset | null; srcIp?: string; dstIp?: string; pr: P; unusual?: string; approval?: string; key?: string; firstDays?: number }
  const flows: F[] = [];
  const seen = new Map<string, F>();
  const add = (f: F) => {
    if (!f.src && !f.dst) throw new Error(`Flow without endpoints (${f.key})`);
    const k = `${f.src?.id ?? f.srcIp}|${f.dst?.id ?? f.dstIp}|${f.pr.protocol}|${f.pr.port}`;
    const prev = seen.get(k);
    if (prev) { if (f.unusual) Object.assign(prev, { unusual: f.unusual, approval: f.approval, key: f.key, firstDays: f.firstDays }); return; }
    seen.set(k, f); flows.push(f);
  };
  for (const rel of ctx.bag.relationships as { src: string; dst: string; kind: string }[]) {
    const s = byId.get(rel.src)!; const d = byId.get(rel.dst)!;
    if (rel.kind === 'supervises' || rel.kind === 'controls') add({ src: s, dst: d, pr: /RIO/.test(d.name) ? p('PROFINET', null, 'l2') : controlProto(d) });
    else if (rel.kind === 'engineering_access') add({ src: s, dst: d, pr: /JMP/.test(s.name) ? p('RDP', 3389) : controlProto(d) });
    else if (rel.kind === 'backs_up') add({ src: s, dst: d, pr: p('SMB', 445) });
    else if (rel.kind === 'depends_on') {
      if (d.categoryKey === 'historian') add({ src: d, dst: s, pr: p('PI-API', 5450) });
      else if (d.categoryKey === 'scada_server') add({ src: s, dst: d, pr: p('OPC UA', 4840) });
      else if (r.chance(0.4)) add({ src: s, dst: d, pr: p('LDAP', 389) });
    }
  }
  const managed = assets.filter((a) => a.management === 'managed' && a.lifecycle !== 'retired');
  for (const site of ['NFD', 'ASH', 'PKS']) {
    const dc = byName[`${site}-DC-01`];
    const log = byName['NFD-LOG-01'] ?? dc;
    for (const w of managed.filter((a) => a.siteCode === site && /Windows/.test(a.os ?? '') && a !== dc && r.chance(0.5))) add({ src: w, dst: dc, pr: p('DNS', 53, 'udp') });
    for (const n of managed.filter((a) => a.siteCode === site && a.categoryKey === 'network')) add({ src: n, dst: site === 'NFD' ? log : dc, pr: p('Syslog', 514, 'udp') });
    for (const n of managed.filter((a) => a.siteCode === site && a.categoryKey === 'network' && r.chance(0.2))) add({ src: n, dst: dc, pr: p('NTP', 123, 'udp') });
    const fw = byName[`${site}-FW-01`];
    const jmp = byName[`${site}-JMP-01`];
    if (fw && jmp) add({ src: fw, dst: jmp, pr: p('HTTPS', 443) });
    const hist = managed.find((a) => a.siteCode === site && a.categoryKey === 'historian');
    const wsus = byName['NFD-WSUS-01'];
    if (site === 'NFD' && wsus) for (const w of managed.filter((a) => a.siteCode === 'NFD' && /Windows/.test(a.os ?? '') && a !== wsus).slice(0, 6)) add({ src: w, dst: wsus, pr: p('HTTPS', 8531) });
    if (hist) for (const h of managed.filter((a) => a.siteCode === site && a.categoryKey === 'hmi').slice(0, 3)) add({ src: hist, dst: h, pr: p('OPC UA', 4840) });
  }

  // ---- deliberately unusual flows -------------------------------------------------------------
  const U = (src: string | null, dst: string | null, pr: P, reason: string, approval: string, key: string, firstDays: number, srcIp?: string, dstIp?: string) => {
    const s = src ? byName[src] ?? assets.find((a) => a.name.startsWith(src)) ?? null : null;
    const d = dst ? byName[dst] ?? assets.find((a) => a.name.startsWith(dst)) ?? null : null;
    add({ src: s, dst: d, pr, unusual: reason, approval, key, firstDays, srcIp, dstIp });
  };
  const unk = (site: string, area?: string) => assets.find((a) => a.management === 'unidentified' && a.siteCode === site && (!area || a.areaCode === area))!;
  U('NFD-EWS-04', 'RX-PLC-01', p('S7comm', 102), 'S7comm program-download function from the legacy EWS on Sunday 02:14 — outside every approved maintenance window.', 'escalated', 'ews_offhours', 3);
  U('NFD-HIST-01', 'RX-HMI-01', p('RDP', 3389), 'Direct RDP from L3 historian to an L2 operator station, bypassing the DMZ jump host.', 'unapproved', 'l3_rdp', 6);
  U(unk('NFD', 'NFD-UTL-BH').name, 'BH-PLC-01', p('Modbus/TCP', 502), 'Unidentified host issuing Modbus write (FC16) requests to the boiler combustion controller.', 'escalated', 'unknown_modbus', 2);
  U('ASH-EWS-03', null, p('HTTPS', 443), 'Legacy Windows 7 EWS connecting to an external address (203.0.113.45) without the proxy.', 'escalated', 'ews_external', 4, undefined, '203.0.113.45');
  U('HAL-HMI-01', 'HAL-HMI-04', p('SMB', 445), 'HMI-to-HMI SMB session not part of any documented function (possible lateral movement).', 'unreviewed', 'hmi_smb', 5);
  U(unk('ASH', 'ASH-INT-FL').name, 'DST-RTU-01', p('DNP3', 20000), 'DNP3 operate (direct-operate) commands from a host that is not the SCADA master.', 'escalated', 'dnp3_rogue', 1);
  U('NFD-EWS-02', 'RX-SIS-01', p('TriStation', 1502, 'udp'), 'TriStation engineering traffic to the reactor SIS with no process-safety permit recorded.', 'escalated', 'sis_eng', 8);
  U('NFD-EWS-01', 'UTL-SER-02', p('Telnet', 23), 'Cleartext Telnet management of a serial device server.', 'unapproved', 'telnet', 20);
  U('NFD-EWS-03', 'BH-PLC-04', p('FTP', 21), 'FTP transfer to the legacy M340 controller (possible firmware or application upload).', 'unreviewed', 'ftp_plc', 9);
  U('RX-VLAP-01', 'NFD-FW-02', p('SSH', 22), 'SSH to the internal segmentation firewall from an unregistered vendor laptop.', 'escalated', 'vendor_ssh', 2);
  U('NFD-HIST-01', 'BH-PLC-02', p('Modbus/TCP', 502), 'Historian issuing Modbus write function codes — its role is read-only.', 'unreviewed', 'hist_write', 11);
  U('ASH-SCADA-01', null, p('DNS', 53, 'udp'), 'SCADA server resolving names via an external resolver (198.51.100.53) instead of the OT domain controller.', 'unapproved', 'ext_dns', 13, undefined, '198.51.100.53');
  U('PKS-DC-01', 'HAL-PLC-01', p('EtherNet/IP', 44818), 'L3 domain controller communicating directly with an L1 controller over CIP.', 'unreviewed', 'dc_cip', 7);
  U('ASH-SCADA-01', 'NFD-HIST-01', p('OPC UA', 4840), 'Cross-site OPC UA session over the WAN that is not covered by any conduit.', 'unreviewed', 'cross_site', 12);
  U('ASH-TLM-01', 'ASH-EWS-01', p('SMB', 445), 'SMBv1 dialect negotiated by the legacy telemetry server towards an engineering workstation.', 'unapproved', 'smb1', 18);
  U('DST-4G-01', 'DST-PLC-01', p('S7comm', 102), 'Unapproved cellular router bridging a remote S7 session to a distribution pump controller.', 'escalated', 'cellular', 3);
  U('PK2-UNK-01', 'PK2-PLC-01', p('EtherNet/IP', 44818), 'Unregistered Raspberry Pi polling the filler controller.', 'unreviewed', 'rpi_poll', 10);

  // ---- insert flows --------------------------------------------------------------------------
  const collector = (a: DemoAsset | null) => (a?.siteCode === 'PKS' ? 'PKS-COL-01' : a?.siteCode === 'ASH' ? (a.areaCode === 'ASH-DST' ? 'ASH-COL-02' : 'ASH-COL-01') : 'NFD-COL-01');
  const flowRecs: any[] = [];
  const rows: Record<string, unknown>[] = [];
  for (const f of flows) {
    const site = (f.src ?? f.dst)!.siteCode;
    const unusual = !!f.unusual;
    const documented = !unusual && r.chance(0.06);
    let approval = f.approval ?? (r.chance(0.82) ? 'approved' : r.chance(0.75) ? 'unreviewed' : 'unapproved');
    const firstSeen = unusual ? ctx.daysAgo(f.firstDays ?? 5, 8) : approval === 'unreviewed' ? ctx.daysAgo(r.int(2, 40), 12) : ctx.daysAgo(r.int(60, 500), 12);
    const offline = site === 'PKS';
    const lastSeen = documented ? ctx.daysAgo(r.int(20, 90)) : offline ? ctx.daysAgo(3, 6) : unusual ? ctx.daysAgo(r.int(0, 1), 10) : ctx.daysAgo(0, 2);
    const daily = unusual ? r.int(20_000, 900_000) : f.pr.protocol === 'SMB' ? r.int(5e8, 4e9) : f.pr.protocol === 'PI-API' || f.pr.protocol === 'OPC UA' ? r.int(5e7, 6e8)
      : f.pr.protocol === 'PROFINET' ? r.int(2e8, 9e8) : r.int(2e5, 4e7);
    const ageDays = Math.max(1, Math.round((ctx.now.getTime() - new Date(firstSeen).getTime()) / 86400_000));
    const srcIp = f.src?.ip ?? f.srcIp!; const dstIp = f.dst?.ip ?? f.dstIp!;
    const conduitId = f.src && f.dst ? conduitFor(f.src, f.dst) : null;
    const ref = await ctx.ref('FLW');
    rows.push({
      org_id: ctx.orgId, ref, src_asset_id: f.src?.id ?? null, dst_asset_id: f.dst?.id ?? null, src_ip: srcIp, dst_ip: dstIp,
      protocol: f.pr.protocol, port: f.pr.port, transport: f.pr.transport, direction: ['SMB', 'OPC UA', 'PROFINET', 'S7comm', 'S7comm-plus', 'EtherNet/IP', 'RDP'].includes(f.pr.protocol) ? 'bidirectional' : 'unidirectional',
      site_id: ctx.sites[site].id, conduit_id: f.dst && f.src && (f.src.siteCode !== f.dst.siteCode) ? null : conduitId,
      first_seen: firstSeen < lastSeen ? firstSeen : addHours(lastSeen, -48), last_seen: lastSeen,
      bytes_total: daily * ageDays, packets_total: Math.round((daily * ageDays) / r.int(180, 900)), sessions_24h: documented || offline ? 0 : unusual ? r.int(1, 6) : r.int(4, 2400),
      approval_status: approval, in_baseline: !unusual && approval === 'approved', unusual, unusual_reason: f.unusual ?? null,
      origin: documented ? 'documented' : 'observed', created_at: firstSeen, updated_at: lastSeen,
    });
    flowRecs.push({ ref, src: f.src, dst: f.dst, protocol: f.pr.protocol, port: f.pr.port, unusual, key: f.key ?? null, siteCode: site, approval, daily, firstSeen, offline, documented, collector: collector(f.src) });
  }
  const ids = await insMany(ctx.db, 'network_flows', rows);
  ids.forEach((id, i) => (flowRecs[i].id = id));
  ctx.bag.flows = flowRecs.map((f) => ({ id: f.id, ref: f.ref, srcId: f.src?.id ?? null, dstId: f.dst?.id ?? null, protocol: f.protocol, port: f.port, unusual: f.unusual, key: f.key, siteCode: f.siteCode }));
  ctx.bag.unusualFlows = Object.fromEntries(flowRecs.filter((f) => f.key).map((f) => [f.key, { id: f.id, ref: f.ref, srcId: f.src?.id ?? null, dstId: f.dst?.id ?? null, siteCode: f.siteCode, firstSeen: f.firstSeen }]));

  // ---- flow stats (14 days) -------------------------------------------------------------------
  const stats: Record<string, unknown>[] = [];
  const spiky = new Set(r.sample(flowRecs.filter((f) => !f.unusual && !f.documented).map((f) => f.id), 12));
  for (const f of flowRecs) {
    if (f.documented) continue;
    for (let d = 13; d >= 0; d--) {
      const dt = ctx.daysAgo(d);
      if (dt.slice(0, 10) < f.firstSeen.slice(0, 10)) continue;
      if (f.offline && d < 3) continue;
      let bytes = Math.round(f.daily * (0.8 + r.next() * 0.4));
      if (spiky.has(f.id) && (d === 1 || d === 4 && r.chance(0.5))) bytes *= r.int(5, 12);
      if (f.unusual && d <= 1) bytes *= r.int(2, 6);
      stats.push({ org_id: ctx.orgId, flow_id: f.id, day: day(dt), bytes, sessions: f.unusual ? r.int(1, 5) : r.int(20, 2500), baseline_bytes: f.unusual ? null : f.daily });
    }
  }
  await insMany(ctx.db, 'flow_stats', stats, false);

  // ---- segmentation policies ------------------------------------------------------------------
  const pol: Record<string, string> = {};
  const P = async (key: string, name: string, from: string | null, to: string | null, protocol: string | null, port: number | null, action: string, rationale: string, status = 'active') => {
    pol[key] = await ins(ctx.db, 'segmentation_policies', { org_id: ctx.orgId, ref: await ctx.ref('SEG'), name, from_zone_id: from ? ctx.zones[from].id : null,
      to_zone_id: to ? ctx.zones[to].id : null, protocol, port, action, rationale, status, created_at: ctx.daysAgo(r.int(150, 500)) });
  };
  for (const s of ['NFD', 'ASH', 'PKS']) {
    await P(`${s}_l2l1`, `${s}: allow supervisory control L2 → L1`, `${s}:L2`, `${s}:L1`, 'Industrial (S7comm, EtherNet/IP, Modbus/TCP, DNP3)', null, 'allow', 'HMIs, SCADA and EWS may reach controllers using the vendor control protocol only.');
    await P(`${s}_l3l1`, `${s}: deny site operations L3 → L1`, `${s}:L3`, `${s}:L1`, null, null, 'deny', 'No direct path from site operations to basic control (Purdue model).');
    await P(`${s}_dmz`, `${s}: allow DMZ jump host RDP → L2`, `${s}:L3.5 DMZ`, `${s}:L2`, 'RDP', 3389, 'allow', 'Remote support only via the brokered jump host.');
    await P(`${s}_ext`, `${s}: deny supervisory L2 → external networks`, `${s}:L2`, null, null, null, 'deny', 'Supervisory hosts must not reach the internet or enterprise directly.');
  }
  await P('NFD_l3l2rdp', 'NFD: deny RDP from L3 to L2 except jump host', 'NFD:L3', 'NFD:L2', 'RDP', 3389, 'deny', 'Remote desktop to operator stations is brokered through the DMZ jump host only.');
  await P('NFD_sis', 'NFD: deny any → safety instrumented systems', null, 'NFD:SIS', null, null, 'deny', 'SIS reachable only from the designated SIS engineering workstation under permit.');
  await P('NFD_sis_eng', 'NFD: allow TriStation from SIS EWS under permit', 'NFD:L2', 'NFD:SIS', 'TriStation', 1502, 'allow', 'Time-bound rule enabled by process safety for approved SIS work.', 'draft');
  await P('ASH_cleartext', 'ASH: deny cleartext management (Telnet/FTP)', null, 'ASH:L1', 'Telnet', 23, 'deny', 'Management protocols must be encrypted.');
  await P('NFD_cleartext', 'NFD: deny cleartext management (Telnet/FTP)', null, 'NFD:L1', 'Telnet', 23, 'deny', 'Management protocols must be encrypted.');

  // ---- segmentation deviations -----------------------------------------------------------------
  const uf = ctx.bag.unusualFlows;
  const devs: [string, string | null, string, string, string, string, string?][] = [
    ['ews_offhours', 'NFD_l2l1', 'Engineering download outside maintenance window', 'high', 'in_progress', 'Confirm the change with the reactor engineer; require EWS logon via PAM with change reference.'],
    ['l3_rdp', 'NFD_l3l2rdp', 'Direct RDP from L3 to operator station', 'high', 'open', 'Remove the any-RDP rule on NFD-FW-02 and force access through NFD-JMP-01.'],
    ['unknown_modbus', 'NFD_l2l1', 'Unidentified host writing to boiler controller', 'critical', 'open', 'Locate and isolate the host; restrict Modbus writes to the DeltaV/HMI addresses at the cell firewall.'],
    ['ews_external', 'ASH_ext', 'Legacy EWS reaching an external address', 'critical', 'in_progress', 'Block egress for ASH L2 at ASH-FW-01; reimage or replace ASH-EWS-03.'],
    ['hmi_smb', null, 'HMI-to-HMI SMB traffic', 'medium', 'open', 'Disable file sharing on HMIs; add host firewall policy.'],
    ['dnp3_rogue', 'ASH_l2l1', 'DNP3 operate commands from non-master host', 'critical', 'in_progress', 'Enable DNP3 Secure Authentication or restrict master address at the RTU; trace host.'],
    ['sis_eng', 'NFD_sis', 'SIS engineering traffic without permit', 'critical', 'in_progress', 'Verify permit; enforce NFD-SISFW-01 time-bound rule and keyswitch procedure.'],
    ['telnet', 'NFD_cleartext', 'Telnet to serial device server', 'medium', 'exception', 'Replace NPort units with SSH-capable firmware.', 'Serial server firmware cannot disable Telnet; replacement is scheduled for the Q1 shutdown. Access restricted to NFD-EWS-01 by switch ACL.'],
    ['vendor_ssh', 'NFD_l3l2rdp', 'SSH to segmentation firewall from vendor laptop', 'high', 'open', 'Remove laptop; require vendor access through the secure remote access platform.'],
    ['ext_dns', 'ASH_ext', 'SCADA server using external DNS resolver', 'medium', 'resolved', 'DNS settings corrected to ASH-DC-01; egress UDP/53 blocked.'],
    ['dc_cip', 'PKS_l3l1', 'Domain controller talking CIP to L1 controller', 'high', 'open', 'Identify the process on PKS-DC-01; block L3→L1 at PKS-IES-03.'],
    ['cross_site', null, 'Cross-site OPC UA not covered by a conduit', 'low', 'exception', 'Document a WAN conduit or move the collection to the DMZ replica.', 'Temporary regulatory reporting feed while the ASH historian is migrated. Approved by the CISO until migration completes.'],
    ['smb1', 'ASH_l3l1', 'SMBv1 from legacy telemetry server', 'medium', 'resolved', 'SMBv1 disabled on ASH-EWS-01; telemetry server isolated pending retirement.'],
    ['cellular', 'ASH_l2l1', 'Unapproved cellular router bridging remote session', 'critical', 'open', 'Physically disconnect DST-4G-01; review integrator contract and remote access process.'],
  ];
  const devIds: string[] = [];
  for (const [key, policyKey, title, sev, status, action, excReason] of devs) {
    const f = uf[key];
    const detected = addHours(f.firstSeen, r.int(1, 10));
    devIds.push(await ins(ctx.db, 'segmentation_deviations', {
      org_id: ctx.orgId, ref: await ctx.ref('DEV'), flow_id: f.id, policy_id: policyKey ? pol[policyKey] : null, site_id: ctx.sites[f.siteCode].id,
      title, severity: sev, proposed_action: action, status, exception_expires: status === 'exception' ? day(ctx.daysAhead(r.int(30, 90))) : null,
      exception_reason: excReason ?? null, owner_id: ctx.users[f.siteCode === 'ASH' ? 'engineer2' : sev === 'critical' ? 'analyst' : 'analyst2'],
      detected_at: detected, created_at: detected,
    }));
  }
  ctx.bag.deviations = devIds;
}
