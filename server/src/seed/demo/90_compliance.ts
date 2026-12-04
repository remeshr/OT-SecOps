import type { DemoCtx } from '../demo.js';
import { J, addHours, day, ins, insMany, sha256 } from './00_helpers.js';

type Ctl = [string, string, string, string, string, string, string?, string?]; // id, title, domain, owner, impl, assess, applicability, reason
const I = 'implemented', P = 'partially_implemented', PL = 'planned', N = 'not_implemented';
const E = 'effective', PE = 'partially_effective', IE = 'ineffective', NA = 'not_assessed';

const FRAMEWORKS: { key: string; name: string; version: string; source: string; note: string | null; desc: string; scope: string; controls: Ctl[] }[] = [
  { key: 'nist', name: 'NIST Cybersecurity Framework', version: '2.0', source: 'organisation', note: null,
    desc: 'Public framework. Outcome titles below are the organisation\'s own short summaries used for its OT profile.', scope: 'All Meridian OT sites',
    controls: [
      ['GV.OC-01', 'Mission and operating context inform OT cyber risk decisions', 'Govern', 'ciso', P, NA, 'to_be_determined', 'Business impact analysis for Port Kessel not yet complete.'],
      ['GV.RR-02', 'OT cyber roles and responsibilities are assigned and understood', 'Govern', 'ciso', I, E],
      ['GV.SC-07', 'Supplier and integrator risks are identified and managed', 'Govern', 'analyst2', P, PE],
      ['ID.AM-01', 'Inventory of OT hardware is maintained', 'Identify', 'admin', I, E],
      ['ID.AM-02', 'Inventory of software and firmware is maintained', 'Identify', 'admin', P, PE],
      ['ID.AM-03', 'Network communications and data flows are documented', 'Identify', 'analyst', P, NA],
      ['ID.RA-01', 'Asset vulnerabilities are identified and recorded', 'Identify', 'vuln', I, E],
      ['ID.RA-05', 'Threats, vulnerabilities, likelihood and impact inform risk prioritisation', 'Identify', 'analyst', I, PE],
      ['PR.AA-01', 'Identities and credentials are managed', 'Protect', 'admin', P, IE],
      ['PR.AA-05', 'Access permissions follow least privilege and separation of duties', 'Protect', 'admin', P, NA],
      ['PR.DS-11', 'Backups are created, protected, maintained and tested', 'Protect', 'engineer', P, PE],
      ['PR.PS-02', 'Software is maintained and updated commensurate with risk', 'Protect', 'vuln', P, PE],
      ['PR.IR-01', 'Networks are protected from unauthorised logical access', 'Protect', 'analyst', P, NA],
      ['DE.CM-01', 'Networks are monitored to find potentially adverse events', 'Detect', 'analyst', I, E],
      ['RS.MA-01', 'Incident response plan is executed with relevant parties', 'Respond', 'analyst', I, E],
      ['RC.RP-01', 'Recovery portion of the incident plan is executed', 'Recover', 'engineer', PL, NA],
    ] },
  { key: 'iec', name: 'IEC 62443-3-3 (summary mapping)', version: '2013', source: 'summary_only',
    note: 'IEC 62443-3-3 is a licensed standard. Its requirement text is not reproduced here. Titles below are the organisation\'s own short paraphrases used only for mapping evidence; consult the licensed copy for the normative requirements and security levels.',
    desc: 'System security requirement mapping for zones and conduits (organisation summary).', scope: 'Northfield and Ashby control zones (target SL 2–3, SIS SL 4)',
    controls: [
      ['SR 1.1', 'Humans are uniquely identified before access', 'Identification & authentication', 'admin', P, PE],
      ['SR 1.3', 'Accounts are created, changed and removed under control', 'Identification & authentication', 'admin', P, IE],
      ['SR 1.5', 'Passwords and other authenticators are managed securely', 'Identification & authentication', 'admin', P, NA],
      ['SR 1.13', 'Remote access from untrusted networks is restricted and monitored', 'Identification & authentication', 'analyst2', I, PE],
      ['SR 2.1', 'Users can only perform actions they are authorised for', 'Use control', 'engineer', P, NA],
      ['SR 2.8', 'Security-relevant events are recorded', 'Use control', 'analyst', I, E],
      ['SR 3.2', 'Malicious code is prevented, detected and contained', 'System integrity', 'vuln', P, PE],
      ['SR 3.3', 'Security functions are tested and verified', 'System integrity', 'analyst', PL, NA, 'to_be_determined', 'Test approach for SL 3 zones under discussion with process safety.'],
      ['SR 4.1', 'Sensitive information is kept confidential', 'Data confidentiality', 'admin', N, NA, 'not_applicable', 'No confidential recipe or personal data is stored on in-scope control devices; covered by IT data classification policy.'],
      ['SR 5.1', 'Control network is separated from other networks', 'Restricted data flow', 'analyst', I, E],
      ['SR 5.2', 'Traffic between zones is limited to what is needed', 'Restricted data flow', 'analyst', P, IE],
      ['SR 6.2', 'Control system security is monitored continuously', 'Timely response to events', 'analyst', I, PE],
      ['SR 7.3', 'Control system is backed up and can be restored', 'Resource availability', 'engineer', P, PE],
      ['SR 7.6', 'Network and security settings follow a known baseline', 'Resource availability', 'admin', P, NA],
    ] },
  { key: 'mos', name: 'Meridian OT Security Standard', version: '3.1', source: 'organisation', note: null,
    desc: 'Internal OT security standard approved by the CISO.', scope: 'All Meridian OT sites',
    controls: [
      ['MOS-AM-01', 'Every OT asset has an accountable owner and backup owner', 'Asset management', 'admin', P, PE],
      ['MOS-AM-02', 'Unmanaged or unidentified devices are investigated within 5 working days', 'Asset management', 'analyst', P, IE],
      ['MOS-VM-01', 'Critical vulnerabilities are remediated or formally excepted within 30 days', 'Vulnerability management', 'vuln', P, IE],
      ['MOS-VM-02', 'Active scanning only with dual approval inside a maintenance window', 'Vulnerability management', 'vuln', I, E],
      ['MOS-PM-01', 'Patches and firmware are tested in a lab before production', 'Patch management', 'vuln', I, E],
      ['MOS-CM-01', 'Controller programs are compared with the approved version weekly', 'Configuration management', 'engineer', I, PE],
      ['MOS-RA-01', 'Vendor remote access is time-bound, sponsored and recorded', 'Remote access', 'analyst2', I, PE],
      ['MOS-RA-02', 'Shared accounts are not used for engineering access', 'Remote access', 'admin', N, IE],
      ['MOS-BK-01', 'Restore of critical assets is tested at least annually', 'Backup & recovery', 'engineer', P, NA],
      ['MOS-IR-01', 'OT incident playbooks are exercised annually', 'Incident response', 'analyst', I, NA],
      ['MOS-SIS-01', 'SIS changes require a process-safety permit and independent verification', 'Safety systems', 'approver2', I, E],
      ['MOS-NW-01', 'No direct communication between site operations (L3) and basic control (L1)', 'Network', 'analyst', P, NA],
      ['MOS-WL-01', 'Wireless in control zones requires security approval', 'Network', 'analyst', P, NA],
      ['MOS-CL-01', 'Cloud connectors from control zones are prohibited', 'Network', 'ciso', I, NA, 'not_applicable', 'Architecture prohibits cloud connectors; no in-scope system has one (OEM proposal declined).'],
      ['MOS-PH-01', 'Physical access to control rooms and cabinets is logged', 'Physical', 'approver', P, NA],
    ] },
];

export async function seed(ctx: DemoCtx) {
  const { r } = ctx;
  const fw: Record<string, string> = {};
  const ctl: Record<string, { id: string; fw: string; impl: string; assess: string; app: string; title: string; owner: string }> = {};
  for (const f of FRAMEWORKS) {
    fw[f.key] = await ins(ctx.db, 'frameworks', { org_id: ctx.orgId, ref: await ctx.ref('FWK'), name: f.name, version: f.version, description: f.desc, scope: f.scope,
      content_source: f.source, license_note: f.note, status: 'active', created_at: ctx.daysAgo(r.int(300, 500)) });
    for (const [cid, title, domain, owner, impl, assess, app, reason] of f.controls) {
      const assessed = assess !== NA;
      const last = assessed ? ctx.daysAgo(r.int(20, 300)) : null;
      ctl[cid] = { id: await ins(ctx.db, 'controls', { org_id: ctx.orgId, framework_id: fw[f.key], ref: await ctx.ref('CTL'), control_id: cid, title,
        description: f.key === 'iec' ? 'Organisation paraphrase for mapping purposes. Normative text is in the licensed standard.' : `${title}. Applies to OT systems at all in-scope sites.`,
        domain, owner_id: ctx.users[owner], applicability: app ?? 'applicable', applicability_reason: reason ?? null, implementation_status: impl, assessment_status: assess,
        last_assessed: last ? day(last) : null, next_review: day(assessed ? (r.chance(0.2) ? ctx.daysAgo(r.int(5, 40)) : ctx.daysAhead(r.int(30, 300))) : ctx.daysAhead(r.int(10, 120))),
        created_at: ctx.daysAgo(r.int(250, 480)) }), fw: f.key, impl, assess, app: app ?? 'applicable', title, owner };
    }
  }
  ctx.bag.controls = ctl;

  // ---- policies ---------------------------------------------------------------------------------
  const POL = [
    { title: 'OT Cybersecurity Policy', type: 'policy', v: '3.1', status: 'approved', owner: 'ciso', approver: 'admin', eff: 220, review: 145, ctl: ['GV.RR-02', 'GV.OC-01', 'MOS-AM-01'], hist: ['2.0', '3.0', '3.1'] },
    { title: 'OT Remote Access Standard', type: 'standard', v: '2.0', status: 'approved', owner: 'analyst2', approver: 'ciso', eff: 400, review: -35, ctl: ['MOS-RA-01', 'MOS-RA-02', 'SR 1.13', 'GV.SC-07'], hist: ['1.0', '1.1', '2.0'] },
    { title: 'OT Patch & Vulnerability Management Procedure', type: 'procedure', v: '1.4', status: 'approved', owner: 'vuln', approver: 'approver', eff: 120, review: 245, ctl: ['MOS-VM-01', 'MOS-VM-02', 'MOS-PM-01', 'ID.RA-01', 'PR.PS-02'], hist: ['1.0', '1.2', '1.3', '1.4'] },
    { title: 'OT Change & Configuration Management Procedure', type: 'procedure', v: '2.2', status: 'in_review', owner: 'engineer', approver: 'approver', eff: 300, review: 10, ctl: ['MOS-CM-01', 'SR 7.6'], hist: ['2.0', '2.1', '2.2'] },
    { title: 'OT Backup & Recovery Standard', type: 'standard', v: '1.1', status: 'approved', owner: 'engineer', approver: 'approver', eff: 260, review: 100, ctl: ['MOS-BK-01', 'PR.DS-11', 'SR 7.3', 'RC.RP-01'], hist: ['1.0', '1.1'] },
    { title: 'OT Incident Response Plan', type: 'procedure', v: '1.6', status: 'approved', owner: 'analyst', approver: 'ciso', eff: 90, review: 275, ctl: ['RS.MA-01', 'MOS-IR-01', 'SR 6.2'], hist: ['1.0', '1.5', '1.6'] },
    { title: 'Removable Media in OT Environments', type: 'guideline', v: '0.9', status: 'draft', owner: 'engineer', approver: null, eff: null, review: 60, ctl: ['SR 3.2'], hist: ['0.9'] },
    { title: 'OT Account Management Standard', type: 'standard', v: '1.3', status: 'retired', owner: 'admin', approver: 'ciso', eff: 900, review: -200, ctl: ['SR 1.3', 'PR.AA-01'], hist: ['1.0', '1.3'] },
  ];
  for (const p of POL) {
    const versions = p.hist.map((v, i) => ({ version: v, date: day(ctx.daysAgo((p.eff ?? 30) + (p.hist.length - 1 - i) * 180)), author: p.owner === 'ciso' ? 'Jordan Hale' : 'Policy owner',
      summary: i === 0 ? 'Initial issue' : r.pick(['Aligned with NIST CSF 2.0', 'Added vendor recording requirement', 'Clarified approval stages', 'Updated SLA table', 'Annual review — minor edits']) }));
    await ins(ctx.db, 'policies', { org_id: ctx.orgId, ref: await ctx.ref('POL'), title: p.title, doc_type: p.type, version: p.v,
      summary: `${p.title} — synthetic demonstration document (metadata only).`, content: `# ${p.title}\n\n1. Purpose\n2. Scope: Meridian OT sites (Northfield, Ashby, Port Kessel)\n3. Requirements\n4. Roles\n5. Exceptions\n\n(Demonstration content.)`,
      owner_id: ctx.users[p.owner], approver_id: p.approver ? ctx.users[p.approver] : null, approved_at: p.status === 'approved' || p.status === 'retired' ? ctx.daysAgo((p.eff ?? 0) + 5) : null,
      effective_date: p.eff ? day(ctx.daysAgo(p.eff)) : null, review_date: day(p.review >= 0 ? ctx.daysAhead(p.review) : ctx.daysAgo(-p.review)), status: p.status,
      versions: J(versions), control_ids: p.ctl.map((c) => ctl[c].id), created_at: ctx.daysAgo((p.eff ?? 30) + 400) });
  }

  // ---- evidence (metadata only) -----------------------------------------------------------------
  const EV: [string, string, string, string[], string, string, boolean, number, number | null][] = [
    // title, kind, filename, controls, status, uploader, restricted, uploadedDaysAgo, validDays (from upload)
    ['Asset inventory export (all sites)', 'report', 'asset-inventory-2026-10.xlsx', ['ID.AM-01', 'MOS-AM-01'], 'current', 'admin', false, 12, 90],
    ['Firmware inventory reconciliation', 'report', 'firmware-reconciliation-q3.pdf', ['ID.AM-02'], 'current', 'vuln', false, 40, 120],
    ['Zone & conduit diagram v7', 'document', 'zones-conduits-v7.pdf', ['ID.AM-03', 'SR 5.1', 'SR 5.2'], 'current', 'analyst', true, 60, 365],
    ['Vulnerability SLA report — September', 'report', 'vuln-sla-2026-09.pdf', ['ID.RA-01', 'MOS-VM-01'], 'current', 'vuln', false, 18, 45],
    ['Risk register extract and treatment plans', 'report', 'risk-register-2026-q3.xlsx', ['ID.RA-05'], 'current', 'analyst', false, 30, 90],
    ['Quarterly access recertification sign-off (NFD)', 'attestation', 'recert-nfd-q3-signed.pdf', ['PR.AA-01', 'SR 1.3'], 'current', 'engineer', false, 25, 92],
    ['Quarterly access recertification sign-off (ASH)', 'attestation', 'recert-ash-q2-signed.pdf', ['PR.AA-01', 'SR 1.3'], 'expired', 'engineer2', false, 140, 92],
    ['Privileged account MFA configuration screenshots', 'screenshot', 'mfa-config-ot-domains.png', ['SR 1.1', 'PR.AA-01'], 'current', 'admin', true, 20, 180],
    ['Backup job report (Veeam) — last 30 days', 'log', 'veeam-jobs-30d.csv', ['PR.DS-11', 'SR 7.3'], 'current', 'engineer', false, 4, 30],
    ['Restore test records — controllers', 'test_record', 'restore-tests-controllers-2026.pdf', ['MOS-BK-01', 'SR 7.3'], 'expiring', 'engineer', false, 330, 365],
    ['Patch lab test reports (Q3)', 'test_record', 'patch-lab-q3.zip', ['MOS-PM-01', 'PR.PS-02'], 'current', 'vuln', false, 22, 120],
    ['Collector coverage map and SPAN validation', 'pcap_summary', 'collector-coverage-2026-09.pdf', ['DE.CM-01', 'SR 6.2'], 'current', 'analyst', false, 33, 90],
    ['Detection rule catalogue export', 'config_export', 'detection-rules-export.json', ['DE.CM-01', 'SR 2.8'], 'current', 'analyst', false, 15, 180],
    ['Incident response tabletop exercise report 2026', 'report', 'ir-tabletop-2026.pdf', ['RS.MA-01', 'MOS-IR-01'], 'current', 'analyst', true, 95, 365],
    ['Recovery plan exercise — Reactor Hall', 'test_record', 'recovery-exercise-rx.pdf', ['RC.RP-01'], 'expiring', 'engineer', false, 350, 365],
    ['Vendor remote access session log sample', 'log', 'remote-sessions-sample-sep.csv', ['MOS-RA-01', 'SR 1.13'], 'current', 'analyst2', false, 28, 90],
    ['Vendor NDA register', 'document', 'vendor-nda-register.xlsx', ['GV.SC-07'], 'current', 'analyst2', true, 70, 365],
    ['Firewall rule review minutes — NFD', 'document', 'fw-review-nfd-2026.pdf', ['SR 5.2', 'MOS-NW-01'], 'current', 'analyst', false, 110, 365],
    ['Firewall rule review minutes — PKS', 'document', 'fw-review-pks-2025.pdf', ['SR 5.2'], 'expired', 'admin', false, 420, 365],
    ['SIS permit-to-work procedure and sample permits', 'document', 'sis-ptw-samples.pdf', ['MOS-SIS-01'], 'current', 'approver2', true, 45, 365],
    ['Configuration baseline compliance report', 'report', 'baseline-compliance-oct.pdf', ['MOS-CM-01', 'SR 7.6'], 'current', 'engineer', false, 6, 30],
    ['Antivirus / allow-listing deployment status', 'report', 'applocker-status.xlsx', ['SR 3.2'], 'current', 'vuln', false, 14, 60],
    ['Removable media kiosk logs', 'log', 'usb-kiosk-logs-q3.csv', ['SR 3.2'], 'requested', 'engineer', false, 3, null],
    ['Shared account inventory', 'report', 'shared-accounts.xlsx', ['MOS-RA-02'], 'current', 'admin', true, 19, 90],
    ['OT security roles & RACI', 'document', 'ot-raci-v4.pdf', ['GV.RR-02'], 'current', 'ciso', false, 200, 365],
    ['Unmanaged device investigation log', 'log', 'unmanaged-device-log.xlsx', ['MOS-AM-02'], 'current', 'analyst', false, 9, 60],
    ['Active scan approval records', 'attestation', 'active-scan-approvals.pdf', ['MOS-VM-02'], 'current', 'vuln', false, 33, 365],
    ['Wireless survey — Reactor Hall', 'report', 'wireless-survey-rx.pdf', ['MOS-WL-01'], 'rejected', 'analyst', false, 50, null],
    ['Physical access log extract', 'log', 'badge-log-control-rooms.csv', ['MOS-PH-01'], 'requested', 'approver', false, 2, null],
    ['Audit trail configuration — historians', 'config_export', 'historian-audit-config.txt', ['SR 2.8'], 'current', 'admin', false, 80, 365],
    ['Segmentation deviation report', 'report', 'segmentation-deviations-oct.pdf', ['PR.IR-01', 'SR 5.2'], 'current', 'analyst', false, 5, 30],
    ['Penetration test summary (Port Kessel)', 'report', 'pentest-pks-summary.pdf', ['SR 3.3'], 'current', 'admin', true, 16, 365],
    ['Business impact analysis — Northfield', 'document', 'bia-nfd.pdf', ['GV.OC-01'], 'current', 'ciso', true, 160, 365],
    ['Authenticator management procedure evidence', 'document', 'authenticator-mgmt.pdf', ['SR 1.5'], 'expiring', 'admin', false, 355, 365],
    ['Least privilege review — engineering groups', 'report', 'least-privilege-review.pdf', ['PR.AA-05', 'SR 2.1'], 'current', 'admin', false, 26, 180],
  ];
  const evRows: Record<string, unknown>[] = [];
  const evCtl: string[][] = [];
  for (const [title, kind, filename, ctls, status, by, restricted, up, valid] of EV) {
    const uploaded = ctx.daysAgo(up, 8);
    const ext = filename.split('.').pop()!;
    const mime = ({ pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', png: 'image/png', json: 'application/json', zip: 'application/zip', txt: 'text/plain' } as Record<string, string>)[ext];
    const validUntil = valid ? addHours(uploaded, valid * 24) : null;
    evRows.push({ org_id: ctx.orgId, ref: await ctx.ref('EVD'), title, kind, description: `${title}. Metadata only in the demonstration dataset — no file stored.`,
      record_type: 'controls', record_id: ctl[ctls[0]].id, object_key: null, filename: status === 'requested' ? null : filename, mime_type: status === 'requested' ? null : mime,
      size_bytes: status === 'requested' ? null : r.int(20_000, 9_000_000), sha256: status === 'requested' ? null : sha256(filename), restricted,
      valid_from: day(uploaded), valid_until: validUntil ? day(validUntil) : null, review_date: validUntil ? day(addHours(validUntil, -24 * 14)) : null, status,
      uploaded_by: ctx.users[by], created_at: uploaded, updated_at: uploaded });
    evCtl.push(ctls);
  }
  const evIds = await insMany(ctx.db, 'evidence', evRows);
  const ce: Record<string, unknown>[] = [];
  evIds.forEach((eid, i) => evCtl[i].forEach((c) => ce.push({ control_id: ctl[c].id, evidence_id: eid })));
  await insMany(ctx.db, 'control_evidence', ce, false);
  ctx.bag.evidence = evIds;

  // ---- audits & findings ------------------------------------------------------------------------
  const wsFor = (fwKey: string, sample: number) => Object.entries(ctl).filter(([, c]) => c.fw === fwKey && c.app === 'applicable').slice(0, sample).map(([cid, c]) => ({
    controlId: c.id, controlCode: cid, result: c.assess === E ? 'compliant' : c.assess === PE ? 'partially_compliant' : c.assess === IE ? 'non_compliant' : 'not_tested',
    notes: c.assess === IE ? 'Control not operating as designed — see finding.' : c.assess === NA ? 'Not tested in this audit.' : 'Evidence sampled and reviewed.', reviewer: 'Ravi Shah' }));
  const AUD = [
    { key: 'ra', name: 'Internal audit — remote access & vendor management 2026', type: 'internal', fw: 'mos', site: null, scope: 'Vendor identities, access requests, session recordings, shared accounts', lead: 'Ravi Shah (Internal Audit)', owner: 'auditor',
      start: 120, end: 95, status: 'completed', signed: true, ws: wsFor('mos', 10) },
    { key: 'iec', name: 'IEC 62443-3-3 gap assessment — Northfield', type: 'self_assessment', fw: 'iec', site: 'NFD', scope: 'Reactor Hall, Boiler House and SIS zones', lead: 'Priya Nair', owner: 'analyst',
      start: 45, end: 15, status: 'reporting', signed: false, ws: wsFor('iec', 13) },
    { key: 'nist', name: 'NIST CSF 2.0 profile review — Ashby', type: 'external', fw: 'nist', site: 'ASH', scope: 'Ashby treatment and distribution', lead: 'External assessor (fictional firm)', owner: 'ciso',
      start: 10, end: -10, status: 'fieldwork', signed: false, ws: wsFor('nist', 8).map((w, i) => (i > 4 ? { ...w, result: 'not_tested', notes: 'Fieldwork in progress.' } : w)) },
  ];
  const aud: Record<string, string> = {};
  for (const a of AUD) aud[a.key] = await ins(ctx.db, 'audits', { org_id: ctx.orgId, ref: await ctx.ref('AUD'), name: a.name, audit_type: a.type, framework_id: fw[a.fw], site_id: a.site ? ctx.sites[a.site].id : null,
    scope: a.scope, lead_auditor: a.lead, owner_id: ctx.users[a.owner], scheduled_start: day(ctx.daysAgo(a.start)), scheduled_end: day(a.end >= 0 ? ctx.daysAgo(a.end) : ctx.daysAhead(-a.end)), status: a.status,
    worksheet: J(a.ws), signed_off_by: a.signed ? ctx.users.auditor : null, signed_off_at: a.signed ? ctx.daysAgo(a.end - 5) : null, created_at: ctx.daysAgo(a.start + 20) });

  const FND: [string, string | null, string, string, string, string | null, string, number, string, string?][] = [
    // audit, control, title, severity, owner, site, status, dueDays(+future/-past), corrective action, closure evidence
    ['ra', 'MOS-RA-02', 'Shared engineering accounts in use on NFD EWS and PKS servers', 'high', 'admin', 'NFD', 'in_progress', -20, 'Replace eng-shared and pks-admin with named accounts; enforce MFA.'],
    ['ra', 'MOS-RA-01', 'Vendor session outside approved window not detected for 3 days', 'medium', 'analyst2', 'PKS', 'action_planned', 25, 'Alert on sessions outside access-request window; daily review.'],
    ['ra', 'GV.SC-07', 'Integrator equipment left on site after project close', 'high', 'engineer2', 'ASH', 'open', 10, 'Add physical sweep to project close checklist.'],
    ['ra', 'MOS-RA-01', 'Two vendor identities without NDA on file', 'low', 'analyst2', null, 'closed', -40, 'NDAs obtained.', 'NDA register updated; evidence EVD attached.'],
    ['ra', 'SR 1.13', 'Session recordings not retained for 90 days', 'medium', 'analyst2', null, 'pending_verification', -5, 'Retention set to 180 days on platform.'],
    ['ra', 'MOS-RA-02', 'Factory default credentials on serial device servers', 'high', 'engineer', 'NFD', 'in_progress', -10, 'Upgrade NPort firmware and set unique credentials (change request approved).'],
    ['iec', 'SR 5.2', 'Any-to-any temporary rule on L3/L2 firewall', 'critical', 'analyst', 'NFD', 'open', -3, 'Remove TEMP-ANY policy; formal rule review.'],
    ['iec', 'SR 1.3', 'Leaver account still enabled 140 days after departure', 'high', 'admin', 'NFD', 'action_planned', 5, 'Automate leaver feed from HR to OT domain.'],
    ['iec', 'SR 7.3', 'No tested restore for 40 % of critical controllers', 'high', 'engineer', 'NFD', 'in_progress', 60, 'Restore test programme for all critical controllers within 6 months.'],
    ['iec', 'SR 3.2', 'Allow-listing in audit mode on one engineering workstation', 'medium', 'vuln', 'ASH', 'open', 14, 'Switch AppLocker to enforced; investigate change.'],
    ['iec', 'SR 7.6', 'Baseline exceptions without expiry review', 'low', 'engineer', null, 'risk_accepted', 90, 'Accepted pending baseline v3 rollout.'],
    ['iec', 'SR 6.2', 'SIS zone monitoring is partial (tap on one segment only)', 'medium', 'analyst', 'NFD', 'action_planned', 45, 'Add tap on Yokogawa Vnet/IP domain during turnaround.'],
    ['nist', 'PR.DS-11', 'Backups for distribution RTUs not configured', 'medium', 'engineer2', 'ASH', 'open', 30, 'Configure RTU configuration pulls in the collector.'],
    ['nist', 'ID.AM-03', 'Data-flow documentation outdated for distribution telemetry', 'observation', 'engineer2', 'ASH', 'open', 60, 'Refresh conduit documentation from observed flows.'],
    ['nist', null, 'Cellular paths not covered by risk assessment', 'high', 'engineer2', 'ASH', 'open', 20, 'Include cellular telemetry in the distribution risk review.'],
    ['ra', 'MOS-RA-01', 'Access request approvals granted by requester\'s line manager without asset owner', 'medium', 'analyst2', null, 'closed', -70, 'Workflow changed to require sponsor/asset owner stage.', 'Workflow configuration exported and reviewed; 10 sampled requests compliant.'],
  ];
  const fRows: Record<string, unknown>[] = [];
  for (const [a, c, title, sev, owner, site, status, due, action, closure] of FND) {
    const created = ctx.daysAgo(AUD.find((x) => x.key === a)!.end >= 0 ? AUD.find((x) => x.key === a)!.end + r.int(0, 5) : r.int(1, 8));
    fRows.push({ org_id: ctx.orgId, ref: await ctx.ref('FND'), audit_id: aud[a], control_id: c ? ctl[c].id : null, title, description: `${title}. Identified during ${AUD.find((x) => x.key === a)!.name}.`,
      severity: sev, site_id: site ? ctx.sites[site].id : null, owner_id: ctx.users[owner], corrective_action: action, due_date: day(due >= 0 ? ctx.daysAhead(due) : ctx.daysAgo(-due)), status,
      closure_evidence: closure ?? null, reviewer_id: status === 'closed' || status === 'pending_verification' ? ctx.users.auditor : null,
      reviewer_signoff_at: status === 'closed' ? ctx.daysAgo(r.int(5, 30)) : null, created_at: created, updated_at: ctx.daysAgo(r.int(0, 10)) });
  }
  const fIds = await insMany(ctx.db, 'audit_findings', fRows);
  ctx.bag.findings = fIds.map((id, i) => ({ id, title: FND[i][2], status: FND[i][6], owner: FND[i][4], site: FND[i][5], due: FND[i][7] }));
}
