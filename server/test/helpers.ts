import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { initDb, one, q } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { provisionOrganisation } from '../src/seed/bootstrap.js';

export const PASSWORD = 'Test!Password2026';

export interface TestOrg { orgId: string; roles: Record<string, string>; siteA: string; siteB: string; zoneA: string; categoryPlc: string }

let app: FastifyInstance | null = null;

export async function setup() {
  await initDb({ memory: true });
  await migrate(() => {});
  app = await buildApp({ logger: false });
  return app;
}

export async function createOrg(name: string): Promise<TestOrg> {
  const { orgId, roleIds } = await provisionOrganisation({ name, timezone: 'UTC' });
  const siteA = (await one<any>(`INSERT INTO sites (org_id, kind, code, name) VALUES ($1,'site','A','Site A') RETURNING id`, [orgId]))!.id;
  const siteB = (await one<any>(`INSERT INTO sites (org_id, kind, code, name) VALUES ($1,'site','B','Site B') RETURNING id`, [orgId]))!.id;
  const zoneA = (await one<any>(`INSERT INTO zones (org_id, site_id, name, purdue_level) VALUES ($1,$2,'Zone A','L1') RETURNING id`, [orgId, siteA]))!.id;
  const categoryPlc = (await one<any>(`SELECT id FROM asset_categories WHERE org_id = $1 AND key = 'plc'`, [orgId]))!.id;
  return { orgId, roles: roleIds, siteA, siteB, zoneA, categoryPlc };
}

export async function createUser(org: TestOrg, email: string, role: string, siteIds: string[] | null = null) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const existing = await one<any>(`SELECT id FROM users WHERE email = $1`, [email]);
  const userId = existing?.id ?? (await one<any>(`INSERT INTO users (email, name, password_hash, status) VALUES ($1,$2,$3,'active') RETURNING id`, [email, email.split('@')[0], hash]))!.id;
  await q(`INSERT INTO memberships (org_id, user_id, role_id, site_ids) VALUES ($1,$2,$3,$4)`, [org.orgId, userId, org.roles[role], siteIds]);
  return userId as string;
}

const sessions = new Map<string, string>();

/** Sign in (once per user; login is rate limited) and return a request helper bound to the session cookie. */
export async function login(email: string) {
  const cached = sessions.get(email);
  const cookie = cached ?? (await doLogin(email));
  sessions.set(email, cookie);
  return client(cookie);
}

async function doLogin(email: string) {
  const res = await app!.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'x-requested-with': 'ot-sentinel' }, payload: { email, password: PASSWORD } });
  if (res.statusCode !== 200) throw new Error(`login failed for ${email}: ${res.body}`);
  return String(res.headers['set-cookie']).split(';')[0];
}

function client(cookie: string) {
  const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const r = await app!.inject({ method: method as any, url: `/api/v1${url}`, headers: { cookie, 'x-requested-with': 'ot-sentinel', ...headers }, payload: payload as any });
    let body: any = r.body;
    try { body = JSON.parse(r.body); } catch { /* binary */ }
    return { status: r.statusCode, body, raw: r };
  };
  return {
    cookie,
    get: (url: string, headers?: Record<string, string>) => call('GET', url, undefined, headers),
    post: (url: string, payload?: unknown, headers?: Record<string, string>) => call('POST', url, payload ?? {}, headers),
    patch: (url: string, payload: unknown) => call('PATCH', url, payload),
    put: (url: string, payload: unknown) => call('PUT', url, payload),
    del: (url: string) => call('DELETE', url),
  };
}

export const inject = (opts: Parameters<FastifyInstance['inject']>[0]) => app!.inject(opts);

export async function createAsset(org: TestOrg, siteId: string, name: string, extra: Record<string, unknown> = {}) {
  const n = Math.floor(Math.random() * 1e6);
  return (await one<any>(
    `INSERT INTO assets (org_id, ref, name, site_id, category_id, criticality, serial_number, fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [org.orgId, `AST-T${n}`, name, siteId, org.categoryPlc, (extra.criticality as string) ?? 'high', `SN${n}`, `sn:test|${n}`]))!.id as string;
}
