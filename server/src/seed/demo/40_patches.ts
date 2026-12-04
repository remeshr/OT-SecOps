import type { DemoCtx } from '../demo.js';
import { J, addHours, addDays, day, ins, insMany, makeApproval, sha256, type ApprovalDecision, type DemoAsset } from './00_helpers.js';

interface PatchDef {
  key: string; id: string; title: string; vendor: string; type: 'os_patch' | 'application_update' | 'firmware' | 'vendor_package'; products: string[];
  applicable: string; target: string; severity: string; adv?: string; vulns: string[]; match: (a: DemoAsset) => boolean; installed?: (a: DemoAsset) => boolean;
  lifecycle: string; method: 'automated' | 'manual' | 'vendor_assisted'; reboot: boolean; downtime: number; released: number; qualified: string;
  integrity?: string; prereq?: string; guidance: string; owner: string; compat?: string;
}
const mm = (re: RegExp, f: 'model' | 'os' = 'model') => (a: DemoAsset) => re.test((a as any)[f] ?? '');
const fw = (v: string) => (a: DemoAsset) => a.firmware === v;

const PATCHES: PatchDef[] = [
  { key: 's7fw', id: '6ES7516-3AN02-0AB0 FW V3.0.3', title: 'SIMATIC S7-1500 CPU firmware V3.0.3', vendor: 'Siemens', type: 'firmware', products: ['SIMATIC S7-1500'], applicable: 'V2.8 – V3.0.2', target: 'V3.0.3',
    severity: 'critical', adv: 'siemens_s7', vulns: ['s7_dos', 's7_sess'], match: (a) => /S7-1500 CPU 151[36]-/.test(a.model ?? ''), installed: fw('V3.0.3'), lifecycle: 'testing', method: 'manual', reboot: true, downtime: 25,
    released: 70, qualified: 'qualified', prereq: 'TIA Portal V18 Update 3; project upgraded and compiled; CPU memory card backup.', guidance: 'Update via TIA Portal or SIMATIC Automation Tool. CPU enters STOP during update.', owner: 'engineer' },
  { key: 's7ffw', id: '6ES7516-3FN02-0AB0 FW V3.0.3 (F)', title: 'SIMATIC S7-1500F (failsafe) CPU firmware V3.0.3', vendor: 'Siemens', type: 'firmware', products: ['SIMATIC S7-1500F'], applicable: 'V2.9.x', target: 'V3.0.3',
    severity: 'high', adv: 'siemens_s7', vulns: [], match: mm(/S7-1500F/), lifecycle: 'under_review', method: 'manual', reboot: true, downtime: 40, released: 70, qualified: 'qualified',
    prereq: 'Safety program signature re-verification and process-safety sign-off.', guidance: 'Failsafe CPUs require F-signature validation after firmware change.', owner: 'approver2' },
  { key: 'cl5580', id: '1756-L8x v35.011', title: 'ControlLogix 5580 firmware 35.011', vendor: 'Rockwell Automation', type: 'firmware', products: ['ControlLogix 5580'], applicable: '< 35.011', target: '35.011',
    severity: 'critical', adv: 'rockwell_logix', vulns: ['cl5580'], match: mm(/ControlLogix 5580/), installed: fw('35.011'), lifecycle: 'approved', method: 'manual', reboot: true, downtime: 20, released: 95,
    qualified: 'qualified', compat: 'compatible_with_conditions', prereq: 'Studio 5000 V35; AOI library 4.2; redundant chassis switch-over test.', guidance: 'Use ControlFLASH Plus. Controller must be in PROG mode.', owner: 'engineer2' },
  { key: 'cl5380', id: '5069-L3xxER v34.014', title: 'CompactLogix 5380 firmware 34.014', vendor: 'Rockwell Automation', type: 'firmware', products: ['CompactLogix 5380'], applicable: '< 34.014', target: '34.014',
    severity: 'high', adv: 'rockwell_logix', vulns: ['cl5380'], match: mm(/CompactLogix 5380/), installed: fw('34.014'), lifecycle: 'deploying', method: 'manual', reboot: true, downtime: 15, released: 95,
    qualified: 'qualified', prereq: 'Studio 5000 V34 project; ControlFLASH Plus 4.x.', guidance: 'Flash one controller at a time; verify I/O connections before next.', owner: 'engineer' },
  { key: 'pv7', id: '2711P FTView ME 13.00', title: 'PanelView Plus 7 terminal firmware & FactoryTalk View ME 13.00', vendor: 'Rockwell Automation', type: 'firmware', products: ['PanelView Plus 7'], applicable: '< 13.00', target: 'FactoryTalk View ME 13.00',
    severity: 'critical', adv: 'rockwell_pv', vulns: ['pv7'], match: mm(/PanelView Plus 7/), lifecycle: 'testing', method: 'manual', reboot: true, downtime: 30, released: 60, qualified: 'qualified',
    prereq: 'Runtime .mer recompiled in FT View Studio 13.', guidance: 'Firmware upgrade wizard via USB or network.', owner: 'engineer' },
  { key: 'm580', id: 'BMEP58 SV 4.20', title: 'Modicon M580 firmware SV 4.20', vendor: 'Schneider Electric', type: 'firmware', products: ['Modicon M580'], applicable: '< SV 4.20', target: 'SV 4.20',
    severity: 'critical', adv: 'schneider_mod', vulns: ['m580'], match: mm(/M580/), installed: fw('SV 4.20'), lifecycle: 'approved', method: 'manual', reboot: true, downtime: 20, released: 140,
    qualified: 'qualified', prereq: 'Control Expert 15.3; application password re-entered after update.', guidance: 'Update via Automation Device Maintenance; CPU in STOP.', owner: 'engineer' },
  { key: 'm340', id: 'BMXP34 SV 3.50', title: 'Modicon M340 firmware SV 3.50', vendor: 'Schneider Electric', type: 'firmware', products: ['Modicon M340'], applicable: '< SV 3.50', target: 'SV 3.50',
    severity: 'high', adv: 'schneider_mod', vulns: ['m340'], match: mm(/M340/), lifecycle: 'under_review', method: 'manual', reboot: true, downtime: 20, released: 140, qualified: 'unknown',
    guidance: 'Last firmware for this platform; review against migration plan.', owner: 'engineer' },
  { key: 'ac800', id: '800xA 6.1.1 RU4', title: 'System 800xA 6.1.1 RU4 incl. AC 800M firmware 6.1.1-3', vendor: 'ABB', type: 'vendor_package', products: ['AC 800M', 'System 800xA'], applicable: '6.1.1 RU3 and earlier', target: '6.1.1-3',
    severity: 'medium', adv: 'abb_800', vulns: ['ac800'], match: (a) => /AC 800M|800xA/.test(a.model ?? ''), lifecycle: 'approved', method: 'vendor_assisted', reboot: true, downtime: 180, released: 120,
    qualified: 'qualified', compat: 'compatible_with_conditions', prereq: 'ABB service engineer on site; full 800xA backup; redundant controller pair verified.', guidance: 'Online upgrade supported for redundant controllers only.', owner: 'engineer' },
  { key: 'deltav', id: 'DeltaV 14.3.1 Hotfix 7', title: 'DeltaV 14.3.1 hotfix 7 (controller service credential)', vendor: 'Emerson', type: 'vendor_package', products: ['DeltaV'], applicable: '14.3.1', target: '14.3.1 HF7',
    severity: 'high', adv: 'emerson_dv', vulns: ['deltav'], match: mm(/DeltaV/), lifecycle: 'testing', method: 'vendor_assisted', reboot: false, downtime: 0, released: 45, qualified: 'qualified',
    guidance: 'Install via DeltaV hotfix installer; Guardian support entitlement required.', owner: 'engineer' },
  { key: 'iosxe', id: 'IOS-XE 17.9.5', title: 'Cisco IOS-XE 17.9.5 for IE-3400 / Catalyst 9300', vendor: 'Cisco', type: 'firmware', products: ['Catalyst IE-3400', 'Catalyst 9300'], applicable: '< 17.9.5', target: 'IOS-XE 17.9.5',
    severity: 'critical', adv: 'cisco_ie', vulns: ['ie3400'], match: mm(/IE-3400|9300/), installed: fw('IOS-XE 17.9.5'), lifecycle: 'approved', method: 'automated', reboot: true, downtime: 12, released: 40,
    qualified: 'qualified', prereq: 'Running config saved to startup; REP/PRP ring redundancy verified.', guidance: 'install add file … activate commit; rings reconverge in <50 ms.', owner: 'admin' },
  { key: 'forti729', id: 'FortiOS 7.2.9', title: 'FortiOS 7.2.9 for FortiGate Rugged 60F', vendor: 'Fortinet', type: 'firmware', products: ['FortiGate Rugged 60F'], applicable: '7.2.0 – 7.2.8', target: 'FortiOS 7.2.9',
    severity: 'critical', adv: 'fortinet', vulns: ['forti'], match: (a) => /FortiGate/.test(a.model ?? '') && /7\.2|7\.0/.test(a.firmware ?? ''), installed: fw('FortiOS 7.2.9'), lifecycle: 'deployed', method: 'manual', reboot: true, downtime: 10,
    released: 35, qualified: 'qualified', guidance: 'Upgrade path 7.0.x → 7.2.9 supported directly.', owner: 'admin' },
  { key: 'forti744', id: 'FortiOS 7.4.4', title: 'FortiOS 7.4.4 for FortiGate Rugged 60F', vendor: 'Fortinet', type: 'firmware', products: ['FortiGate Rugged 60F'], applicable: '7.4.0 – 7.4.3', target: 'FortiOS 7.4.4',
    severity: 'critical', adv: 'fortinet', vulns: ['forti'], match: (a) => /FortiGate/.test(a.model ?? '') && /7\.4/.test(a.firmware ?? ''), lifecycle: 'available', method: 'manual', reboot: true, downtime: 10,
    released: 30, qualified: 'unknown', guidance: 'Review release notes for SD-WAN changes before upgrade.', owner: 'admin' },
  { key: 'forti728', id: 'FortiOS 7.2.8', title: 'FortiOS 7.2.8 for FortiGate Rugged 60F', vendor: 'Fortinet', type: 'firmware', products: ['FortiGate Rugged 60F'], applicable: '7.2.0 – 7.2.7', target: 'FortiOS 7.2.8',
    severity: 'high', vulns: [], match: (a) => /FortiGate/.test(a.model ?? '') && /7\.2|7\.0/.test(a.firmware ?? ''), installed: (a) => /7\.2/.test(a.firmware ?? ''), lifecycle: 'superseded', method: 'manual', reboot: true, downtime: 10,
    released: 210, qualified: 'qualified', guidance: 'Superseded by 7.2.9.', owner: 'admin' },
  { key: 'hios', id: 'HiOS 09.1.00', title: 'Hirschmann HiOS 09.1.00', vendor: 'Hirschmann (Belden)', type: 'firmware', products: ['RSP', 'MACH1040'], applicable: '< 09.1.00', target: 'HiOS 09.1.00',
    severity: 'medium', adv: 'hirschmann', vulns: ['hirsch'], match: mm(/RSP|MACH1040/), installed: fw('HiOS 09.1.00'), lifecycle: 'deployed', method: 'manual', reboot: true, downtime: 5, released: 160,
    qualified: 'qualified', guidance: 'Ring manager role must be moved before rebooting the active RM.', owner: 'admin' },
  { key: 'nport', id: 'NPort 5600 v3.12', title: 'Moxa NPort 5600 series firmware v3.12', vendor: 'Moxa', type: 'firmware', products: ['NPort 5650'], applicable: '< v3.12', target: 'v3.12',
    severity: 'high', adv: 'moxa', vulns: ['nport'], match: mm(/NPort 5650/), lifecycle: 'approved', method: 'manual', reboot: true, downtime: 5, released: 75, qualified: 'qualified', guidance: 'Disable Telnet after upgrade via web console.', owner: 'engineer' },
  { key: 'edr', id: 'EDR-810 v5.13', title: 'Moxa EDR-810 / EDR-G903 firmware v5.13', vendor: 'Moxa', type: 'firmware', products: ['EDR-810', 'EDR-G903'], applicable: '< v5.13', target: 'v5.13',
    severity: 'high', adv: 'moxa', vulns: ['edr'], match: mm(/EDR-/), installed: fw('v5.13'), lifecycle: 'approved', method: 'manual', reboot: true, downtime: 5, released: 75, qualified: 'qualified',
    compat: 'compatible_with_conditions', prereq: 'Export firewall policy before upgrade; SIS boundary change needs process-safety permit.', guidance: 'Policy table preserved across upgrade.', owner: 'admin' },
  { key: 'oncell', id: 'OnCell G3150A v1.4', title: 'Moxa OnCell G3150A-LTE firmware v1.4', vendor: 'Moxa', type: 'firmware', products: ['OnCell G3150A-LTE'], applicable: '< v1.4', target: 'v1.4',
    severity: 'high', adv: 'moxa', vulns: ['oncell'], match: mm(/OnCell/), lifecycle: 'rejected', method: 'manual', reboot: true, downtime: 10, released: 100, qualified: 'not_qualified',
    guidance: 'Vendor notes modem firmware compatibility issues on older LTE modules.', owner: 'engineer2' },
  { key: 'ws2019', id: 'KB-DEMO-2026-09-WS2019', title: 'Windows Server 2019 cumulative update (2026-09)', vendor: 'Microsoft', type: 'os_patch', products: ['Windows Server 2019'], applicable: 'Builds before 2026-09', target: '2026-09 CU',
    severity: 'high', vulns: ['spooler'], match: mm(/Server 2019/, 'os'), installed: (a) => a.patchStatus === 'current', lifecycle: 'approved', method: 'automated', reboot: true, downtime: 25, released: 34,
    qualified: 'qualified', guidance: 'Vendor (ABB/AVEVA) qualification bulletins confirm compatibility for 800xA 6.1.1 and System Platform 2023 R2.', owner: 'vuln' },
  { key: 'ws2016', id: 'KB-DEMO-2026-09-WS2016', title: 'Windows Server 2016 cumulative update (2026-09)', vendor: 'Microsoft', type: 'os_patch', products: ['Windows Server 2016'], applicable: 'Builds before 2026-09', target: '2026-09 CU',
    severity: 'high', vulns: ['spooler'], match: mm(/Server 2016/, 'os'), lifecycle: 'testing', method: 'automated', reboot: true, downtime: 25, released: 34, qualified: 'unknown', guidance: 'Test WSUS role after update.', owner: 'vuln' },
  { key: 'w10aug', id: 'KB-DEMO-2026-08-W10LTSC', title: 'Windows 10 LTSC cumulative update (2026-08)', vendor: 'Microsoft', type: 'os_patch', products: ['Windows 10 Enterprise LTSC', 'Windows 10 IoT Enterprise LTSC'], applicable: 'Builds before 2026-08', target: '2026-08 CU',
    severity: 'high', vulns: ['win10'], match: mm(/Windows 10/, 'os'), installed: (a) => a.patchStatus === 'current', lifecycle: 'approved', method: 'automated', reboot: true, downtime: 15, released: 64,
    qualified: 'qualified', compat: 'compatible_with_conditions', prereq: 'WinCC hosts: stop runtime and archive before reboot.', guidance: 'Siemens compatibility tool confirms WinCC V7.5 SP2.', owner: 'vuln' },
  { key: 'w10oct', id: 'KB-DEMO-2026-10-W10LTSC', title: 'Windows 10 LTSC cumulative update (2026-10)', vendor: 'Microsoft', type: 'os_patch', products: ['Windows 10 Enterprise LTSC'], applicable: 'Builds before 2026-10', target: '2026-10 CU',
    severity: 'medium', vulns: [], match: mm(/Windows 10/, 'os'), lifecycle: 'available', method: 'automated', reboot: true, downtime: 15, released: 6, qualified: 'unknown', guidance: 'Await vendor qualification bulletins.', owner: 'vuln' },
  { key: 'wincc', id: 'WinCC V7.5 SP2 Upd 12', title: 'SIMATIC WinCC V7.5 SP2 Update 12', vendor: 'Siemens', type: 'application_update', products: ['SIMATIC WinCC V7.5'], applicable: '< Upd 12', target: 'WinCC V7.5 SP2 Upd 12',
    severity: 'high', adv: 'siemens_hmi', vulns: ['wincc'], match: mm(/WinCC V7\.5/), lifecycle: 'testing', method: 'manual', reboot: true, downtime: 30, released: 50, qualified: 'qualified', guidance: 'Runtime must be stopped; project re-opened in Graphics Designer after update.', owner: 'engineer' },
  { key: 'pi2023', id: 'PI Server 2023', title: 'AVEVA PI Server 2023 upgrade', vendor: 'AVEVA', type: 'application_update', products: ['PI Server 2018 SP3'], applicable: '2018 SP3 and earlier', target: 'PI Server 2023',
    severity: 'high', adv: 'aveva', vulns: ['pi'], match: mm(/PI Server/), lifecycle: 'under_review', method: 'vendor_assisted', reboot: true, downtime: 240, released: 150, qualified: 'qualified',
    prereq: 'SQL Server 2019+; PI AF backup; interface node compatibility review.', guidance: 'Major version upgrade — plan with integrator.', owner: 'admin' },
  { key: 'sp02', id: 'System Platform 2023 R2 P02', title: 'AVEVA System Platform 2023 R2 Patch 02', vendor: 'AVEVA', type: 'application_update', products: ['System Platform 2023 R2'], applicable: '2023 R2 / P01', target: '2023 R2 P02',
    severity: 'high', adv: 'aveva', vulns: ['aveva_sp'], match: mm(/System Platform/), lifecycle: 'approved', method: 'automated', reboot: true, downtime: 45, released: 80, qualified: 'qualified', guidance: 'Patch standby node first, fail over, then patch primary.', owner: 'engineer2' },
  { key: 'ign', id: 'Ignition 8.1.35', title: 'Ignition 8.1.35', vendor: 'Inductive Automation', type: 'application_update', products: ['Ignition 8.1'], applicable: '< 8.1.35', target: 'Ignition 8.1.35',
    severity: 'high', adv: 'inductive', vulns: ['ignition'], match: mm(/Ignition Gateway/), lifecycle: 'under_review', method: 'manual', reboot: false, downtime: 10, released: 25, qualified: 'unknown', guidance: 'Gateway backup (.gwbk) before upgrade; modules re-licensed automatically.', owner: 'admin' },
  { key: 'comfort', id: 'WinCC Comfort V18 runtime', title: 'SIMATIC Comfort Panel runtime V18', vendor: 'Siemens', type: 'firmware', products: ['SIMATIC Comfort Panels'], applicable: 'V16/V17', target: 'WinCC Comfort V18',
    severity: 'medium', adv: 'siemens_hmi', vulns: ['comfort'], match: mm(/Comfort/), lifecycle: 'available', method: 'manual', reboot: true, downtime: 15, released: 90, qualified: 'qualified', guidance: 'Requires TIA Portal V18 project migration.', owner: 'engineer2' },
  { key: 'rtu560', id: 'RTU500 Release 13.5', title: 'ABB RTU560 firmware Release 13.5', vendor: 'ABB', type: 'firmware', products: ['RTU560'], applicable: '< 13.5', target: 'Release 13.5',
    severity: 'low', vulns: ['rtu560'], match: mm(/RTU560/), lifecycle: 'available', method: 'manual', reboot: true, downtime: 10, released: 110, qualified: 'qualified', guidance: 'Load via RTUtil560.', owner: 'engineer2' },
  { key: 'defender', id: 'SIG-DEMO-2026-10', title: 'Vendor-qualified antivirus signature package (October)', vendor: 'Microsoft', type: 'vendor_package', products: ['Microsoft Defender (OT-qualified)'], applicable: 'All Windows OT hosts', target: 'Signatures 2026-10-14',
    severity: 'low', vulns: [], match: (a) => /Windows/.test(a.os ?? '') && a.management === 'managed', installed: (a) => !/Windows 7|2008/.test(a.os ?? ''), lifecycle: 'deployed', method: 'automated', reboot: false, downtime: 0,
    released: 6, qualified: 'qualified', guidance: 'Distributed from WSUS after vendor qualification bulletins.', owner: 'vuln' },
];

function coherent(lifecycle: string, compat?: string) {
  switch (lifecycle) {
    case 'available': return { compat: 'untested', test: 'not_started', approval: 'not_requested' };
    case 'under_review': return { compat: 'untested', test: 'not_started', approval: 'not_requested' };
    case 'testing': return { compat: 'in_testing', test: 'in_progress', approval: 'not_requested' };
    case 'rejected': return { compat: 'incompatible', test: 'failed', approval: 'not_requested' };
    default: return { compat: compat ?? 'compatible', test: 'passed', approval: 'approved' };
  }
}

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const assets: DemoAsset[] = (ctx.bag.assets as DemoAsset[]).filter((a) => a.lifecycle !== 'retired' && a.management !== 'unidentified');
  const byName: Record<string, DemoAsset> = ctx.bag.assetByName;
  const vulns: any[] = ctx.bag.vulns;
  const advIds: Record<string, string> = ctx.bag.advisories;
  const W: Record<string, any> = ctx.bag.windows;

  // ---- patches --------------------------------------------------------------------------------
  const P: Record<string, { id: string; ref: string; def: PatchDef; assets: DemoAsset[]; status: Map<string, string> }> = {};
  for (const d of PATCHES) {
    const c = coherent(d.lifecycle, d.compat);
    const released = ctx.daysAgo(d.released);
    const integrity = d.integrity ?? (d.lifecycle === 'available' ? 'unverified' : 'verified');
    const ref = await ctx.ref('PAT');
    const id = await ins(ctx.db, 'patches', {
      org_id: ctx.orgId, ref, patch_identifier: d.id, title: d.title, vendor: d.vendor, update_type: d.type, products: d.products, applicable_versions: d.applicable,
      target_version: d.target, severity: d.severity, advisory_id: d.adv ? advIds[d.adv] : null, release_date: day(released),
      package_source: d.type === 'os_patch' ? 'WSUS (OT) — upstream catalogue' : d.vendor === 'Microsoft' ? 'WSUS (OT)' : `${d.vendor} support portal (downloaded to NFD-WSUS-01 staging)`,
      integrity_status: integrity, checksum: integrity === 'verified' ? sha256(`${d.id}-${d.target}`) : null, prerequisites: d.prereq ?? null, reboot_required: d.reboot,
      downtime_minutes: d.downtime, vendor_guidance: d.guidance, vendor_qualified: d.qualified, compatibility_status: c.compat, test_status: c.test,
      deployment_method: d.method, approval_status: c.approval, lifecycle: d.lifecycle, owner_id: ctx.users[d.owner], created_at: addHours(released, 30), updated_at: ctx.daysAgo(r.int(0, 10)),
    });
    const matched = assets.filter(d.match);
    const status = new Map<string, string>();
    for (const a of matched) status.set(a.id, d.installed?.(a) ? 'installed' : 'missing');
    P[d.key] = { id, ref, def: d, assets: matched, status };
    const pv = vulns.filter((v) => d.vulns.includes(v.tpl));
    if (pv.length) await insMany(ctx.db, 'patch_vulnerabilities', pv.map((v) => ({ patch_id: id, vulnerability_id: v.id })), false);
  }

  // ---- patch tests ------------------------------------------------------------------------------
  const TESTS: { patch: string; env: string; equiv: string; outcome: string; accept: string; tester: string; signer?: string; days: number | null; findings?: string; plan: string }[] = [
    { patch: 'cl5580', env: 'Ashby engineering lab (1756 chassis)', equiv: 'Identical L83E controller, same I/O modules and AOI library', outcome: 'passed', accept: 'accepted', tester: 'engineer2', signer: 'approver', days: 30, plan: 'Flash, re-download project, run backwash sequence simulation for 8 h, compare cycle times.', findings: 'Pass. Note: add 30 s to backwash step 4 timer tolerance (condition recorded).' },
    { patch: 'cl5380', env: 'Northfield lab rack', equiv: 'Same catalogue number, firmware and add-on profiles', outcome: 'passed', accept: 'accepted', tester: 'engineer', signer: 'approver', days: 26, plan: 'Flash test controller, run filler sequence with simulated I/O.', findings: 'No deviations.' },
    { patch: 'm580', env: 'Vendor lab (Schneider)', equiv: 'Vendor reference rack, same CPU and communication modules', outcome: 'passed', accept: 'accepted', tester: 'engineer', signer: 'approver2', days: 60, plan: 'Vendor qualification + combustion control loop test.', findings: 'Passed. Application password must be re-entered.' },
    { patch: 'iosxe', env: 'Northfield network lab', equiv: 'IE-3400 spare with production config', outcome: 'passed', accept: 'accepted', tester: 'analyst', signer: 'approver', days: 22, plan: 'Upgrade, verify REP ring failover < 50 ms, SPAN to collectors.', findings: 'Passed; reload took 9 min.' },
    { patch: 'forti729', env: 'Staging (spare FortiGate Rugged)', equiv: 'Spare unit with exported production policy', outcome: 'passed', accept: 'accepted', tester: 'analyst2', signer: 'approver', days: 28, plan: 'Policy hit counts and VPN-disabled verification.', findings: 'No issues.' },
    { patch: 'hios', env: 'Ashby spare ring', equiv: 'Two spare RSP25 in lab ring', outcome: 'passed', accept: 'accepted', tester: 'engineer2', signer: 'approver', days: 50, plan: 'Upgrade, ring recovery test.', findings: 'No issues.' },
    { patch: 'nport', env: 'Northfield lab', equiv: 'Spare NPort 5650 with analyser simulator', outcome: 'passed', accept: 'accepted', tester: 'engineer', signer: 'approver', days: 18, plan: 'Upgrade, Telnet disabled, serial passthrough soak test 24 h.', findings: 'Passed.' },
    { patch: 'ws2019', env: 'Virtual staging (cloned VMs)', equiv: 'Clones of SCADA, historian and DC servers', outcome: 'passed', accept: 'accepted', tester: 'vuln', signer: 'approver', days: 28, plan: 'Install, reboot, verify services and OPC connectivity.', findings: 'Passed.' },
    { patch: 'w10aug', env: 'HMI test bench', equiv: 'IPC677E with WinCC V7.5 SP2 Upd 9 runtime', outcome: 'passed', accept: 'accepted', tester: 'engineer', signer: 'approver2', days: 40, plan: 'Install, 24 h runtime soak, alarm archive verification.', findings: 'Passed with condition: stop runtime before installation.' },
    { patch: 'sp02', env: 'Ashby standby node (offline)', equiv: 'Standby SCADA node isolated', outcome: 'passed', accept: 'accepted', tester: 'engineer2', signer: 'approver', days: 20, plan: 'Patch standby, fail-over test.', findings: 'Passed.' },
    { patch: 'ac800', env: 'ABB vendor lab', equiv: 'Vendor reference system 800xA 6.1.1', outcome: 'passed', accept: 'accepted', tester: 'engineer', signer: 'approver2', days: 35, plan: 'Vendor factory test + online upgrade rehearsal.', findings: 'Online upgrade only for redundant pairs — RX-DCS-03 needs a shutdown.' },
    { patch: 'oncell', env: 'Ashby telemetry lab', equiv: 'Spare OnCell with same LTE module revision', outcome: 'failed', accept: 'rejected', tester: 'engineer2', days: 55, plan: 'Upgrade and 72 h telemetry soak.', findings: 'LTE module lost registration after upgrade and could not be recovered remotely. Vendor case opened.' },
    { patch: 'wincc', env: 'HMI test bench', equiv: 'IPC677E clone of RX-HMI-01', outcome: 'passed_with_issues', accept: 'pending', tester: 'engineer', days: 4, plan: 'Install update, verify trends and web navigator.', findings: 'Two faceplates show a rendering glitch at 125 % scaling.' },
    { patch: 'pv7', env: 'Northfield lab', equiv: 'Spare 2711P-T15C22D9P', outcome: 'failed', accept: 'rejected', tester: 'engineer', days: 21, plan: 'Upgrade runtime, load recompiled .mer.', findings: 'First attempt failed: project recompiled with wrong runtime version. Retest scheduled.' },
    { patch: 'pv7', env: 'Northfield lab', equiv: 'Spare 2711P-T15C22D9P', outcome: 'in_progress', accept: 'pending', tester: 'engineer', days: 2, plan: 'Retest with correctly recompiled .mer.' },
    { patch: 's7fw', env: 'Northfield lab (S7-1500 test rack)', equiv: 'CPU 1516-3 PN/DP with test I/O', outcome: 'in_progress', accept: 'pending', tester: 'engineer', days: 3, plan: 'Firmware update, F-signature unaffected check, 48 h soak.' },
    { patch: 'deltav', env: 'Emerson lab (remote)', equiv: 'Vendor DeltaV 14.3.1 reference system', outcome: 'planned', accept: 'pending', tester: 'engineer', days: null, plan: 'Vendor applies hotfix to reference system; we witness.' },
    { patch: 'ws2016', env: 'Virtual staging', equiv: 'Clone of NFD-WSUS-01', outcome: 'planned', accept: 'pending', tester: 'vuln', days: null, plan: 'Install CU, verify WSUS sync.' },
  ];
  for (const t of TESTS) {
    const tested = t.days !== null ? ctx.daysAgo(t.days, 8) : null;
    const signed = t.signer && tested ? addHours(tested, r.int(20, 60)) : null;
    await ins(ctx.db, 'patch_tests', {
      org_id: ctx.orgId, ref: await ctx.ref('TST'), patch_id: P[t.patch].id, environment: t.env, target_equivalence: t.equiv, dependencies: P[t.patch].def.prereq ?? null,
      test_plan: t.plan, outcome: t.outcome, findings: t.findings ?? null, operational_acceptance: t.accept, tested_by: ctx.users[t.tester], tested_at: t.outcome === 'planned' ? null : tested,
      signed_off_by: signed ? ctx.users[t.signer!] : null, signed_off_at: signed, created_at: tested ? addDays(tested, -3) : ctx.daysAgo(2), updated_at: signed ?? tested ?? ctx.daysAgo(1),
    });
  }

  // ---- rollback plans --------------------------------------------------------------------------
  const RB: { patch: string; title: string; sup: string; prereq: string; steps: string; verify: string; mins: number; eng: string; status: string; validated?: number }[] = [
    { patch: 's7fw', title: 'S7-1500 firmware V3.0.3 rollback', sup: 'partial', prereq: 'Previous firmware file (V2.9.4) on SIMATIC memory card; project archived in TIA Portal V18; spare memory card pre-loaded.', steps: '1. Set CPU to STOP\n2. Load previous firmware via TIA Portal online & diagnostics\n3. Download archived project\n4. Restart and verify', verify: 'CPU RUN, no diagnostic buffer errors, HMI tags updating, reactor interlocks tested.', mins: 45, eng: 'engineer', status: 'draft' },
    { patch: 'cl5580', title: 'ControlLogix 5580 firmware rollback to 34.012/33.011', sup: 'yes', prereq: 'Previous firmware kit in ControlFLASH Plus; ACD backup from BAK record; spare L83E on site.', steps: '1. PROG mode\n2. ControlFLASH previous revision\n3. Download ACD backup\n4. RUN', verify: 'All I/O connections OK; backwash sequence dry run.', mins: 30, eng: 'engineer2', status: 'validated', validated: 28 },
    { patch: 'cl5380', title: 'CompactLogix 5380 firmware rollback', sup: 'yes', prereq: 'ACD backup and previous firmware revision kit.', steps: '1. PROG mode\n2. Flash previous revision\n3. Download ACD\n4. RUN', verify: 'Filler cycle test.', mins: 25, eng: 'engineer', status: 'validated', validated: 25 },
    { patch: 'm580', title: 'Modicon M580 firmware downgrade', sup: 'partial', prereq: 'SV 4.10 image retained; application archive (.STA) from backup; downgrade requires Schneider support case for signed image.', steps: '1. STOP CPU\n2. Automation Device Maintenance downgrade\n3. Restore application\n4. Re-enter application password', verify: 'Boiler combustion loop in AUTO; flame safeguard healthy.', mins: 60, eng: 'engineer', status: 'validated', validated: 58 },
    { patch: 'iosxe', title: 'IOS-XE rollback via install rollback', sup: 'yes', prereq: 'Rollback point created automatically by install commit.', steps: '1. install rollback to committed\n2. reload\n3. verify ring', verify: 'REP ring complete; SPAN sessions active.', mins: 20, eng: 'admin', status: 'validated', validated: 21 },
    { patch: 'forti729', title: 'FortiOS downgrade with config restore', sup: 'partial', prereq: 'Config backup encrypted; downgrade from 7.2.9 to 7.2.8 only with config restore.', steps: '1. Load 7.2.8 image\n2. Restore pre-upgrade config\n3. Verify policies', verify: 'Policy hit counters non-zero for historian replication.', mins: 30, eng: 'admin', status: 'validated', validated: 27 },
    { patch: 'nport', title: 'NPort firmware rollback', sup: 'yes', prereq: 'Previous firmware v3.11 and exported config.', steps: '1. Upload v3.11\n2. Import config', verify: 'Analyser data in DCS.', mins: 15, eng: 'engineer', status: 'validated', validated: 17 },
    { patch: 'ws2019', title: 'Windows Server CU uninstall', sup: 'yes', prereq: 'VM snapshot (virtual hosts) or Veeam image (physical).', steps: '1. wusa /uninstall\n2. Reboot\n3. Or restore snapshot', verify: 'Services running; OPC connections restored.', mins: 40, eng: 'vuln', status: 'validated', validated: 30 },
    { patch: 'w10aug', title: 'Windows 10 LTSC CU uninstall (HMI/EWS)', sup: 'yes', prereq: 'Veeam agent image taken within 24 h.', steps: '1. Uninstall update\n2. Reboot\n3. Restore image if runtime fails', verify: 'WinCC runtime starts; alarms acknowledged.', mins: 35, eng: 'engineer', status: 'validated', validated: 41 },
    { patch: 'ac800', title: '800xA RU4 / AC 800M firmware rollback', sup: 'no', prereq: 'Firmware downgrade not supported by vendor once controller firmware is committed; recovery is re-installation from full 800xA backup with ABB support.', steps: 'Restore full 800xA system backup and controller configuration with ABB service engineer.', verify: 'Full loop check of reaction trains.', mins: 480, eng: 'engineer', status: 'draft' },
    { patch: 'edr', title: 'EDR firmware rollback', sup: 'no', prereq: 'Firmware downgrade blocked by bootloader; rollback means replacing with pre-configured spare unit.', steps: 'Swap with pre-configured spare EDR (held in SIS cabinet store).', verify: 'SIS boundary allow-list matches baseline.', mins: 30, eng: 'admin', status: 'outdated', validated: 400 },
    { patch: 'sp02', title: 'System Platform patch rollback', sup: 'partial', prereq: 'Galaxy backup (.cab) and standby node snapshot.', steps: '1. Fail over to un-patched node\n2. Restore galaxy backup', verify: 'Water quality trends updating.', mins: 90, eng: 'engineer2', status: 'validated', validated: 20 },
  ];
  const rbIds: Record<string, string> = {};
  for (const b of RB) {
    rbIds[b.patch] = await ins(ctx.db, 'rollback_plans', {
      org_id: ctx.orgId, ref: await ctx.ref('RBK'), patch_id: P[b.patch].id, title: b.title, rollback_supported: b.sup, prerequisites: b.prereq, steps: b.steps,
      verification_criteria: b.verify, estimated_minutes: b.mins, engineer_id: ctx.users[b.eng], last_validated: b.validated ? day(ctx.daysAgo(b.validated)) : null, status: b.status,
      created_at: ctx.daysAgo((b.validated ?? 10) + 5),
    });
  }

  // ---- change requests -----------------------------------------------------------------------------
  interface CRDef { key: string; title: string; cat: string; type: string; site: string; window?: string; status: string; risk: string; safety: string; by: string; assets: string[];
    reason: string; approval?: 'approved' | 'pending' | 'rejected' | 'withdrawn' | 'invalidated+pending'; decisions?: ApprovalDecision[]; created: number }
  const names = (...n: string[]) => n.map((x) => byName[x]).filter(Boolean);
  const CRS: CRDef[] = [
    { key: 'cl5380', title: 'Upgrade CompactLogix 5380 firmware on Packaging Line 2', cat: 'normal', type: 'firmware', site: 'NFD', window: 'nfd_now', status: 'implementing', risk: 'medium', safety: 'not_required', by: 'engineer',
      assets: ['PK2-PLC-01', 'PK2-PLC-02', 'PK2-PLC-03'], reason: 'Remediate CIP fault vulnerability (high) on Line 2 controllers.', approval: 'approved', decisions: [{ by: 'admin', comment: 'Lab test TST passed.' }, { by: 'approver', comment: 'Line 2 changeover window agreed with production.' }], created: 12 },
    { key: 'cl5580', title: 'ControlLogix 5580 firmware 35.011 — Ashby filtration', cat: 'normal', type: 'firmware', site: 'ASH', window: 'ash_dst_nov', status: 'scheduled', risk: 'high', safety: 'completed', by: 'engineer2',
      assets: ['FL-PLC-01', 'FL-PLC-02', 'FL-PLC-04'], reason: 'Critical CIP vulnerability on filtration and dosing controllers.', approval: 'approved', decisions: [{ by: 'admin', comment: 'Rollback plan validated.' }, { by: 'approver2', comment: 'Dosing PLC: manual dosing cover arranged during the window.' }], created: 9 },
    { key: 'iosxe', title: 'IOS-XE 17.9.5 on Northfield industrial switches', cat: 'normal', type: 'firmware', site: 'NFD', window: 'nfd_pk2', status: 'failed', risk: 'medium', safety: 'not_required', by: 'analyst',
      assets: ['NFD-IES-03', 'NFD-IES-05', 'NFD-IES-06'], reason: 'Known-exploited web UI flaw on industrial switches.', approval: 'approved', decisions: [{ by: 'admin', comment: 'Web UI disabled as interim mitigation.' }, { by: 'approver', comment: 'OK during Line 2 weekend stop.' }], created: 20 },
    { key: 'ws2019', title: 'Windows Server 2019 CU (2026-09) — Port Kessel servers', cat: 'standard', type: 'patch', site: 'PKS', window: 'pks_sep', status: 'completed', risk: 'low', safety: 'not_required', by: 'vuln',
      assets: ['PKS-HIST-01', 'PKS-DC-01'], reason: 'Monthly OS patching.', approval: 'approved', decisions: [{ by: 'admin' }, { by: 'approver' }], created: 33 },
    { key: 'forti', title: 'FortiOS 7.2.9 on Northfield IT/OT boundary firewall', cat: 'normal', type: 'firmware', site: 'NFD', window: 'nfd_nov', status: 'submitted', risk: 'high', safety: 'not_required', by: 'analyst',
      assets: ['NFD-FW-01'], reason: 'Known-exploited SSL-VPN vulnerability on the IT/OT boundary.', approval: 'pending', decisions: [{ by: 'admin', comment: 'Technical plan reviewed; HA not available so a 10 minute outage is expected.' }], created: 2 },
    { key: 'nport', title: 'Disable Telnet and upgrade NPort serial servers', cat: 'standard', type: 'firmware', site: 'NFD', window: 'nfd_nov', status: 'approved', risk: 'low', safety: 'not_required', by: 'engineer',
      assets: ['UTL-SER-01', 'UTL-SER-02', 'UTL-SER-03'], reason: 'Default credentials / cleartext management finding.', approval: 'approved', decisions: [{ by: 'admin' }, { by: 'approver', comment: 'Analyser readings can be paused for 10 minutes each.' }], created: 6 },
    { key: 'ews4', title: 'Replace legacy engineering workstation NFD-EWS-04', cat: 'normal', type: 'other', site: 'NFD', status: 'draft', risk: 'medium', safety: 'not_required', by: 'engineer',
      assets: ['NFD-EWS-04'], reason: 'Windows 7 end of life; Step 7 V5.6 projects to be migrated to a supported host.', created: 4 },
    { key: 'rdp', title: 'Restrict RDP on NFD-FW-02 to jump host only', cat: 'normal', type: 'network', site: 'NFD', window: 'nfd_nov', status: 'rejected', risk: 'medium', safety: 'not_required', by: 'analyst2',
      assets: ['NFD-FW-02'], reason: 'Segmentation deviation: direct RDP from L3 to operator stations.', approval: 'rejected',
      decisions: [{ by: 'admin', comment: 'Rule set reviewed.' }, { by: 'approver2', reject: true, comment: 'Rejected — proposed rule also blocks the historian OPC path used by the reactor KPIs. Revise scope to RDP only and resubmit.' }], created: 10 },
    { key: 'hmipw', title: 'Rotate shared HMI operator passwords — Ashby', cat: 'standard', type: 'access', site: 'ASH', window: 'ash_dst_oct', status: 'completed', risk: 'low', safety: 'not_required', by: 'engineer2',
      assets: ['FL-HMI-01', 'FL-HMI-02', 'FL-HMI-03', 'DST-HMI-01', 'DST-HMI-02'], reason: 'Annual rotation of shared operator credentials.', approval: 'approved', decisions: [{ by: 'admin' }, { by: 'approver' }], created: 27 },
    { key: 'restore', title: 'Restore BH-PLC-04 application from verified backup', cat: 'normal', type: 'restore', site: 'NFD', window: 'nfd_utl', status: 'completed', risk: 'medium', safety: 'completed', by: 'engineer',
      assets: ['BH-PLC-04'], reason: 'Unauthorised logic change detected by configuration drift monitoring.', approval: 'approved', decisions: [{ by: 'admin' }, { by: 'approver2', comment: 'Fuel oil transfer on manual during restore.' }], created: 38 },
    { key: 'dnp3sa', title: 'Enable DNP3 Secure Authentication on intake RTUs', cat: 'normal', type: 'configuration', site: 'ASH', window: 'ash_int_cxl', status: 'cancelled', risk: 'medium', safety: 'not_required', by: 'engineer2',
      assets: ['INT-RTU-01', 'INT-RTU-02', 'INT-RTU-03'], reason: 'Mitigate unauthenticated DNP3 control.', approval: 'withdrawn', created: 18 },
    { key: 'cell', title: 'Emergency: disconnect unapproved cellular router DST-4G-01', cat: 'emergency', type: 'network', site: 'ASH', status: 'approved', risk: 'high', safety: 'completed', by: 'analyst',
      assets: ['DST-4G-01', 'DST-PLC-01'], reason: 'Unapproved internet path into distribution control (incident).', approval: 'approved', decisions: [{ by: 'admin', comment: 'Emergency change — retrospective CAB.', hoursAfter: 1 }, { by: 'approver', comment: 'Pump P-201 to local control during removal.', hoursAfter: 2 }], created: 1 },
    { key: 'm580', title: 'Modicon M580 firmware SV 4.20 — boilers B-1 and feedwater', cat: 'normal', type: 'firmware', site: 'NFD', window: 'nfd_nov', status: 'submitted', risk: 'high', safety: 'required', by: 'engineer',
      assets: ['BH-PLC-01', 'BH-PLC-03'], reason: 'Critical authentication bypass on boiler controllers.', approval: 'invalidated+pending', created: 8 },
  ];
  const crs: Record<string, any> = {};
  for (const c of CRS) {
    const created = ctx.daysAgo(c.created, 6);
    const win = c.window ? W[c.window] : null;
    const assetIds = names(...c.assets).map((a) => a.id);
    const plan = { implementation: `Follow vendor procedure; ${c.type === 'firmware' ? 'one device at a time with post-checks' : 'apply change and verify'}.`, validation: 'Operator acceptance, post-change configuration snapshot, backup taken.', recovery: 'Execute linked rollback plan / restore last verified backup.' };
    const payload = { title: c.title, type: c.type, assetIds, windowId: win?.id ?? null, plan };
    const ref = await ctx.ref('CR');
    const id = await ins(ctx.db, 'change_requests', {
      org_id: ctx.orgId, ref, title: c.title, category: c.cat, change_type: c.type, scope: c.assets.join(', '), reason: c.reason,
      impact: c.risk === 'high' ? 'Controlled process unavailable during the change; operations on manual or standby.' : 'Minimal — redundant path or line stopped.',
      implementation_plan: plan.implementation, validation_plan: plan.validation, recovery_plan: plan.recovery, window_id: win?.id ?? null, site_id: ctx.sites[c.site].id,
      asset_ids: assetIds, risk_level: c.risk, safety_review: c.safety, status: c.status, requested_by: ctx.users[c.by], payload_hash: null,
      created_at: created, updated_at: ctx.daysAgo(Math.max(0, c.created - 2)),
    });
    crs[c.key] = { id, ref, site: c.site, status: c.status, title: c.title, type: c.type, assetIds };
    const base = { subjectType: 'change_request', subjectId: id, subjectRef: ref, title: `${ref}: ${c.title}`, summary: c.reason, siteId: ctx.sites[c.site].id, requestedBy: c.by };
    if (c.approval === 'invalidated+pending') {
      const oldPayload = { ...payload, assetIds: assetIds.slice(0, 1) };
      await makeApproval(ctx, { ...base, payload: oldPayload, createdAt: created, status: 'invalidated', decisions: [{ by: 'admin', comment: 'OK for BH-PLC-01.' }],
        endedAt: addHours(created, 50), endComment: 'Scope changed: BH-PLC-03 added to the change. Approval invalidated automatically.' });
      await makeApproval(ctx, { ...base, payload, createdAt: addHours(created, 51), status: 'pending' });
    } else if (c.approval) {
      await makeApproval(ctx, { ...base, payload, createdAt: addHours(created, 2), status: c.approval, decisions: c.decisions ?? [],
        endedAt: c.approval === 'withdrawn' ? addHours(created, 60) : undefined });
    }
    await ctx.db.query(`UPDATE change_requests SET payload_hash = (SELECT payload_hash FROM approvals WHERE subject_id = $1 ORDER BY created_at DESC LIMIT 1) WHERE id = $1`, [id]);
  }
  ctx.bag.changeRequests = crs;

  // ---- deployments ------------------------------------------------------------------------------
  interface DepDef { key: string; title: string; patch: string; cr?: string; window?: string; site: string; method: 'automated' | 'manual' | 'vendor_assisted'; status: string;
    targets: { asset: string; status: string; log?: string; post?: string }[]; approval?: 'approved' | 'pending' | 'invalidated'; createdBy: string; executedBy?: string }
  const DEPS: DepDef[] = [
    { key: 'ws2019_pks', title: 'Windows Server 2019 CU 2026-09 — Port Kessel', patch: 'ws2019', cr: 'ws2019', window: 'pks_sep', site: 'PKS', method: 'automated', status: 'completed', approval: 'approved', createdBy: 'vuln', executedBy: 'admin',
      targets: [{ asset: 'PKS-HIST-01', status: 'succeeded' }, { asset: 'PKS-DC-01', status: 'succeeded' }] },
    { key: 'w10_pks', title: 'Windows 10 LTSC CU 2026-08 — Port Kessel engineering workstations', patch: 'w10aug', window: 'pks_sep', site: 'PKS', method: 'automated', status: 'completed', approval: 'approved', createdBy: 'vuln', executedBy: 'admin',
      targets: [{ asset: 'PKS-EWS-01', status: 'succeeded' }, { asset: 'PKS-EWS-02', status: 'succeeded' }] },
    { key: 'hios_ash', title: 'HiOS 09.1.00 — Ashby distribution ring switches', patch: 'hios', window: 'ash_fl', site: 'ASH', method: 'manual', status: 'completed', approval: 'approved', createdBy: 'engineer2', executedBy: 'engineer2',
      targets: [{ asset: 'ASH-HIR-01', status: 'manual_confirmed' }, { asset: 'ASH-HIR-02', status: 'manual_confirmed' }] },
    { key: 'forti_ash', title: 'FortiOS 7.2.9 — Ashby boundary firewall', patch: 'forti729', window: 'ash_fl', site: 'ASH', method: 'manual', status: 'completed', approval: 'approved', createdBy: 'analyst', executedBy: 'engineer2',
      targets: [{ asset: 'ASH-FW-01', status: 'manual_confirmed' }] },
    { key: 'm580_b2', title: 'Modicon M580 SV 4.20 — Boiler B-2', patch: 'm580', window: 'nfd_utl', site: 'NFD', method: 'manual', status: 'completed', approval: 'approved', createdBy: 'engineer', executedBy: 'engineer',
      targets: [{ asset: 'BH-PLC-02', status: 'manual_confirmed' }] },
    { key: 'iosxe_nfd', title: 'IOS-XE 17.9.5 — Northfield industrial switches', patch: 'iosxe', cr: 'iosxe', window: 'nfd_pk2', site: 'NFD', method: 'automated', status: 'failed', approval: 'approved', createdBy: 'analyst', executedBy: 'admin',
      targets: [{ asset: 'NFD-IES-03', status: 'succeeded' }, { asset: 'NFD-IES-05', status: 'failed' }, { asset: 'NFD-IES-06', status: 'skipped' }] },
    { key: 'cl5380_pk2', title: 'CompactLogix 5380 firmware 34.014 — Packaging Line 2', patch: 'cl5380', cr: 'cl5380', window: 'nfd_now', site: 'NFD', method: 'manual', status: 'running', approval: 'approved', createdBy: 'engineer', executedBy: 'engineer',
      targets: [{ asset: 'PK2-PLC-01', status: 'manual_confirmed' }, { asset: 'PK2-PLC-02', status: 'running' }, { asset: 'PK2-PLC-03', status: 'manual_pending' }] },
    { key: 'cl5580_ash', title: 'ControlLogix 5580 firmware 35.011 — Ashby filtration', patch: 'cl5580', cr: 'cl5580', window: 'ash_dst_nov', site: 'ASH', method: 'manual', status: 'approved', approval: 'approved', createdBy: 'engineer2',
      targets: [{ asset: 'FL-PLC-01', status: 'pending' }, { asset: 'FL-PLC-02', status: 'pending' }, { asset: 'FL-PLC-04', status: 'pending' }] },
    { key: 'nport_nfd', title: 'NPort firmware v3.12 — Northfield utilities', patch: 'nport', cr: 'nport', window: 'nfd_nov', site: 'NFD', method: 'manual', status: 'queued', approval: 'approved', createdBy: 'engineer',
      targets: [{ asset: 'UTL-SER-01', status: 'pending' }, { asset: 'UTL-SER-02', status: 'pending' }, { asset: 'UTL-SER-03', status: 'pending' }] },
    { key: 'forti_nfd', title: 'FortiOS 7.2.9 — Northfield IT/OT boundary firewall', patch: 'forti729', cr: 'forti', window: 'nfd_nov', site: 'NFD', method: 'manual', status: 'pending_approval', approval: 'pending', createdBy: 'analyst',
      targets: [{ asset: 'NFD-FW-01', status: 'pending' }] },
    { key: 'ac800_ta', title: 'System 800xA RU4 / AC 800M 6.1.1-3 — turnaround', patch: 'ac800', window: 'nfd_turnaround', site: 'NFD', method: 'vendor_assisted', status: 'draft', approval: 'invalidated', createdBy: 'engineer',
      targets: [{ asset: 'RX-DCS-01', status: 'pending' }, { asset: 'RX-DCS-02', status: 'pending' }, { asset: 'RX-DCS-03', status: 'pending' }, { asset: 'SYN-SCADA-01', status: 'pending' }, { asset: 'SYN-SCADA-02', status: 'pending' }] },
    { key: 'sp02_ash', title: 'System Platform 2023 R2 P02 — Ashby SCADA', patch: 'sp02', window: 'ash_int_cxl', site: 'ASH', method: 'automated', status: 'cancelled', approval: 'approved', createdBy: 'engineer2',
      targets: [{ asset: 'ASH-SCADA-02', status: 'cancelled' }, { asset: 'ASH-SCADA-01', status: 'cancelled' }] },
  ];
  const deps: Record<string, any> = {};
  for (const d of DEPS) {
    const win = d.window ? W[d.window] : null;
    const patch = P[d.patch];
    const tgts = d.targets.map((t) => ({ ...t, a: byName[t.asset] })).filter((t) => t.a);
    const created = win ? addDays(win.starts, -r.int(5, 9)) : ctx.daysAgo(3);
    const createdIso = created > ctx.daysAgo(3) ? ctx.daysAgo(r.int(3, 6), 6) : created;
    const isFw = patch.def.type === 'firmware';
    const plan = {
      prechecks: [isFw ? 'Verified backup of current program/configuration exists (≤ 24 h)' : 'System image or snapshot taken (≤ 24 h)', 'No active critical process alarms', 'Shift supervisor permission-to-work issued',
        ...(isFw ? ['Controller key switch / mode confirmed with operations'] : ['Services healthy before change'])],
      steps: isFw ? [`Place device in maintenance / PROG mode`, `Load ${patch.def.target} using vendor tool`, 'Verify firmware revision', 'Restore program/configuration if required', 'Return to RUN']
        : ['Stage update from WSUS (OT)', 'Install update', 'Reboot', 'Verify services'],
      successCriteria: [`Device reports ${patch.def.target}`, 'I/O and communications healthy', 'Operator acceptance recorded'],
      abortCriteria: ['Process upset or unplanned trip', 'Device fails to return to RUN within 15 minutes', 'Loss of view at HMI > 5 minutes'],
      backupConfirmed: d.status !== 'draft', expectedDowntimeMinutes: patch.def.downtime, dependencies: patch.def.prereq ?? 'None',
    };
    const payload = { patchId: patch.id, targetAssetIds: tgts.map((t) => t.a.id), windowId: win?.id ?? null, method: d.method, plan };
    const executed = ['completed', 'failed', 'running'].includes(d.status);
    const started = executed && win ? (d.status === 'running' ? new Date(ctx.now.getTime() - 70 * 60_000).toISOString() : addHours(win.starts, 0.5)) : null;
    const finished = executed && d.status !== 'running' && started ? addHours(started, 1 + tgts.length * 0.6) : null;
    const ref = await ctx.ref('DEP');
    const id = await ins(ctx.db, 'deployments', {
      org_id: ctx.orgId, ref, title: d.title, patch_id: patch.id, change_request_id: d.cr ? crs[d.cr].id : null, window_id: win?.id ?? null, rollback_plan_id: rbIds[d.patch] ?? null,
      site_id: ctx.sites[d.site].id, method: d.method, plan: J(plan), status: d.status, idempotency_key: `dep-${ref.toLowerCase()}-${sha256(ref + d.patch).slice(0, 10)}`,
      executed_by: executed ? ctx.users[d.executedBy!] : null, simulated: executed, started_at: started, finished_at: finished, created_by: ctx.users[d.createdBy],
      created_at: createdIso, updated_at: finished ?? started ?? createdIso,
    });
    deps[d.key] = { id, ref, status: d.status, site: d.site, patch: d.patch };
    // targets
    const trows = tgts.map((t, i) => {
      const ts = started ? addHours(started, i * 0.6) : null;
      const te = ts && ['succeeded', 'failed', 'manual_confirmed', 'skipped'].includes(t.status) ? addHours(ts, 0.5) : null;
      const stamp = (iso: string | null, plus = 0) => (iso ? addHours(iso, plus).slice(11, 16) : '--:--');
      const log = !ts ? '' : [
        `[${stamp(ts)}] SIMULATED (demo) — no commands sent to ${t.a.name}`,
        `[${stamp(ts)}] Pre-checks: backup verified, no active critical alarms, permit-to-work ${d.cr ? crs[d.cr].ref : 'n/a'}`,
        ...(t.status === 'skipped' ? [`[${stamp(ts)}] Skipped: previous target failed and abort criteria met`] : [
          `[${stamp(ts, 0.1)}] ${isFw ? `Transferring ${patch.def.target} image` : 'Installing update'} (${d.method})`,
          ...(t.status === 'failed' ? [`[${stamp(ts, 0.3)}] ERROR: image verification failed after reload — device booted previous image`, `[${stamp(ts, 0.4)}] Rollback: install rollback to committed (automatic)`]
            : t.status === 'running' || t.status === 'manual_pending' ? [`[${stamp(ts, 0.2)}] ${t.status === 'running' ? 'Waiting for controller to return to RUN…' : 'Awaiting engineer confirmation'}`]
            : [`[${stamp(ts, 0.3)}] Device reports ${patch.def.target}`, `[${stamp(ts, 0.45)}] Post-checks passed`]),
        ]),
      ].join('\n');
      const post = t.status === 'succeeded' || t.status === 'manual_confirmed' ? `${patch.def.target} confirmed; communications healthy; operator acceptance by shift supervisor.`
        : t.status === 'failed' ? 'Device on previous firmware after automatic rollback; ring healthy. Root cause: corrupted image transfer over slow uplink.' : null;
      return { org_id: ctx.orgId, deployment_id: id, asset_id: t.a.id, status: t.status, started_at: ts && t.status !== 'manual_pending' ? ts : null, finished_at: te, log, postcheck: post,
        attempts: t.status === 'failed' ? 2 : ts ? 1 : 0, position: i,
        confirmed_by: t.status === 'manual_confirmed' && d.executedBy ? ctx.users[d.executedBy] : null };
    });
    await insMany(ctx.db, 'deployment_targets', trows, false);
    // patch asset status follows deployment outcomes
    for (const t of tgts) {
      const st = t.status === 'succeeded' || t.status === 'manual_confirmed' ? 'installed' : t.status === 'failed' ? 'failed' : ['pending', 'running', 'manual_pending'].includes(t.status) ? 'pending' : null;
      if (st) patch.status.set(t.a.id, st);
      if (st === 'installed') {
        if (isFw) await ctx.db.query(`UPDATE assets SET firmware = $2 WHERE id = $1`, [t.a.id, patch.def.target]);
        else await ctx.db.query(`UPDATE assets SET patch_status = 'current' WHERE id = $1`, [t.a.id]);
        const vIds = vulns.filter((v) => patch.def.vulns.includes(v.tpl)).map((v) => v.id);
        if (vIds.length) await ctx.db.query(`UPDATE vulnerability_assets SET status = 'remediated' WHERE asset_id = $1 AND vulnerability_id = ANY($2::uuid[]) AND status = 'affected'`, [t.a.id, vIds]);
      }
    }
    // approvals
    if (d.approval) {
      const base = { subjectType: 'deployment', subjectId: id, subjectRef: ref, title: `${ref}: ${d.title}`, summary: `${tgts.length} target(s) · ${d.method} · ${win?.title ?? 'no window'}`,
        siteId: ctx.sites[d.site].id, requestedBy: d.createdBy };
      const ops = d.site === 'NFD' && /M580|800xA/.test(d.title) ? 'approver2' : 'approver';
      let apId: string;
      if (d.approval === 'invalidated') {
        apId = await makeApproval(ctx, { ...base, payload: { ...payload, targetAssetIds: payload.targetAssetIds.slice(0, 2) }, createdAt: createdIso, status: 'invalidated',
          decisions: [{ by: 'admin', comment: 'Plan reviewed with ABB.' }, { by: 'approver2', comment: 'Approved for the redundant pair only.' }],
          endedAt: addHours(createdIso, 40), endComment: 'Plan changed after approval (RX-DCS-03 and 800xA servers added). Re-approval required.' });
      } else if (d.approval === 'pending') {
        apId = await makeApproval(ctx, { ...base, payload, createdAt: ctx.daysAgo(1, 5), status: 'pending', decisions: [{ by: 'admin', comment: 'Security review complete; SSL-VPN to be disabled post-upgrade.' }] });
      } else {
        apId = await makeApproval(ctx, { ...base, payload, createdAt: createdIso, status: 'approved',
          decisions: [{ by: 'admin', comment: 'Security review OK.' }, { by: ops, comment: 'Operations sign-off; window constraints acknowledged.' }] });
      }
      await ctx.db.query(`UPDATE deployments SET approval_id = $2 WHERE id = $1`, [id, apId]);
    }
  }
  ctx.bag.deployments = deps;

  // ---- patch_assets ----------------------------------------------------------------------------
  const pa: Record<string, unknown>[] = [];
  for (const p of Object.values(P)) {
    for (const a of p.assets) {
      const st = p.status.get(a.id)!;
      pa.push({ org_id: ctx.orgId, patch_id: p.id, asset_id: a.id, status: p.def.lifecycle === 'superseded' && st === 'missing' ? 'not_applicable' : st,
        installed_version: st === 'installed' ? p.def.target : (a.firmware ?? a.os) });
    }
  }
  await insMany(ctx.db, 'patch_assets', pa, false);
  ctx.bag.patches = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, { id: v.id, ref: v.ref, title: v.def.title, lifecycle: v.def.lifecycle }]));
}
