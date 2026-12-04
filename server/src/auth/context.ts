import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { one, q } from '../db/index.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export const SESSION_COOKIE = 'ots_session';

export interface AuthCtx {
  userId: string;
  email: string;
  name: string;
  sessionId: string | null;
  apiKeyId: string | null;
  orgId: string;
  orgName: string;
  isDemo: boolean;
  roleKey: string;
  roleName: string;
  permissions: Set<string>;
  /** Sites the principal may access; null = all sites in org. */
  allowedSites: string[] | null;
  /** Effective scope for this request (header X-Site-Scope narrowed to allowedSites); null = all permitted. */
  siteScope: string[] | null;
  mfaVerified: boolean;
  ip: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthCtx;
    /** Session without completed MFA, available to MFA routes only. */
    pendingSession?: { id: string; userId: string };
  }
}

export async function createSession(userId: string, orgId: string | null, mfaVerified: boolean, req: FastifyRequest) {
  const token = randomToken();
  const row = await one<{ id: string }>(
    `INSERT INTO sessions (user_id, org_id, token_hash, mfa_verified, ip, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' hours')::interval) RETURNING id`,
    [userId, orgId, sha256(token), mfaVerified, req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300), String(config.sessionTtlHours)],
  );
  return { token, id: row!.id };
}

export function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.cookieSecure,
    path: '/',
    maxAge: config.sessionTtlHours * 3600,
  });
}

/** Resolve the principal for a request from the session cookie or an API key. */
export async function resolveAuth(req: FastifyRequest): Promise<void> {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ots_')) {
    const key = await one<any>(
      `SELECT k.*, o.name AS org_name, o.is_demo, o.status AS org_status FROM api_keys k JOIN organizations o ON o.id = k.org_id
       WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())`,
      [sha256(header.slice(7))],
    );
    if (!key || key.org_status !== 'active') return;
    // A key never outlives or outranks its creator: the creator must still be an active member, the effective
    // permissions are the key scopes ∩ the creator's CURRENT role, and the creator's site restriction applies.
    const owner = await one<any>(
      `SELECT m.site_ids, r.permissions FROM memberships m JOIN roles r ON r.id = m.role_id JOIN users u ON u.id = m.user_id
       WHERE m.org_id = $1 AND m.user_id = $2 AND m.status = 'active' AND u.status = 'active'`, [key.org_id, key.created_by]);
    if (!owner) return;
    const ownerPerms = new Set<string>(owner.permissions ?? []);
    let keySites: string[] | null = owner.site_ids?.length ? owner.site_ids : null;
    if (keySites) {
      keySites = (await q<{ id: string }>(
        `WITH RECURSIVE t AS (SELECT id FROM sites WHERE id = ANY($1::uuid[]) AND org_id = $2 UNION ALL SELECT s.id FROM sites s JOIN t ON s.parent_id = t.id) SELECT id FROM t`,
        [keySites, key.org_id])).map((r) => r.id);
    }
    await q('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [key.id]);
    req.auth = {
      userId: key.created_by, email: `apikey:${key.prefix}`, name: `API key ${key.name}`, sessionId: null, apiKeyId: key.id,
      orgId: key.org_id, orgName: key.org_name, isDemo: key.is_demo, roleKey: 'api_key', roleName: 'API key',
      permissions: new Set<string>((key.scopes ?? []).filter((s: string) => ownerPerms.has(s))), allowedSites: keySites, siteScope: keySites,
      mfaVerified: true, ip: req.ip,
    };
    return;
  }
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return;
  const s = await one<any>(
    `SELECT s.*, u.email, u.name, u.status AS user_status FROM sessions s JOIN users u ON u.id = s.user_id
     LEFT JOIN org_settings os ON os.org_id = s.org_id AND os.key = 'auth'
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
       -- organisation idle timeout (Administration › Authentication); last_seen_at is touched at most once a minute
       AND (coalesce(os.value->>'idleMinutes', '') !~ '^[0-9]+$' OR s.last_seen_at > now() - ((os.value->>'idleMinutes')::int + 1) * interval '1 minute')`,
    [sha256(token)],
  );
  if (!s || s.user_status !== 'active') return;
  if (!s.mfa_verified) {
    req.pendingSession = { id: s.id, userId: s.user_id };
    return;
  }
  // touch at most once per minute
  q(`UPDATE sessions SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '1 minute'`, [s.id]).catch(() => {});
  if (!s.org_id) {
    req.auth = {
      userId: s.user_id, email: s.email, name: s.name, sessionId: s.id, apiKeyId: null, orgId: '', orgName: '', isDemo: false,
      roleKey: '', roleName: '', permissions: new Set(), allowedSites: [], siteScope: [], mfaVerified: true, ip: req.ip,
    };
    return;
  }
  const m = await one<any>(
    `SELECT m.site_ids, r.key, r.name AS role_name, r.permissions, o.name AS org_name, o.is_demo, o.status AS org_status
     FROM memberships m JOIN roles r ON r.id = m.role_id JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = $1 AND m.org_id = $2 AND m.status = 'active'`,
    [s.user_id, s.org_id],
  );
  if (!m || m.org_status !== 'active') return;
  let allowed: string[] | null = m.site_ids && m.site_ids.length ? m.site_ids : null;
  if (allowed) {
    // Site access includes its plants and production areas.
    const rows = await q<{ id: string }>(
      `WITH RECURSIVE t AS (SELECT id FROM sites WHERE id = ANY($1::uuid[]) AND org_id = $2 UNION ALL SELECT s.id FROM sites s JOIN t ON s.parent_id = t.id)
       SELECT id FROM t`, [allowed, s.org_id]);
    allowed = rows.map((r) => r.id);
  }
  const requested = String(req.headers['x-site-scope'] ?? '').trim();
  let scope: string[] | null = allowed;
  if (requested && requested !== 'all') {
    // A site id may also be a plant/area: include descendants.
    const ids = await q<{ id: string }>(
      `WITH RECURSIVE t AS (SELECT id FROM sites WHERE id = $1 AND org_id = $2 UNION ALL SELECT s.id FROM sites s JOIN t ON s.parent_id = t.id)
       SELECT id FROM t`,
      [requested, s.org_id],
    ).catch(() => []);
    const set = ids.map((r) => r.id);
    scope = allowed ? set.filter((x) => allowed.includes(x)) : set;
    if (!scope.length) scope = ['00000000-0000-0000-0000-000000000000'];
  }
  req.auth = {
    userId: s.user_id, email: s.email, name: s.name, sessionId: s.id, apiKeyId: null, orgId: s.org_id, orgName: m.org_name,
    isDemo: m.is_demo, roleKey: m.key, roleName: m.role_name, permissions: new Set(m.permissions), allowedSites: allowed,
    siteScope: scope, mfaVerified: true, ip: req.ip,
  };
}

export function requireAuth(req: FastifyRequest): AuthCtx {
  if (!req.auth) throw unauthorized();
  if (!req.auth.orgId) throw forbidden('No organisation selected');
  return req.auth;
}

export function requirePerm(req: FastifyRequest, ...perms: string[]): AuthCtx {
  const a = requireAuth(req);
  for (const p of perms) if (!a.permissions.has(p)) throw forbidden(`Missing permission: ${p}`);
  return a;
}

export const can = (a: AuthCtx | undefined, perm: string) => !!a && a.permissions.has(perm);

/** SQL fragment restricting a site column to the principal's effective scope. */
export function siteClause(a: AuthCtx, column: string, params: unknown[], allowNull = true): string {
  if (!a.siteScope) return 'TRUE';
  params.push(a.siteScope);
  return allowNull ? `(${column} IS NULL OR ${column} = ANY($${params.length}::uuid[]))` : `${column} = ANY($${params.length}::uuid[])`;
}

export function assertSiteAccess(a: AuthCtx, siteId: string | null | undefined) {
  if (!siteId || !a.allowedSites) return;
  if (!a.allowedSites.includes(siteId)) throw forbidden('This record belongs to a site outside your access scope');
}
