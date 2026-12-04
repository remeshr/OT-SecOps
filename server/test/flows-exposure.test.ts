import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { one, q } from '../src/db/index.js';
import { startWorker, stopWorker } from '../src/jobs/queue.js';
import { createAsset, createOrg, createUser, inject, login, setup, type TestOrg } from './helpers.js';

/**
 * End-to-end use-case flows through the real API routes for the exposure modules:
 * OT asset management, network visibility, vulnerability management, patch & update management, configuration management.
 */

let org: TestOrg;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await setup();
  org = await createOrg('Exposure Flows Ltd');
  ids.admin = await createUser(org, 'admin@exposure.test', 'org_admin');
  ids.analyst = await createUser(org, 'analyst@exposure.test', 'analyst');
  ids.vm = await createUser(org, 'vm@exposure.test', 'vuln_manager');
  ids.eng = await createUser(org, 'eng@exposure.test', 'plant_engineer');
  ids.appr1 = await createUser(org, 'appr1@exposure.test', 'change_approver');
  ids.appr2 = await createUser(org, 'appr2@exposure.test', 'change_approver');
  startWorker();
});
afterAll(() => stopWorker());

async function waitJob(c: Awaited<ReturnType<typeof login>>, jobId: string) {
  let job: any;
  for (let i = 0; i < 160; i++) {
    job = (await c.get(`/jobs/${jobId}`)).body;
    if (['completed', 'failed', 'cancelled'].includes(job.status)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  return job;
}

async function approveAll(approvalId: string, approvers = ['appr1@exposure.test', 'appr2@exposure.test']) {
  let last: any;
  for (const email of approvers) {
    const c = await login(email);
    last = await c.post(`/approvals/${approvalId}/decide`, { action: 'approve', comment: `Approved by ${email}` });
    expect(last.status).toBe(200);
  }
  return last.body;
}

function multipart(filename: string, content: string, contentType = 'text/csv') {
  const boundary = '----otsflowboundary' + Math.random().toString(16).slice(2);
  const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n${content}\r\n--${boundary}--\r\n`;
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

// ------------------------------------------------------------------------------------------------
describe('OT asset management', () => {
  it('creates, updates and retires an asset with an audited reason', async () => {
    const a = await login('analyst@exposure.test');
    const c = await a.post('/r/assets', { name: 'Filler PLC', site_id: org.siteA, category_id: org.categoryPlc, criticality: 'high', vendor: 'Siemens', model: 'S7-1500', serial_number: 'FLOW-SN-1', ip_addresses: ['10.1.1.10'] });
    expect(c.status).toBe(200);
    const id = c.body.data.id;
    expect(c.body.data.ref).toMatch(/^AST-/);

    const u = await a.patch(`/r/assets/${id}`, { name: 'Filler PLC (line 1)', criticality: 'critical' });
    expect(u.status).toBe(200);
    expect(u.body.data.name).toBe('Filler PLC (line 1)');

    expect((await a.post(`/assets/${id}/retire`, { reason: 'no' })).status).toBe(422);
    const r = await a.post(`/assets/${id}/retire`, { reason: 'Replaced by new controller during line upgrade', replacement_plan: 'Migrate to S7-1500F' });
    expect(r.status).toBe(200);
    expect(r.body.data.lifecycle_status).toBe('retired');
    expect((await a.post(`/assets/${id}/retire`, { reason: 'Retire twice should conflict' })).status).toBe(409);

    const audits = await q<any>(`SELECT action FROM audit_events WHERE org_id = $1 AND target_id = $2`, [org.orgId, id]);
    expect(audits.map((x) => x.action)).toEqual(expect.arrayContaining(['assets.create', 'assets.update', 'assets.retire']));
    const comments = await a.get(`/records/assets/${id}/comments`);
    expect(comments.body.some((x: any) => /Retired: Replaced/.test(x.body))).toBe(true);
  });

  it('merges a duplicate into the survivor, moving links and keeping the survivor reference', async () => {
    const a = await login('analyst@exposure.test');
    const s = (await a.post('/r/assets', { name: 'Boiler HMI', site_id: org.siteA, category_id: org.categoryPlc, criticality: 'medium', ip_addresses: ['10.1.2.1'] })).body.data;
    const d = (await a.post('/r/assets', { name: 'Boiler HMI (discovered)', site_id: org.siteA, category_id: org.categoryPlc, criticality: 'high', ip_addresses: ['10.1.2.2'], hostname: 'boiler-hmi' })).body.data;
    await a.post(`/records/assets/${d.id}/comments`, { body: 'Seen by passive discovery' });

    expect((await a.post('/assets/merge', { survivorId: s.id, duplicateId: s.id, reason: 'Same asset twice' })).status).toBe(400);
    const m = await a.post('/assets/merge', { survivorId: s.id, duplicateId: d.id, reason: 'Same physical HMI found by discovery' });
    expect(m.status).toBe(200);
    expect(m.body.survivor.ref).toBe(s.ref);
    expect(m.body.survivor.ip_addresses).toEqual(expect.arrayContaining(['10.1.2.1', '10.1.2.2']));
    expect(m.body.survivor.hostname).toBe('boiler-hmi');
    expect(m.body.survivor.criticality).toBe('high');
    expect((await a.get(`/r/assets/${d.id}`)).status).toBe(404);
    const comments = (await a.get(`/records/assets/${s.id}/comments`)).body.map((x: any) => x.body);
    expect(comments).toEqual(expect.arrayContaining(['Seen by passive discovery']));
  });

  it('imports an asset register: preview (errors, duplicates) → commit as a background job', async () => {
    const admin = await login('admin@exposure.test');
    await admin.post('/r/assets', { name: 'Existing Drive', site_id: org.siteA, category_id: org.categoryPlc, criticality: 'low', vendor: 'ABB', model: 'ACS880', serial_number: 'IMP-EXIST-1' });
    const csv = [
      'Asset name,Site,Category,Criticality,IP addresses,Serial number,Vendor,Model',
      'Imported PLC 1,A,plc,high,10.9.0.1,IMP-NEW-1,Siemens,S7-1200',
      'Imported PLC 2,B,plc,low,10.9.0.2,IMP-NEW-2,Siemens,S7-1200',
      'Bad site PLC,ZZZ,plc,medium,10.9.0.3,IMP-NEW-3,Siemens,S7-1200',
      'Existing Drive renamed,A,plc,low,10.9.0.4,IMP-EXIST-1,ABB,ACS880',
    ].join('\r\n');
    const mp = multipart('register.csv', csv);
    const up = await inject({ method: 'POST', url: '/api/v1/imports/assets', headers: { cookie: admin.cookie, 'x-requested-with': 'ot-sentinel', ...mp.headers }, payload: mp.body });
    expect(up.statusCode).toBe(200);
    const sum = JSON.parse(up.body);
    expect(sum.total_rows).toBe(4);
    expect(sum.error_rows).toBe(1);
    expect(sum.duplicate_rows).toBe(1);

    const prev = await admin.get(`/imports/${sum.id}`);
    expect(prev.status).toBe(200);
    expect(prev.body.status).toBe('ready');
    const rows = prev.body.rows;
    expect(rows.find((r: any) => r.display.name === 'Bad site PLC').action).toBe('skip');
    expect(rows.find((r: any) => r.display.name === 'Existing Drive renamed').action).toBe('update');

    // rows with validation errors cannot be forced in
    const bad = rows.find((r: any) => r.display.name === 'Bad site PLC').row;
    expect((await admin.post(`/imports/${sum.id}/commit`, { decisions: { [bad]: 'create' } })).status).toBe(400);

    const commit = await admin.post(`/imports/${sum.id}/commit`, {});
    expect(commit.status).toBe(200);
    expect(commit.body.planned).toBe(3);
    const job = await waitJob(admin, commit.body.job.id);
    expect(job.status).toBe('completed');
    const created = await q<any>(`SELECT name FROM assets WHERE org_id = $1 AND serial_number IN ('IMP-NEW-1','IMP-NEW-2','IMP-NEW-3')`, [org.orgId]);
    expect(created.map((r) => r.name).sort()).toEqual(['Imported PLC 1', 'Imported PLC 2']);
    expect((await admin.get(`/imports/${sum.id}`)).body.status).toBe('completed');
    // committing twice is refused
    expect((await admin.post(`/imports/${sum.id}/commit`, {})).status).toBe(409);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Network visibility', () => {
  let src: string, dst: string;
  beforeAll(async () => {
    src = await createAsset(org, org.siteA, 'Net EWS');
    dst = await createAsset(org, org.siteA, 'Net PLC');
  });

  async function newFlow(port: number) {
    const a = await login('analyst@exposure.test');
    const r = await a.post('/r/network_flows', { src_asset_id: src, dst_asset_id: dst, src_ip: '10.2.0.1', dst_ip: '10.2.0.2', protocol: 'Modbus/TCP', port, site_id: org.siteA });
    expect(r.status).toBe(200);
    expect(r.body.data.origin).toBe('documented');
    expect(r.body.data.approval_status).toBe('unreviewed');
    return r.body.data;
  }

  it('reviews and approves a communication flow (viewer-level roles cannot)', async () => {
    const f = await newFlow(502);
    const eng = await login('eng@exposure.test'); // plant engineer: network read only
    expect((await eng.patch(`/r/network_flows/${f.id}`, { approval_status: 'approved' })).status).toBe(403);
    const a = await login('analyst@exposure.test');
    const r = await a.patch(`/r/network_flows/${f.id}`, { approval_status: 'approved', in_baseline: true });
    expect(r.status).toBe(200);
    expect(r.body.data.approval_status).toBe('approved');
  });

  it('escalates flows to an alert and to a task; flows are marked escalated', async () => {
    const a = await login('analyst@exposure.test');
    const f1 = await newFlow(503);
    const f2 = await newFlow(504);
    expect((await a.post('/network/flows/escalate', { ids: [f1.id], target: 'alert', note: 'no' })).status).toBe(422);
    const al = await a.post('/network/flows/escalate', { ids: [f1.id], target: 'alert', note: 'Unexpected Modbus write traffic from EWS', severity: 'high' });
    expect(al.status).toBe(200);
    expect(al.body.created.type).toBe('alert');
    const alert = await one<any>(`SELECT severity, site_id FROM alerts WHERE id = $1 AND org_id = $2`, [al.body.created.id, org.orgId]);
    expect(alert).toMatchObject({ severity: 'high', site_id: org.siteA });
    const tk = await a.post('/network/flows/escalate', { ids: [f2.id], target: 'task', note: 'Confirm with owner whether this is expected' });
    expect(tk.status).toBe(200);
    expect(tk.body.created.type).toBe('task');
    const task = (await a.get(`/r/tasks/${tk.body.created.id}`)).body.data;
    expect(task.links.some((l: any) => l.type === 'network_flow' && l.id === f2.id)).toBe(true);
    for (const f of [f1, f2]) expect((await a.get(`/r/network_flows/${f.id}`)).body.data.approval_status).toBe('escalated');
  });

  it('records a segmentation exception only with reason and expiry, and raises a deviation task', async () => {
    const a = await login('analyst@exposure.test');
    const f = await newFlow(505);
    const dev = (await one<any>(`INSERT INTO segmentation_deviations (org_id, ref, flow_id, site_id, title, severity, proposed_action)
      VALUES ($1,'DEV-T1',$2,$3,'L3 → L1 direct Modbus','high','Route via jump host') RETURNING id`, [org.orgId, f.id, org.siteA]))!.id;
    expect((await a.patch(`/r/segmentation_deviations/${dev}`, { status: 'exception' })).status).toBe(400);
    expect((await a.patch(`/r/segmentation_deviations/${dev}`, { status: 'exception', exception_reason: 'Vendor support until cutover' })).status).toBe(400);
    const expires = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    const ok = await a.patch(`/r/segmentation_deviations/${dev}`, { status: 'exception', exception_reason: 'Vendor support until cutover', exception_expires: expires });
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('exception');

    const dev2 = (await one<any>(`INSERT INTO segmentation_deviations (org_id, ref, flow_id, site_id, title, severity) VALUES ($1,'DEV-T2',$2,$3,'Telnet to switch','medium') RETURNING id`, [org.orgId, f.id, org.siteA]))!.id;
    const t = await a.post(`/network/deviations/${dev2}/task`, {});
    expect(t.status).toBe(200);
    expect(t.body.task.type).toBe('mitigation');
    expect((await a.get(`/r/segmentation_deviations/${dev2}`)).body.data.status).toBe('in_progress');
    expect((await a.post(`/network/deviations/${dev2}/task`, {})).status).toBe(400); // one open task per deviation
  });
});

// ------------------------------------------------------------------------------------------------
describe('Vulnerability management', () => {
  let assetId: string;
  beforeAll(async () => { assetId = await createAsset(org, org.siteA, 'Vuln target PLC'); });

  async function newVuln(title: string) {
    const vm = await login('vm@exposure.test');
    const r = await vm.post('/r/vulnerabilities', { title, severity: 'high', discovery_source: 'Vendor advisory', confidence: 'suspected', first_detected: new Date().toISOString(), site_id: org.siteA, cve: 'CVE-2026-0001' });
    expect(r.status).toBe(200);
    await q(`INSERT INTO vulnerability_assets (org_id, vulnerability_id, asset_id) VALUES ($1,$2,$3)`, [org.orgId, r.body.data.id, assetId]);
    return r.body.data;
  }

  it('triage → remediation task → closure request → retest → independent closure approval', async () => {
    const v = await newVuln('S7 web server overflow');
    const vm = await login('vm@exposure.test');
    expect((await vm.post(`/vulns/${v.id}/triage`, { status: 'false_positive' })).status).toBe(400); // FP needs evidence
    const tri = await vm.post(`/vulns/${v.id}/triage`, { confidence: 'confirmed', owner_id: ids.analyst, due_date: '2030-01-31', note: 'Confirmed by firmware version' });
    expect(tri.status).toBe(200);
    expect(tri.body).toMatchObject({ status: 'triaged', confidence: 'confirmed', owner_id: ids.analyst });

    const admin = await login('admin@exposure.test');
    const task = await admin.post(`/vulns/${v.id}/tasks`, { owner_id: ids.analyst, asset_ids: [assetId], checklist: ['Apply firmware'] });
    expect(task.status).toBe(200);
    expect((await vm.get(`/r/vulnerabilities/${v.id}`)).body.data.status).toBe('in_remediation');

    const an = await login('analyst@exposure.test');
    expect((await an.post(`/vulns/remediation/${task.body.id}/move`, { status: 'done' })).status).toBe(400); // evidence required
    const mv = await an.post(`/vulns/remediation/${task.body.id}/move`, { status: 'done', evidence: 'Firmware V3.1 applied, verified on HMI' });
    expect(mv.status).toBe(200);
    expect(mv.body).toMatchObject({ closureRequested: true, task: { status: 'in_review' } });

    const a1 = await login('appr1@exposure.test');
    // checklist incomplete → refused
    expect((await a1.post(`/vulns/remediation/${task.body.id}/approve-closure`, {})).status).toBe(409);
    await q(`UPDATE tasks SET checklist = '[{"id":"c1","text":"Apply firmware","done":true}]' WHERE id = $1`, [task.body.id]);
    // retest not yet passed → refused
    const noRetest = await a1.post(`/vulns/remediation/${task.body.id}/approve-closure`, {});
    expect(noRetest.status).toBe(409);
    expect(noRetest.body.error.message).toMatch(/Retest/);
    // creator cannot approve (separation of duties)
    expect((await admin.post(`/vulns/remediation/${task.body.id}/approve-closure`, {})).status).toBe(403);

    expect((await an.post(`/vulns/${v.id}/request-retest`, { note: 'Please rescan' })).body.retest_status).toBe('pending');
    expect((await an.post(`/vulns/${v.id}/retest-result`, { result: 'failed', evidence: 'Still vulnerable per scan', closeAsRemediated: true })).status).toBe(400);
    const rt = await an.post(`/vulns/${v.id}/retest-result`, { result: 'passed', evidence: 'Rescan on 2026-10-20 shows fixed version', closeAsRemediated: true });
    expect(rt.status).toBe(200);
    expect(rt.body).toMatchObject({ status: 'remediated', retest_status: 'passed' });

    const done = await a1.post(`/vulns/remediation/${task.body.id}/approve-closure`, { comment: 'Evidence reviewed' });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('done');
    expect((await one<any>(`SELECT closure_approved_by FROM tasks WHERE id = $1`, [task.body.id]))!.closure_approved_by).toBe(ids.appr1);
    // closed findings do not take new remediation tasks
    expect((await admin.post(`/vulns/${v.id}/tasks`, {})).status).toBe(409);
  });

  it('exception request → approval sets risk accepted; withdraw/resubmit/reject; periodic review', async () => {
    const vm = await login('vm@exposure.test');
    const a1 = await login('appr1@exposure.test');
    const v = await newVuln('Legacy protocol without authentication');
    const expires = new Date(Date.now() + 60 * 86400_000).toISOString().slice(0, 10);
    const body = { vulnerability_id: v.id, reason: 'Cannot patch until 2027 outage', compensating_controls: 'Conduit restricted to EWS only', owner_id: ids.vm, expires_at: expires };
    expect((await vm.post('/vuln-exceptions', { ...body, expires_at: '2020-01-01' })).status).toBe(400);
    expect((await vm.post('/vuln-exceptions', { ...body, expires_at: new Date(Date.now() + 400 * 86400_000).toISOString().slice(0, 10) })).status).toBe(400);
    const ex = await vm.post('/vuln-exceptions', body);
    expect(ex.status).toBe(200);
    expect(ex.body.data.status).toBe('pending');
    expect((await vm.post('/vuln-exceptions', body)).status).toBe(409); // one active exception per finding
    expect((await vm.post(`/approvals/${ex.body.approvalId}/decide`, { action: 'approve' })).status).toBe(403); // no vulns:approve
    const ap = await a1.post(`/approvals/${ex.body.approvalId}/decide`, { action: 'approve', comment: 'Accepted for 60 days' });
    expect(ap.status).toBe(200);
    expect(ap.body.status).toBe('approved');
    const after = (await vm.get(`/r/vuln_exceptions/${ex.body.data.id}`)).body.data;
    expect(after.status).toBe('approved');
    expect((await vm.get(`/r/vulnerabilities/${v.id}`)).body.data.status).toBe('risk_accepted');
    const rev = await vm.post(`/vuln-exceptions/${ex.body.data.id}/review`, { outcome: 'continue', notes: 'Controls still effective' });
    expect(rev.status).toBe(200);
    expect(rev.body.next_review).toBeTruthy();
    expect((await vm.post(`/vuln-exceptions/${ex.body.data.id}/review`, { outcome: 'revoke', notes: 'Revoke without approve perm' })).status).toBe(403);

    // second finding: withdraw → resubmit → reject with a reason
    const v2 = await newVuln('Default credentials on HMI');
    const ex2 = await vm.post('/vuln-exceptions', { ...body, vulnerability_id: v2.id });
    expect(ex2.status).toBe(200);
    expect((await vm.post(`/approvals/${ex2.body.approvalId}/withdraw`, {})).status).toBe(200);
    const re = await vm.post(`/vuln-exceptions/${ex2.body.data.id}/submit`, {});
    expect(re.status).toBe(200);
    expect(re.body.approvalId).not.toBe(ex2.body.approvalId);
    expect((await a1.post(`/approvals/${re.body.approvalId}/decide`, { action: 'reject' })).status).toBe(400);
    expect((await a1.post(`/approvals/${re.body.approvalId}/decide`, { action: 'reject', comment: 'Change the default password instead' })).status).toBe(200);
    expect((await vm.get(`/r/vuln_exceptions/${ex2.body.data.id}`)).body.data.status).toBe('rejected');
  });
});

// ------------------------------------------------------------------------------------------------
describe('Patch & update management', () => {
  let patchId: string, testId: string, rollbackId: string, windowId: string;
  const assets: string[] = [];
  const plan = { prechecks: ['Confirm line stopped'], steps: ['Download package', 'Apply firmware', 'Reboot controller'], successCriteria: ['Controller in RUN'], abortCriteria: ['Fault LED'], backupConfirmed: true, expectedDowntimeMinutes: 30 };

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) assets.push(await createAsset(org, org.siteA, `Patch target ${i}`));
    patchId = (await one<any>(`INSERT INTO patches (org_id, ref, patch_identifier, title, vendor, update_type, target_version, integrity_status, checksum, severity)
      VALUES ($1,'PAT-T1','SSA-123','S7-1500 firmware V3.1','Siemens','firmware','V3.1','verified','abc123def456','high') RETURNING id`, [org.orgId]))!.id;
    for (const a of assets) await q(`INSERT INTO patch_assets (org_id, patch_id, asset_id, status) VALUES ($1,$2,$3,'missing')`, [org.orgId, patchId, a]);
    testId = (await one<any>(`INSERT INTO patch_tests (org_id, ref, patch_id, environment, outcome, findings, tested_by, tested_at)
      VALUES ($1,'TST-T1',$2,'lab','passed','No regressions in lab rig',$3, now()) RETURNING id`, [org.orgId, patchId, ids.eng]))!.id;
    rollbackId = (await one<any>(`INSERT INTO rollback_plans (org_id, ref, patch_id, title, rollback_supported, steps) VALUES ($1,'RBK-T1',$2,'Restore V3.0 image','yes','Load V3.0 from memory card') RETURNING id`, [org.orgId, patchId]))!.id;
    windowId = (await one<any>(`INSERT INTO maintenance_windows (org_id, ref, site_id, title, kind, starts_at, ends_at)
      VALUES ($1,'MW-T1',$2,'Saturday outage','maintenance', now() + interval '1 hour', now() + interval '6 hours') RETURNING id`, [org.orgId, org.siteA]))!.id;
  });

  it('compatibility test sign-off enforces separation of duties and sets compatibility', async () => {
    const eng = await login('eng@exposure.test');
    expect((await eng.post(`/patch-tests/${testId}/sign-off`, { decision: 'accept' })).status).toBe(403); // no patches:approve
    // the tester (even with approve permission) cannot sign off their own test
    await q(`UPDATE patch_tests SET tested_by = $2 WHERE id = $1`, [testId, ids.appr1]);
    const a1 = await login('appr1@exposure.test');
    expect((await a1.post(`/patch-tests/${testId}/sign-off`, { decision: 'accept' })).status).toBe(403);
    await q(`UPDATE patch_tests SET tested_by = $2 WHERE id = $1`, [testId, ids.eng]);
    const ok = await a1.post(`/patch-tests/${testId}/sign-off`, { decision: 'accept', comment: 'Lab evidence reviewed' });
    expect(ok.status).toBe(200);
    expect(ok.body.operational_acceptance).toBe('accepted');
    expect((await one<any>(`SELECT compatibility_status FROM patches WHERE id = $1`, [patchId]))!.compatibility_status).toBe('compatible');
    expect((await a1.post(`/patch-tests/${testId}/sign-off`, { decision: 'accept' })).status).toBe(409);
  });

  it('deployment: create → submit → refused before approval → 2-stage approval → plan edit invalidates → re-approve → manual execution & confirmation', async () => {
    const eng = await login('eng@exposure.test');
    const body = { patch_id: patchId, window_id: windowId, method: 'manual', target_asset_ids: [assets[0]], rollback_plan_id: rollbackId, plan };
    // an asset not affected by the update cannot be targeted
    const other = await createAsset(org, org.siteA, 'Unaffected');
    expect((await eng.post('/deployments', { ...body, target_asset_ids: [other] })).status).toBe(400);
    const c = await eng.post('/deployments', body);
    expect(c.status).toBe(200);
    const depId = c.body.id;
    expect(c.body.status).toBe('draft');

    const sub = await eng.post(`/deployments/${depId}/submit`, {});
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe('pending_approval');
    const approvalId = sub.body.approval_id;
    expect((await eng.post(`/deployments/${depId}/execute`, {})).status).toBe(403); // no execution without approval

    // requester cannot approve; same approver cannot do both stages
    const a1 = await login('appr1@exposure.test');
    expect((await a1.post(`/approvals/${approvalId}/decide`, { action: 'approve' })).status).toBe(200);
    expect((await a1.post(`/approvals/${approvalId}/decide`, { action: 'approve' })).status).toBe(403);
    const a2 = await login('appr2@exposure.test');
    const fin = await a2.post(`/approvals/${approvalId}/decide`, { action: 'approve', comment: 'Ops sign-off' });
    expect(fin.body.status).toBe('approved');
    expect((await eng.get(`/r/deployments/${depId}`)).body.data.status).toBe('approved');

    // material plan edit after approval invalidates it and returns the deployment to draft
    const edit = await eng.patch(`/deployments/${depId}`, { ...body, plan: { ...plan, steps: [...plan.steps, 'Verify I/O'] } });
    expect(edit.status).toBe(200);
    expect(edit.body.status).toBe('draft');
    expect((await one<any>(`SELECT status FROM approvals WHERE id = $1`, [approvalId]))!.status).toBe('invalidated');
    expect((await eng.post(`/deployments/${depId}/execute`, {})).status).toBe(403);

    const sub2 = await eng.post(`/deployments/${depId}/submit`, {});
    expect(sub2.status).toBe(200);
    await approveAll(sub2.body.approval_id);

    // outside the maintenance window execution is refused (non-demo org)
    expect((await eng.post(`/deployments/${depId}/execute`, { simulateNow: true })).status).toBe(409);
    await q(`UPDATE maintenance_windows SET starts_at = now() - interval '10 minutes' WHERE id = $1`, [windowId]);
    const ex = await eng.post(`/deployments/${depId}/execute`, {});
    expect(ex.status).toBe(200);
    expect(ex.body).toMatchObject({ status: 'running', simulated: false });
    expect((await eng.post(`/deployments/${depId}/execute`, {})).status).toBe(409); // idempotent: no duplicate execution

    const target = (await one<any>(`SELECT id FROM deployment_targets WHERE deployment_id = $1`, [depId]))!.id;
    const steps = [...plan.steps, 'Verify I/O'];
    expect((await eng.post(`/deployments/${depId}/targets/${target}/confirm`, { outcome: 'succeeded', stepsConfirmed: steps.slice(0, 1), postcheck: 'Controller in RUN' })).status).toBe(400);
    const conf = await eng.post(`/deployments/${depId}/targets/${target}/confirm`, { outcome: 'succeeded', stepsConfirmed: steps, postcheck: 'Controller in RUN, no faults' });
    expect(conf.status).toBe(200);
    expect(conf.body.deploymentStatus).toBe('completed');
    expect((await one<any>(`SELECT status FROM patch_assets WHERE patch_id = $1 AND asset_id = $2`, [patchId, assets[0]]))!.status).toBe('installed');
    expect((await one<any>(`SELECT firmware FROM assets WHERE id = $1`, [assets[0]]))!.firmware).toBe('V3.1');
  });

  it('demo organisation: execution is simulated and labelled, never applied to the real inventory', async () => {
    await q(`UPDATE organizations SET is_demo = true WHERE id = $1`, [org.orgId]);
    try {
      await q(`UPDATE maintenance_windows SET starts_at = now() + interval '1 hour' WHERE id = $1`, [windowId]);
      const eng = await login('eng@exposure.test');
      const c = await eng.post('/deployments', { patch_id: patchId, window_id: windowId, method: 'automated', target_asset_ids: [assets[1]], rollback_plan_id: rollbackId, plan });
      expect(c.status).toBe(200);
      const depId = c.body.id;
      const sub = await eng.post(`/deployments/${depId}/submit`, {});
      expect(sub.status).toBe(200);
      await approveAll(sub.body.approval_id);
      const ex = await eng.post(`/deployments/${depId}/execute`, { simulateNow: true });
      expect(ex.status).toBe(200);
      expect(ex.raw.headers['x-demo-mode']).toBe('true');
      expect(ex.body.simulated).toBe(true);
      let dep: any;
      for (let i = 0; i < 160; i++) {
        dep = await one<any>(`SELECT status, simulated FROM deployments WHERE id = $1`, [depId]);
        if (['completed', 'failed'].includes(dep.status)) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(dep.simulated).toBe(true);
      expect(['completed', 'failed']).toContain(dep.status);
      // simulated results never change real asset firmware
      expect((await one<any>(`SELECT firmware FROM assets WHERE id = $1`, [assets[1]]))!.firmware).not.toBe('V3.1');
    } finally {
      await q(`UPDATE organizations SET is_demo = false WHERE id = $1`, [org.orgId]);
    }
  });
});

// ------------------------------------------------------------------------------------------------
describe('Configuration management', () => {
  let itemId: string;
  beforeAll(async () => {
    const asset = await createAsset(org, org.siteA, 'Config switch');
    itemId = (await one<any>(`INSERT INTO config_items (org_id, ref, asset_id, name, config_type, collection_source, current_version, backup_available, restore_procedure)
      VALUES ($1,'CFG-T1',$2,'Core switch running-config','switch_config','collector',2,true,'Use vendor CLI') RETURNING id`, [org.orgId, asset]))!.id;
    await q(`INSERT INTO config_versions (org_id, config_item_id, version, collected_at, source, content, sha256) VALUES
      ($1,$2,1, now() - interval '2 days','collector',$3,'sha-v1'), ($1,$2,2, now(),'collector',$4,'sha-v2')`,
    [org.orgId, itemId, 'hostname core\nsnmp-server community public RO\ninterface Gi1/0/1\n shutdown\n', 'hostname core\nsnmp-server community s3cr3t RO\ninterface Gi1/0/1\n no shutdown\n']);
  });

  it('shows a masked diff between versions', async () => {
    const eng = await login('eng@exposure.test');
    const d = await eng.get(`/config/items/${itemId}/diff`);
    expect(d.status).toBe(200);
    expect(d.body.from.version).toBe(1);
    expect(d.body.to.version).toBe(2);
    expect(d.body.identical).toBe(false);
    expect(d.body.stats.added).toBeGreaterThan(0);
    const text = JSON.stringify(d.body.lines);
    expect(text).not.toMatch(/s3cr3t|public RO/);
    expect((await eng.get(`/config/items/${itemId}/diff?from=1&to=9`)).status).toBe(404);
  });

  it('restore request → 2-stage approval → manual task → checklist → completion', async () => {
    const eng = await login('eng@exposure.test');
    expect((await eng.post(`/config/items/${itemId}/restore-request`, { version: 2, reason: 'Restore the current version' })).status).toBe(400);
    const r = await eng.post(`/config/items/${itemId}/restore-request`, { version: 1, reason: 'Unauthorised change re-enabled Gi1/0/1' });
    expect(r.status).toBe(200);
    expect((await eng.post(`/config/items/${itemId}/restore-request`, { version: 1, reason: 'Duplicate restore request' })).status).toBe(409);
    expect((await eng.post(`/config/restore-requests/${r.body.id}/complete`, { evidence: 'Restored and verified' })).status).toBe(409);

    await approveAll(r.body.approvalId);
    const reqs = (await eng.get(`/config/items/${itemId}/restore-requests`)).body;
    const rr = reqs.find((x: any) => x.id === r.body.id);
    expect(rr.status).toBe('approved_manual');
    expect(rr.task_id).toBeTruthy();
    expect(rr.change_status).toBe('approved');

    expect((await eng.post(`/config/restore-requests/${r.body.id}/complete`, { evidence: 'Restored and verified by hash' })).status).toBe(409); // checklist open
    const task = (await eng.get(`/r/tasks/${rr.task_id}`)).body.data;
    const upd = await eng.patch(`/r/tasks/${rr.task_id}`, { checklist: task.checklist.map((c: any) => ({ ...c, done: true })) });
    expect(upd.status).toBe(200);
    const done = await eng.post(`/config/restore-requests/${r.body.id}/complete`, { evidence: 'Restored via CLI; SHA-256 matches sha-v1' });
    expect(done.status).toBe(200);
    const final = (await eng.get(`/config/items/${itemId}/restore-requests`)).body.find((x: any) => x.id === r.body.id);
    expect(final).toMatchObject({ status: 'completed', change_status: 'completed', task_status: 'done' });
  });
});
