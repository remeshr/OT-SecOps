import { beforeAll, describe, expect, it } from 'vitest';
import { q } from '../src/db/index.js';
import { createAsset, createOrg, createUser, inject, login, setup, type TestOrg } from './helpers.js';

let orgA: TestOrg, orgB: TestOrg;
let assetA1: string, assetA2: string, assetB1: string;

beforeAll(async () => {
  await setup();
  orgA = await createOrg('Alpha Utilities');
  orgB = await createOrg('Beta Chemicals');
  await createUser(orgA, 'admin@alpha.test', 'org_admin');
  await createUser(orgA, 'viewer@alpha.test', 'viewer');
  await createUser(orgA, 'scoped@alpha.test', 'plant_engineer', [orgA.siteA]);
  await createUser(orgB, 'admin@beta.test', 'org_admin');
  assetA1 = await createAsset(orgA, orgA.siteA, 'Alpha PLC 1');
  assetA2 = await createAsset(orgA, orgA.siteB, 'Alpha PLC 2 (site B)');
  assetB1 = await createAsset(orgB, orgB.siteA, 'Beta PLC 1');
});

describe('authentication & CSRF', () => {
  it('rejects unauthenticated API access', async () => {
    const r = await inject({ method: 'GET', url: '/api/v1/r/assets' });
    expect(r.statusCode).toBe(401);
  });

  it('rejects cookie-authenticated mutations without the anti-forgery header', async () => {
    const a = await login('admin@alpha.test');
    const r = await inject({ method: 'POST', url: '/api/v1/r/assets', headers: { cookie: a.cookie }, payload: { name: 'x' } });
    expect(r.statusCode).toBe(403);
  });

  it('rejects wrong passwords without revealing whether the account exists', async () => {
    const r1 = await inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'x-requested-with': 'ot-sentinel' }, payload: { email: 'admin@alpha.test', password: 'wrong-password' } });
    const r2 = await inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'x-requested-with': 'ot-sentinel' }, payload: { email: 'nobody@alpha.test', password: 'wrong-password' } });
    expect(r1.statusCode).toBe(401);
    expect(r2.statusCode).toBe(401);
    expect(JSON.parse(r1.body).error.message).toBe(JSON.parse(r2.body).error.message);
  });
});

describe('tenant isolation', () => {
  it('lists only the caller organisation records', async () => {
    const b = await login('admin@beta.test');
    const r = await b.get('/r/assets?pageSize=100');
    expect(r.status).toBe(200);
    const ids = r.body.data.map((x: any) => x.id);
    expect(ids).toContain(assetB1);
    expect(ids).not.toContain(assetA1);
    expect(ids).not.toContain(assetA2);
  });

  it('cannot read, update or comment on another tenant record by id', async () => {
    const b = await login('admin@beta.test');
    expect((await b.get(`/r/assets/${assetA1}`)).status).toBe(404);
    expect((await b.patch(`/r/assets/${assetA1}`, { name: 'hijacked' })).status).toBe(404);
    expect((await b.post(`/records/assets/${assetA1}/comments`, { body: 'hello' })).status).toBe(404);
    const [row] = await q<any>(`SELECT name FROM assets WHERE id = $1`, [assetA1]);
    expect(row.name).toBe('Alpha PLC 1');
  });

  it('rejects references to another tenant’s records on create', async () => {
    const b = await login('admin@beta.test');
    const r = await b.post('/r/assets', { name: 'Cross-tenant', site_id: orgA.siteA, category_id: orgB.categoryPlc, criticality: 'low' });
    expect(r.status).toBe(422);
    expect(r.body.error.details.fields.site_id).toBeTruthy();
  });

  it('global search does not leak other tenants', async () => {
    const b = await login('admin@beta.test');
    const r = await b.get('/search?q=Alpha');
    expect(r.status).toBe(200);
    const all = r.body.groups.flatMap((g: any) => g.items);
    expect(all.length).toBe(0);
  });

  it('downloads are tenant-isolated', async () => {
    const a = await login('admin@alpha.test');
    const [f] = await q<any>(`INSERT INTO files (org_id, kind, object_key, filename, mime_type, created_by) VALUES ($1,'export','exports/none.xlsx','x.xlsx','application/octet-stream',
      (SELECT user_id FROM memberships WHERE org_id = $1 LIMIT 1)) RETURNING id`, [orgA.orgId]);
    const b = await login('admin@beta.test');
    expect((await b.get(`/files/${f.id}/download`)).status).toBe(404);
    expect(a).toBeTruthy();
  });
});

describe('site scope & role permissions', () => {
  it('site-scoped users only see their sites', async () => {
    const s = await login('scoped@alpha.test');
    const r = await s.get('/r/assets?pageSize=100');
    const ids = r.body.data.map((x: any) => x.id);
    expect(ids).toContain(assetA1);
    expect(ids).not.toContain(assetA2);
    expect((await s.get(`/r/assets/${assetA2}`)).status).toBe(404);
  });

  it('site-scoped users cannot write into other sites', async () => {
    const s = await login('scoped@alpha.test');
    const r = await s.post('/r/assets', { name: 'Out of scope', site_id: orgA.siteB, category_id: orgA.categoryPlc, criticality: 'low' });
    expect(r.status).toBe(403);
  });

  it('the X-Site-Scope header narrows but never widens access', async () => {
    const s = await login('scoped@alpha.test');
    const r = await s.get('/r/assets?pageSize=100', { 'x-site-scope': orgA.siteB });
    expect(r.body.data.length).toBe(0);
    const admin = await login('admin@alpha.test');
    const r2 = await admin.get('/r/assets?pageSize=100', { 'x-site-scope': orgA.siteB });
    expect(r2.body.data.map((x: any) => x.id)).toEqual([assetA2]);
  });

  it('read-only viewers cannot modify records', async () => {
    const v = await login('viewer@alpha.test');
    expect((await v.get('/r/assets')).status).toBe(200);
    expect((await v.patch(`/r/assets/${assetA1}`, { name: 'nope' })).status).toBe(403);
    expect((await v.post('/r/assets/export', { formats: ['xlsx'], scope: 'filtered' })).status).toBe(403);
  });

  it('denied access attempts are audited', async () => {
    const [{ n }] = await q<any>(`SELECT count(*)::int AS n FROM audit_events WHERE org_id = $1 AND outcome = 'denied'`, [orgA.orgId]);
    expect(n).toBeGreaterThan(0);
  });
});

describe('audit log immutability', () => {
  it('prevents updates and deletes of audit events', async () => {
    await expect(q(`UPDATE audit_events SET action = 'tampered'`)).rejects.toThrow(/append-only/);
    await expect(q(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
  });
});

describe('validation', () => {
  it('rejects invalid enum values with field errors', async () => {
    const a = await login('admin@alpha.test');
    const r = await a.post('/r/assets', { name: 'Bad', site_id: orgA.siteA, category_id: orgA.categoryPlc, criticality: 'apocalyptic' });
    expect(r.status).toBe(422);
    expect(r.body.error.details.fields.criticality).toMatch(/one of/);
  });

  it('detects duplicate identity by serial/vendor/model, not IP', async () => {
    const a = await login('admin@alpha.test');
    const base = { site_id: orgA.siteA, category_id: orgA.categoryPlc, criticality: 'low', vendor: 'Siemens', model: 'S7-1500', serial_number: 'DUP-001' };
    expect((await a.post('/r/assets', { ...base, name: 'First', ip_addresses: ['10.0.0.1'] })).status).toBe(200);
    const dup = await a.post('/r/assets', { ...base, name: 'Second', ip_addresses: ['10.0.0.2'] });
    expect(dup.status).toBe(400);
    expect(dup.body.error.message).toMatch(/duplicate/i);
    const sameIp = await a.post('/r/assets', { ...base, serial_number: 'DUP-002', name: 'Third', ip_addresses: ['10.0.0.1'] });
    expect(sameIp.status).toBe(200);
  });
});
