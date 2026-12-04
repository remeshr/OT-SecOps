import type { DemoCtx } from '../demo.js';
import { J, SLA_DAYS, addHours, day, ins, type DemoAsset } from './00_helpers.js';

interface T {
  title: string; desc?: string; type: string; priority: string; status: string; owner: string; site: string | null; dueDays: number | null; links: { type: string; id: string; label: string }[];
  checklist?: string[]; doneItems?: number; evidence?: string; retest?: boolean; createdDays: number; createdBy?: string; scheduled?: number; key?: string; dependsOn?: string[]; incident?: string;
}
const pri = (sev: string) => (sev === 'critical' ? 'critical' : sev === 'high' ? 'high' : sev === 'medium' ? 'medium' : 'low');

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const A: Record<string, DemoAsset> = ctx.bag.assetByName;
  const assets: DemoAsset[] = ctx.bag.assets;
  const vulns: any[] = ctx.bag.vulns;
  const risks: any[] = ctx.bag.risks;
  const findings: any[] = ctx.bag.findings;
  const crs: Record<string, any> = ctx.bag.changeRequests;
  const inc: Record<string, any> = ctx.bag.incidents;
  const patches: Record<string, any> = ctx.bag.patches;
  const byId = new Map(assets.map((a) => [a.id, a]));
  const aLink = (a?: DemoAsset) => (a ? [{ type: 'asset', id: a.id, label: `${a.ref} ${a.name}` }] : []);
  const tasks: T[] = [];
  const daysUntil = (iso: string) => Math.round((new Date(iso).getTime() - ctx.now.getTime()) / 86400_000);

  // remediation tasks for vulnerabilities
  const remVulns = vulns.filter((v) => ['open', 'triaged', 'in_remediation'].includes(v.status) && ['critical', 'high'].includes(v.severity)).slice(0, 12);
  for (const v of remVulns) {
    const due = daysUntil(v.due);
    const firstAsset = byId.get(v.assetIds[0]);
    const PATCH_FOR: Record<string, string> = { s7_dos: 's7fw', s7_sess: 's7fw', cl5580: 'cl5580', cl5380: 'cl5380', pv7: 'pv7', m580: 'm580', m340: 'm340', ac800: 'ac800', deltav: 'deltav',
      ie3400: 'iosxe', forti: 'forti729', hirsch: 'hios', nport: 'nport', edr: 'edr', oncell: 'oncell', spooler: 'ws2019', win10: 'w10aug', wincc: 'wincc', pi: 'pi2023', aveva_sp: 'sp02', ignition: 'ign', comfort: 'comfort', rtu560: 'rtu560' };
    const patchKey = PATCH_FOR[v.tpl];
    const status = v.status === 'in_remediation' ? r.pick(['in_progress', 'in_progress', 'blocked', 'in_review']) : v.status === 'triaged' ? r.pick(['todo', 'in_progress']) : 'todo';
    tasks.push({ title: `Remediate ${v.ref}: ${v.title}`, desc: `Apply the vendor fix or approved mitigation on ${v.assetIds.length} affected asset(s) at ${ctx.sites[v.site].name}.`, type: 'remediation',
      priority: pri(v.severity), status, owner: v.owner, site: v.site, dueDays: due, retest: true, createdDays: r.int(5, 60),
      links: [{ type: 'vulnerability', id: v.id, label: `${v.ref} ${v.cve}` }, ...aLink(firstAsset), ...(patchKey && patches[patchKey] ? [{ type: 'patch', id: patches[patchKey].id, label: patches[patchKey].ref }] : [])],
      checklist: ['Confirm affected versions on each asset', 'Schedule change in maintenance window', 'Apply fix / mitigation', 'Request retest'], doneItems: status === 'in_progress' ? 2 : status === 'in_review' ? 3 : 0 });
  }
  for (const v of vulns.filter((x) => x.status === 'remediated').slice(0, 4)) tasks.push({ title: `Remediate ${v.ref}: ${v.title}`, type: 'remediation', priority: pri(v.severity), status: 'done', owner: v.owner, site: v.site,
    dueDays: daysUntil(v.due), retest: true, createdDays: r.int(40, 90), links: [{ type: 'vulnerability', id: v.id, label: `${v.ref} ${v.cve}` }, ...aLink(byId.get(v.assetIds[0]))],
    checklist: ['Confirm affected versions', 'Apply fix', 'Retest'], doneItems: 3, evidence: `Fix applied under change; retest passed (see ${v.ref} retest evidence).` });

  // mitigation tasks for risks
  const MIT: [string, string, string, number, string[]][] = [
    ['ews_logic', 'Replace legacy engineering workstation NFD-EWS-04', 'in_progress', 21, ['Procure workstation', 'Migrate Step 7 V5.6 projects', 'Decommission old host']],
    ['ews_logic', 'Enable CPU access protection on all Reactor Hall S7-1500 CPUs', 'todo', -6, ['Agree protection level with engineering', 'Apply during window', 'Verify HMI connectivity']],
    ['ransom', 'Enforce application allow-listing on Ashby SCADA and EWS hosts', 'in_progress', 14, ['Audit mode review', 'Enforce on SCADA', 'Enforce on EWS']],
    ['vendor', 'Retire shared vendor accounts and require platform-brokered access', 'blocked', -15, ['Inventory vendor accounts', 'Migrate to platform', 'Disable domain accounts']],
    ['flat', 'Design L3/L1 segmentation for Port Kessel', 'todo', 30, ['Collect flows (collector offline)', 'Draft zone model', 'Firewall rule design']],
    ['boundary', 'Upgrade all OT boundary firewalls and disable SSL-VPN', 'in_progress', 9, ['ASH done', 'NFD pending approval', 'PKS scheduled']],
    ['backup', 'Configure backups for distribution RTUs and cellular routers', 'todo', -2, ['Add devices to collector config pull', 'Verify first backup']],
    ['dnp3', 'Pilot DNP3 Secure Authentication on intake RTUs', 'blocked', -25, ['Window cancelled — reschedule', 'Coordinate with SCADA master config']],
    ['shared', 'Rotate and vault factory default device credentials', 'todo', 12, ['Inventory defaults', 'Rotate', 'Store in vault']],
    ['boiler', 'Implement Modbus write allow-list at Boiler House cell firewall', 'in_review', 4, ['Rule design', 'Safety review', 'Deploy in window']],
  ];
  for (const [key, title, status, due, cl] of MIT) {
    const rk = risks.find((x) => x.key === key);
    if (!rk) continue;
    tasks.push({ title, type: 'mitigation', priority: due < 0 ? 'high' : 'medium', status, owner: rk.owner === 'ciso' ? 'analyst' : rk.owner, site: rk.site, dueDays: due, createdDays: r.int(20, 120),
      links: [{ type: 'risk', id: rk.id, label: `${rk.ref} ${rk.title.slice(0, 50)}` }], checklist: cl, doneItems: status === 'todo' ? 0 : 1, key: `mit_${key}_${status}` });
  }

  // corrective actions for audit findings
  for (const f of findings.filter((x) => x.status !== 'risk_accepted')) {
    const status = f.status === 'closed' ? 'done' : f.status === 'pending_verification' ? 'in_review' : f.status === 'in_progress' ? 'in_progress' : 'todo';
    tasks.push({ title: `Corrective action: ${f.title}`, type: 'corrective_action', priority: r.pick(['high', 'medium']), status, owner: f.owner, site: f.site, dueDays: f.due, createdDays: r.int(10, 90),
      links: [{ type: 'audit_finding', id: f.id, label: f.title.slice(0, 60) }], checklist: ['Agree action plan', 'Implement', 'Provide closure evidence'], doneItems: status === 'done' ? 3 : status === 'in_review' ? 3 : status === 'in_progress' ? 1 : 0,
      evidence: status === 'done' ? 'Closure evidence uploaded and reviewed by internal audit.' : undefined });
  }

  // change implementation tasks
  const CHG: [string, string, string, number][] = [
    ['cl5380', 'Flash CompactLogix 5380 controllers on Line 2', 'in_progress', 0], ['cl5580', 'Prepare ControlFLASH kits and backups for Ashby filtration upgrade', 'todo', 5],
    ['nport', 'Upgrade NPort firmware and disable Telnet', 'todo', 9], ['forti', 'Prepare FortiOS 7.2.9 upgrade runbook for NFD-FW-01', 'in_review', 8], ['restore', 'Restore BH-PLC-04 program', 'done', -36],
    ['cell', 'Physically remove DST-4G-01 and seal cabinet', 'in_progress', 1],
  ];
  for (const [k, title, status, due] of CHG) {
    const c = crs[k]; if (!c) continue;
    tasks.push({ title, type: 'change', priority: k === 'cell' ? 'critical' : 'high', status, owner: c.site === 'ASH' ? 'engineer2' : k === 'forti' ? 'analyst' : 'engineer', site: c.site, dueDays: due, createdDays: r.int(3, 20),
      links: [{ type: 'change_request', id: c.id, label: c.ref }, ...aLink(byId.get(c.assetIds[0]))], checklist: ['Backup verified', 'Permit-to-work issued', 'Implement', 'Post-checks'],
      doneItems: status === 'done' ? 4 : status === 'in_progress' ? 2 : status === 'in_review' ? 1 : 0, evidence: status === 'done' ? 'Checksum matches approved version; operator acceptance recorded.' : undefined, key: `chg_${k}` });
  }

  // incident investigation tasks
  const INV: [string, string, string, number, string][] = [
    ['INC1', 'Forensic review of NFD-EWS-04 disk image', 'in_progress', 3, 'analyst2'], ['INC1', 'Compare RX-PLC-01 program versions and document differences', 'done', -1, 'engineer'],
    ['INC2', 'Hunt for 203.0.113.45 and loader hash across all sites', 'in_progress', 1, 'analyst'], ['INC2', 'Interview integrator about DST-4G-01', 'todo', 2, 'engineer2'],
    ['INC3', 'Review recording of out-of-window vendor session', 'todo', 1, 'analyst2'], ['INC4', 'Confirm boiler setpoints against approved values', 'done', -1, 'engineer'],
    ['INC6', 'Replace upstream switch port for PKS-COL-01', 'blocked', -1, 'admin'], ['INC5', 'Automate DC log forwarding to OT Security Operations', 'in_progress', 20, 'admin'],
  ];
  for (const [k, title, status, due, owner] of INV) {
    const i = inc[k]; if (!i) continue;
    tasks.push({ title, type: 'investigation', priority: k === 'INC2' ? 'critical' : 'high', status, owner, site: i.site, dueDays: due, createdDays: r.int(1, 3), incident: k,
      links: [{ type: 'incident', id: i.id, label: i.ref }], evidence: status === 'done' ? 'Findings recorded in incident timeline.' : undefined });
  }

  // restore tests, recertification, evidence, reviews, general
  const backups: any[] = ctx.bag.backups;
  for (const b of backups.filter((x) => x.status === 'succeeded' && !x.restore).slice(0, 5)) {
    const a = byId.get(b.assetId)!;
    tasks.push({ title: `Perform restore test: ${a.name}`, type: 'restore_test', priority: ['critical', 'high'].includes(a.criticality) ? 'high' : 'medium', status: 'todo', owner: a.owner ?? 'engineer', site: a.siteCode,
      dueDays: r.int(10, 50), scheduled: r.int(5, 40), createdDays: r.int(2, 15), links: aLink(a), checklist: ['Book lab hardware', 'Restore from latest backup', 'Verify and record minutes'], doneItems: 0 });
  }
  const RECERT: [string, string, string, number][] = [['NFD', 'engineer', 'in_progress', -4], ['ASH', 'engineer2', 'todo', 6], ['PKS', 'admin', 'todo', -12], ['NFD', 'analyst2', 'done', -30]];
  for (const [s, o, st, due] of RECERT) tasks.push({ title: `Quarterly OT access recertification — ${ctx.sites[s].name}`, type: 'recertification', priority: 'medium', status: st, owner: o, site: s, dueDays: due,
    createdDays: r.int(20, 40), links: [], checklist: ['Export accounts', 'Owner review', 'Revoke / modify', 'Sign-off'], doneItems: st === 'done' ? 4 : st === 'in_progress' ? 2 : 0,
    evidence: st === 'done' ? 'Signed recertification uploaded as evidence.' : undefined });
  const EVR: [string, string, string, number][] = [['Provide removable media kiosk logs (Q3)', 'engineer', 'todo', 7], ['Provide physical access logs for control rooms', 'approver', 'todo', -3],
    ['Renew restore test record evidence (controllers)', 'engineer', 'in_progress', 20], ['Upload PKS firewall rule review minutes', 'admin', 'todo', -45]];
  for (const [t, o, st, due] of EVR) tasks.push({ title: t, type: 'evidence_request', priority: 'medium', status: st, owner: o, site: null, dueDays: due, createdDays: r.int(5, 30), links: [] });
  const REV: [string, DemoAsset | undefined, string, string, number][] = [
    ['Identify and assign owner for unidentified host', assets.find((a) => a.management === 'unidentified' && a.siteCode === 'NFD'), 'analyst', 'in_progress', -2],
    ['Investigate unregistered Raspberry Pi on Line 2', A['PK2-UNK-01'], 'engineer', 'todo', 3], ['Review CCTV camera on PKS control network', A['HAL-CAM-01'], 'admin', 'todo', 10],
    ['Review drifted configuration on NFD-FW-02 (TEMP-ANY rule)', A['NFD-FW-02'], 'analyst', 'todo', -1], ['Review DMZ historian replica hardening', A['NFD-HIST-02'], 'admin', 'cancelled', 15],
    ['Validate passive identification of FortiGate firmware', A['PKS-FW-01'], 'vuln', 'done', -8],
  ];
  for (const [t, a, o, st, due] of REV) tasks.push({ title: t, type: 'review', priority: 'medium', status: st, owner: o, site: a?.siteCode ?? null, dueDays: due, createdDays: r.int(3, 20), links: aLink(a),
    evidence: st === 'done' ? 'Confirmed against device GUI screenshot.' : undefined });
  const GEN: [string, string, string, string | null, number][] = [['Update OT security awareness module for engineers', 'ciso', 'in_progress', null, 30], ['Collector PKS-COL-01 upgrade to 3.4.2', 'admin', 'todo', 'PKS', 14],
    ['Prepare turnaround security work package', 'engineer', 'in_progress', 'NFD', 25], ['Monthly KPI pack for leadership', 'analyst', 'done', null, -5], ['Retire ASH-TLM-01 telemetry front-end', 'engineer2', 'todo', 'ASH', 90]];
  for (const [t, o, st, s, due] of GEN) tasks.push({ title: t, type: 'general', priority: 'low', status: st, owner: o, site: s, dueDays: due, createdDays: r.int(5, 40), links: [], evidence: st === 'done' ? 'Delivered.' : undefined });

  // ---- insert ----------------------------------------------------------------------------------
  const ids: string[] = [];
  const keyId: Record<string, string> = {};
  for (const t of tasks) {
    const created = ctx.daysAgo(t.createdDays, 8);
    const done = t.status === 'done';
    const completed = done ? (t.dueDays !== null && t.dueDays < 0 ? ctx.daysAgo(Math.max(0, -t.dueDays - r.int(0, 3)), 6) : ctx.daysAgo(r.int(0, 3), 6)) : null;
    const checklist = (t.checklist ?? []).map((text, i) => ({ id: `c${i + 1}`, text, done: done || i < (t.doneItems ?? 0) }));
    const due = t.dueDays === null ? null : day(t.dueDays >= 0 ? ctx.daysAhead(t.dueDays) : ctx.daysAgo(-t.dueDays));
    const id = await ins(ctx.db, 'tasks', {
      org_id: ctx.orgId, ref: await ctx.ref('TSK'), title: t.title, description: t.desc ?? null, type: t.type, priority: t.priority, status: t.status, owner_id: ctx.users[t.owner] ?? null,
      site_id: t.site ? ctx.sites[t.site].id : null, due_date: due, scheduled_for: t.scheduled ? ctx.daysAhead(t.scheduled) : null, checklist: J(checklist), links: J(t.links),
      completion_evidence: done ? t.evidence ?? 'Completed.' : null, requires_retest: !!t.retest, closure_approved_by: done && (t.type === 'remediation' || t.type === 'corrective_action') ? ctx.users.approver : null,
      created_by: ctx.users[t.createdBy ?? (t.type === 'corrective_action' ? 'auditor' : t.type === 'remediation' ? 'vuln' : 'analyst')], completed_at: completed,
      created_at: created < (completed ?? '9') ? created : addHours(completed!, -48), updated_at: completed ?? ctx.daysAgo(r.int(0, Math.min(5, t.createdDays)), 4),
    });
    ids.push(id);
    if (t.key) keyId[t.key] = id;
    if (t.incident) await ctx.db.query(`INSERT INTO incident_links (org_id, incident_id, record_type, record_id) VALUES ($1,$2,'task',$3) ON CONFLICT DO NOTHING`, [ctx.orgId, inc[t.incident].id, id]);
  }
  // dependencies
  const dep = async (task: string | undefined, on: (string | undefined)[]) => {
    const deps = on.filter(Boolean) as string[];
    if (task && deps.length) await ctx.db.query(`UPDATE tasks SET dependencies = $2::uuid[] WHERE id = $1`, [task, deps]);
  };
  await dep(keyId['mit_vendor_blocked'], [keyId['chg_cell']]);
  await dep(keyId['mit_ews_logic_todo'], [keyId['mit_ews_logic_in_progress']]);
  await dep(keyId['chg_forti'], [keyId['mit_boundary_in_progress']]);
  const remIds = ids.slice(0, 3);
  await dep(keyId['mit_dnp3_blocked'], [remIds[0]]);
  ctx.bag.tasks = ids;
  void SLA_DAYS;
}
