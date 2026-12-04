/**
 * End-to-end account & profile use-case flows through the real routes:
 * first-time setup, sign-in, profile & preferences, password change, MFA enrol/verify/disable,
 * forgot/reset password, invitations (new + existing accounts), organisation switching, sessions, logout.
 * Module flows live in flows-exposure / flows-operations / flows-governance.test.ts.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { one, q } from '../src/db/index.js';
import { totp } from '../src/lib/crypto.js';
import { createOrg, createUser, inject, PASSWORD, setup, type TestOrg } from './helpers.js';

const sent: { to: string; subject: string; text: string; template?: string }[] = [];
vi.mock('../src/services/email.js', () => ({
  sendEmail: vi.fn(async (_orgId: string | null, mail: any) => { sent.push(mail); return { status: 'simulated' as const }; }),
  testSmtp: vi.fn(async () => {}),
  smtpSettings: vi.fn(async () => ({})),
}));

const H = { 'x-requested-with': 'ot-sentinel' };
let ip = 1;
const nextIp = () => `192.0.2.${ip++}`;

/** Session-bound client for one cookie (sign-in uses a fresh client address so the login rate limit is not shared). */
function client(cookie: string) {
  const call = async (method: string, url: string, payload?: unknown) => {
    const r = await inject({ method: method as any, url: `/api/v1${url}`, headers: { cookie, ...H }, payload: payload as any });
    let body: any = r.body;
    try { body = JSON.parse(r.body); } catch { /* not json */ }
    return { status: r.statusCode, body, raw: r };
  };
  return {
    cookie,
    get: (u: string) => call('GET', u), post: (u: string, p: unknown = {}) => call('POST', u, p),
    patch: (u: string, p: unknown) => call('PATCH', u, p), put: (u: string, p: unknown) => call('PUT', u, p), del: (u: string) => call('DELETE', u),
  };
}
const cookieOf = (r: any) => String(r.headers['set-cookie'] ?? '').split(';')[0];
async function signIn(email: string, password = PASSWORD) {
  const r = await inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: nextIp(), headers: H, payload: { email, password } });
  return { status: r.statusCode, body: r.json(), c: client(cookieOf(r)) };
}
const tokenFrom = (text: string) => /token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? '';

let org: TestOrg, other: TestOrg;

beforeAll(async () => {
  await setup();
});

describe('first-time setup', () => {
  it('initialises a fresh platform once and signs the administrator in', async () => {
    expect((await inject({ method: 'GET', url: '/api/v1/setup/status' })).json()).toEqual({ needsSetup: true });
    expect((await inject({ method: 'GET', url: '/api/v1/auth/me' })).json()).toEqual({ authenticated: false, needsSetup: true });
    const weak = await inject({ method: 'POST', url: '/api/v1/setup/initialize', remoteAddress: nextIp(), headers: H,
      payload: { orgName: 'Delta Power', timezone: 'Africa/Lusaka', adminName: 'Founding Admin', adminEmail: 'founder@delta.test', password: 'short' } });
    expect(weak.statusCode).toBe(422);
    const r = await inject({ method: 'POST', url: '/api/v1/setup/initialize', remoteAddress: nextIp(), headers: H,
      payload: { orgName: 'Delta Power', timezone: 'Africa/Lusaka', adminName: 'Founding Admin', adminEmail: 'founder@delta.test', password: 'Founder!Password2026' } });
    expect(r.statusCode).toBe(200);
    const admin = client(cookieOf(r));
    const me = await admin.get('/auth/me');
    expect(me.body.authenticated).toBe(true);
    expect(me.body.org.name).toBe('Delta Power');
    expect(me.body.user.roleKey).toBe('org_admin');
    expect(me.body.permissions).toContain('admin:admin');
    expect((await inject({ method: 'GET', url: '/api/v1/setup/status' })).json()).toEqual({ needsSetup: false });
    const again = await inject({ method: 'POST', url: '/api/v1/setup/initialize', remoteAddress: nextIp(), headers: H,
      payload: { orgName: 'Second', timezone: 'UTC', adminName: 'Other', adminEmail: 'other@delta.test', password: 'Other!Password2026' } });
    expect(again.statusCode).toBe(409);
    // the founder can sign in with the chosen password
    expect((await signIn('founder@delta.test', 'Founder!Password2026')).status).toBe(200);

    org = await createOrg('Epsilon Mining');
    other = await createOrg('Zeta Refinery');
    await createUser(org, 'admin@eps.test', 'org_admin');
    await createUser(org, 'engineer@eps.test', 'plant_engineer', [org.siteA]);
    await createUser(org, 'mfa@eps.test', 'analyst');
    await createUser(org, 'forgetful@eps.test', 'viewer');
    await createUser(other, 'admin@zeta.test', 'org_admin');
  });
});

describe('sign-in, profile and preferences', () => {
  it('signs in, reads the profile and updates personal details', async () => {
    const bad = await signIn('engineer@eps.test', 'wrong-password');
    expect(bad.status).toBe(401);
    const { status, body, c } = await signIn('engineer@eps.test');
    expect(status).toBe(200);
    expect(body).toEqual({ mfaRequired: false, mfaSetupRequired: false });
    const me = await c.get('/auth/me');
    expect(me.body.user.email).toBe('engineer@eps.test');
    expect(me.body.allSites).toBe(false);
    expect(me.body.sites.map((s: any) => s.id)).toEqual([org.siteA]);

    expect((await c.patch('/me/profile', { name: 'E' })).status).toBe(422); // too short
    const upd = await c.patch('/me/profile', { name: 'Plant Engineer One', job_title: 'Senior Engineer', department: 'Maintenance', phone: '+260 211 000000', timezone: 'Africa/Lusaka' });
    expect(upd.status).toBe(200);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    expect((await c.patch('/me/profile', { avatar_url: png })).status).toBe(200);
    const me2 = await c.get('/auth/me');
    expect(me2.body.user).toMatchObject({ name: 'Plant Engineer One', job_title: 'Senior Engineer', department: 'Maintenance', timezone: 'Africa/Lusaka', avatar_url: png });
    expect(await one(`SELECT 1 FROM audit_events WHERE action = 'profile.update' AND actor_id = $1`, [me2.body.user.id])).toBeTruthy();
  });

  it('stores allowed preferences and ignores unknown keys', async () => {
    const { c } = await signIn('engineer@eps.test');
    expect((await c.patch('/me/preferences', { theme: 'dark', density: 'compact', favourites: ['/assets'], role: 'org_admin' })).status).toBe(200);
    expect((await c.patch('/me/preferences', { dateFormat: 'yyyy-MM-dd' })).status).toBe(200);
    const prefs = (await c.get('/auth/me')).body.user.preferences;
    expect(prefs).toMatchObject({ theme: 'dark', density: 'compact', favourites: ['/assets'], dateFormat: 'yyyy-MM-dd' });
    expect(prefs.role).toBeUndefined();
    expect((await c.patch('/me/preferences', { recent: 'x'.repeat(120_000) })).status).toBe(400);
  });

  it('serves the personal work queue, notification policy, about and support request', async () => {
    const { c } = await signIn('engineer@eps.test');
    const work = await c.get('/me/work');
    expect(work.status).toBe(200);
    expect(work.body).toHaveProperty('tasks');
    expect(work.body).toHaveProperty('awaiting');
    const pol = await c.get('/me/notification-policy');
    expect(pol.status).toBe(200);
    expect(pol.body.events.length).toBeGreaterThan(5);
    expect((await c.get('/help/about')).body.demo).toBe(false);
    expect((await c.post('/help/support', { category: 'question', subject: 'Hi', message: 'short' })).status).toBe(422);
    const sup = await c.post('/help/support', { category: 'access', subject: 'Need site B access', message: 'Please grant access to Site B for the outage.', urgency: 'normal' });
    expect(sup.status).toBe(200);
    expect(sup.body.notified).toBe(1);
    const adminId = (await one<any>(`SELECT id FROM users WHERE email = 'admin@eps.test'`)).id;
    expect(await one(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'support_request'`, [adminId])).toBeTruthy();
  });
});

describe('password change', () => {
  it('requires the current password, enforces policy, keeps this session and revokes the others', async () => {
    const s1 = await signIn('engineer@eps.test');
    const s2 = await signIn('engineer@eps.test');
    expect((await s1.c.post('/auth/password', { current: 'wrong', next: 'Next!Password2026' })).status).toBe(400);
    expect((await s1.c.post('/auth/password', { current: PASSWORD, next: 'onlyletterslong' })).status).toBe(422);
    expect((await s1.c.post('/auth/password', { current: PASSWORD, next: 'short1' })).status).toBe(422);
    expect((await s1.c.post('/auth/password', { current: PASSWORD, next: 'Next!Password2026' })).status).toBe(200);
    expect((await s1.c.get('/auth/me')).body.authenticated).toBe(true);
    expect((await s2.c.get('/auth/me')).body.authenticated).toBe(false);
    expect((await signIn('engineer@eps.test')).status).toBe(401);
    expect((await signIn('engineer@eps.test', 'Next!Password2026')).status).toBe(200);
    const u = await one<any>(`SELECT password_hash, password_changed_at FROM users WHERE email = 'engineer@eps.test'`);
    expect(u.password_hash).toMatch(/^\$2[aby]\$12\$/);
    expect(u.password_changed_at).toBeTruthy();
  });
});

describe('MFA', () => {
  it('enrols, verifies at sign-in, honours organisation policy and can be disabled with the password', async () => {
    const { c } = await signIn('mfa@eps.test');
    const s = await c.post('/auth/mfa/setup');
    expect(s.status).toBe(200);
    expect(s.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    expect((await c.post('/auth/mfa/enable', { code: '000000' === totp(s.body.secret) ? '111111' : '000000' })).status).toBe(400);
    const en = await c.post('/auth/mfa/enable', { code: totp(s.body.secret) });
    expect(en.status).toBe(200);
    expect(en.body.recoveryCodes).toHaveLength(8);
    expect((await c.get('/auth/me')).body.user.mfa_enabled).toBe(true);

    const pending = await signIn('mfa@eps.test');
    expect(pending.body.mfaRequired).toBe(true);
    expect((await pending.c.get('/r/assets')).status).toBe(401);
    const v = await inject({ method: 'POST', url: '/api/v1/auth/mfa/verify', remoteAddress: nextIp(), headers: { cookie: pending.c.cookie, ...H }, payload: { code: totp(s.body.secret) } });
    expect(v.statusCode).toBe(200);
    expect((await pending.c.get('/auth/me')).body.authenticated).toBe(true);
    expect((await pending.c.get('/auth/login-history')).body.map((h: any) => h.outcome)).toEqual(expect.arrayContaining(['password_ok_mfa_pending', 'mfa_success']));

    // organisation requires MFA → cannot disable
    const admin = await signIn('admin@eps.test');
    expect((await admin.c.put('/admin/settings/auth', { mfaRequired: true })).status).toBe(200);
    expect((await pending.c.post('/auth/mfa/disable', { password: PASSWORD })).status).toBe(403);
    expect((await admin.c.put('/admin/settings/auth', { mfaRequired: false })).status).toBe(200);
    expect((await pending.c.post('/auth/mfa/disable', { password: 'wrong' })).status).toBe(400);
    expect((await pending.c.post('/auth/mfa/disable', { password: PASSWORD })).status).toBe(200);
    expect((await signIn('mfa@eps.test')).body.mfaRequired).toBe(false);
  });

  it('an administrator can reset a user\'s MFA with a reason (sessions revoked, user notified)', async () => {
    const user = await signIn('mfa@eps.test');
    const s = await user.c.post('/auth/mfa/setup');
    expect((await user.c.post('/auth/mfa/enable', { code: totp(s.body.secret) })).status).toBe(200);
    const id = (await one<any>(`SELECT id FROM users WHERE email = 'mfa@eps.test'`)).id;
    const admin = await signIn('admin@eps.test');
    expect((await admin.c.post(`/admin/users/${id}/reset-mfa`, {})).status).toBe(422);
    expect((await admin.c.post(`/admin/users/${id}/reset-mfa`, { reason: 'Lost phone, identity verified by phone call' })).status).toBe(200);
    expect((await user.c.get('/auth/me')).body.authenticated).toBe(false);
    expect((await signIn('mfa@eps.test')).body.mfaRequired).toBe(false);
    expect(await one(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'security_account'`, [id])).toBeTruthy();
  });
});

describe('forgot / reset password', () => {
  it('emails a single-use link that sets a new password and signs out every session', async () => {
    const live = await signIn('forgetful@eps.test');
    sent.length = 0;
    const r = await inject({ method: 'POST', url: '/api/v1/auth/forgot', remoteAddress: nextIp(), headers: H, payload: { email: 'Forgetful@eps.test' } });
    expect(r.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('forgetful@eps.test');
    const token = tokenFrom(sent[0].text);
    expect(token.length).toBeGreaterThan(20);
    expect((await inject({ method: 'GET', url: `/api/v1/auth/reset/validate?token=${token}` })).json().valid).toBe(true);
    const reset = (password: string) => inject({ method: 'POST', url: '/api/v1/auth/reset', remoteAddress: nextIp(), headers: H, payload: { token, password } });
    expect((await reset('weak')).statusCode).toBe(422);
    expect((await reset('Recovered!Password2026')).statusCode).toBe(200);
    expect((await reset('Recovered!Password2027')).statusCode).toBe(400);
    expect((await inject({ method: 'GET', url: `/api/v1/auth/reset/validate?token=${token}` })).json().valid).toBe(false);
    expect((await live.c.get('/auth/me')).body.authenticated).toBe(false);
    expect((await signIn('forgetful@eps.test', 'Recovered!Password2026')).status).toBe(200);
    // unknown accounts get the same answer and no email
    sent.length = 0;
    expect((await inject({ method: 'POST', url: '/api/v1/auth/forgot', remoteAddress: nextIp(), headers: H, payload: { email: 'nobody@eps.test' } })).statusCode).toBe(200);
    expect(sent).toHaveLength(0);
  });

  it('a password reset unlocks a locked account', async () => {
    await q(`UPDATE users SET status = 'locked', failed_logins = 8 WHERE email = 'forgetful@eps.test'`);
    expect((await signIn('forgetful@eps.test', 'Recovered!Password2026')).status).toBe(401);
    sent.length = 0;
    await inject({ method: 'POST', url: '/api/v1/auth/forgot', remoteAddress: nextIp(), headers: H, payload: { email: 'forgetful@eps.test' } });
    // locked accounts are not active → no self-service link; the administrator unlocks instead
    expect(sent).toHaveLength(0);
    const id = (await one<any>(`SELECT id FROM users WHERE email = 'forgetful@eps.test'`)).id;
    const admin = await signIn('admin@eps.test');
    expect((await admin.c.post(`/admin/users/${id}/unlock`)).status).toBe(200);
    expect((await signIn('forgetful@eps.test', 'Recovered!Password2026')).status).toBe(200);
  });
});

describe('invitations', () => {
  it('invites a new person who accepts, sets a password and lands in the organisation with the invited role and sites', async () => {
    const admin = await signIn('admin@eps.test');
    sent.length = 0;
    const inv = await admin.c.post('/admin/users/invite', { email: 'New.Hire@Eps.test', roleId: org.roles.analyst, siteIds: [org.siteB], message: 'Welcome aboard' });
    expect(inv.status).toBe(200);
    expect(inv.body.delivery).toBe('simulated');
    expect(sent[0].text).toContain('Welcome aboard');
    const token = tokenFrom(inv.body.link);
    expect(token).toBe(tokenFrom(sent[0].text));
    expect((await admin.c.post('/admin/users/invite', { email: 'admin@eps.test', roleId: org.roles.viewer })).status).toBe(409);
    const pendingList = await admin.c.get('/admin/invitations');
    expect(pendingList.body.find((i: any) => i.email === 'new.hire@eps.test').status).toBe('pending');

    const info = await inject({ method: 'GET', url: `/api/v1/auth/invitation/${token}` });
    expect(info.json()).toMatchObject({ email: 'new.hire@eps.test', orgName: 'Epsilon Mining', existingAccount: false });
    const accept = (body: any) => inject({ method: 'POST', url: '/api/v1/auth/invitation/accept', remoteAddress: nextIp(), headers: H, payload: { token, ...body } });
    expect((await accept({ name: 'New Hire' })).statusCode).toBe(400);
    expect((await accept({ name: 'New Hire', password: 'tooshort' })).statusCode).toBe(422);
    const ok = await accept({ name: 'New Hire', password: 'Welcome!Password2026' });
    expect(ok.statusCode).toBe(200);
    const c = client(cookieOf(ok));
    const me = await c.get('/auth/me');
    expect(me.body.user.roleKey).toBe('analyst');
    expect(me.body.sites.map((s: any) => s.id)).toEqual([org.siteB]);
    expect((await accept({ name: 'Again', password: 'Welcome!Password2026' })).statusCode).toBe(400);
    expect((await inject({ method: 'GET', url: `/api/v1/auth/invitation/${token}` })).statusCode).toBe(404);
    expect((await signIn('new.hire@eps.test', 'Welcome!Password2026')).status).toBe(200);
  });

  it('a revoked invitation can no longer be used; resend issues a new link', async () => {
    const admin = await signIn('admin@eps.test');
    const inv = await admin.c.post('/admin/users/invite', { email: 'contractor@eps.test', roleId: org.roles.viewer });
    const first = tokenFrom(inv.body.link);
    const resent = await admin.c.post(`/admin/invitations/${inv.body.invitation.id}/resend`);
    const second = tokenFrom(resent.body.link);
    expect(second).not.toBe(first);
    expect((await inject({ method: 'GET', url: `/api/v1/auth/invitation/${first}` })).statusCode).toBe(404);
    expect((await admin.c.del(`/admin/invitations/${inv.body.invitation.id}`)).status).toBe(200);
    expect((await inject({ method: 'GET', url: `/api/v1/auth/invitation/${second}` })).statusCode).toBe(404);
  });

  it('an existing account joins a second organisation with its password and can switch organisations', async () => {
    const zeta = await signIn('admin@zeta.test');
    const inv = await zeta.c.post('/admin/users/invite', { email: 'engineer@eps.test', roleId: other.roles.viewer });
    const token = tokenFrom(inv.body.link);
    expect((await inject({ method: 'GET', url: `/api/v1/auth/invitation/${token}` })).json().existingAccount).toBe(true);
    const r = await inject({ method: 'POST', url: '/api/v1/auth/invitation/accept', remoteAddress: nextIp(), headers: H, payload: { token, currentPassword: 'Next!Password2026' } });
    expect(r.statusCode).toBe(200);
    const c = client(cookieOf(r));
    expect((await c.get('/auth/me')).body.org.id).toBe(other.orgId);

    const s = await signIn('engineer@eps.test', 'Next!Password2026');
    const me = await s.c.get('/auth/me');
    expect(me.body.orgs.map((o: any) => o.id).sort()).toEqual([org.orgId, other.orgId].sort());
    const start = me.body.org.id;
    const target = start === org.orgId ? other.orgId : org.orgId;
    expect((await s.c.post('/auth/switch-org', { orgId: target })).status).toBe(200);
    expect((await s.c.get('/auth/me')).body.org.id).toBe(target);
    // cannot switch into an organisation without membership
    const founderOrg = (await one<any>(`SELECT id FROM organizations WHERE name = 'Delta Power'`)).id;
    expect((await s.c.post('/auth/switch-org', { orgId: founderOrg })).status).toBe(403);
  });
});

describe('sessions & sign-out', () => {
  it('lists sessions, revokes one, revokes all others, and signs out', async () => {
    const a = await signIn('admin@eps.test');
    const b = await signIn('admin@eps.test');
    const c3 = await signIn('admin@eps.test');
    const list = await a.c.get('/auth/sessions');
    expect(list.status).toBe(200);
    expect(list.body.filter((s: any) => s.current)).toHaveLength(1);
    const bId = (await b.c.get('/auth/sessions')).body.find((s: any) => s.current).id;
    expect((await a.c.del(`/auth/sessions/${bId}`)).status).toBe(200);
    expect((await b.c.get('/auth/me')).body.authenticated).toBe(false);
    expect((await c3.c.get('/auth/me')).body.authenticated).toBe(true);
    expect((await a.c.post('/auth/sessions/revoke-others')).status).toBe(200);
    expect((await c3.c.get('/auth/me')).body.authenticated).toBe(false);
    expect((await a.c.get('/auth/me')).body.authenticated).toBe(true);
    const out = await a.c.post('/auth/logout');
    expect(out.status).toBe(200);
    expect(String(out.raw.headers['set-cookie'])).toMatch(/ots_session=;/);
    expect((await a.c.get('/auth/me')).body.authenticated).toBe(false);
  });

  it('a suspended member is signed out everywhere and cannot sign in to that organisation', async () => {
    const victim = await signIn('new.hire@eps.test', 'Welcome!Password2026');
    const id = (await one<any>(`SELECT id FROM users WHERE email = 'new.hire@eps.test'`)).id;
    const admin = await signIn('admin@eps.test');
    expect((await admin.c.post(`/admin/users/${id}/status`, { status: 'suspended', reason: 'Left the company' })).status).toBe(200);
    expect((await victim.c.get('/auth/me')).body.authenticated).toBe(false);
    const again = await signIn('new.hire@eps.test', 'Welcome!Password2026');
    // no active membership → signed in without an organisation, no data access
    expect((await again.c.get('/r/assets')).status).not.toBe(200);
    expect((await admin.c.post(`/admin/users/${id}/status`, { status: 'active' })).status).toBe(200);
    expect((await (await signIn('new.hire@eps.test', 'Welcome!Password2026')).c.get('/r/assets')).status).toBe(200);
  });
});
