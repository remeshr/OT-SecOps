import type { DemoCtx } from '../demo.js';
import { addHours, day, ins, insMany, makeApproval, type DemoAsset } from './00_helpers.js';

interface RiskDef {
  key: string; title: string; cat: string; site: string | null; scenario: string; L: number; I: number; rL: number | null; rI: number | null;
  s: number; p: number; e: number; b: number; controls: string; treatment: string; status: string; owner: string; review: number; assets: string[]; ageMonths: number; incident?: string;
  safetyNotes?: string; accepted?: boolean;
}

const R: RiskDef[] = [
  { key: 'ews_logic', title: 'Unauthorised logic change through legacy engineering workstation', cat: 'Cyber-physical', site: 'NFD', scenario: 'Malware or an insider uses NFD-EWS-04 (Windows 7) to download modified logic to Reactor Hall controllers.',
    L: 4, I: 5, rL: 3, rI: 5, s: 5, p: 4, e: 3, b: 4, controls: 'S7 download detection, EWS isolated after incident, CPU protection level on 4/6 CPUs.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'engineer', review: -12, assets: ['NFD-EWS-04', 'RX-PLC-01', 'RX-PLC-02'], ageMonths: 14, incident: 'INC1' },
  { key: 'ransom', title: 'Ransomware spreading from legacy Windows hosts into supervisory layer', cat: 'Ransomware', site: 'ASH', scenario: 'Commodity ransomware enters through a legacy EWS and encrypts SCADA servers, causing loss of view of treatment and distribution.',
    L: 4, I: 5, rL: 3, rI: 4, s: 3, p: 5, e: 4, b: 5, controls: 'Egress blocked, AppLocker on SCADA servers, offline backups weekly.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'engineer2', review: 20, assets: ['ASH-EWS-03', 'ASH-SCADA-01', 'ASH-SCADA-02', 'ASH-TLM-01'], ageMonths: 12, incident: 'INC2' },
  { key: 'vendor', title: 'Uncontrolled vendor remote access to control systems', cat: 'Remote access', site: null, scenario: 'Vendors connect outside approved windows or through unmanaged paths (cellular routers, shared accounts).',
    L: 4, I: 4, rL: 3, rI: 4, s: 3, p: 4, e: 2, b: 4, controls: 'Remote access platform with recording; access requests time-bound; quarterly vendor review.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'analyst2', review: 35, assets: ['DST-4G-01', 'PKS-SCADA-01', 'NFD-JMP-01'], ageMonths: 18, incident: 'INC3' },
  { key: 'sis', title: 'Compromise of reactor safety instrumented system engineering path', cat: 'Cyber-physical', site: 'NFD', scenario: 'An attacker with access to the SIS engineering workstation modifies Triconex logic while the keyswitch is in PROGRAM.',
    L: 2, I: 5, rL: 1, rI: 5, s: 5, p: 5, e: 5, b: 5, controls: 'Keyswitch in RUN, SIS firewall allow-list, permit-to-work, TriStation detection rule.', treatment: 'accept', status: 'accepted', owner: 'approver2', review: 75, assets: ['RX-SIS-01', 'RX-SIS-02', 'NFD-SISFW-01'], ageMonths: 20, accepted: true,
    safetyNotes: 'HAZOP-linked review completed: residual likelihood rare given keyswitch control; SIS proof-test interval unchanged. Re-review at turnaround.' },
  { key: 'flat', title: 'Insufficient segmentation between L3 and L1 at Port Kessel', cat: 'Segmentation', site: 'PKS', scenario: 'Flat network allows L3 hosts (domain controller) to reach controllers directly.',
    L: 4, I: 3, rL: null, rI: null, s: 1, p: 4, e: 0, b: 3, controls: 'None beyond VLANs.', treatment: 'undecided', status: 'open', owner: 'admin', review: -40, assets: ['PKS-DC-01', 'HAL-PLC-01'], ageMonths: 5 },
  { key: 'eol', title: 'End-of-life controllers without vendor fixes (S7-300, MicroLogix, M340)', cat: 'Legacy systems', site: null, scenario: 'Publicly known vulnerabilities in unsupported controllers are exploited; no patches will be released.',
    L: 3, I: 4, rL: 3, rI: 3, s: 2, p: 4, e: 2, b: 3, controls: 'Allow-list firewall rules, monitoring, replacement budget requested.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'engineer', review: 60, assets: ['DST-PLC-01', 'DST-PLC-02', 'UTL-PLC-01', 'BH-PLC-04'], ageMonths: 24 },
  { key: 'supply', title: 'Compromised vendor firmware or software package', cat: 'Supply chain', site: null, scenario: 'A tampered firmware image is installed during patching.',
    L: 2, I: 5, rL: 1, rI: 5, s: 3, p: 4, e: 2, b: 4, controls: 'Checksum verification of every package; vendor portal downloads only; lab testing.', treatment: 'mitigate', status: 'open', owner: 'vuln', review: 90, assets: [], ageMonths: 10 },
  { key: 'insider', title: 'Malicious or negligent insider with engineering privileges', cat: 'Insider', site: null, scenario: 'An engineer makes unapproved changes or disables safeguards.',
    L: 2, I: 4, rL: 2, rI: 3, s: 3, p: 3, e: 2, b: 3, controls: 'Change management, configuration drift detection, individual accounts (partial).', treatment: 'mitigate', status: 'open', owner: 'ciso', review: 30, assets: [], ageMonths: 16 },
  { key: 'shared', title: 'Shared and default accounts on HMIs and network devices', cat: 'Insider', site: null, scenario: 'Shared credentials prevent attribution and are rarely rotated; factory defaults remain on serial servers.',
    L: 4, I: 3, rL: null, rI: null, s: 2, p: 3, e: 1, b: 3, controls: 'Annual rotation (partial).', treatment: 'mitigate', status: 'open', owner: 'analyst', review: -8, assets: ['UTL-SER-01', 'UTL-SER-02', 'FL-HMI-01'], ageMonths: 7 },
  { key: 'historian', title: 'Integrity of regulatory water-quality data', cat: 'Data integrity', site: 'ASH', scenario: 'Historian data used for regulatory reporting is altered or lost.',
    L: 2, I: 4, rL: 2, rI: 3, s: 2, p: 1, e: 4, b: 4, controls: 'Daily backup, audit trail on historian, read-only regulator export.', treatment: 'mitigate', status: 'open', owner: 'engineer2', review: 110, assets: ['ASH-HIST-01'], ageMonths: 9 },
  { key: 'collector', title: 'Loss of monitoring visibility at remote sites', cat: 'Availability', site: 'PKS', scenario: 'Collector outages leave sites unmonitored for days.',
    L: 3, I: 3, rL: 2, rI: 3, s: 0, p: 1, e: 0, b: 2, controls: 'Heartbeat alerting; compensating firewall log review.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'admin', review: 15, assets: [], ageMonths: 3, incident: 'INC6' },
  { key: 'thirdparty', title: 'Integrator retains undocumented access after project close', cat: 'Third party', site: 'ASH', scenario: 'Integrator equipment or accounts remain after commissioning.',
    L: 3, I: 4, rL: null, rI: null, s: 3, p: 4, e: 2, b: 3, controls: 'Project close checklist (not enforced).', treatment: 'undecided', status: 'identified', owner: 'engineer2', review: 14, assets: ['DST-4G-01'], ageMonths: 1 },
  { key: 'boundary', title: 'Exploitation of IT/OT boundary firewall vulnerabilities', cat: 'Segmentation', site: null, scenario: 'Known-exploited firewall vulnerabilities allow an attacker to bypass the IT/OT boundary.',
    L: 4, I: 5, rL: 2, rI: 5, s: 3, p: 4, e: 2, b: 5, controls: 'SSL-VPN disabled at ASH; NFD upgrade pending approval; IPS signatures.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'admin', review: 25, assets: ['NFD-FW-01', 'ASH-FW-01', 'PKS-FW-01'], ageMonths: 4 },
  { key: 'boiler', title: 'Manipulation of boiler combustion control', cat: 'Cyber-physical', site: 'NFD', scenario: 'Unauthorised Modbus writes alter combustion air-trim, causing unsafe firing conditions until BMS trips.',
    L: 3, I: 5, rL: 2, rI: 4, s: 4, p: 4, e: 3, b: 3, controls: 'BMS (S7-1500F) independent; Modbus write detection; cell firewall planned.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'engineer', review: 45, assets: ['BH-PLC-01', 'BH-BMS-01'], ageMonths: 8,
    safetyNotes: undefined },
  { key: 'chlorine', title: 'Cyber attack on chlorine dosing & gas detection', cat: 'Cyber-physical', site: 'ASH', scenario: 'Manipulation of dosing PLC or chlorine gas safety controller.',
    L: 2, I: 5, rL: 2, rI: 4, s: 5, p: 3, e: 5, b: 4, controls: 'Hard-wired gas detection trip; dosing rate limits in field devices.', treatment: 'mitigate', status: 'open', owner: 'engineer2', review: 50, assets: ['FL-PLC-04', 'INT-SIS-01'], ageMonths: 11,
    safetyNotes: 'Reviewed with process safety: hard-wired high-chlorine trip is independent of PLC. Residual impact reduced from 5 to 4.' },
  { key: 'backup', title: 'Unrecoverable controller programs due to missing or untested backups', cat: 'Availability', site: null, scenario: 'Controllers cannot be restored after failure or attack because backups are missing, stale or untested.',
    L: 3, I: 4, rL: 2, rI: 4, s: 2, p: 5, e: 1, b: 4, controls: 'Backup policy per category; restore testing programme (partial coverage).', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'engineer', review: 5, assets: [], ageMonths: 15 },
  { key: 'wireless', title: 'Rogue wireless and IIoT devices on control networks', cat: 'Segmentation', site: 'NFD', scenario: 'Unmanaged IIoT gateways and contractor devices bridge networks.',
    L: 3, I: 3, rL: null, rI: null, s: 1, p: 2, e: 1, b: 2, controls: 'Passive new-device detection.', treatment: 'mitigate', status: 'open', owner: 'analyst', review: 70, assets: ['PK2-UNK-01', 'RX-WGW-02'], ageMonths: 2 },
  { key: 'dnp3', title: 'Unauthenticated DNP3 control of distribution assets', cat: 'Cyber-physical', site: 'ASH', scenario: 'Attacker on the telemetry network issues DNP3 operate commands to pumps.',
    L: 3, I: 4, rL: 2, rI: 4, s: 2, p: 4, e: 3, b: 3, controls: 'Master address filtering; private APN.', treatment: 'mitigate', status: 'treatment_in_progress', owner: 'engineer2', review: -3, assets: ['DST-RTU-01', 'DST-RTU-02', 'INT-RTU-01'], ageMonths: 6 },
  { key: 'cloud', title: 'Business reporting replica exposes process data', cat: 'Data integrity', site: 'NFD', scenario: 'The DMZ historian replica is compromised from IT, exposing recipes and production data.',
    L: 2, I: 2, rL: 1, rI: 2, s: 0, p: 1, e: 0, b: 3, controls: 'One-way replication, DMZ hardening.', treatment: 'accept', status: 'accepted', owner: 'admin', review: 160, assets: ['NFD-HIST-02'], ageMonths: 22, accepted: true },
  { key: 'usb', title: 'Removable media introduces malware to air-gapped segments', cat: 'Ransomware', site: null, scenario: 'Vendor USB sticks used on EWS and HMIs.',
    L: 3, I: 4, rL: 2, rI: 4, s: 2, p: 4, e: 1, b: 3, controls: 'USB kiosk scanning (NFD only); device control on HMIs (partial).', treatment: 'mitigate', status: 'open', owner: 'engineer', review: 40, assets: [], ageMonths: 13 },
  { key: 'closed1', title: 'SMBv1 enabled across Ashby engineering hosts', cat: 'Legacy systems', site: 'ASH', scenario: 'Wormable SMBv1 exploitation.',
    L: 3, I: 4, rL: 1, rI: 3, s: 1, p: 3, e: 1, b: 2, controls: 'SMBv1 disabled on all but one host (isolated).', treatment: 'mitigate', status: 'closed', owner: 'engineer2', review: 180, assets: ['ASH-EWS-01'], ageMonths: 12 },
  { key: 'transfer', title: 'Financial loss from prolonged production outage after cyber event', cat: 'Availability', site: null, scenario: 'Major outage leads to contractual penalties.',
    L: 2, I: 4, rL: 2, rI: 2, s: 0, p: 5, e: 0, b: 5, controls: 'Cyber insurance policy (OT extension).', treatment: 'transfer', status: 'open', owner: 'ciso', review: 200, assets: [], ageMonths: 19 },
  { key: 'avoid', title: 'Direct internet connectivity for packaging line remote monitoring', cat: 'Third party', site: 'PKS', scenario: 'OEM proposed a cloud connector on the packaging line.',
    L: 4, I: 3, rL: 1, rI: 3, s: 0, p: 3, e: 0, b: 2, controls: 'Proposal declined; data provided via DMZ export instead.', treatment: 'avoid', status: 'closed', owner: 'admin', review: 300, assets: [], ageMonths: 9 },
  { key: 'time', title: 'Loss of time synchronisation affects sequence-of-events and SIS diagnostics', cat: 'Availability', site: 'NFD', scenario: 'NTP source failure or spoofing.',
    L: 2, I: 3, rL: null, rI: null, s: 2, p: 2, e: 1, b: 1, controls: 'Single NTP source.', treatment: 'undecided', status: 'identified', owner: 'admin', review: 21, assets: ['NFD-LOG-01'], ageMonths: 1 },
];

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const A: Record<string, DemoAsset> = ctx.bag.assetByName;
  const inc = ctx.bag.incidents;
  const risks: any[] = [];
  for (const d of R) {
    const created = ctx.daysAgo(d.ageMonths * 30 + r.int(0, 20));
    const safetyStatus = d.s >= 3 ? (d.safetyNotes ? 'completed' : 'pending') : 'not_required';
    const ref = await ctx.ref('RSK');
    const id = await ins(ctx.db, 'risks', {
      org_id: ctx.orgId, ref, title: d.title, statement: `If ${d.scenario.charAt(0).toLowerCase() + d.scenario.slice(1).replace(/\.$/, '')}, then operations at ${d.site ? ctx.sites[d.site].name : 'multiple sites'} could be affected.`,
      category: d.cat, site_id: d.site ? ctx.sites[d.site].id : null, threat_scenario: d.scenario, likelihood: d.L, impact: d.I, residual_likelihood: d.rL, residual_impact: d.rI,
      existing_controls: d.controls, safety_impact: d.s, production_impact: d.p, environmental_impact: d.e, business_impact: d.b, safety_review_status: safetyStatus,
      safety_reviewer_id: safetyStatus === 'completed' ? ctx.users.approver2 : null, safety_review_notes: d.safetyNotes ?? null, owner_id: ctx.users[d.owner],
      review_date: day(d.review >= 0 ? ctx.daysAhead(d.review) : ctx.daysAgo(-d.review)), treatment: d.treatment, status: d.status,
      created_at: created, updated_at: ctx.daysAgo(r.int(1, 40)),
    });
    risks.push({ id, ref, d, created });
    if (d.accepted) {
      const apCreated = ctx.daysAgo(r.int(30, 90));
      const apId = await makeApproval(ctx, { subjectType: 'risk_acceptance', subjectId: id, subjectRef: ref, title: `Risk acceptance: ${d.title}`,
        summary: `Residual ${d.rL! * d.rI!} accepted with controls: ${d.controls}`, siteId: d.site ? ctx.sites[d.site].id : null,
        payload: { riskId: id, residualLikelihood: d.rL, residualImpact: d.rI, controls: d.controls }, requestedBy: d.owner === 'admin' ? 'analyst' : d.owner, createdAt: apCreated, status: 'approved',
        decisions: [{ by: d.owner === 'admin' ? 'approver' : 'admin', comment: 'Risk owner review complete.', hoursAfter: 20 }, { by: 'ciso', comment: 'Accepted for 12 months; review at expiry or on material change.', hoursAfter: 50 }] });
      await ctx.db.query(`UPDATE risks SET acceptance_approval_id = $2, accepted_by = $3, acceptance_expiry = $4 WHERE id = $1`,
        [id, apId, ctx.users.ciso, day(addHours(apCreated, 24 * 365))]);
    }
  }
  // assets, history
  const ra: Record<string, unknown>[] = [];
  const hist: Record<string, unknown>[] = [];
  for (const x of risks) {
    for (const n of x.d.assets) if (A[n]) ra.push({ org_id: ctx.orgId, risk_id: x.id, asset_id: A[n].id });
    const inherent = x.d.L * x.d.I;
    const residualNow = x.d.rL && x.d.rI ? x.d.rL * x.d.rI : null;
    for (let m = 11; m >= 0; m--) {
      const d = new Date(Date.UTC(ctx.now.getUTCFullYear(), ctx.now.getUTCMonth() - m, 1));
      if (d.toISOString() < x.created.slice(0, 8) + '01') continue;
      const progress = (11 - m) / 11;
      const inh = Math.max(1, Math.min(25, inherent + (m > 6 && r.chance(0.3) ? -2 : 0)));
      const residual = residualNow === null ? null : x.d.status === 'closed' ? Math.max(1, Math.round(inherent - (inherent - residualNow) * Math.min(1, progress * 1.4)))
        : Math.max(1, Math.round(inherent - (inherent - residualNow) * progress + (r.chance(0.2) ? 1 : 0)));
      hist.push({ org_id: ctx.orgId, risk_id: x.id, month: d.toISOString().slice(0, 10), inherent_score: inh, residual_score: m === 0 ? residualNow : residual });
    }
  }
  await insMany(ctx.db, 'risk_assets', ra, false);
  await insMany(ctx.db, 'risk_history', hist, false);
  // incident ↔ risk links
  for (const x of risks.filter((y) => y.d.incident && inc[y.d.incident])) {
    await ctx.db.query(`INSERT INTO incident_links (org_id, incident_id, record_type, record_id) VALUES ($1,$2,'risk',$3)`, [ctx.orgId, inc[x.d.incident].id, x.id]);
  }
  ctx.bag.risks = risks.map((x) => ({ id: x.id, ref: x.ref, key: x.d.key, title: x.d.title, status: x.d.status, owner: x.d.owner, site: x.d.site, treatment: x.d.treatment }));

  // assessments
  const AS = [
    { name: 'Northfield annual OT risk assessment 2026', scope: 'All Northfield zones incl. SIS', site: 'NFD', method: 'Organisation methodology v3 (5×5, consequence-led, HAZOP-linked)', assessor: 'analyst', status: 'completed', start: 150, end: 110, n: 11,
      summary: 'Eleven risks identified or re-rated; two rated critical (legacy EWS logic change, boundary firewall). SIS risk accepted with safety review.' },
    { name: 'Ashby distribution cyber-physical review', scope: 'Distribution pumping, telemetry and RTUs', site: 'ASH', method: 'Consequence-driven, scenario-based workshop', assessor: 'engineer2', status: 'in_review', start: 40, end: null, n: 6,
      summary: 'Draft findings under review by operations: DNP3 authentication, integrator access, cellular paths.' },
    { name: 'Port Kessel Line C pre-commissioning assessment', scope: 'Line C controllers, Ignition gateway and vendor access', site: 'PKS', method: 'Organisation methodology v3', assessor: 'analyst2', status: 'in_progress', start: 12, end: null, n: 2, summary: null },
    { name: 'Group remote access risk review', scope: 'All vendor and employee remote access paths', site: null, method: 'Organisation methodology v3', assessor: 'analyst', status: 'planned', start: -20, end: null, n: 0, summary: null },
  ];
  for (const a of AS) await ins(ctx.db, 'risk_assessments', { org_id: ctx.orgId, ref: await ctx.ref('RAS'), name: a.name, scope: a.scope, site_id: a.site ? ctx.sites[a.site].id : null,
    methodology: a.method, assessor_id: ctx.users[a.assessor], status: a.status, started_at: a.start > 0 ? day(ctx.daysAgo(a.start)) : day(ctx.daysAhead(-a.start)),
    completed_at: a.end ? day(ctx.daysAgo(a.end)) : null, summary: a.summary, risks_identified: a.n, created_at: ctx.daysAgo(Math.max(a.start, 0) + 10) });
}
