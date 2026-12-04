import type { DemoCtx } from '../demo.js';
import { J, addHours, ins, insMany, makeApproval, type DemoAsset } from './00_helpers.js';

const step = (id: string, title: string, role: string, kind: 'task' | 'decision' | 'approval', evidenceRequired = false, productionImpact = false) =>
  ({ id, title, role, kind, evidenceRequired, productionImpact });

const PLAYBOOKS = [
  { key: 'logic', name: 'Unauthorised controller logic or configuration change', cat: 'Unauthorised change', roles: ['Incident commander', 'OT analyst', 'Control engineer', 'Process safety'], steps: [
    step('s1', 'Triage alert and confirm affected controller(s)', 'OT analyst', 'task'),
    step('s2', 'Contact asset owner — was the change planned?', 'Control engineer', 'task'),
    step('s3', 'Is the change authorised under an approved change request?', 'Incident commander', 'decision'),
    step('s4', 'Preserve evidence: config versions, EWS disk/memory image, collector PCAP summary', 'OT analyst', 'task', true),
    step('s5', 'Assess process safety impact with process safety lead', 'Process safety', 'task', true),
    step('s6', 'Approve restore of last verified program', 'Incident commander', 'approval', false, true),
    step('s7', 'Restore program under emergency change and verify checksum', 'Control engineer', 'task', true, true),
    step('s8', 'Post-incident review and lessons learned', 'Incident commander', 'task', true) ] },
  { key: 'malware', name: 'Malware or ransomware on an OT host', cat: 'Malware', roles: ['Incident commander', 'OT analyst', 'Site engineer', 'IT security'], steps: [
    step('s1', 'Identify host, user and first indicator', 'OT analyst', 'task', true),
    step('s2', 'Decide containment option (block egress / isolate host / isolate zone)', 'Incident commander', 'decision'),
    step('s3', 'Approve production-affecting containment', 'Incident commander', 'approval', false, true),
    step('s4', 'Collect volatile data and disk image', 'OT analyst', 'task', true),
    step('s5', 'Hunt for indicators on other hosts and in flows', 'OT analyst', 'task', true),
    step('s6', 'Eradicate: re-image from golden image, rotate credentials', 'Site engineer', 'task', false, true),
    step('s7', 'Restore and verify engineering tools / projects from backup', 'Site engineer', 'task', true, true),
    step('s8', 'Notify regulator if reportable', 'Incident commander', 'decision') ] },
  { key: 'remote', name: 'Unauthorised or out-of-window remote access', cat: 'Remote access', roles: ['Incident commander', 'OT analyst', 'Vendor sponsor'], steps: [
    step('s1', 'Confirm session details from remote access platform', 'OT analyst', 'task', true),
    step('s2', 'Terminate session and suspend identity if not authorised', 'Incident commander', 'approval'),
    step('s3', 'Contact vendor sponsor and vendor', 'Vendor sponsor', 'task'),
    step('s4', 'Review session recording / commands', 'OT analyst', 'task', true),
    step('s5', 'Check for configuration changes on accessed assets', 'OT analyst', 'task', true),
    step('s6', 'Decide on vendor access reinstatement', 'Incident commander', 'decision') ] },
  { key: 'visibility', name: 'Loss of monitoring visibility', cat: 'Monitoring outage', roles: ['OT analyst', 'Platform owner', 'Site engineer'], steps: [
    step('s1', 'Confirm collector heartbeat and last data received', 'Platform owner', 'task'),
    step('s2', 'Contact site to check power / network / SPAN port', 'Site engineer', 'task'),
    step('s3', 'Enable compensating monitoring (firewall logs, manual checks)', 'OT analyst', 'task'),
    step('s4', 'Restore collector and back-fill gap where possible', 'Platform owner', 'task', true),
    step('s5', 'Record monitoring gap for compliance evidence', 'OT analyst', 'task', true) ] },
];

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const A: Record<string, DemoAsset> = ctx.bag.assetByName;
  const alerts: any[] = ctx.bag.alerts;
  const vulns: any[] = ctx.bag.vulns;
  const hAgo = (h: number) => new Date(ctx.now.getTime() - h * 3600_000).toISOString();

  const pb: Record<string, string> = {};
  for (const p of PLAYBOOKS) {
    const created = ctx.daysAgo(r.int(150, 400));
    pb[p.key] = await ins(ctx.db, 'playbooks', { org_id: ctx.orgId, ref: await ctx.ref('PB'), name: p.name, description: `Response playbook for ${p.cat.toLowerCase()} incidents in OT environments.`,
      incident_category: p.cat, version: p.key === 'logic' ? 3 : 2, steps: J(p.steps), roles: p.roles, status: 'active', owner_id: ctx.users.analyst, created_at: created,
      history: J([{ version: 1, steps: p.steps.slice(0, -1), changedAt: created, changedBy: 'Priya Nair' }]) });
  }
  const contacts = (site: string) => [
    { name: 'Priya Nair', role: 'Incident commander (OT security)', email: 'analyst@demo.otsentinel.local' },
    { name: site === 'ASH' ? 'Elena Kowalski' : 'Sam Okafor', role: 'Site control engineer', phone: '+44 1632 960101' },
    { name: 'Dana Whitfield', role: 'Process safety lead', phone: '+44 1632 960155' },
    { name: 'Jordan Hale', role: 'CISO (executive escalation)', email: 'ciso@demo.otsentinel.local' },
  ];

  interface IncDef { key: string; title: string; summary: string; sev: string; status: string; cat: string; owner: string; site: string; sites: string[]; op: string; safety: string; notes: string;
    playbook: string; detectedH: number; containedH?: number; closedH?: number; assets: string[]; vulnKeys: string[]; milestones: { title: string; dueH: number; done: boolean }[];
    timeline: [number, string, string, string?, string?][]; lessons?: string; review?: string }
  const INC: IncDef[] = [
    { key: 'INC1', title: 'Unauthorised logic download to Reactor Hall controller RX-PLC-01', sev: 'high', status: 'containment', cat: 'Unauthorised change', owner: 'analyst', site: 'NFD', sites: ['NFD'],
      summary: 'An S7 program download and STOP/RUN cycle were performed on RX-PLC-01 from the legacy EWS NFD-EWS-04 outside any maintenance window. FB10 Sequencer checksum differs from the approved release.',
      op: 'degraded', safety: 'potential', notes: 'Reactor R-101 placed on manual feed control as a precaution; SIS unaffected.', playbook: 'logic', detectedH: 74, assets: ['RX-PLC-01', 'NFD-EWS-04'], vulnKeys: ['s7_sess:NFD', 'win7:NFD'],
      milestones: [{ title: 'Program restored from verified backup', dueH: -10, done: false }, { title: 'EWS NFD-EWS-04 re-imaged or replaced', dueH: -72, done: false }, { title: 'Reactor returned to automatic control', dueH: -12, done: false }],
      timeline: [[74, 'detection', 'Alert: S7 download outside maintenance window', 'Rule engine · NFD-COL-01', 'analyst'], [73.5, 'observation', 'Mode change RUN→STOP→RUN confirmed in collector data', undefined, 'analyst'],
        [72, 'communication', 'Called reactor engineer on call — no change planned', 'Sam Okafor confirmed no MOC open for RX-PLC-01', 'analyst'], [71, 'decision', 'Incident declared (high)', 'Playbook "Unauthorised controller logic change" started', 'analyst'],
        [70, 'action', 'Reactor R-101 switched to manual feed control', 'Shift supervisor action at operator station', 'engineer'], [69, 'evidence', 'Config versions v3/v4 of RX-PLC-01 preserved', undefined, 'analyst2'],
        [66, 'action', 'NFD-EWS-04 isolated from L2 (switch port shut)', 'Executed manually by Sam Okafor; verified by Priya Nair', 'engineer'], [50, 'evidence', 'Disk image of NFD-EWS-04 captured', 'SHA-256 recorded in evidence register', 'analyst2'],
        [30, 'observation', 'Diff shows FB10 step timer changes and a forced bit', 'No evidence of malicious payload so far; root cause under investigation', 'engineer'], [8, 'action', 'Restore of RX-PLC-01 program requested', 'Awaiting incident commander and safety approval', 'engineer'],
        [3, 'status_change', 'Status: containment', undefined, 'analyst']] },
    { key: 'INC2', title: 'Suspected ransomware precursor on Ashby legacy engineering workstation', sev: 'critical', status: 'investigating', cat: 'Malware', owner: 'analyst', site: 'ASH', sites: ['ASH'],
      summary: 'ASH-EWS-03 (Windows 7) contacted a synthetic loader address and downloaded a payload. An unapproved cellular router was found bridging a remote session to a distribution pump PLC.',
      op: 'none', safety: 'unknown', notes: 'No process impact observed. Distribution pumps under local supervision while the router is investigated.', playbook: 'malware', detectedH: 96, assets: ['ASH-EWS-03', 'DST-4G-01', 'DST-PLC-01'], vulnKeys: ['win7:ASH', 'teltonika:ASH', 's7_300:ASH'],
      milestones: [{ title: 'Egress from ASH L2 blocked', dueH: 60, done: true }, { title: 'Cellular router removed', dueH: -6, done: false }, { title: 'ASH-EWS-03 re-imaged', dueH: -48, done: false }, { title: 'Credential rotation for Ashby engineering accounts', dueH: -24, done: false }],
      timeline: [[96, 'detection', 'Alert: L2 host to external address 203.0.113.45', undefined, 'analyst'], [95, 'detection', 'Threat indicator match (high confidence)', undefined, 'analyst'],
        [94, 'decision', 'Incident declared (critical)', 'Malware playbook started', 'analyst'], [93, 'communication', 'CISO and site manager informed', undefined, 'analyst'],
        [90, 'action', 'Egress block requested at ASH-FW-01', 'Approved by incident commander and process safety', 'analyst2'], [86, 'action', 'Egress block applied', 'Firewall policy change by Elena Kowalski', 'engineer2'],
        [80, 'evidence', 'Volatile data collected from ASH-EWS-03', undefined, 'analyst2'], [60, 'detection', 'Alert: cellular router bridging S7 to DST-PLC-01', undefined, 'analyst'],
        [59, 'observation', 'DST-4G-01 not in inventory; integrator confirms it was left after commissioning', undefined, 'engineer2'], [40, 'evidence', 'Payload hash matches synthetic loader indicator', undefined, 'analyst'],
        [20, 'action', 'Disconnection of DST-4G-01 requested', 'Pending operational safety review', 'analyst'], [6, 'communication', 'Daily update to CISO', undefined, 'analyst']] },
    { key: 'INC3', title: 'Vendor remote session outside approved window — Port Kessel SCADA', sev: 'medium', status: 'triage', cat: 'Remote access', owner: 'analyst2', site: 'PKS', sites: ['PKS'],
      summary: 'The integrator account accessed PKS-SCADA-01 between 22:40 and 23:55 local time; the approved access window ended at 18:00.', op: 'none', safety: 'none',
      notes: 'Collector offline: no passive data for the session period.', playbook: 'remote', detectedH: 30, assets: ['PKS-SCADA-01'], vulnKeys: ['ignition:PKS'],
      milestones: [{ title: 'Session recording reviewed', dueH: -24, done: false }, { title: 'Vendor explanation received', dueH: -48, done: false }],
      timeline: [[30, 'detection', 'Session outside approved window reported by remote access platform', undefined, 'analyst2'], [29, 'observation', 'Access request ARQ window ended 18:00', undefined, 'analyst2'],
        [27, 'communication', 'Email to vendor sponsor', undefined, 'analyst2'], [20, 'decision', 'Incident declared (medium)', undefined, 'analyst2'], [18, 'evidence', 'Session metadata exported from platform', undefined, 'analyst2'],
        [5, 'observation', 'Recording link requested — platform shows recording available', undefined, 'analyst2'], [2, 'status_change', 'Status: triage', undefined, 'analyst2'], [1, 'action', 'Proposed: suspend vendor identity pending explanation', undefined, 'analyst2']] },
    { key: 'INC4', title: 'Modbus writes from unidentified host to boiler combustion controller', sev: 'high', status: 'recovery', cat: 'Unauthorised change', owner: 'analyst', site: 'NFD', sites: ['NFD'],
      summary: 'An unidentified host in the Boiler House wrote to combustion air-trim registers on BH-PLC-01. The host was isolated; setpoints verified and restored.', op: 'degraded', safety: 'potential',
      notes: 'Boiler B-1 ran on reduced firing for 3 hours.', playbook: 'logic', detectedH: 46, containedH: 40, assets: ['BH-PLC-01'], vulnKeys: ['m580:NFD'],
      milestones: [{ title: 'Unidentified host located and removed', dueH: 30, done: true }, { title: 'Setpoints verified against approved values', dueH: 36, done: true }, { title: 'Modbus write allow-list enforced at cell firewall', dueH: -96, done: false }],
      timeline: [[46, 'detection', 'Alert: Modbus FC16 from unidentified host', undefined, 'analyst'], [45.5, 'detection', 'Alert: new unidentified device in Boiler House L1', undefined, 'analyst'],
        [45, 'decision', 'Incident declared (high)', undefined, 'analyst'], [44, 'communication', 'Boiler house operator informed; B-1 to reduced firing', undefined, 'engineer'],
        [42, 'action', 'Switch port isolation approved and executed', 'NFD-IES-02 Gi1/6 shut', 'engineer'], [40, 'milestone', 'Contained', undefined, 'analyst'],
        [36, 'action', 'Setpoints restored to approved values', undefined, 'engineer'], [33, 'observation', 'Host identified as a contractor commissioning laptop running a Modbus test tool', undefined, 'engineer'],
        [30, 'action', 'Laptop removed and contractor briefed', undefined, 'engineer'], [12, 'status_change', 'Status: recovery', undefined, 'analyst']] },
    { key: 'INC5', title: 'Phished credential for OT domain service account', sev: 'high', status: 'closed', cat: 'Credential compromise', owner: 'analyst', site: 'NFD', sites: ['NFD', 'ASH'],
      summary: 'An engineer entered OT domain credentials into a phishing page; the attacker sprayed passwords and logged on with svc-historian. Account disabled, credentials rotated, no OT process impact.',
      op: 'none', safety: 'none', notes: 'No access beyond L3 observed.', playbook: 'remote', detectedH: 26 * 24, containedH: 25.6 * 24, closedH: 12 * 24, assets: ['NFD-DC-01', 'NFD-HIST-01'], vulnKeys: [],
      milestones: [{ title: 'Account disabled', dueH: 25.6 * 24, done: true }, { title: 'All service account passwords rotated', dueH: 22 * 24, done: true }, { title: 'MFA enforced for OT domain admin logons', dueH: 14 * 24, done: true }],
      timeline: [[26 * 24, 'detection', 'Alert: logon after password spraying', undefined, 'analyst'], [25.9 * 24, 'decision', 'Incident declared', undefined, 'analyst'],
        [25.8 * 24, 'action', 'svc-historian disabled', undefined, 'admin'], [25.6 * 24, 'milestone', 'Contained', undefined, 'analyst'], [25 * 24, 'evidence', 'DC security logs exported', undefined, 'analyst2'],
        [24 * 24, 'observation', 'Phishing email identified; 3 recipients, 1 credential entered', undefined, 'analyst'], [22 * 24, 'action', 'Service account passwords rotated (12 accounts)', undefined, 'admin'],
        [18 * 24, 'action', 'MFA enforced for interactive admin logons', undefined, 'admin'], [14 * 24, 'communication', 'Awareness bulletin issued to engineering staff', undefined, 'ciso'],
        [12.5 * 24, 'decision', 'Closure review held', undefined, 'ciso'], [12 * 24, 'status_change', 'Status: closed', undefined, 'analyst']],
      lessons: '1) Service accounts must not be usable for interactive logon. 2) Password spraying detection depends on DC log forwarding, which was manual — automate it. 3) Phishing reporting worked: the engineer reported within 2 hours.',
      review: 'Closure approved by CISO. All corrective actions complete except DC log forwarding automation (tracked as task). No evidence of access to L2 or below.' },
    { key: 'INC6', title: 'Loss of monitoring at Port Kessel — collector offline', sev: 'low', status: 'open', cat: 'Monitoring outage', owner: 'admin', site: 'PKS', sites: ['PKS'],
      summary: 'PKS-COL-01 stopped sending heartbeats. Port Kessel has no passive monitoring until the collector is restored.', op: 'none', safety: 'none', notes: 'Compensating control: daily firewall log review.',
      playbook: 'visibility', detectedH: 75, assets: [], vulnKeys: [],
      milestones: [{ title: 'Site engineer checks collector power & SPAN', dueH: 48, done: true }, { title: 'Collector restored', dueH: -24, done: false }],
      timeline: [[75, 'detection', 'Collector heartbeat lost', undefined, 'admin'], [74, 'communication', 'Site contacted', undefined, 'admin'], [50, 'observation', 'Collector powered but upstream switch port down after maintenance', undefined, 'admin'],
        [48, 'action', 'Compensating firewall log review started', undefined, 'analyst2'], [24, 'communication', 'Network contractor booked for switch replacement', undefined, 'admin'], [4, 'observation', 'Still offline', undefined, 'admin']] },
  ];

  const inc: Record<string, any> = {};
  for (const d of INC) {
    const detected = hAgo(d.detectedH);
    const ref = await ctx.ref('INC');
    const id = await ins(ctx.db, 'incidents', {
      org_id: ctx.orgId, ref, title: d.title, summary: d.summary, severity: d.sev, status: d.status, category: d.cat, owner_id: ctx.users[d.owner], site_id: ctx.sites[d.site].id,
      site_ids: d.sites.map((s) => ctx.sites[s].id), operational_impact: d.op, safety_impact: d.safety, impact_notes: d.notes, playbook_id: pb[d.playbook],
      escalation_contacts: J(contacts(d.site)), recovery_milestones: J(d.milestones.map((m) => ({ title: m.title, due: hAgo(m.dueH), done: m.done }))),
      lessons_learned: d.lessons ?? null, closure_review: d.review ?? null, detected_at: detected, contained_at: d.containedH ? hAgo(d.containedH) : null, closed_at: d.closedH ? hAgo(d.closedH) : null,
      created_at: addHours(detected, 0.5), updated_at: hAgo(Math.min(...d.timeline.map((t) => t[0]))),
    });
    inc[d.key] = { id, ref, site: d.site, title: d.title, status: d.status };
    await insMany(ctx.db, 'incident_timeline', d.timeline.map(([h, kind, title, detail, actor]) => ({ org_id: ctx.orgId, incident_id: id, at: hAgo(h), kind, title, detail: detail ?? null,
      actor_id: actor ? ctx.users[actor] : null, created_at: hAgo(h) })), false);
    const links: Record<string, unknown>[] = [];
    for (const n of d.assets) if (A[n]) links.push({ org_id: ctx.orgId, incident_id: id, record_type: 'asset', record_id: A[n].id });
    for (const a of alerts.filter((x) => x.incident === d.key)) {
      links.push({ org_id: ctx.orgId, incident_id: id, record_type: 'alert', record_id: a.id });
      for (const aid of a.assetIds) if (!links.some((l) => l.record_id === aid)) links.push({ org_id: ctx.orgId, incident_id: id, record_type: 'asset', record_id: aid });
      await ctx.db.query(`UPDATE alerts SET incident_id = $2 WHERE id = $1`, [a.id, id]);
    }
    for (const k of d.vulnKeys) { const v = vulns.find((x) => x.key === k); if (v) links.push({ org_id: ctx.orgId, incident_id: id, record_type: 'vulnerability', record_id: v.id }); }
    await insMany(ctx.db, 'incident_links', links, false);
  }
  ctx.bag.incidents = inc;

  // ---- response actions -----------------------------------------------------------------------
  interface RA { inc: string; title: string; type: string; prod: boolean; scope: string; assets: string[]; safety: string; status: string; createdH: number; by: string;
    approval?: 'pending0' | 'pending1' | 'approved' | 'rejected'; execH?: number; execBy?: string; verification?: string; verifiedBy?: string; impact?: string; notes?: string }
  const RAS: RA[] = [
    { inc: 'INC1', title: 'Isolate NFD-EWS-04 from the L2 network', type: 'isolate', prod: false, scope: 'Shut switch port on NFD-IES-04; EWS not used for live operations.', assets: ['NFD-EWS-04'], safety: 'not_required',
      status: 'verified', createdH: 68, by: 'analyst', execH: 66, execBy: 'engineer', verification: 'No traffic from 10.10.30.x MAC on any collector for 24 h; port shows err-disabled.', verifiedBy: 'analyst', notes: 'Port Gi1/3 shut at 10:05; EWS powered down and bagged for imaging.' },
    { inc: 'INC1', title: 'Restore RX-PLC-01 program from last verified backup', type: 'restore', prod: true, scope: 'Download approved program v2 (checksum verified) to RX-PLC-01 under emergency change; reactor R-101 on manual.', assets: ['RX-PLC-01'],
      safety: 'pending', status: 'pending_approval', createdH: 5, by: 'engineer', approval: 'pending0', impact: 'Reactor R-101 controller in STOP for ~10 minutes; feed isolated, SIS remains active.' },
    { inc: 'INC2', title: 'Block egress from Ashby L2 at ASH-FW-01', type: 'block', prod: true, scope: 'Deny all L2 → external; permit only documented DMZ flows.', assets: ['ASH-FW-01'], safety: 'approved',
      status: 'executed_manually', createdH: 90, by: 'analyst2', approval: 'approved', execH: 86, execBy: 'engineer2', impact: 'Possible loss of remote vendor diagnostics for SCADA.', notes: 'Policy 98 added at 14:20; hit counters confirmed.' },
    { inc: 'INC2', title: 'Disconnect unapproved cellular router DST-4G-01', type: 'isolate', prod: true, scope: 'Physically disconnect router in pump hall cabinet; pump P-201 to local control.', assets: ['DST-4G-01', 'DST-PLC-01'],
      safety: 'pending', status: 'pending_approval', createdH: 4, by: 'analyst', approval: 'pending1', impact: 'Distribution pump P-201 on local control for ~30 minutes; reservoir level must be > 60 %.' },
    { inc: 'INC2', title: 'Disable integrator account integ-ashby on SCADA', type: 'disable_account', prod: false, scope: 'Disable domain account; vendor access via platform only.', assets: ['ASH-SCADA-01'], safety: 'not_required', status: 'proposed', createdH: 3, by: 'analyst' },
    { inc: 'INC4', title: 'Isolate unidentified host port on NFD-IES-02', type: 'isolate', prod: true, scope: 'Shut Gi1/6 on Boiler House L1 switch.', assets: ['NFD-IES-02'], safety: 'approved', status: 'executed_manually', createdH: 43, by: 'analyst', approval: 'approved', execH: 42, execBy: 'engineer',
      impact: 'None expected — port not used by production devices.', notes: 'Executed by Sam Okafor; awaiting independent verification.' },
    { inc: 'INC4', title: 'Restart BH-PLC-01 communication module', type: 'restart', prod: true, scope: 'Restart NOE module to clear sessions.', assets: ['BH-PLC-01'], safety: 'rejected', status: 'rejected', createdH: 41, by: 'engineer', approval: 'rejected',
      impact: 'Loss of view of boiler B-1 for ~2 minutes.' },
    { inc: 'INC5', title: 'Disable svc-historian and rotate service credentials', type: 'disable_account', prod: false, scope: 'Disable account, rotate 12 service account passwords.', assets: ['NFD-DC-01'], safety: 'not_required', status: 'verified', createdH: 25.9 * 24, by: 'analyst',
      execH: 25.8 * 24, execBy: 'admin', verification: 'Account disabled; no further logons in DC logs for 7 days.', verifiedBy: 'analyst2' },
    { inc: 'INC3', title: 'Suspend vendor identity pending explanation', type: 'disable_account', prod: false, scope: 'Suspend integrator identity on the remote access platform.', assets: ['PKS-SCADA-01'], safety: 'not_required', status: 'proposed', createdH: 1, by: 'analyst2' },
    { inc: 'INC6', title: 'Daily firewall log review as compensating monitoring', type: 'monitor', prod: false, scope: 'Review PKS-FW-01 logs daily until collector restored.', assets: ['PKS-FW-01'], safety: 'not_required', status: 'executed_manually', createdH: 48, by: 'analyst2', execH: 47, execBy: 'analyst2' },
  ];
  for (const a of RAS) {
    const created = hAgo(a.createdH);
    const assetIds = a.assets.map((n) => A[n]?.id).filter(Boolean);
    const id = await ins(ctx.db, 'response_actions', {
      org_id: ctx.orgId, ref: await ctx.ref('RSP'), incident_id: inc[a.inc].id, title: a.title, action_type: a.type, affects_production: a.prod, scope: a.scope, asset_ids: assetIds,
      safety_review: a.safety, status: a.status, executed_by: a.execBy ? ctx.users[a.execBy] : null, executed_at: a.execH ? hAgo(a.execH) : null, verification: a.verification ?? null,
      operational_impact: a.impact ?? null, execution_notes: a.notes ?? null, verified_by: a.verifiedBy ? ctx.users[a.verifiedBy] : null,
      verified_at: a.verifiedBy && a.execH ? hAgo(a.execH - 20 > 0 ? a.execH - 20 : a.execH / 2) : null,
      created_by: ctx.users[a.by], created_at: created, updated_at: a.execH ? hAgo(a.execH) : created,
    });
    if (a.approval) {
      const decisions = a.approval === 'pending0' ? [] : a.approval === 'pending1' ? [{ by: 'admin', comment: 'Incident commander: approved, coordinate with control room.', hoursAfter: 1 }]
        : a.approval === 'rejected' ? [{ by: 'admin', comment: 'OK from incident side.', hoursAfter: 0.5 }, { by: 'approver2', reject: true, comment: 'Rejected — host already isolated; restarting the module would drop the boiler B-1 view during reduced firing. Not necessary.', hoursAfter: 1 }]
        : [{ by: 'admin', comment: 'Approved.', hoursAfter: 0.3 }, { by: 'approver2', comment: 'Safety review complete — no impact on burner management.', hoursAfter: 0.7 }];
      const apId = await makeApproval(ctx, { subjectType: 'response_action', subjectId: id, title: `${inc[a.inc].ref}: ${a.title}`, summary: a.scope, siteId: ctx.sites[inc[a.inc].site].id,
        payload: { title: a.title, type: a.type, assetIds, scope: a.scope }, requestedBy: a.by, createdAt: created,
        status: a.approval.startsWith('pending') ? 'pending' : (a.approval as 'approved' | 'rejected'), decisions });
      await ctx.db.query(`UPDATE response_actions SET approval_id = $2 WHERE id = $1`, [id, apId]);
    }
  }
}
