import type { DemoCtx } from '../demo.js';
import { addHours, day, ins, insMany, makeApproval, type DemoAsset } from './00_helpers.js';

type Acc = [string, string, string, string, string, string, string[], string | null, string, number | null, string, number, number, string | null, string];
// username, display, type, privilege, system, site, assets (names or prefix*), owner, mfa, lastUsedDays, status, lastRecertDaysAgo, nextRecertDays(+future/-past), outcome, source

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const A: Record<string, DemoAsset> = ctx.bag.assetByName;
  const assets: DemoAsset[] = ctx.bag.assets;
  const resolve = (names: string[]) => names.flatMap((n) => n.endsWith('*') ? assets.filter((a) => a.name.startsWith(n.slice(0, -1)) && a.management === 'managed').map((a) => a.id) : A[n] ? [A[n].id] : []);
  const AD = 'AD connector (demo)';
  const ACCS: Acc[] = [
    ['NFDOT\\s.okafor', 'Sam Okafor', 'domain', 'engineer', 'NFDOT (Active Directory)', 'NFD', ['NFD-EWS-01', 'NFD-EWS-02', 'NFD-EWS-03', 'RX-PLC*', 'BH-PLC*'], 'engineer', 'enforced', 0, 'active', 80, 100, 'retain', AD],
    ['NFDOT\\p.nair-adm', 'Priya Nair (admin)', 'domain', 'administrator', 'NFDOT (Active Directory)', 'NFD', ['NFD-DC-01', 'NFD-DC-02'], 'analyst', 'enforced', 1, 'active', 80, 100, 'retain', AD],
    ['NFDOT\\a.morgan-adm', 'Alex Morgan (admin)', 'domain', 'administrator', 'NFDOT (Active Directory)', 'NFD', ['NFD-DC-01', 'NFD-DC-02', 'NFD-WSUS-01', 'NFD-BKP-01'], 'admin', 'enforced', 3, 'active', 80, 100, 'retain', AD],
    ['NFDOT\\d.whitfield', 'Dana Whitfield', 'domain', 'viewer', 'NFDOT (Active Directory)', 'NFD', ['NFD-HIST-01'], 'approver2', 'enabled', 12, 'active', 80, 100, 'retain', AD],
    ['NFDOT\\m.ellis', 'Morgan Ellis', 'domain', 'viewer', 'NFDOT (Active Directory)', 'NFD', ['NFD-HIST-01'], 'approver', 'enabled', 30, 'active', 80, 100, 'retain', AD],
    ['NFDOT\\j.patel', 'Jas Patel', 'domain', 'engineer', 'NFDOT (Active Directory)', 'NFD', ['NFD-EWS-01', 'PK2-PLC*'], 'engineer', 'enabled', 4, 'active', 80, 100, 'retain', AD],
    ['NFDOT\\r.hughes', 'Rob Hughes (left company)', 'domain', 'engineer', 'NFDOT (Active Directory)', 'NFD', ['NFD-EWS-04', 'UTL-PLC*'], 'engineer', 'disabled', 142, 'dormant', 400, -35, null, AD],
    ['NFDOT\\k.lindqvist', 'Karin Lindqvist (contractor)', 'domain', 'engineer', 'NFDOT (Active Directory)', 'NFD', ['NFD-EWS-03', 'BH-PLC*'], 'engineer', 'unknown', 97, 'pending_revocation', 200, -10, 'revoke', AD],
    ['NFDOT\\svc-historian', 'Historian interface service (disabled after incident)', 'service', 'service', 'NFDOT (Active Directory)', 'NFD', ['NFD-HIST-01'], 'admin', 'not_supported', 26, 'disabled', 25, 340, 'revoke', AD],
    ['NFDOT\\svc-historian2', 'Historian interface service', 'service', 'service', 'NFDOT (Active Directory)', 'NFD', ['NFD-HIST-01', 'SYN-SCADA-01', 'SYN-SCADA-02'], 'admin', 'not_supported', 0, 'active', 22, 343, 'retain', AD],
    ['NFDOT\\svc-veeam', 'Backup service', 'service', 'service', 'NFDOT (Active Directory)', 'NFD', ['NFD-BKP-01'], 'admin', 'not_supported', 0, 'active', 120, 60, 'retain', AD],
    ['NFDOT\\svc-wsus', 'Patch distribution service', 'service', 'service', 'NFDOT (Active Directory)', 'NFD', ['NFD-WSUS-01'], 'admin', 'not_supported', 0, 'active', 120, 60, 'retain', AD],
    ['NFDOT\\Administrator', 'Built-in domain administrator', 'default', 'administrator', 'NFDOT (Active Directory)', 'NFD', ['NFD-DC-01'], 'admin', 'disabled', 210, 'disabled', 120, 60, 'modify', AD],
    ['NFDOT\\eng-shared', 'Shared engineering logon', 'shared', 'engineer', 'NFDOT (Active Directory)', 'NFD', ['NFD-EWS-01', 'NFD-EWS-02', 'NFD-EWS-04'], 'engineer', 'disabled', 2, 'active', 200, -18, 'modify', AD],
    ['ASHOT\\e.kowalski', 'Elena Kowalski', 'domain', 'engineer', 'ASHOT (Active Directory)', 'ASH', ['ASH-EWS-01', 'ASH-EWS-02', 'FL-PLC*'], 'engineer2', 'enforced', 0, 'active', 60, 120, 'retain', AD],
    ['ASHOT\\e.kowalski-adm', 'Elena Kowalski (admin)', 'domain', 'administrator', 'ASHOT (Active Directory)', 'ASH', ['ASH-DC-01', 'ASH-SCADA-01', 'ASH-SCADA-02'], 'engineer2', 'enforced', 5, 'active', 60, 120, 'retain', AD],
    ['ASHOT\\b.mensah', 'Ben Mensah', 'domain', 'engineer', 'ASHOT (Active Directory)', 'ASH', ['ASH-EWS-02', 'DST-RTU*', 'INT-RTU*'], 'engineer2', 'enabled', 2, 'active', 60, 120, 'retain', AD],
    ['ASHOT\\integ-ashby', 'Northgate Controls integrator account', 'vendor', 'engineer', 'ASHOT (Active Directory)', 'ASH', ['ASH-SCADA-01', 'DST-PLC*'], 'engineer2', 'disabled', 4, 'pending_revocation', 300, -120, 'revoke', AD],
    ['ASHOT\\svc-scada', 'SCADA application service', 'service', 'service', 'ASHOT (Active Directory)', 'ASH', ['ASH-SCADA-01', 'ASH-SCADA-02'], 'engineer2', 'not_supported', 0, 'active', 60, 120, 'retain', AD],
    ['ASHOT\\svc-historian', 'Historian collector service', 'service', 'service', 'ASHOT (Active Directory)', 'ASH', ['ASH-HIST-01'], 'engineer2', 'not_supported', 0, 'active', 60, 120, 'retain', AD],
    ['ASHOT\\l.carter', 'Lee Carter', 'domain', 'viewer', 'ASHOT (Active Directory)', 'ASH', ['ASH-HIST-01'], 'viewer', 'enabled', 9, 'active', 60, 120, 'retain', AD],
    ['ASHOT\\old.telemetry', 'Legacy telemetry service', 'service', 'service', 'ASHOT (Active Directory)', 'ASH', ['ASH-TLM-01'], 'engineer2', 'not_supported', 310, 'dormant', 400, -60, null, AD],
    ['PKSOT\\h.devries', 'Hanna de Vries', 'domain', 'engineer', 'PKSOT (Active Directory)', 'PKS', ['PKS-EWS-01', 'PKS-EWS-02', 'HAL-PLC*'], 'admin', 'enabled', 3, 'active', 150, 30, 'retain', 'Manual inventory'],
    ['PKSOT\\pks-admin', 'Shared site administrator', 'shared', 'administrator', 'PKSOT (Active Directory)', 'PKS', ['PKS-DC-01', 'PKS-SCADA-01', 'PKS-HIST-01'], 'admin', 'disabled', 5, 'active', 150, -5, 'modify', 'Manual inventory'],
    ['PKSOT\\svc-ignition', 'Ignition gateway service', 'service', 'service', 'PKSOT (Active Directory)', 'PKS', ['PKS-SCADA-01', 'PKS-HIST-01'], 'admin', 'not_supported', 3, 'active', 150, 30, 'retain', 'Manual inventory'],
    ['PKSOT\\m.bakker', 'Mark Bakker', 'domain', 'operator', 'PKSOT (Active Directory)', 'PKS', ['HAL-HMI*'], 'admin', 'not_supported', 3, 'active', 150, 30, 'retain', 'Manual inventory'],
    ['vnd-abb-service', 'ABB service engineer', 'vendor', 'engineer', 'Secure remote access platform (demo)', 'NFD', ['RX-DCS*', 'SYN-SCADA*'], 'engineer', 'enforced', 12, 'active', 45, 135, 'retain', 'Remote access platform (demo)'],
    ['vnd-emerson-guardian', 'Emerson DeltaV support', 'vendor', 'engineer', 'Secure remote access platform (demo)', 'NFD', ['BH-DCS*'], 'engineer', 'enforced', 40, 'active', 45, 135, 'retain', 'Remote access platform (demo)'],
    ['vnd-siemens-support', 'Siemens customer support', 'vendor', 'engineer', 'Secure remote access platform (demo)', 'NFD', ['RX-HMI*'], 'engineer', 'enforced', 150, 'dormant', 200, -20, null, 'Remote access platform (demo)'],
    ['vnd-integrator-pks', 'Proxima Automation integrator', 'vendor', 'engineer', 'Secure remote access platform (demo)', 'PKS', ['PKS-SCADA-01', 'HAL-PLC*'], 'admin', 'enforced', 1, 'active', 100, 80, 'retain', 'Remote access platform (demo)'],
    ['vnd-schneider-tricon', 'Schneider Triconex field service', 'vendor', 'engineer', 'Secure remote access platform (demo)', 'NFD', ['RX-SIS-01', 'RX-SIS-02'], 'approver2', 'enabled', 60, 'active', 45, 135, 'retain', 'Remote access platform (demo)'],
    ['vnd-hach-service', 'Hach analyser service', 'vendor', 'viewer', 'Secure remote access platform (demo)', 'ASH', ['FL-ANZ*'], 'engineer2', 'enforced', 20, 'active', 60, 120, 'retain', 'Remote access platform (demo)'],
    ['S7 CPU protection password', 'Shared CPU access-level password (Reactor Hall)', 'shared', 'engineer', 'SIMATIC S7-1500 access protection', 'NFD', ['RX-PLC*'], 'engineer', 'not_supported', 3, 'active', 300, -65, 'modify', 'Manual inventory'],
    ['FactoryTalk\\ENGINEER', 'FactoryTalk Security shared engineer', 'shared', 'engineer', 'FactoryTalk Directory (Ashby)', 'ASH', ['FL-PLC*'], 'engineer2', 'not_supported', 6, 'active', 60, 120, 'modify', 'Manual inventory'],
    ['wwadmin', 'SCADA local administrator', 'local', 'administrator', 'AVEVA System Platform (local)', 'ASH', ['ASH-SCADA-01', 'ASH-SCADA-02'], 'engineer2', 'not_supported', 180, 'dormant', 200, -30, null, 'Manual inventory'],
    ['otadmin@NFD-FW-01', 'Firewall local administrator', 'local', 'administrator', 'FortiGate (local)', 'NFD', ['NFD-FW-01', 'NFD-FW-02'], 'admin', 'enforced', 2, 'active', 90, 90, 'retain', 'Firewall rule import (read-only)'],
    ['otadmin@ASH-FW-01', 'Firewall local administrator', 'local', 'administrator', 'FortiGate (local)', 'ASH', ['ASH-FW-01'], 'admin', 'enforced', 3, 'active', 90, 90, 'retain', 'Firewall rule import (read-only)'],
    ['otadmin@PKS-FW-01', 'Firewall local administrator', 'local', 'administrator', 'FortiGate (local)', 'PKS', ['PKS-FW-01'], 'admin', 'disabled', 40, 'active', 90, 90, 'modify', 'Firewall rule import (read-only)'],
    ['otadmin (switches)', 'Switch local administrator (NFD)', 'local', 'administrator', 'Cisco IOS-XE (local)', 'NFD', ['NFD-IES*', 'NFD-CORE-01'], 'admin', 'not_supported', 5, 'active', 90, 90, 'retain', 'Manual inventory'],
    ['admin (HiOS)', 'Hirschmann factory administrator', 'default', 'administrator', 'Hirschmann HiOS', 'ASH', ['ASH-HIR*'], 'admin', 'not_supported', 50, 'active', 200, -40, 'modify', 'Manual inventory'],
  ];
  // device default / shared local accounts
  for (const n of ['UTL-SER-01', 'UTL-SER-02', 'UTL-SER-03', 'ASH-SER-01']) ACCS.push([`admin@${n}`, 'Moxa factory default administrator', 'default', 'administrator', 'Moxa NPort (local)', n.startsWith('ASH') ? 'ASH' : 'NFD', [n], n.startsWith('ASH') ? null : 'engineer', 'not_supported', r.int(5, 60), 'active', 300, -50, null, 'Passive credential observation (Telnet)']);
  for (const n of ['FL-HMI-01', 'FL-HMI-02', 'PK2-HMI-01', 'HAL-HMI-04']) ACCS.push([`ADMIN@${n}`, 'PanelView default administrator', 'default', 'administrator', 'PanelView Plus (local)', A[n]?.siteCode ?? 'NFD', [n], A[n]?.owner ?? null, 'not_supported', r.int(10, 200), 'active', 300, -30, null, 'HMI user export']);
  for (const n of ['RX-HMI-01', 'RX-HMI-02', 'BH-HMI-01', 'DST-HMI-01', 'INT-HMI-01', 'HAL-HMI-01', 'HAL-HMI-02', 'FL-HMI-03']) ACCS.push([`OPERATOR@${n}`, 'Shared shift operator logon', 'shared', 'operator', 'HMI runtime (local)', A[n]?.siteCode ?? 'NFD', [n], A[n]?.owner ?? null, 'not_supported', 0, 'active', 180, r.int(-30, 120), 'retain', 'HMI user export']);
  ACCS.push(['tsadmin@RX-SIS', 'TriStation project password', 'shared', 'engineer', 'Triconex TriStation 1131', 'NFD', ['RX-SIS-01', 'RX-SIS-02'], 'approver2', 'not_supported', 190, 'dormant', 100, 80, 'retain', 'Manual inventory']);
  ACCS.push(['NFDOT\\t.ribeiro', 'Tomás Ribeiro', 'domain', 'viewer', 'NFDOT (Active Directory)', 'NFD', ['NFD-HIST-01'], 'analyst2', 'enforced', 1, 'active', 80, 100, 'retain', AD]);
  ACCS.push(['NFDOT\\c.delaney', 'Chris Delaney', 'domain', 'viewer', 'NFDOT (Active Directory)', 'NFD', ['NFD-WSUS-01'], 'vuln', 'enforced', 2, 'active', 80, 100, 'retain', AD]);
  ACCS.push(['NFDOT\\old.integrator', 'Former integrator account', 'vendor', 'engineer', 'NFDOT (Active Directory)', 'NFD', ['PK2-PLC*'], 'engineer', 'disabled', 400, 'revoked', 380, 0, 'revoke', AD]);

  const accIds: Record<string, string> = {};
  const rows = [];
  for (const [user, disp, type, priv, sys, site, an, owner, mfa, used, status, recert, next, outcome, source] of ACCS) {
    const created = ctx.daysAgo(r.int(Math.max(used ?? 0, recert) + 30, Math.max(used ?? 0, recert) + 900));
    rows.push({ org_id: ctx.orgId, ref: await ctx.ref('ACC'), username: user, display_name: disp, account_type: type, privilege: priv, system: sys, site_id: ctx.sites[site].id,
      asset_ids: resolve(an), owner_id: owner ? ctx.users[owner] : null, mfa_status: mfa, last_used_at: used === null ? null : ctx.daysAgo(used, 10),
      password_last_changed: day(ctx.daysAgo(type === 'default' ? r.int(400, 2000) : type === 'service' ? r.int(20, 700) : r.int(5, 180))), status,
      last_recertified: day(ctx.daysAgo(recert)), next_recertification: status === 'revoked' ? null : day(next >= 0 ? ctx.daysAhead(next) : ctx.daysAgo(-next)),
      recert_outcome: outcome, source, created_at: created, updated_at: ctx.daysAgo(r.int(0, Math.min(recert, 30))) });
  }
  const ids = await insMany(ctx.db, 'ot_accounts', rows);
  ACCS.forEach((a, i) => (accIds[a[0]] = ids[i]));

  // ---- OT roles ----------------------------------------------------------------------------------
  const ROLES: [string, string, string, string, string[], number, string][] = [
    ['NFDOT Domain Admins', 'NFDOT (Active Directory)', 'Full administration of the Northfield OT domain.', 'administrator', ['Domain administration', 'GPO management', 'Server logon'], 3, 'admin'],
    ['NFDOT OT Engineers', 'NFDOT (Active Directory)', 'Engineering workstation logon and controller programming tools.', 'engineer', ['EWS logon', 'TIA Portal', 'Studio 5000', 'Control Builder'], 6, 'engineer'],
    ['NFDOT Operators', 'NFDOT (Active Directory)', 'Operator station logon.', 'operator', ['HMI logon', 'Alarm acknowledge'], 24, 'engineer'],
    ['WinCC Engineers', 'SIMATIC WinCC', 'Runtime configuration and user administration.', 'engineer', ['Runtime config', 'User admin', 'Archive config'], 4, 'engineer'],
    ['WinCC Operators', 'SIMATIC WinCC', 'Operate and acknowledge alarms.', 'operator', ['Operate', 'Acknowledge'], 18, 'engineer'],
    ['FactoryTalk Engineers', 'FactoryTalk Directory (Ashby)', 'Controller download and online edits.', 'engineer', ['Download', 'Online edit', 'Force I/O'], 5, 'engineer2'],
    ['FactoryTalk Operators', 'FactoryTalk Directory (Ashby)', 'HMI operation only.', 'operator', ['Operate'], 14, 'engineer2'],
    ['ASHOT SCADA Administrators', 'ASHOT (Active Directory)', 'System Platform galaxy administration.', 'administrator', ['Galaxy admin', 'Deploy', 'Security config'], 3, 'engineer2'],
    ['Ignition Designers', 'Ignition Gateway (PKS)', 'Project design and gateway configuration.', 'engineer', ['Designer', 'Gateway config'], 3, 'admin'],
    ['Vendor Remote Support', 'Secure remote access platform (demo)', 'Time-bound brokered access for approved vendors.', 'engineer', ['Brokered RDP', 'Session recording'], 6, 'analyst2'],
    ['Historian Readers', 'AVEVA PI / Historian', 'Read-only process data access.', 'viewer', ['Read trends', 'Export data'], 41, 'admin'],
  ];
  for (const [name, sys, desc, priv, perms, members, owner] of ROLES) await ins(ctx.db, 'ot_roles', { org_id: ctx.orgId, ref: await ctx.ref('ORL'), name, system: sys, description: desc, privilege: priv,
    permissions: perms, member_count: members, owner_id: ctx.users[owner], created_at: ctx.daysAgo(r.int(200, 900)) });

  // ---- vendor identities ---------------------------------------------------------------------------
  const PLATFORM = 'Secure remote access platform (demo)';
  const VND: { key: string; vendor: string; name: string; email: string; sponsor: string; scope: string; assets: string[]; site: string; mfa: string; nda: boolean; exp: number; status: string; reason?: string }[] = [
    { key: 'abb', vendor: 'ABB', name: 'Henrik Larsen', email: 'henrik.larsen@abb.example', sponsor: 'engineer', scope: '800xA servers and AC 800M controllers — read & engineering during approved windows', assets: ['RX-DCS*', 'SYN-SCADA*'], site: 'NFD', mfa: 'enforced', nda: true, exp: 200, status: 'active' },
    { key: 'emerson', vendor: 'Emerson', name: 'Maria Gomez', email: 'maria.gomez@emerson.example', sponsor: 'engineer', scope: 'DeltaV utilities controllers — hotfix and diagnostics', assets: ['BH-DCS*'], site: 'NFD', mfa: 'enforced', nda: true, exp: 9, status: 'active' },
    { key: 'siemens', vendor: 'Siemens', name: 'Tobias Krämer', email: 'tobias.kraemer@siemens.example', sponsor: 'engineer', scope: 'WinCC operator stations — support case only', assets: ['RX-HMI*'], site: 'NFD', mfa: 'enforced', nda: true, exp: -25, status: 'expired' },
    { key: 'proxima', vendor: 'Proxima Automation (integrator)', name: 'Pieter van Dam', email: 'p.vandam@proxima-automation.example', sponsor: 'admin', scope: 'Ignition gateway and Line C controllers — commissioning', assets: ['PKS-SCADA-01', 'HAL-PLC*'], site: 'PKS', mfa: 'enforced', nda: true, exp: 45, status: 'active' },
    { key: 'tricon', vendor: 'Schneider Electric', name: 'Luc Martin', email: 'luc.martin@se.example', sponsor: 'approver2', scope: 'Triconex SIS — proof test support under process-safety permit only', assets: ['RX-SIS-01', 'RX-SIS-02'], site: 'NFD', mfa: 'enabled', nda: true, exp: 120, status: 'active' },
    { key: 'hach', vendor: 'Hach', name: 'Emma Clarke', email: 'emma.clarke@hach.example', sponsor: 'engineer2', scope: 'Analyser controllers — read-only diagnostics', assets: ['FL-ANZ*'], site: 'ASH', mfa: 'enforced', nda: false, exp: 300, status: 'active' },
    { key: 'northgate', vendor: 'Northgate Controls (integrator)', name: 'Gary Doyle', email: 'g.doyle@northgate-controls.example', sponsor: 'engineer2', scope: 'Distribution pumping controllers', assets: ['DST-PLC*', 'DST-RTU*'], site: 'ASH', mfa: 'disabled', nda: false, exp: 30, status: 'suspended', reason: 'Suspended during incident: unapproved cellular router left on site provided an unmanaged remote path.' },
    { key: 'rockwell', vendor: 'Rockwell Automation', name: 'Anil Rao', email: 'anil.rao@rockwell.example', sponsor: 'engineer2', scope: 'ControlLogix firmware upgrade support (filtration)', assets: ['FL-PLC*'], site: 'ASH', mfa: 'unknown', nda: true, exp: 40, status: 'pending' },
    { key: 'oldrock', vendor: 'Rockwell Automation (contractor)', name: 'Owen Price', email: 'owen.price@contractor.example', sponsor: 'engineer', scope: 'Packaging line 2 commissioning (completed)', assets: ['PK2-PLC*'], site: 'NFD', mfa: 'enforced', nda: true, exp: -200, status: 'revoked', reason: 'Commissioning complete; access revoked at project close.' },
  ];
  const vnd: Record<string, any> = {};
  for (const v of VND) {
    const id = await ins(ctx.db, 'vendor_identities', { org_id: ctx.orgId, ref: await ctx.ref('VND'), vendor: v.vendor, name: v.name, email: v.email, sponsor_id: ctx.users[v.sponsor],
      approved_scope: v.scope, asset_ids: resolve(v.assets), site_id: ctx.sites[v.site].id, mfa_status: v.mfa, access_method: `${PLATFORM} — brokered RDP/HTTPS via ${v.site}-JMP-01 or platform gateway`,
      nda_on_file: v.nda, access_expires: day(v.exp >= 0 ? ctx.daysAhead(v.exp) : ctx.daysAgo(-v.exp)), status: v.status,
      revoked_at: v.status === 'revoked' || v.status === 'suspended' ? ctx.daysAgo(v.status === 'revoked' ? 200 : 2) : null, revocation_reason: v.reason ?? null,
      created_at: ctx.daysAgo(r.int(120, 600)) });
    vnd[v.key] = { id, ...v, assetIds: resolve(v.assets) };
  }

  // ---- access requests ------------------------------------------------------------------------------
  const W = ctx.bag.windows;
  const hAgo = (h: number) => new Date(ctx.now.getTime() - h * 3600_000).toISOString();
  const REQ: { type: string; who: string; by: string | null; vendor?: string; account?: string; site: string; assets: string[]; just: string; priv: string; start: string; end: string; status: string; approval?: 'pending' | 'approved' | 'rejected'; decider?: string; comment?: string; createdH: number; revoked?: string }[] = [
    { type: 'vendor_remote', who: 'Henrik Larsen (ABB)', by: 'engineer', vendor: 'abb', site: 'NFD', assets: ['RX-DCS-01', 'RX-DCS-02', 'SYN-SCADA-01'], just: 'Pre-turnaround health check of 800xA and AC 800M redundancy.', priv: 'engineer', start: W.nfd_nov.starts, end: W.nfd_nov.ends, status: 'approved', approval: 'approved', decider: 'approver', createdH: 50 },
    { type: 'vendor_remote', who: 'Maria Gomez (Emerson)', by: 'engineer', vendor: 'emerson', site: 'NFD', assets: ['BH-DCS-01', 'BH-DCS-02'], just: 'Witness DeltaV hotfix 7 on reference system and collect diagnostics.', priv: 'engineer', start: hAgo(2), end: hAgo(-4), status: 'active', approval: 'approved', decider: 'approver', createdH: 30 },
    { type: 'vendor_remote', who: 'Pieter van Dam (Proxima)', by: 'admin', vendor: 'proxima', site: 'PKS', assets: ['PKS-SCADA-01'], just: 'Line C tag import into Ignition.', priv: 'engineer', start: hAgo(40), end: hAgo(32), status: 'expired', approval: 'approved', decider: 'approver', createdH: 60 },
    { type: 'vendor_remote', who: 'Luc Martin (Schneider Electric)', by: 'approver2', vendor: 'tricon', site: 'NFD', assets: ['RX-SIS-01'], just: 'Proof test support during turnaround (permit PTW-2026-311).', priv: 'engineer', start: W.nfd_turnaround.starts, end: addHours(W.nfd_turnaround.starts, 10), status: 'pending', approval: 'pending', createdH: 20 },
    { type: 'vendor_remote', who: 'Emma Clarke (Hach)', by: 'engineer2', vendor: 'hach', site: 'ASH', assets: ['FL-ANZ-01', 'FL-ANZ-02', 'FL-PLC-01'], just: 'Analyser calibration upload.', priv: 'engineer', start: hAgo(-20), end: hAgo(-26), status: 'rejected', approval: 'rejected', decider: 'approver', comment: 'Scope includes FL-PLC-01 which is not needed for analyser calibration. Resubmit for analysers only (read-only).', createdH: 26 },
    { type: 'vendor_remote', who: 'Anil Rao (Rockwell)', by: 'engineer2', vendor: 'rockwell', site: 'ASH', assets: ['FL-PLC-01', 'FL-PLC-02'], just: 'Support during ControlLogix firmware upgrade.', priv: 'engineer', start: W.ash_dst_nov.starts, end: W.ash_dst_nov.ends, status: 'draft', createdH: 10 },
    { type: 'vendor_remote', who: 'Gary Doyle (Northgate Controls)', by: 'engineer2', vendor: 'northgate', site: 'ASH', assets: ['DST-PLC-01'], just: 'Pump P-201 logic tuning.', priv: 'engineer', start: hAgo(100), end: hAgo(-50), status: 'revoked', approval: 'approved', decider: 'approver', createdH: 120, revoked: 'Revoked during incident — vendor identity suspended.' },
    { type: 'privileged', who: 'Sam Okafor', by: 'engineer', account: 'NFDOT\\s.okafor', site: 'NFD', assets: ['NFD-DC-01'], just: 'Temporary domain admin to rebuild NFD-EWS-04 replacement image.', priv: 'administrator', start: hAgo(150), end: hAgo(142), status: 'expired', approval: 'approved', decider: 'admin', createdH: 155 },
    { type: 'privileged', who: 'Priya Nair', by: 'analyst', account: 'NFDOT\\p.nair-adm', site: 'NFD', assets: ['RX-SIS-01'], just: 'Read SIS diagnostics during incident investigation.', priv: 'viewer', start: hAgo(60), end: hAgo(58), status: 'cancelled', createdH: 62 },
    { type: 'new_account', who: 'Tomás Ribeiro', by: 'analyst2', site: 'ASH', assets: ['ASH-HIST-01'], just: 'Read-only historian access for alert triage at Ashby.', priv: 'viewer', start: hAgo(-1), end: hAgo(-24 * 180), status: 'pending', approval: 'pending', createdH: 8 },
    { type: 'role_change', who: 'Jas Patel', by: 'engineer', account: 'NFDOT\\j.patel', site: 'NFD', assets: ['PK2-PLC-01', 'PK2-PLC-02'], just: 'Add Packaging Line 2 controllers to engineering scope.', priv: 'engineer', start: hAgo(300), end: hAgo(-24 * 300), status: 'approved', approval: 'approved', decider: 'approver', createdH: 310 },
    { type: 'revocation', who: 'Rob Hughes (leaver)', by: 'admin', account: 'NFDOT\\r.hughes', site: 'NFD', assets: [], just: 'Leaver — remove all OT access.', priv: 'engineer', start: hAgo(5), end: hAgo(-24 * 3650), status: 'pending', approval: 'pending', createdH: 5 },
  ];
  const reqIds: Record<string, string> = {};
  for (const q of REQ) {
    const created = hAgo(q.createdH);
    const assetIds = resolve(q.assets);
    const id = await ins(ctx.db, 'access_requests', {
      org_id: ctx.orgId, ref: await ctx.ref('ARQ'), request_type: q.type, requester_name: q.who, requested_by: q.by ? ctx.users[q.by] : null, vendor_identity_id: q.vendor ? vnd[q.vendor].id : null,
      ot_account_id: q.account ? accIds[q.account] : null, site_id: ctx.sites[q.site].id, asset_ids: assetIds, justification: q.just, privilege: q.priv, starts_at: q.start, ends_at: q.end,
      status: q.status, revoked_at: q.revoked ? hAgo(48) : null, revoked_by: q.revoked ? ctx.users.analyst : null, revocation_reason: q.revoked ?? null, created_at: created, updated_at: q.revoked ? hAgo(48) : created,
    });
    reqIds[q.vendor ?? q.account ?? q.who] = id;
    if (q.approval && q.by) {
      const apId = await makeApproval(ctx, { subjectType: 'access_request', subjectId: id, title: `Access request: ${q.who} — ${q.type.replace('_', ' ')}`, summary: q.just, siteId: ctx.sites[q.site].id,
        payload: { type: q.type, assetIds, privilege: q.priv, startsAt: q.start, endsAt: q.end }, requestedBy: q.by, createdAt: created, status: q.approval,
        decisions: q.approval === 'pending' ? [] : [{ by: q.decider!, comment: q.comment ?? 'Approved — time-bound and scoped.', reject: q.approval === 'rejected', hoursAfter: 2 }] });
      await ctx.db.query(`UPDATE access_requests SET approval_id = $2 WHERE id = $1`, [id, apId]);
    }
  }

  // ---- sessions ---------------------------------------------------------------------------------
  const integ = (await ctx.db.query<{ id: string }>(`SELECT id FROM integrations WHERE org_id = $1 AND category = 'remote_access' LIMIT 1`, [ctx.orgId]))[0]?.id ?? null;
  const sessions: Record<string, unknown>[] = [];
  const mk = async (label: string, type: string, vkey: string | null, asset: DemoAsset | undefined, protocol: string, startH: number, durMin: number | null, outcome = 'normal', recorded = true, req?: string) => {
    if (!asset) return;
    const ref = await ctx.ref('SES');
    sessions.push({ org_id: ctx.orgId, ref, identity_label: label, identity_type: type, vendor_identity_id: vkey ? vnd[vkey].id : null, access_request_id: req ? reqIds[req] ?? null : null,
      asset_id: asset.id, site_id: ctx.sites[asset.siteCode].id, protocol, source_platform: PLATFORM, integration_id: integ, started_at: hAgo(startH),
      ended_at: durMin === null ? null : hAgo(startH - durMin / 60), recording_url: recorded ? `https://remote-access.demo.otsentinel.local/recordings/${ref}` : null, outcome, created_at: hAgo(startH) });
  };
  // flagged / notable sessions
  await mk('vnd-integrator-pks (Pieter van Dam)', 'vendor', 'proxima', A['PKS-SCADA-01'], 'HTTPS', 30, 75, 'flagged', true, 'proxima');
  await mk('ASHOT\\integ-ashby (Gary Doyle)', 'vendor', 'northgate', A['ASH-SCADA-01'], 'RDP', 98, 140, 'flagged', false, 'northgate');
  await mk('vnd-emerson-guardian (Maria Gomez)', 'vendor', 'emerson', A['BH-DCS-01'], 'RDP', 1.5, null, 'normal', true, 'emerson');
  await mk('vnd-siemens-support (Tobias Krämer)', 'vendor', 'siemens', A['RX-HMI-02'], 'RDP', 400, 25, 'terminated', true);
  await mk('NFDOT\\s.okafor', 'employee', null, A['NFD-EWS-01'], 'RDP', 6, 45, 'normal', true);
  await mk('svc-veeam', 'service', null, A['NFD-BKP-01'], 'SSH', 12, 5, 'unknown', false);
  for (let i = 0; i < 50; i++) {
    const kind = r.next();
    const startH = Math.round(Math.pow(r.next(), 1.3) * 30 * 24) + 3;
    if (kind < 0.45) {
      const v = r.pick(['abb', 'emerson', 'proxima', 'tricon', 'hach', 'abb', 'proxima']);
      if (startH > 24 * 25 && v === 'proxima') continue;
      const targets = vnd[v].assetIds as string[];
      const asset = assets.find((a) => a.id === r.pick(targets));
      await mk(`vnd-${v} (${vnd[v].name})`, 'vendor', v, asset, r.pick(['RDP', 'RDP', 'HTTPS', 'VNC']), startH, r.int(15, 180), 'normal', r.chance(0.6));
    } else if (kind < 0.9) {
      const who = r.pick([['NFDOT\\s.okafor', 'NFD'], ['NFDOT\\j.patel', 'NFD'], ['ASHOT\\e.kowalski', 'ASH'], ['ASHOT\\b.mensah', 'ASH'], ['PKSOT\\h.devries', 'PKS']]);
      const asset = r.pick(assets.filter((a) => a.siteCode === who[1] && ['ews', 'scada_server', 'historian'].includes(a.categoryKey ?? '') && a.management === 'managed'));
      if (who[1] === 'PKS' && startH < 72) continue;
      await mk(who[0], 'employee', null, asset, 'RDP', startH, r.int(10, 240), 'normal', r.chance(0.3));
    } else {
      await mk('svc-historian2', 'service', null, A['NFD-HIST-01'], 'HTTPS', startH, r.int(1, 10), 'normal', false);
    }
  }
  await insMany(ctx.db, 'access_sessions', sessions, false);
  ctx.bag.accounts = accIds;
  ctx.bag.vendors = vnd;
}
