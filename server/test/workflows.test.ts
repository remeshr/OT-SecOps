import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPrincipal } from '../src/auth/principal.js';
import { one, q, tx } from '../src/db/index.js';
import { startWorker, stopWorker } from '../src/jobs/queue.js';
import { assertApproved, requestApproval } from '../src/services/approvals.js';
import { createAsset, createOrg, createUser, login, setup, type TestOrg } from './helpers.js';

let org: TestOrg;
let analystId: string;

beforeAll(async () => {
  await setup();
  org = await createOrg('Gamma Water');
  await createUser(org, 'admin@gamma.test', 'org_admin');
  analystId = await createUser(org, 'analyst@gamma.test', 'analyst');
  await createUser(org, 'approver1@gamma.test', 'change_approver');
  await createUser(org, 'approver2@gamma.test', 'change_approver');
  startWorker();
});
afterAll(() => stopWorker());

async function newChangeRequest(title: string) {
  const analyst = await login('analyst@gamma.test');
  const assetId = await createAsset(org, org.siteA, `${title} asset`);
  const r = await analyst.post('/r/change_requests', { title, scope: 'Update firmware on one PLC', implementation_plan: 'Step 1', recovery_plan: 'Restore backup', site_id: org.siteA, asset_ids: [assetId] });
  expect(r.status).toBe(200);
  return r.body.data;
}

async function submit(cr: any) {
  const auth = (await loadPrincipal(org.orgId, analystId))!;
  const payload = { scope: cr.scope, implementation_plan: cr.implementation_plan, recovery_plan: cr.recovery_plan, asset_ids: cr.asset_ids, window_id: cr.window_id, validation_plan: cr.validation_plan };
  return tx((db) => requestApproval(auth, { subjectType: 'change_request', subjectId: cr.id, subjectRef: cr.ref, title: cr.title, siteId: cr.site_id, payload }, db));
}

describe('multi-stage approvals', () => {
  it('enforces separation of duties, stage order and records immutable history', async () => {
    const cr = await newChangeRequest('Firmware update');
    const ap = await submit(cr);
    expect(ap.status).toBe('pending');

    // requester cannot approve their own request
    const analyst = await login('analyst@gamma.test');
    const self = await analyst.post(`/approvals/${ap.id}/decide`, { action: 'approve' });
    expect(self.status).toBe(403);

    // rejection requires a reason
    const a1 = await login('approver1@gamma.test');
    expect((await a1.post(`/approvals/${ap.id}/decide`, { action: 'reject' })).status).toBe(400);

    // stage 1 approval
    const s1 = await a1.post(`/approvals/${ap.id}/decide`, { action: 'approve', comment: 'Technically sound' });
    expect(s1.status).toBe(200);
    expect(s1.body.current_stage).toBe(1);
    expect(s1.body.status).toBe('pending');

    // same person cannot approve the next stage
    expect((await a1.post(`/approvals/${ap.id}/decide`, { action: 'approve' })).status).toBe(403);

    const a2 = await login('approver2@gamma.test');
    const s2 = await a2.post(`/approvals/${ap.id}/decide`, { action: 'approve', comment: 'Ops agrees' });
    expect(s2.status).toBe(200);
    expect(s2.body.status).toBe('approved');
    expect(s2.body.events.map((e: any) => e.action)).toEqual(['requested', 'approved', 'approved']);

    await expect(q(`UPDATE approval_events SET action = 'x' WHERE approval_id = $1`, [ap.id])).rejects.toThrow(/append-only/);
  });

  it('material changes invalidate a prior approval and execution checks the plan hash', async () => {
    const cr = await newChangeRequest('Config change');
    const ap = await submit(cr);
    const a1 = await login('approver1@gamma.test');
    const a2 = await login('approver2@gamma.test');
    await a1.post(`/approvals/${ap.id}/decide`, { action: 'approve' });
    await a2.post(`/approvals/${ap.id}/decide`, { action: 'approve' });

    const payload = { scope: cr.scope, implementation_plan: cr.implementation_plan, recovery_plan: cr.recovery_plan, asset_ids: cr.asset_ids, window_id: cr.window_id, validation_plan: cr.validation_plan };
    await expect(tx((db) => assertApproved(org.orgId, 'change_request', cr.id, payload, db))).resolves.toBeTruthy();
    await expect(tx((db) => assertApproved(org.orgId, 'change_request', cr.id, { ...payload, scope: 'Different scope' }, db))).rejects.toThrow(/changed since approval/);

    // A material edit through the API invalidates the approval
    const cr2 = await newChangeRequest('Another change');
    const ap2 = await submit(cr2);
    const analyst = await login('analyst@gamma.test');
    const upd = await analyst.patch(`/r/change_requests/${cr2.id}`, { implementation_plan: 'Changed plan after submission' });
    expect(upd.status).toBe(200);
    const after = await one<any>(`SELECT status FROM approvals WHERE id = $1`, [ap2.id]);
    expect(after!.status).toBe('invalidated');
  });

  it('supports delegation to an eligible approver only', async () => {
    const cr = await newChangeRequest('Delegated change');
    const ap = await submit(cr);
    const a1 = await login('approver1@gamma.test');
    const approver2 = await one<any>(`SELECT id FROM users WHERE email = 'approver2@gamma.test'`);
    expect((await a1.post(`/approvals/${ap.id}/decide`, { action: 'delegate', delegateTo: analystId })).status).toBe(400);
    const d = await a1.post(`/approvals/${ap.id}/decide`, { action: 'delegate', delegateTo: approver2!.id });
    expect(d.status).toBe(200);
    // now only the delegate may decide this stage
    expect((await a1.post(`/approvals/${ap.id}/decide`, { action: 'approve' })).status).toBe(403);
  });
});

describe('exports', () => {
  it('exports all filtered rows (not just a page) with formula-injection protection', async () => {
    for (let i = 0; i < 60; i++) await createAsset(org, org.siteB, `Bulk asset ${i}`, { criticality: 'low' });
    await createAsset(org, org.siteB, '=HYPERLINK("http://evil","x")', { criticality: 'low' });
    const admin = await login('admin@gamma.test');
    const filters = { site_id: [org.siteB], criticality: ['low'] };
    const list = await admin.get(`/r/assets?pageSize=10&filters=${encodeURIComponent(JSON.stringify(filters))}`);
    expect(list.body.data.length).toBe(10);
    expect(list.body.total).toBe(61);

    const ex = await admin.post('/r/assets/export', { formats: ['xlsx', 'pdf'], scope: 'filtered', filters, columns: ['ref', 'name', 'criticality', 'site_name', 'last_seen'] });
    expect(ex.status).toBe(200);
    let job: any;
    for (let i = 0; i < 120; i++) {
      job = (await admin.get(`/jobs/${ex.body.job.id}`)).body;
      if (['completed', 'failed'].includes(job.status)) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(job.status).toBe('completed');
    expect(job.result.rows).toBe(61);
    const xlsx = job.result.files.find((f: any) => f.format === 'xlsx');
    const dl = await admin.get(`/files/${xlsx.id}/download`);
    expect(dl.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(dl.raw.rawPayload as any);
    expect(wb.worksheets.map((w) => w.name)).toEqual(expect.arrayContaining(['Summary', 'Applied Filters', 'Detailed Data']));
    const data = wb.getWorksheet('Detailed Data')!;
    expect(data.rowCount).toBe(62); // header + 61
    expect(data.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    const names = data.getColumn(2).values.map(String);
    expect(names.some((n) => n.startsWith("'=HYPERLINK"))).toBe(true);
    expect(names.some((n) => n.startsWith('=HYPERLINK'))).toBe(false);

    const pdf = job.result.files.find((f: any) => f.format === 'pdf');
    const pdfDl = await admin.get(`/files/${pdf.id}/download`);
    expect(pdfDl.status).toBe(200);
    expect(pdfDl.raw.rawPayload.subarray(0, 4).toString()).toBe('%PDF');

    // another user of the same org cannot download someone else's export
    const viewer = await login('analyst@gamma.test');
    expect((await viewer.get(`/files/${xlsx.id}/download`)).status).toBe(403);
  });

  it('exports only selected rows when requested', async () => {
    const admin = await login('admin@gamma.test');
    const list = await admin.get('/r/assets?pageSize=3');
    const ids = list.body.data.map((r: any) => r.id);
    const ex = await admin.post('/r/assets/export', { formats: ['xlsx'], scope: 'selected', ids });
    let job: any;
    for (let i = 0; i < 120; i++) {
      job = (await admin.get(`/jobs/${ex.body.job.id}`)).body;
      if (['completed', 'failed'].includes(job.status)) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(job.status).toBe('completed');
    expect(job.result.rows).toBe(3);
  });
});
