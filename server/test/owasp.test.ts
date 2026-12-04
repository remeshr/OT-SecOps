/**
 * OWASP Top 10 (2021) security regression tests. See docs/SECURITY-ASSESSMENT.md for the mapping of
 * each test to its category, the method and the result.
 */
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPrincipal } from '../src/auth/principal.js';
import { config } from '../src/config.js';
import { one, q, tx } from '../src/db/index.js';
import { sha256, totp } from '../src/lib/crypto.js';
import { publish } from '../src/lib/events.js';
import { getObject } from '../src/lib/storage.js';
import { contentDisposition, maskObject } from '../src/lib/util.js';
import { resolveApiKey, loadAiSettings } from '../src/ai/settings.js';
import { requestApproval } from '../src/services/approvals.js';
import { assertSafeUrl, blockedAddress } from '../src/services/outbound.js';
import { sign } from '../src/services/webhooks.js';
import { createAsset, createOrg, createUser, inject, login, PASSWORD, setup, type TestOrg } from './helpers.js';

let app: FastifyInstance;
let orgA: TestOrg, orgB: TestOrg, orgC: TestOrg;
let assetA1: string, assetA2: string;
let analystAId: string, keyOwnerId: string, limitedAdminId: string;

const H = { 'x-requested-with': 'ot-sentinel' };
let ipSeq = 10;
/** A fresh documentation-range client address, so direct sign-in tests never share a rate-limit bucket. */
const freshIp = () => `198.51.100.${ipSeq++}`;

async function directLogin(email: string, password = PASSWORD, extra: Record<string, string> = {}) {
  return inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: freshIp(), headers: { ...H, ...extra }, payload: { email, password } });
}
const cookieOf = (r: any) => String(r.headers['set-cookie'] ?? '').split(';')[0];

function multipart(filename: string, content: Buffer | string, type = 'application/pdf', fields: Record<string, string> = {}) {
  const boundary = `----otsTest${crypto.randomBytes(6).toString('hex')}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`));
  parts.push(Buffer.isBuffer(content) ? content : Buffer.from(content));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

beforeAll(async () => {
  app = await setup();
  orgA = await createOrg('Owasp Alpha');
  orgB = await createOrg('Owasp Beta');
  orgC = await createOrg('Owasp Gamma (idle policy)');
  await createUser(orgA, 'admin@owasp-a.test', 'org_admin');
  await createUser(orgA, 'viewer@owasp-a.test', 'viewer');
  analystAId = await createUser(orgA, 'analyst@owasp-a.test', 'analyst');
  await createUser(orgB, 'admin@owasp-b.test', 'org_admin');
  keyOwnerId = await createUser(orgA, 'keyowner@owasp-a.test', 'org_admin', [orgA.siteA]);
  await createUser(orgA, 'locked@owasp-a.test', 'viewer');
  await createUser(orgA, 'mfa@owasp-a.test', 'viewer');
  await createUser(orgA, 'reset@owasp-a.test', 'viewer');
  await createUser(orgA, 'fixation@owasp-a.test', 'viewer');
  await createUser(orgC, 'idle@owasp-c.test', 'viewer');
  assetA1 = await createAsset(orgA, orgA.siteA, 'Owasp PLC site A');
  assetA2 = await createAsset(orgA, orgA.siteB, 'Owasp PLC site B');
  await createAsset(orgB, orgB.siteA, 'Beta PLC');

  // A restricted administrator: may administer users but holds only a subset of permissions.
  const role = await one<any>(`INSERT INTO roles (org_id, key, name, permissions, is_system) VALUES ($1,'custom_limited_admin','Limited admin',$2,false) RETURNING id`,
    [orgA.orgId, ['admin:admin', 'admin:read', 'assets:read', 'dashboard:read']]);
  const { hash } = { hash: (await one<any>(`SELECT password_hash FROM users WHERE email = 'viewer@owasp-a.test'`)).password_hash };
  limitedAdminId = (await one<any>(`INSERT INTO users (email, name, password_hash, status) VALUES ('limited@owasp-a.test','limited',$1,'active') RETURNING id`, [hash])).id;
  await q(`INSERT INTO memberships (org_id, user_id, role_id) VALUES ($1,$2,$3)`, [orgA.orgId, limitedAdminId, role.id]);
});

afterAll(async () => { await app.close().catch(() => {}); });

// ------------------------------------------------------------------------------------------------------------------
describe('A01 Broken Access Control', () => {
  it('IDOR: another tenant cannot reach organisation A records through any route family', async () => {
    const a = await login('admin@owasp-a.test');
    const analyst = await login('analyst@owasp-a.test');
    // Seed one object of every family in org A through the real API.
    const ev = multipart('evidence.pdf', '%PDF-1.4 test');
    const evr = await a.post(`/records/assets/${assetA1}/evidence`, ev.payload, ev.headers);
    expect(evr.status).toBe(200);
    const job = await a.post('/r/assets/export', { formats: ['xlsx'], scope: 'filtered' });
    expect(job.status).toBe(200);
    const col = await a.post('/collectors', { name: 'Owasp collector', site_id: orgA.siteA });
    expect(col.status).toBe(200);
    const view = await a.post('/saved-views', { resource: 'assets', name: 'Mine', state: { q: 'x' } });
    expect(view.status).toBe(200);
    const conv = await a.post('/ai/conversations', { title: 'private' });
    expect(conv.status).toBe(200);
    const cr = await analyst.post('/r/change_requests', { title: 'IDOR change', scope: 's', implementation_plan: 'p', recovery_plan: 'r', site_id: orgA.siteA, asset_ids: [assetA1] });
    expect(cr.status).toBe(200);
    const auth = (await loadPrincipal(orgA.orgId, analystAId))!;
    const ap = await tx((db) => requestApproval(auth, { subjectType: 'change_request', subjectId: cr.body.data.id, subjectRef: cr.body.data.ref, title: 'IDOR', siteId: orgA.siteA, payload: { x: 1 } }, db));
    const [file] = await q<any>(`INSERT INTO files (org_id, kind, object_key, filename, mime_type, created_by) VALUES ($1,'report','reports/x.pdf','x.pdf','application/pdf',$2) RETURNING id`, [orgA.orgId, keyOwnerId]);
    const adminAId = (await one<any>(`SELECT id FROM users WHERE email = 'admin@owasp-a.test'`)).id;

    const b = await login('admin@owasp-b.test');
    const attempts: [string, () => Promise<{ status: number }>][] = [
      ['GET asset', () => b.get(`/r/assets/${assetA1}`)],
      ['asset activity', () => b.get(`/r/assets/${assetA1}/activity`)],
      ['asset impact', () => b.get(`/assets/${assetA1}/impact`)],
      ['retire asset', () => b.post(`/assets/${assetA1}/retire`, { reason: 'cross-tenant retire attempt' })],
      ['evidence list', () => b.get(`/records/assets/${assetA1}/evidence`)],
      ['evidence download', () => b.get(`/evidence/${evr.body.id}/download`)],
      ['file download', () => b.get(`/files/${file.id}/download`)],
      ['job read', () => b.get(`/jobs/${job.body.job.id}`)],
      ['job cancel', () => b.post(`/jobs/${job.body.job.id}/cancel`)],
      ['collector read', () => b.get(`/collectors/${col.body.id}`)],
      ['collector discovery', () => b.get(`/collectors/${col.body.id}/discovery`)],
      ['collector token', () => b.post(`/collectors/${col.body.id}/token`)],
      ['collector disable', () => b.post(`/collectors/${col.body.id}/disable`)],
      ['saved view edit', () => b.patch(`/saved-views/${view.body.id}`, { name: 'hijack' })],
      ['ai conversation', () => b.get(`/ai/conversations/${conv.body.id}`)],
      ['approval read', () => b.get(`/approvals/${ap.id}`)],
      ['approval decide', () => b.post(`/approvals/${ap.id}/decide`, { action: 'approve' })],
      ['approval withdraw', () => b.post(`/approvals/${ap.id}/withdraw`)],
      ['approval delegates', () => b.get(`/approvals/${ap.id}/eligible-delegates`)],
      ['admin user read', () => b.get(`/admin/users/${adminAId}`)],
      ['admin user suspend', () => b.post(`/admin/users/${adminAId}/status`, { status: 'suspended' })],
      ['admin revoke sessions', () => b.post(`/admin/users/${adminAId}/revoke-sessions`)],
      ['change request', () => b.patch(`/r/change_requests/${cr.body.data.id}`, { title: 'x' })],
      ['comments', () => b.post(`/records/change_requests/${cr.body.data.id}/comments`, { body: 'x' })],
    ];
    for (const [label, fn] of attempts) {
      const r = await fn();
      expect([403, 404], label).toContain(r.status);
    }
    // nothing changed
    expect((await one<any>(`SELECT status FROM approvals WHERE id = $1`, [ap.id])).status).toBe('pending');
    expect((await one<any>(`SELECT status FROM collectors WHERE id = $1`, [col.body.id])).status).not.toBe('disabled');
    expect((await one<any>(`SELECT name FROM saved_views WHERE id = $1`, [view.body.id])).name).toBe('Mine');
    expect((await one<any>(`SELECT status FROM memberships WHERE user_id = $1 AND org_id = $2`, [adminAId, orgA.orgId])).status).toBe('active');
  });

  it('another user of the same tenant cannot read a private AI conversation or someone else\'s job', async () => {
    const a = await login('admin@owasp-a.test');
    const conv = await a.post('/ai/conversations', { title: 'admin only' });
    const v = await login('viewer@owasp-a.test');
    expect([403, 404]).toContain((await v.get(`/ai/conversations/${conv.body.id}`)).status);
    const job = await a.post('/r/assets/export', { formats: ['pdf'], scope: 'filtered' });
    expect((await v.get(`/jobs/${job.body.job.id}`)).status).toBe(404);
    expect((await v.post(`/jobs/${job.body.job.id}/cancel`)).status).toBe(403);
  });

  it('role permissions are enforced on admin, integration and approval routes', async () => {
    const v = await login('viewer@owasp-a.test');
    const analyst = await login('analyst@owasp-a.test');
    expect((await v.post('/admin/users/invite', { email: 'x@y.test', roleId: orgA.roles.org_admin })).status).toBe(403);
    expect((await v.post('/api-keys', { name: 'k1', scopes: ['assets:read'], expiresAt: new Date(Date.now() + 86_400_000).toISOString() })).status).toBe(403);
    expect((await v.post('/collectors', { name: 'x', site_id: orgA.siteA })).status).toBe(403);
    expect((await analyst.put('/admin/settings/auth', { mfaRequired: false })).status).toBe(403);
    expect((await analyst.get('/admin/roles')).status).toBe(403);
    expect((await analyst.post('/integrations/webhooks', { name: 'x', url: 'https://example.com/h', events: ['job.completed'] })).status).toBe(403);
  });

  it('privilege escalation: an administrator cannot grant, assign or invite beyond their own permissions', async () => {
    const lim = await login('limited@owasp-a.test');
    // custom role with a permission the creator does not hold
    expect((await lim.post('/admin/roles', { name: 'Escalated', permissions: ['audit:export'] })).status).toBe(403);
    // assign the full org_admin role to someone (or themselves)
    expect((await lim.patch(`/admin/users/${analystAId}/access`, { roleId: orgA.roles.org_admin })).status).toBe(403);
    expect((await lim.patch(`/admin/users/${limitedAdminId}/access`, { roleId: orgA.roles.org_admin })).status).toBe(403);
    // invitation with a more powerful role (regression: previously allowed)
    const inv = await lim.post('/admin/users/invite', { email: 'sock-puppet@owasp-a.test', roleId: orgA.roles.org_admin });
    expect(inv.status).toBe(403);
    expect(await one(`SELECT 1 FROM invitations WHERE email = 'sock-puppet@owasp-a.test'`)).toBeFalsy();
    // API key scopes must be a subset of the creator's permissions
    const k = await lim.post('/api-keys', { name: 'too broad', scopes: ['assets:write'], expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(k.status).toBe(403);
    // role edits are audited as denied
    const denied = await one<any>(`SELECT count(*)::int AS n FROM audit_events WHERE org_id = $1 AND actor_id = $2 AND outcome = 'denied'`, [orgA.orgId, limitedAdminId]);
    expect(denied.n).toBeGreaterThanOrEqual(4);
  });

  it('API keys: never exceed the creator\'s current access, honour site scope, die with the membership, cannot mint keys', async () => {
    const key = `ots_${crypto.randomBytes(24).toString('base64url')}`;
    await q(`INSERT INTO api_keys (org_id, name, prefix, key_hash, scopes, created_by, expires_at) VALUES ($1,'svc',$2,$3,$4,$5, now() + interval '30 days')`,
      [orgA.orgId, key.slice(0, 12), sha256(key), ['assets:read', 'assets:write', 'admin:admin'], keyOwnerId]);
    const call = (method: string, url: string, payload?: unknown) => inject({ method: method as any, url: `/api/v1${url}`, headers: { authorization: `Bearer ${key}` }, payload: payload as any });

    // creator is site-restricted to site A → so is the key (regression: keys previously had all-site access)
    const list = await call('GET', '/r/assets?pageSize=200');
    expect(list.statusCode).toBe(200);
    const ids = JSON.parse(list.body).data.map((r: any) => r.id);
    expect(ids).toContain(assetA1);
    expect(ids).not.toContain(assetA2);
    expect((await call('GET', `/r/assets/${assetA2}`)).statusCode).toBe(404);
    // token-authenticated writes need no anti-forgery header
    expect((await call('PATCH', `/r/assets/${assetA1}`, { description: 'via api key' })).statusCode).toBe(200);
    // API keys cannot create API keys
    expect((await call('POST', '/api-keys', { name: 'child', scopes: ['assets:read'], expiresAt: new Date(Date.now() + 86_400_000).toISOString() })).statusCode).toBe(403);

    // creator demoted → key loses write
    await q(`UPDATE memberships SET role_id = $3 WHERE org_id = $1 AND user_id = $2`, [orgA.orgId, keyOwnerId, orgA.roles.viewer]);
    expect((await call('PATCH', `/r/assets/${assetA1}`, { description: 'after demotion' })).statusCode).toBe(403);
    expect((await call('GET', '/r/assets')).statusCode).toBe(200);
    // creator suspended → key stops authenticating
    await q(`UPDATE memberships SET status = 'suspended' WHERE org_id = $1 AND user_id = $2`, [orgA.orgId, keyOwnerId]);
    expect((await call('GET', '/r/assets')).statusCode).toBe(401);
    await q(`UPDATE memberships SET status = 'active', role_id = $3 WHERE org_id = $1 AND user_id = $2`, [orgA.orgId, keyOwnerId, orgA.roles.org_admin]);
    // revoked key
    await q(`UPDATE api_keys SET revoked_at = now() WHERE key_hash = $1`, [sha256(key)]);
    expect((await call('GET', '/r/assets')).statusCode).toBe(401);
  });

  it('CSRF: cookie-authenticated mutations need the anti-forgery header, even when an Authorization header is added', async () => {
    const a = await login('admin@owasp-a.test');
    const base = { method: 'PATCH' as const, url: `/api/v1/r/assets/${assetA1}`, payload: { description: 'csrf' } };
    expect((await inject({ ...base, headers: { cookie: a.cookie } })).statusCode).toBe(403);
    // regression: any Authorization header used to switch the check off while the cookie still authenticated the call
    expect((await inject({ ...base, headers: { cookie: a.cookie, authorization: 'Basic Zm9vOmJhcg==' } })).statusCode).toBe(403);
    expect((await inject({ ...base, headers: { cookie: a.cookie, authorization: 'Bearer otc_whatever' } })).statusCode).toBe(403);
    expect((await inject({ ...base, headers: { cookie: a.cookie, ...H } })).statusCode).toBe(200);
  });

  it('collector tokens cannot call user APIs and unknown bearer tokens never fall back to a session', async () => {
    const a = await login('admin@owasp-a.test');
    const col = await a.post('/collectors', { name: 'Token boundary collector', site_id: orgA.siteA });
    const tok = col.body.token as string;
    expect(tok).toMatch(/^otc_/);
    expect((await inject({ method: 'GET', url: '/api/v1/r/assets', headers: { authorization: `Bearer ${tok}` } })).statusCode).toBe(401);
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${tok}` } })).json().authenticated).toBe(false);
    // an invalid API key plus a valid cookie is rejected instead of silently using the cookie
    expect((await inject({ method: 'GET', url: '/api/v1/r/assets', headers: { authorization: 'Bearer ots_invalid', cookie: a.cookie } })).statusCode).toBe(401);
    // user sessions cannot ingest
    expect((await inject({ method: 'POST', url: '/api/v1/collectors/ingest', headers: { cookie: a.cookie, ...H }, payload: { devices: [] } })).statusCode).toBe(401);
    // collectors registered through the discovery page receive tokens the collector endpoints accept (regression: otsc_ prefix was unusable)
    const d = await a.post('/discovery/collectors', { name: 'Discovery page collector', site_id: orgA.siteA });
    expect(d.status).toBe(200);
    const cfg = await inject({ method: 'GET', url: '/api/v1/collectors/config', headers: { authorization: `Bearer ${d.body.enrollmentToken}` } });
    expect(cfg.statusCode).toBe(200);
  });

  it('SSE stream only delivers events for the caller\'s organisation and user', async () => {
    const a = await login('admin@owasp-a.test');
    const me = (await a.get('/auth/me')).body.user.id;
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as any).port;
    const ctl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/events`, { headers: { cookie: a.cookie }, signal: ctl.signal });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    let text = '';
    const readUntil = async (marker: string) => {
      const deadline = Date.now() + 5000;
      while (!text.includes(marker) && Date.now() < deadline) {
        const { value, done } = await Promise.race([reader.read(), new Promise<any>((r) => setTimeout(() => r({ value: undefined, done: false }), 200))]);
        if (done) break;
        if (value) text += Buffer.from(value).toString('utf8');
      }
    };
    await readUntil('event: ready');
    publish({ orgId: orgB.orgId, type: 'record', data: { marker: 'OTHER_TENANT' } });
    publish({ orgId: orgA.orgId, userId: analystAId, type: 'notification', data: { marker: 'OTHER_USER' } });
    publish({ orgId: orgA.orgId, userId: me, type: 'notification', data: { marker: 'MINE' } });
    publish({ orgId: orgA.orgId, type: 'record', data: { marker: 'ORG_WIDE' } });
    await readUntil('ORG_WIDE');
    ctl.abort();
    expect(text).toContain('MINE');
    expect(text).toContain('ORG_WIDE');
    expect(text).not.toContain('OTHER_TENANT');
    expect(text).not.toContain('OTHER_USER');
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A02 Cryptographic Failures', () => {
  it('secrets are AES-GCM encrypted at rest and write-only through the API', async () => {
    const a = await login('admin@owasp-a.test');
    const plain = 'Smtp-Secret-Value-9182';
    const r = await a.put('/admin/secrets/smtp_password', { value: plain });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain(plain);
    expect(r.body.hint).toBe('••••9182');
    const row = await one<any>(`SELECT * FROM secrets WHERE org_id = $1 AND name = 'smtp_password'`, [orgA.orgId]);
    expect(JSON.stringify(row)).not.toContain(plain);
    expect(Buffer.from(row.iv, 'base64').length).toBe(12);
    expect(Buffer.from(row.tag, 'base64').length).toBe(16);
    const s = await a.get('/admin/settings/smtp');
    expect(JSON.stringify(s.body)).not.toContain(plain);
    const audits = await q<any>(`SELECT changes FROM audit_events WHERE org_id = $1`, [orgA.orgId]);
    expect(JSON.stringify(audits)).not.toContain(plain);
  });

  it('session tokens are random, stored only as SHA-256 hashes, and cookies are HttpOnly + SameSite=Strict', async () => {
    const r = await directLogin('fixation@owasp-a.test');
    expect(r.statusCode).toBe(200);
    const sc = String(r.headers['set-cookie']);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Strict/i);
    expect(sc).toMatch(/Path=\//);
    const token = cookieOf(r).split('=')[1];
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(await one(`SELECT 1 FROM sessions WHERE token_hash = $1`, [token])).toBeFalsy();
    expect(await one(`SELECT 1 FROM sessions WHERE token_hash = $1`, [sha256(token)])).toBeTruthy();
  });

  it('API keys and collector tokens are stored hashed and never listed', async () => {
    const a = await login('admin@owasp-a.test');
    const k = await a.post('/api-keys', { name: 'Listing check', scopes: ['assets:read'], expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(k.status).toBe(200);
    expect(k.body.key).toMatch(/^ots_/);
    const list = await a.get('/api-keys');
    expect(JSON.stringify(list.body)).not.toContain(k.body.key);
    expect(JSON.stringify(list.body)).not.toContain('key_hash');
    expect((await one<any>(`SELECT key_hash FROM api_keys WHERE id = $1`, [k.body.id])).key_hash).toBe(sha256(k.body.key));
    const col = await a.post('/collectors', { name: 'Hash check', site_id: orgA.siteA });
    const detail = await a.get(`/collectors/${col.body.id}`);
    expect(JSON.stringify(detail.body)).not.toContain(col.body.token);
    expect(JSON.stringify(detail.body)).not.toContain('enrollment_token_hash');
  });

  it('profile endpoints never return password hashes, MFA secrets or recovery codes', async () => {
    const a = await login('admin@owasp-a.test');
    const me = JSON.stringify((await a.get('/auth/me')).body);
    expect(me).not.toMatch(/password_hash|mfa_secret|recovery_codes|\$2[aby]\$/);
    const adminAId = (await one<any>(`SELECT id FROM users WHERE email = 'viewer@owasp-a.test'`)).id;
    const u = JSON.stringify((await a.get(`/admin/users/${adminAId}`)).body);
    expect(u).not.toMatch(/password_hash|mfa_secret|recovery_codes|token_hash|\$2[aby]\$/);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A03 Injection', () => {
  it('generic list filters, sort, facets and search reject or neutralise SQL injection', async () => {
    const a = await login('admin@owasp-a.test');
    const enc = (o: unknown) => encodeURIComponent(JSON.stringify(o));
    expect((await a.get(`/r/assets?filters=${enc({ 'name; DROP TABLE assets;--': 'x' })}`)).status).toBe(400);
    expect((await a.get(`/r/assets?filters=${enc({ name: { '$where': '1=1' } })}`)).status).toBe(400);
    expect((await a.get(`/r/assets?filters=${enc({ 'id) OR (1=1': 'x' })}`)).status).toBe(400);
    expect((await a.get(`/r/assets?sort=${encodeURIComponent('name;DELETE FROM assets')}`)).status).toBe(400);
    expect((await a.get(`/r/assets?sort=${encodeURIComponent('(SELECT 1)')}`)).status).toBe(400);
    expect((await a.get(`/r/assets/facets/${encodeURIComponent('name) FROM users --')}`)).status).toBe(400);
    const s = await a.get(`/r/assets?q=${encodeURIComponent("%' OR '1'='1")}`);
    expect(s.status).toBe(200);
    expect(s.body.total).toBe(0);
    const eq = await a.get(`/r/assets?filters=${enc({ criticality: "x' OR '1'='1" })}`);
    expect(eq.status).toBe(200);
    expect(eq.body.total).toBe(0);
    const cols = await a.get(`/r/assets?columns=${encodeURIComponent('name,(select password_hash from users limit 1)')}`);
    expect(cols.status).toBe(200);
    expect(JSON.stringify(cols.body)).not.toMatch(/\$2[aby]\$/);
    // exports validate filters before queueing
    expect((await a.post('/r/assets/export', { formats: ['xlsx'], scope: 'filtered', filters: { 'x;--': 1 } })).status).toBe(400);
    expect((await one<any>(`SELECT count(*)::int AS n FROM assets`)).n).toBeGreaterThan(0);
  });

  it('global search and directory lookups treat input as data', async () => {
    const a = await login('admin@owasp-a.test');
    expect((await a.get(`/search?q=${encodeURIComponent("' UNION SELECT password_hash FROM users --")}`)).body.groups).toEqual([]);
    const d = await a.get(`/directory/users?q=${encodeURIComponent("%' OR 1=1 --")}`);
    expect(d.status).toBe(200);
    expect(JSON.stringify(d.body)).not.toMatch(/\$2[aby]\$/);
  });

  it('download headers cannot be split or injected through stored filenames', async () => {
    const cd = contentDisposition('evil"\r\nSet-Cookie: pwned=1\r\n.pdf');
    expect(cd).not.toMatch(/[\r\n]/);
    expect(cd.match(/"/g)!.length).toBe(2);
    expect(contentDisposition('Prüfbericht ✓ 2026.pdf')).toContain("filename*=UTF-8''Pr%C3%BCfbericht%20%E2%9C%93%202026.pdf");
    expect(contentDisposition('../../etc/passwd')).not.toContain('/');

    const a = await login('admin@owasp-a.test');
    const up = multipart('Prüfbericht ✓ final.pdf', '%PDF-1.4 unicode');
    const r = await a.post(`/records/assets/${assetA1}/evidence`, up.payload, up.headers);
    expect(r.status).toBe(200);
    const dl = await a.get(`/evidence/${r.body.id}/download`);
    expect(dl.status).toBe(200); // regression: non-Latin-1 filenames used to make the download fail with 500
    expect(String(dl.raw.headers['content-disposition'])).toMatch(/^attachment; filename="[^"]*"; filename\*=UTF-8''/);
    expect(dl.raw.headers['x-content-type-options']).toBe('nosniff');
  });

  it('uploads cannot traverse paths and storage keys are confined to the tenant', async () => {
    const a = await login('admin@owasp-a.test');
    const up = multipart('../../../../outside.txt', 'hello', 'text/plain');
    const r = await a.post(`/records/assets/${assetA1}/evidence`, up.payload, up.headers);
    expect(r.status).toBe(200);
    const row = await one<any>(`SELECT object_key FROM evidence WHERE id = $1`, [r.body.id]);
    expect(row.object_key).not.toContain('..');
    expect(row.object_key.startsWith('evidence/')).toBe(true);
    await expect(async () => getObject(orgA.orgId, '../' + orgB.orgId + '/x')).rejects.toThrow(/Invalid object key/);
    await expect(async () => getObject('../../etc', 'passwd')).rejects.toThrow(/Invalid tenant/);
  });

  it('stored HTML/SVG cannot carry script: logo sanitiser and avatar validation', async () => {
    const a = await login('admin@owasp-a.test');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    expect((await a.put('/admin/organisation/logo', { dataUrl: `data:image/svg+xml;base64,${svg}` })).status).toBe(400);
    const onload = Buffer.from('<svg onload="alert(1)"></svg>').toString('base64');
    expect((await a.put('/admin/organisation/logo', { dataUrl: `data:image/svg+xml;base64,${onload}` })).status).toBe(400);
    expect((await a.patch('/me/profile', { avatar_url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await a.patch('/me/profile', { avatar_url: 'data:text/html;base64,PHNjcmlwdD4=' })).status).toBe(400);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A04 Insecure Design (abuse limits)', () => {
  it('login is rate limited per client and X-Forwarded-For spoofing does not reset the bucket', async () => {
    const ip = '203.0.113.77';
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: ip,
        headers: { ...H, 'x-forwarded-for': `10.0.${i}.${i + 1}` }, payload: { email: 'nobody@owasp-a.test', password: 'wrong-password-123' } });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('forgot-password and password-reset endpoints are rate limited', async () => {
    const ip = '203.0.113.78';
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await inject({ method: 'POST', url: '/api/v1/auth/forgot', remoteAddress: ip, headers: H, payload: { email: 'nobody@owasp-a.test' } })).statusCode);
    }
    expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(codes[5]).toBe(429);
    const ip2 = '203.0.113.79';
    const resets: number[] = [];
    for (let i = 0; i < 11; i++) {
      resets.push((await inject({ method: 'POST', url: '/api/v1/auth/reset', remoteAddress: ip2, headers: H, payload: { token: `guess-${i}-xxxxxxxx`, password: 'Another!Password2026' } })).statusCode);
    }
    expect(resets[0]).toBe(400);
    expect(resets[10]).toBe(429);
  });

  it('forgot-password does not reveal whether an account exists', async () => {
    const r1 = await inject({ method: 'POST', url: '/api/v1/auth/forgot', remoteAddress: freshIp(), headers: H, payload: { email: 'reset@owasp-a.test' } });
    const r2 = await inject({ method: 'POST', url: '/api/v1/auth/forgot', remoteAddress: freshIp(), headers: H, payload: { email: 'ghost@owasp-a.test' } });
    expect(r1.statusCode).toBe(r2.statusCode);
    expect(r1.body).toBe(r2.body);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A05 Security Misconfiguration', () => {
  it('security headers, no-store caching and no permissive CORS on API responses', async () => {
    const r = await inject({ method: 'GET', url: '/api/v1/health', headers: { origin: 'https://evil.example' } });
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBeTruthy();
    expect(r.headers['strict-transport-security']).toBeTruthy();
    expect(r.headers['referrer-policy']).toBeTruthy();
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    expect(r.headers['x-powered-by']).toBeUndefined();
    const pre = await inject({ method: 'OPTIONS', url: '/api/v1/r/assets', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-requested-with' } });
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('errors are generic and never include stack traces or SQL', async () => {
    const a = await login('admin@owasp-a.test');
    const bad = await inject({ method: 'POST', url: '/api/v1/r/assets', headers: { cookie: a.cookie, ...H, 'content-type': 'application/json' }, payload: '{"name": ' });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toMatch(/\bat \S+\.(ts|js):\d+|node_modules|stack/i);
    const cast = await a.get(`/r/assets?filters=${encodeURIComponent(JSON.stringify({ criticality: { gte: 'not-a-number' }, last_seen: { gte: 'yesterday-ish' } }))}`);
    expect([400, 422]).toContain(cast.status);
    expect(JSON.stringify(cast.body)).not.toMatch(/SELECT|FROM v_assets|syntax|stack/i);
    const nf = await inject({ method: 'GET', url: '/api/v1/does-not-exist' });
    expect(nf.statusCode).toBe(404);
  });

  it('unauthenticated callers only see minimal platform status', async () => {
    const me = await inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(me.json()).toEqual({ authenticated: false, needsSetup: false });
    expect((await inject({ method: 'GET', url: '/api/v1/setup/status' })).json()).toEqual({ needsSetup: false });
    // setup cannot be re-run once the platform has users
    const init = await inject({ method: 'POST', url: '/api/v1/setup/initialize', remoteAddress: freshIp(), headers: H,
      payload: { orgName: 'Hijack', timezone: 'UTC', adminName: 'Evil', adminEmail: 'evil@x.test', password: 'Evil!Password2026' } });
    expect(init.statusCode).toBe(409);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A06 Vulnerable components', () => {
  it('pins exact dependency versions (supply-chain hygiene)', async () => {
    const pkg = (await import('../package.json', { with: { type: 'json' } })).default as any;
    for (const [name, v] of Object.entries<string>(pkg.dependencies)) expect(v, name).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A07 Identification & Authentication Failures', () => {
  it('locks the account after repeated failures; the correct password is then refused', async () => {
    let locked = false;
    for (let i = 0; i < 25 && !locked; i++) {
      const r = await directLogin('locked@owasp-a.test', 'Wrong!Password000');
      expect(r.statusCode).toBe(401);
      locked = (await one<any>(`SELECT status FROM users WHERE email = 'locked@owasp-a.test'`)).status === 'locked';
    }
    expect(locked).toBe(true);
    const ok = await directLogin('locked@owasp-a.test');
    expect(ok.statusCode).toBe(401);
    expect(ok.json().error.message).toBe('Invalid email or password');
    const fails = await one<any>(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'auth.login' AND outcome = 'failure' AND actor_id = (SELECT id FROM users WHERE email = 'locked@owasp-a.test')`);
    expect(fails.n).toBeGreaterThanOrEqual(8);
  });

  it('MFA: pending sessions grant nothing, and too many wrong codes revoke the pending session', async () => {
    // enrol
    const first = await directLogin('mfa@owasp-a.test');
    const c = cookieOf(first);
    const setupR = await inject({ method: 'POST', url: '/api/v1/auth/mfa/setup', headers: { cookie: c, ...H } });
    const secret = setupR.json().secret;
    const en = await inject({ method: 'POST', url: '/api/v1/auth/mfa/enable', headers: { cookie: c, ...H }, payload: { code: totp(secret) } });
    expect(en.statusCode).toBe(200);
    expect(en.json().recoveryCodes).toHaveLength(8);

    // sign in again → MFA pending, no API access
    const r = await directLogin('mfa@owasp-a.test');
    expect(r.json().mfaRequired).toBe(true);
    const pending = cookieOf(r);
    expect((await inject({ method: 'GET', url: '/api/v1/r/assets', headers: { cookie: pending } })).statusCode).toBe(401);
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: pending } })).json()).toEqual({ authenticated: false, mfaPending: true });

    const ip = freshIp();
    const verify = (code: string) => inject({ method: 'POST', url: '/api/v1/auth/mfa/verify', remoteAddress: ip, headers: { cookie: pending, ...H }, payload: { code } });
    const wrong = totp(secret) === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await verify(wrong)).statusCode).toBe(401);
    // the pending session is now revoked: even the right code is refused (regression: unlimited guesses per session)
    expect((await verify(totp(secret))).statusCode).toBe(401);
    expect(await one(`SELECT 1 FROM audit_events WHERE action = 'auth.mfa_lockout'`)).toBeTruthy();

    // a fresh sign-in with the right code works, and a recovery code is single-use
    const again = cookieOf(await directLogin('mfa@owasp-a.test'));
    const ok = await inject({ method: 'POST', url: '/api/v1/auth/mfa/verify', remoteAddress: freshIp(), headers: { cookie: again, ...H }, payload: { code: totp(secret) } });
    expect(ok.statusCode).toBe(200);
    expect((await inject({ method: 'GET', url: '/api/v1/r/assets', headers: { cookie: again } })).statusCode).toBe(200);
    const rc = en.json().recoveryCodes[0];
    const s1 = cookieOf(await directLogin('mfa@owasp-a.test'));
    expect((await inject({ method: 'POST', url: '/api/v1/auth/mfa/verify', remoteAddress: freshIp(), headers: { cookie: s1, ...H }, payload: { code: rc } })).statusCode).toBe(200);
    const s2 = cookieOf(await directLogin('mfa@owasp-a.test'));
    expect((await inject({ method: 'POST', url: '/api/v1/auth/mfa/verify', remoteAddress: freshIp(), headers: { cookie: s2, ...H }, payload: { code: rc } })).statusCode).toBe(401);
  });

  it('session fixation: sign-in always issues a new token and ignores a planted cookie', async () => {
    const planted = 'attacker-chosen-session-token-value-1234567890';
    const r = await directLogin('fixation@owasp-a.test', PASSWORD, { cookie: `ots_session=${planted}` });
    expect(r.statusCode).toBe(200);
    expect(cookieOf(r)).not.toContain(planted);
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: `ots_session=${planted}` } })).json().authenticated).toBe(false);
  });

  it('logout and server-side revocation end the session immediately', async () => {
    const c = cookieOf(await directLogin('fixation@owasp-a.test'));
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: c } })).json().authenticated).toBe(true);
    expect((await inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie: c, ...H } })).statusCode).toBe(200);
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: c } })).json().authenticated).toBe(false);
    // revoking with a malformed id is a validation error, not a server error
    const d = cookieOf(await directLogin('fixation@owasp-a.test'));
    expect((await inject({ method: 'DELETE', url: '/api/v1/auth/sessions/not-a-uuid', headers: { cookie: d, ...H } })).statusCode).toBe(422);
  });

  it('organisation idle timeout expires inactive sessions', async () => {
    await q(`INSERT INTO org_settings (org_id, key, value) VALUES ($1,'auth','{"idleMinutes": 15}') ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value`, [orgC.orgId]);
    const c = cookieOf(await directLogin('idle@owasp-c.test'));
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: c } })).json().authenticated).toBe(true);
    await q(`UPDATE sessions SET last_seen_at = now() - interval '1 hour' WHERE token_hash = $1`, [sha256(c.split('=')[1])]);
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: c } })).json().authenticated).toBe(false);
  });

  it('password reset tokens are single-use, expire, invalidate sibling links and revoke sessions', async () => {
    const userId = (await one<any>(`SELECT id FROM users WHERE email = 'reset@owasp-a.test'`)).id;
    const live = cookieOf(await directLogin('reset@owasp-a.test'));
    const t1 = crypto.randomBytes(32).toString('base64url');
    const t2 = crypto.randomBytes(32).toString('base64url');
    const expired = crypto.randomBytes(32).toString('base64url');
    await q(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '30 minutes'), ($1,$3, now() + interval '30 minutes'), ($1,$4, now() - interval '1 minute')`,
      [userId, sha256(t1), sha256(t2), sha256(expired)]);
    const reset = (token: string, password = 'Brand!NewPassword2026') => inject({ method: 'POST', url: '/api/v1/auth/reset', remoteAddress: freshIp(), headers: H, payload: { token, password } });
    expect((await reset(expired)).statusCode).toBe(400);
    expect((await reset(t1, 'short1')).statusCode).toBe(422); // password policy
    expect((await reset(t1)).statusCode).toBe(200);
    expect((await reset(t1)).statusCode).toBe(400); // single use
    expect((await reset(t2)).statusCode).toBe(400); // sibling link invalidated
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: live } })).json().authenticated).toBe(false);
    const u = await one<any>(`SELECT password_hash FROM users WHERE id = $1`, [userId]);
    expect(u.password_hash).toMatch(/^\$2[aby]\$12\$/); // bcrypt cost 12
    expect((await directLogin('reset@owasp-a.test', 'Brand!NewPassword2026')).statusCode).toBe(200);
  });

  it('accepting an invitation for an existing account requires that account\'s password', async () => {
    const a = await login('admin@owasp-b.test');
    const inv = await a.post('/admin/users/invite', { email: 'viewer@owasp-a.test', roleId: orgB.roles.viewer });
    expect(inv.status).toBe(200);
    const token = new URL(inv.body.link).searchParams.get('token')!;
    const info = await inject({ method: 'GET', url: `/api/v1/auth/invitation/${token}` });
    expect(info.json().existingAccount).toBe(true);
    const accept = (body: any) => inject({ method: 'POST', url: '/api/v1/auth/invitation/accept', remoteAddress: freshIp(), headers: H, payload: { token, ...body } });
    expect((await accept({ name: 'Takeover', password: 'Takeover!Password2026' })).statusCode).toBe(400);
    expect((await accept({ currentPassword: 'wrong-password' })).statusCode).toBe(400);
    // the account's password was not replaced by the invitation
    expect((await directLogin('viewer@owasp-a.test')).statusCode).toBe(200);
    const ok = await accept({ currentPassword: PASSWORD });
    expect(ok.statusCode).toBe(200);
    expect((await accept({ currentPassword: PASSWORD })).statusCode).toBe(400); // single use
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A08 Software & Data Integrity', () => {
  it('evidence uploads reject executable/HTML types and private keys', async () => {
    const a = await login('admin@owasp-a.test');
    for (const [name, type, body] of [
      ['payload.html', 'text/html', '<script>alert(1)</script>'],
      ['tool.exe', 'application/x-msdownload', 'MZ'],
      ['notes.txt', 'text/html', 'x'],
      ['readme.svg', 'image/svg+xml', '<svg/>'],
      ['id_rsa.txt', 'text/plain', '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----'],
    ] as const) {
      const up = multipart(name, body, type);
      expect((await a.post(`/records/assets/${assetA1}/evidence`, up.payload, up.headers)).status, name).toBe(400);
    }
    const v = await login('viewer@owasp-a.test');
    const up = multipart('ok.pdf', '%PDF');
    expect((await v.post(`/records/assets/${assetA1}/evidence`, up.payload, up.headers)).status).toBe(403);
  });

  it('JSON bodies cannot pollute prototypes and unknown preference keys are dropped', async () => {
    const a = await login('admin@owasp-a.test');
    const r = await inject({ method: 'PATCH', url: '/api/v1/me/preferences', headers: { cookie: a.cookie, ...H, 'content-type': 'application/json' },
      payload: '{"__proto__": {"polluted": true}, "theme": "dark", "isAdmin": true}' });
    expect([200, 400]).toContain(r.statusCode);
    expect(({} as any).polluted).toBeUndefined();
    const prefs = (await one<any>(`SELECT preferences FROM users WHERE email = 'admin@owasp-a.test'`)).preferences;
    expect(prefs.isAdmin).toBeUndefined();
  });

  it('collector ingest validates every field before touching the database', async () => {
    const a = await login('admin@owasp-a.test');
    const col = await a.post('/collectors', { name: 'Integrity collector', site_id: orgA.siteA });
    const ingest = (payload: any) => inject({ method: 'POST', url: '/api/v1/collectors/ingest', headers: { authorization: `Bearer ${col.body.token}` }, payload });
    const now = new Date().toISOString();
    expect((await ingest({ devices: [{ mac: "aa:bb:cc:dd:ee:ff'; DROP TABLE assets;--", lastSeen: now }] })).statusCode).toBe(422);
    expect((await ingest({ devices: [{ mac: 'aa:bb:cc:dd:ee:01', ips: ['10.0.0.1; rm -rf /'], lastSeen: now }] })).statusCode).toBe(422);
    expect((await ingest({ devices: Array.from({ length: 2001 }, (_, i) => ({ mac: 'aa:bb:cc:dd:ee:02', lastSeen: now, i })) })).statusCode).toBe(422);
    expect((await ingest({ devices: [{ mac: 'aa:bb:cc:dd:ee:03', lastSeen: now, hostname: '<img src=x onerror=alert(1)>' }] })).statusCode).toBe(200);
    const asset = await one<any>(`SELECT management_status, criticality FROM assets WHERE org_id = $1 AND 'aa:bb:cc:dd:ee:03' = ANY(mac_addresses)`, [orgA.orgId]);
    expect(asset.management_status).toBe('unidentified'); // collectors cannot assert trusted identity
  });

  it('webhook payloads are HMAC-SHA256 signed over timestamp and body', () => {
    const body = JSON.stringify({ event: 'job.completed' });
    const s1 = sign('whsec_a', '1700000000', body);
    expect(s1).toBe('sha256=' + crypto.createHmac('sha256', 'whsec_a').update(`1700000000.${body}`).digest('hex'));
    expect(sign('whsec_b', '1700000000', body)).not.toBe(s1);
    expect(sign('whsec_a', '1700000001', body)).not.toBe(s1);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A09 Security Logging & Monitoring', () => {
  it('security-relevant events are audited with outcome, actor and IP', async () => {
    const a = await login('admin@owasp-a.test');
    const ex = await a.post('/r/assets/export', { formats: ['xlsx'], scope: 'filtered' });
    expect(ex.status).toBe(200);
    const actions = (await q<any>(`SELECT DISTINCT action || ':' || outcome AS k FROM audit_events`)).map((r) => r.k);
    for (const k of ['auth.login:failure', 'auth.login:success', 'access.denied:denied', 'export.request:success', 'evidence.download:success',
      'evidence.upload:success', 'auth.password_reset:success', 'auth.mfa_enable:success', 'auth.mfa_lockout:failure', 'secret.replace:success',
      'collector.register:success', 'user.invite:success', 'auth.invitation_accept:success', 'auth.logout:success']) {
      expect(actions, k).toContain(k);
    }
    const failed = await one<any>(`SELECT ip FROM audit_events WHERE action = 'auth.login' AND outcome = 'failure' ORDER BY at DESC LIMIT 1`);
    expect(failed.ip).toBeTruthy();
    const hist = await one<any>(`SELECT count(*)::int AS n FROM login_history WHERE outcome IN ('bad_password','unknown_user','locked')`);
    expect(hist.n).toBeGreaterThan(0);
  });

  it('audit change details mask secrets and audit rows are append-only', async () => {
    expect(maskObject({ password: 'x', nested: { apiKey: 'y', community: 'public', ok: 1 }, list: [{ token: 'z' }] }))
      .toEqual({ password: '••••••', nested: { apiKey: '••••••', community: '••••••', ok: 1 }, list: [{ token: '••••••' }] });
    const dump = JSON.stringify(await q(`SELECT changes FROM audit_events`));
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain('Brand!NewPassword2026');
    await expect(q(`UPDATE audit_events SET outcome = 'success' WHERE outcome = 'denied'`)).rejects.toThrow(/append-only/);
  });
});

// ------------------------------------------------------------------------------------------------------------------
describe('A10 Server-Side Request Forgery', () => {
  it('blocks metadata, link-local, unspecified and multicast targets in every textual form', () => {
    for (const ip of ['169.254.169.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '100.100.100.200', '192.0.0.192',
      '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe', '::a9fe:a9fe',
      'fe80::1', 'ff02::1', '::', 'fd00:ec2::254']) {
      expect(blockedAddress(ip), ip).not.toBeNull();
    }
    for (const ip of ['10.1.2.3', '192.168.1.10', '172.16.0.5', '8.8.8.8', '2001:db8::1', 'fd12:3456::1']) expect(blockedAddress(ip), ip).toBeNull();
  });

  it('rejects unsafe webhook / integration URLs at configuration time', async () => {
    const a = await login('admin@owasp-a.test');
    const mk = (url: string) => a.post('/integrations/webhooks', { name: 'ssrf', url, events: ['job.completed'] });
    for (const url of ['https://169.254.169.254/latest/meta-data/', 'https://[::ffff:169.254.169.254]/', 'https://[::ffff:a9fe:a9fe]/x',
      'https://[fd00:ec2::254]/', 'https://user:pass@example.com/', 'http://example.com/hook', 'file:///etc/passwd', 'gopher://127.0.0.1:25/']) {
      expect([400, 422], url).toContain((await mk(url)).status);
    }
    await expect(assertSafeUrl('https://[::ffff:a9fe:a9fe]/')).rejects.toThrow(/refused/);
  });

  it('SSO discovery test refuses metadata targets', async () => {
    const a = await login('admin@owasp-a.test');
    await q(`INSERT INTO org_settings (org_id, key, value) VALUES ($1,'auth',$2) ON CONFLICT (org_id, key) DO UPDATE SET value = org_settings.value || EXCLUDED.value`,
      [orgA.orgId, JSON.stringify({ sso: { issuer: 'https://169.254.169.254/latest' } })]);
    const r = await a.post('/admin/auth/sso/test');
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(false);
    expect(r.body.message).toMatch(/refused/i);
  });

  it('the platform-wide AI key is never sent to an organisation-configured endpoint', async () => {
    const prev = config.anthropicApiKey;
    (config as any).anthropicApiKey = 'sk-platform-key';
    try {
      const s = await loadAiSettings(orgA.orgId);
      expect(await resolveApiKey(orgA.orgId, { ...s, endpoint: 'https://api.anthropic.com' })).toBe('sk-platform-key');
      expect(await resolveApiKey(orgA.orgId, { ...s, endpoint: 'https://attacker.example' })).toBeNull();
    } finally {
      (config as any).anthropicApiKey = prev;
    }
  });
});
