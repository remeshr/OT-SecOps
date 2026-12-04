import type { DemoCtx } from '../demo.js';
import { provisionOrganisation } from '../bootstrap.js';
import { J, addHours, day, ins, insMany } from './00_helpers.js';

/**
 * Second, small demonstration tenant used to prove tenant isolation. Nothing here references
 * Meridian records: it has its own sites, zones, categories, assets, findings and alerts.
 */
export async function seed(ctx: DemoCtx) {
  const { r, db } = ctx;
  const { orgId, roleIds } = await provisionOrganisation({ name: 'Harbor Energy Storage (Demo)', slug: 'harbor-demo', timezone: 'America/New_York', isDemo: true }, db);
  const counters = new Map<string, number>();
  const ref = (p: string) => { const n = (counters.get(p) ?? 0) + 1; counters.set(p, n); return `${p}-${String(n).padStart(5, '0')}`; };
  const cats: Record<string, string> = {};
  for (const c of await db.query<any>(`SELECT id, key FROM asset_categories WHERE org_id = $1`, [orgId])) cats[c.key] = c.id;

  // memberships (after Meridian's, so Meridian stays the default organisation at login)
  await db.query(`INSERT INTO memberships (org_id, user_id, role_id, created_at, last_reviewed_at) VALUES ($1,$2,$3, now() + interval '1 second', $4)`, [orgId, ctx.users.admin, roleIds.org_admin, ctx.daysAgo(30)]);
  await db.query(`INSERT INTO memberships (org_id, user_id, role_id, created_at, last_reviewed_at) VALUES ($1,$2,$3, now() + interval '1 second', $4)`, [orgId, ctx.users.analyst, roleIds.analyst, ctx.daysAgo(30)]);
  await db.query(`UPDATE organizations SET contacts = $2 WHERE id = $1`, [orgId, J([{ name: 'Harbor control room', phone: '+1 555 0100' }])]);

  const siteId = await ins(db, 'sites', { org_id: orgId, kind: 'site', code: 'HBR', name: 'Harbor BESS', location: 'Harbor Point, United States', country: 'US', latitude: 41.3, longitude: -72.9,
    timezone: 'America/New_York', owner_id: ctx.users.admin, contacts: J([{ name: 'Harbor control room', role: 'Operator', phone: '+1 555 0100' }]), description: 'Synthetic 100 MW / 400 MWh battery energy storage site (second demo tenant).' });
  const zones: Record<string, string> = {};
  for (const [lvl, name, sl] of [['L1', 'Battery & PCS control', 3], ['L2', 'Site supervisory', 3], ['L3.5 DMZ', 'Utility interconnect DMZ', 3]] as const) {
    zones[lvl] = await ins(db, 'zones', { org_id: orgId, site_id: siteId, name: `HBR ${name}`, purdue_level: lvl, security_level_target: sl, description: `${name} zone (Harbor demo).`, owner_id: ctx.users.admin });
  }
  const SPECS: [string, string, string, string, string, string, string, string, string[], string][] = [
    // name, category, vendor, model, firmware, zone, criticality, role, protocols, patch
    ['HBR-RTAC-01', 'rtu', 'Schweitzer Engineering Laboratories', 'SEL-3530 RTAC', 'R151-V3', 'L1', 'critical', 'Plant controller — dispatch & curtailment', ['DNP3', 'Modbus/TCP', 'IEC 61850'], 'current'],
    ['HBR-RTAC-02', 'rtu', 'Schweitzer Engineering Laboratories', 'SEL-3530 RTAC', 'R148-V1', 'L1', 'critical', 'Plant controller (redundant)', ['DNP3', 'Modbus/TCP', 'IEC 61850'], 'behind'],
    ['HBR-PCS-01', 'plc', 'SMA', 'Sunny Central Storage 2900', '3.20.12', 'L1', 'high', 'Power conversion system block 1', ['Modbus/TCP'], 'current'],
    ['HBR-PCS-02', 'plc', 'SMA', 'Sunny Central Storage 2900', '3.20.12', 'L1', 'high', 'Power conversion system block 2', ['Modbus/TCP'], 'current'],
    ['HBR-PCS-03', 'plc', 'SMA', 'Sunny Central Storage 2900', '3.18.4', 'L1', 'high', 'Power conversion system block 3', ['Modbus/TCP'], 'critical_missing'],
    ['HBR-PLC-01', 'plc', 'Schneider Electric', 'Modicon M580 BMEP582040', 'SV 4.10', 'L1', 'high', 'Auxiliary systems & HVAC control', ['Modbus/TCP'], 'behind'],
    ['HBR-PLC-02', 'plc', 'Schneider Electric', 'Modicon M580 BMEP582040', 'SV 4.20', 'L1', 'medium', 'Fire suppression interface', ['Modbus/TCP'], 'current'],
    ['HBR-REL-01', 'rtu', 'Schweitzer Engineering Laboratories', 'SEL-751 feeder protection relay', 'R311', 'L1', 'critical', 'Point-of-interconnection protection', ['IEC 61850', 'DNP3'], 'current'],
    ['HBR-HMI-01', 'hmi', 'Inductive Automation', 'Ignition Edge Panel', 'Ignition 8.1.30', 'L2', 'high', 'Site operator HMI', ['OPC UA', 'HTTPS'], 'behind'],
    ['HBR-SCADA-01', 'scada_server', 'Inductive Automation', 'Ignition Gateway 8.1', 'Ignition 8.1.30', 'L2', 'critical', 'Site SCADA gateway', ['DNP3', 'OPC UA', 'HTTPS'], 'behind'],
    ['HBR-HIST-01', 'historian', 'Inductive Automation', 'Ignition Tag Historian (PostgreSQL)', 'PostgreSQL 15', 'L2', 'medium', 'Performance & settlement data', ['HTTPS'], 'current'],
    ['HBR-EWS-01', 'ews', 'Dell Technologies', 'Precision 3581', 'AcSELerator QuickSet 7.2', 'L2', 'high', 'Engineering workstation', ['RDP', 'SMB'], 'current'],
    ['HBR-IES-01', 'network', 'Cisco', 'Catalyst IE-3400-8T2S', 'IOS-XE 17.6.5', 'L1', 'high', 'BESS control network switch', ['SNMP', 'SSH'], 'behind'],
    ['HBR-IES-02', 'network', 'Cisco', 'Catalyst IE-3400-8T2S', 'IOS-XE 17.6.5', 'L2', 'high', 'Supervisory switch', ['SNMP', 'SSH'], 'behind'],
    ['HBR-FW-01', 'network', 'Fortinet', 'FortiGate Rugged 60F', 'FortiOS 7.2.8', 'L3.5 DMZ', 'critical', 'Utility interconnect firewall', ['HTTPS', 'SSH'], 'behind'],
  ];
  const a: Record<string, string> = {};
  let i = 0;
  for (const [name, cat, vendor, model, fw, zone, crit, role, proto, patch] of SPECS) {
    i++;
    const serial = `HBR${r.int(10000, 99999)}${i}`;
    const mac = `00:30:a7:${(0x10 + i).toString(16)}:${r.int(16, 250).toString(16).padStart(2, '0')}:${i.toString(16).padStart(2, '0')}`;
    const first = ctx.daysAgo(r.int(100, 400));
    a[name] = await ins(db, 'assets', { org_id: orgId, ref: ref('AST'), fingerprint: `sn:${vendor.toLowerCase()}|${model.toLowerCase()}|${serial.toLowerCase()}`, name, hostname: name.toLowerCase(),
      ip_addresses: [`172.16.${zone === 'L1' ? 10 : zone === 'L2' ? 20 : 50}.${10 + i}`], mac_addresses: [mac], serial_number: serial, category_id: cats[cat], vendor, model, firmware: fw,
      os: ['scada_server', 'historian'].includes(cat) ? 'Ubuntu Server 22.04 LTS' : cat === 'ews' ? 'Windows 10 Enterprise LTSC 2021' : null, site_id: siteId, zone_id: zones[zone], purdue_level: zone,
      owner_id: ctx.users.admin, backup_owner_id: ctx.users.analyst, operational_role: role, criticality: crit, safety_relevant: name === 'HBR-PLC-02' || name === 'HBR-REL-01', protocols: proto,
      first_seen: first, last_seen: ctx.daysAgo(0, 2), discovery_source: 'Import — Harbor commissioning register', id_confidence: r.int(85, 99), management_status: 'managed', lifecycle_status: 'active',
      support_status: 'supported', patch_status: patch, backup_status: r.pick(['current', 'current', 'stale']), monitoring_coverage: r.pick(['full', 'partial']), tags: ['bess'], description: `${role} (Harbor demo tenant).`,
      created_at: first, updated_at: ctx.daysAgo(r.int(0, 10)) });
  }

  // vulnerabilities (Harbor-only records)
  const V: [string, string, string, number, string, string[], string, string][] = [
    ['SYN-2026-0301', 'Unauthenticated DNP3 control on plant controller', 'high', 8.1, 'triaged', ['HBR-RTAC-01', 'HBR-RTAC-02'], 'Schweitzer Engineering Laboratories', 'SEL-3530 RTAC'],
    ['SYN-2026-0302', 'Inverter web interface default credentials', 'critical', 9.1, 'open', ['HBR-PCS-03'], 'SMA', 'Sunny Central Storage'],
    ['SYN-2026-0121', 'Heap overflow in FortiOS SSL-VPN daemon', 'critical', 9.8, 'in_remediation', ['HBR-FW-01'], 'Fortinet', 'FortiGate Rugged 60F'],
    ['SYN-2026-0120', 'Privilege escalation in IOS XE web UI on industrial switches', 'critical', 10.0, 'open', ['HBR-IES-01', 'HBR-IES-02'], 'Cisco', 'Catalyst IE-3400'],
    ['SYN-2026-0113', 'Authentication bypass via UMAS function code on Modicon M580', 'critical', 9.8, 'mitigated', ['HBR-PLC-01'], 'Schneider Electric', 'Modicon M580'],
    ['SYN-2026-0303', 'Code execution via crafted project import in Ignition gateway', 'high', 8.8, 'remediated', ['HBR-SCADA-01'], 'Inductive Automation', 'Ignition 8.1'],
  ];
  for (const [cve, title, sev, cvss, status, an, vendor, product] of V) {
    const fd = ctx.daysAgo(r.int(10, 120));
    const vid = await ins(db, 'vulnerabilities', { org_id: orgId, ref: ref('VUL'), cve, title, description: `${title} (synthetic finding, Harbor demo tenant).`, severity: sev, cvss_score: cvss,
      scoring_source: 'CVSS v3.1 (synthetic)', vendor, product, discovery_source: 'Vendor advisory match', confidence: 'confirmed', exploit_status: sev === 'critical' ? 'poc_available' : 'none_known',
      network_exposure: an[0] === 'HBR-FW-01' ? 'internet' : 'ot_only', priority_score: sev === 'critical' ? 82 : 64, priority: sev === 'critical' ? 'p1' : 'p2',
      priority_factors: J({ severity: sev, criticality: 'critical', exposure: 'ot_only', exploit: 'poc_available', confidence: 'confirmed', compensatingControls: status === 'mitigated', explanation: 'Synthetic priority for the Harbor demo tenant.' }),
      patch_available: status !== 'open', site_id: siteId, owner_id: ctx.users.analyst, due_date: day(addHours(fd, 24 * (sev === 'critical' ? 30 : 60))), status,
      first_detected: fd, last_verified: ctx.daysAgo(r.int(0, 5)), retest_status: status === 'remediated' ? 'passed' : 'not_required',
      retest_evidence: status === 'remediated' ? 'Gateway reports 8.1.35 after upgrade.' : null, created_at: fd });
    await insMany(db, 'vulnerability_assets', an.map((n) => ({ org_id: orgId, vulnerability_id: vid, asset_id: a[n], status: status === 'remediated' ? 'remediated' : status === 'mitigated' ? 'mitigated' : 'affected',
      evidence: 'Version matched against synthetic advisory.', detected_version: SPECS.find((s) => s[0] === n)![4], first_detected: fd })), false);
  }

  // alerts
  const AL: [string, string, string, string, string, string[], number][] = [
    ['DNP3 control from non-master station to HBR-RTAC-01', 'protocol_anomaly', 'critical', 'investigating', 'high', ['HBR-RTAC-01'], 30],
    ['New device on BESS control network', 'asset_change', 'medium', 'new', 'medium', ['HBR-IES-01'], 8],
    ['Inverter HBR-PCS-03 web login with default account', 'suspicious_activity', 'high', 'acknowledged', 'high', ['HBR-PCS-03'], 52],
    ['Firmware change detected on HBR-RTAC-02', 'asset_change', 'medium', 'closed', 'high', ['HBR-RTAC-02'], 200],
    ['Outbound connection from HMI to external address', 'policy_violation', 'high', 'new', 'medium', ['HBR-HMI-01'], 4],
  ];
  for (const [title, cat, sev, status, conf, an, h] of AL) {
    const first = new Date(ctx.now.getTime() - h * 3600_000).toISOString();
    const aid = await ins(db, 'alerts', { org_id: orgId, ref: ref('ALR'), title, description: `${title}. Synthetic alert (Harbor demo tenant).`, category: cat, severity: sev, confidence: conf,
      source: 'Harbor import (demo)', site_id: siteId, first_seen: first, last_seen: addHours(first, Math.min(h - 0.5, 2)), owner_id: status === 'new' ? null : ctx.users.analyst, status,
      outcome: status === 'closed' ? 'benign' : null, outcome_notes: status === 'closed' ? 'Planned firmware update by commissioning contractor.' : null,
      evidence: J([{ at: first, kind: 'flow', detail: `${an.join(', ')} — synthetic evidence` }]), recommended_steps: ['Confirm with Harbor control room'], created_at: first, updated_at: first });
    await insMany(db, 'alert_assets', an.map((n) => ({ org_id: orgId, alert_id: aid, asset_id: a[n] })), false);
  }
  await db.query(`INSERT INTO audit_events (org_id, actor_id, actor_label, action, source, target_type, target_label, at) VALUES ($1, NULL, 'System', 'org.provision', 'system', 'organization', 'Harbor Energy Storage (Demo)', $2)`,
    [orgId, ctx.daysAgo(30)]);

  // keep Harbor's ref counters consistent with its seeded refs
  for (const t of await db.query<any>(`SELECT table_name FROM information_schema.columns WHERE column_name = 'ref' AND table_schema = 'public' AND table_name NOT LIKE 'v\\_%'`)) {
    await db.query(`INSERT INTO ref_counters (org_id, prefix, n)
      SELECT org_id, split_part(ref, '-', 1), max(nullif(regexp_replace(split_part(ref, '-', 2), '\\D', '', 'g'), '')::int) FROM ${t.table_name}
      WHERE org_id = $1 AND ref ~ '^[A-Z]+-[0-9]+$' GROUP BY org_id, split_part(ref, '-', 1)
      ON CONFLICT (org_id, prefix) DO UPDATE SET n = greatest(ref_counters.n, EXCLUDED.n)`, [orgId]);
  }
  ctx.bag.secondOrgId = orgId;
}
