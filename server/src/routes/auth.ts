import bcrypt from 'bcryptjs';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createSession, requireAuth, SESSION_COOKIE, setSessionCookie } from '../auth/context.js';
import { config } from '../config.js';
import { one, q, tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { getSecret, getSecretById, newTotpSecret, otpauthUrl, putSecret, randomToken, sha256, verifyTotp } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../lib/errors.js';
import { sendEmail } from '../services/email.js';
import { emailFromTemplate } from '../services/settings.js';
import { provisionOrganisation } from '../seed/bootstrap.js';

const PASSWORD = z.string().min(12, 'Use at least 12 characters').max(200)
  .refine((p) => /[A-Za-z]/.test(p) && /[0-9]/.test(p), 'Include letters and numbers');

async function authPolicy(orgId?: string | null) {
  if (!orgId) return { mfaRequired: false, sessionHours: config.sessionTtlHours, localAuth: true, lockoutThreshold: 8, selfServiceReset: true, resetLinkMinutes: 30 };
  const v = (await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'auth'`, [orgId]))?.value ?? {};
  return {
    mfaRequired: !!v.mfaRequired, sessionHours: Number(v.sessionHours) || config.sessionTtlHours, localAuth: v.localAuth !== false,
    lockoutThreshold: Math.min(20, Math.max(3, Number(v.lockoutThreshold) || 8)),
    selfServiceReset: v.recovery?.selfServiceReset !== false,
    resetLinkMinutes: Math.min(120, Math.max(10, Number(v.recovery?.resetLinkMinutes) || 30)),
  };
}

/** Equalise response time for unknown accounts so the login endpoint does not reveal which emails exist. */
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-password', 12);
/** Failed MFA codes allowed per pending sign-in before the half-authenticated session is revoked. */
const MFA_MAX_FAILURES = 5;
/** Per-IP limit for endpoints that verify a password, code or token. */
const SENSITIVE_LIMIT = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

async function defaultOrgFor(userId: string) {
  const m = await one<any>(`SELECT org_id FROM memberships WHERE user_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1`, [userId]);
  return m?.org_id ?? null;
}

const routes: FastifyPluginAsync = async (app) => {
  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const email = body.email.toLowerCase().trim();
    const user = await one<any>(`SELECT * FROM users WHERE lower(email) = $1`, [email]);
    const fail = async (reason: string) => {
      await q(`INSERT INTO login_history (user_id, email, outcome, ip, user_agent) VALUES ($1,$2,$3,$4,$5)`,
        [user?.id ?? null, email, reason, req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
      if (user) {
        const threshold = (await authPolicy(await defaultOrgFor(user.id))).lockoutThreshold;
        await q(`UPDATE users SET failed_logins = failed_logins + 1, status = CASE WHEN failed_logins + 1 >= $2 AND status = 'active' THEN 'locked' ELSE status END WHERE id = $1`, [user.id, threshold]);
      }
      await audit(user ? { userId: user.id, name: user.name, ip: req.ip } : { name: email, ip: req.ip }, { action: 'auth.login', outcome: 'failure', changes: { reason } });
      throw unauthorized('Invalid email or password');
    };
    if (!user || !user.password_hash) { await bcrypt.compare(body.password, DUMMY_HASH); return fail('unknown_user'); }
    if (user.status === 'locked') { await fail('locked'); }
    if (user.status !== 'active') return fail('inactive');
    const ok = await bcrypt.compare(body.password, user.password_hash);
    if (!ok) return fail('bad_password');
    const orgId = await defaultOrgFor(user.id);
    const policy = await authPolicy(orgId);
    if (policy.localAuth === false && !user.is_emergency) return fail('local_auth_disabled');
    await q(`UPDATE users SET failed_logins = 0 WHERE id = $1`, [user.id]);
    const needsMfa = user.mfa_enabled;
    const { token, id: sessionId } = await createSession(user.id, orgId, !needsMfa, req);
    // Organisation session lifetime (Administration › Authentication) overrides the server default.
    if (policy.sessionHours !== config.sessionTtlHours) await q(`UPDATE sessions SET expires_at = created_at + ($2 || ' hours')::interval WHERE id = $1`, [sessionId, String(policy.sessionHours)]);
    setSessionCookie(reply, token);
    await q(`INSERT INTO login_history (user_id, email, outcome, ip, user_agent) VALUES ($1,$2,$3,$4,$5)`,
      [user.id, email, needsMfa ? 'password_ok_mfa_pending' : 'success', req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
    if (!needsMfa) {
      await q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
      await audit({ userId: user.id, name: user.name, orgId, ip: req.ip }, { action: 'auth.login' });
    }
    return { mfaRequired: needsMfa, mfaSetupRequired: !needsMfa && policy.mfaRequired };
  });

  app.post('/auth/mfa/verify', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const p = req.pendingSession;
    if (!p) throw unauthorized('Sign in again to continue');
    const { code } = z.object({ code: z.string().min(6).max(20) }).parse(req.body);
    const user = await one<any>(`SELECT * FROM users WHERE id = $1`, [p.userId]);
    const secret = user.mfa_secret_id ? await getSecretById(user.mfa_secret_id) : null;
    let ok = !!secret && verifyTotp(secret, code);
    if (!ok && code.length > 6) {
      // recovery code (single use)
      const codes: string[] = user.recovery_codes ?? [];
      for (let i = 0; i < codes.length; i++) {
        if (await bcrypt.compare(code.trim().toUpperCase(), codes[i])) {
          codes.splice(i, 1);
          await q(`UPDATE users SET recovery_codes = $2 WHERE id = $1`, [user.id, JSON.stringify(codes)]);
          ok = true;
          break;
        }
      }
    }
    await q(`INSERT INTO login_history (user_id, email, outcome, ip) VALUES ($1,$2,$3,$4)`, [user.id, user.email, ok ? 'mfa_success' : 'mfa_failure', req.ip]);
    if (!ok) {
      // Cap guesses per pending sign-in (the per-IP rate limit alone still allows hundreds of guesses per hour).
      const sess = await one<any>(`SELECT created_at FROM sessions WHERE id = $1`, [p.id]);
      const fails = await one<{ n: number }>(`SELECT count(*)::int AS n FROM login_history WHERE user_id = $1 AND outcome = 'mfa_failure' AND at >= $2`,
        [user.id, sess?.created_at ?? new Date()]);
      if ((fails?.n ?? 0) >= MFA_MAX_FAILURES) {
        await q(`UPDATE sessions SET revoked_at = now() WHERE id = $1`, [p.id]);
        await audit({ userId: user.id, name: user.name, ip: req.ip }, { action: 'auth.mfa_lockout', outcome: 'failure', changes: { failures: fails?.n } });
        throw unauthorized('Too many incorrect codes. Sign in again to continue.');
      }
      await audit({ userId: user.id, name: user.name, ip: req.ip }, { action: 'auth.mfa_verify', outcome: 'failure' });
      throw unauthorized('The verification code is incorrect or expired');
    }
    await q(`UPDATE sessions SET mfa_verified = true WHERE id = $1`, [p.id]);
    await q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
    await audit({ userId: user.id, name: user.name, ip: req.ip }, { action: 'auth.login', changes: { mfa: true } });
    return { ok: true };
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await q(`UPDATE sessions SET revoked_at = now() WHERE token_hash = $1`, [sha256(token)]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    if (req.auth) await audit(req.auth, { action: 'auth.logout' });
    return { ok: true };
  });

  app.get('/auth/me', async (req) => {
    if (req.pendingSession) return { authenticated: false, mfaPending: true };
    if (!req.auth) return { authenticated: false, needsSetup: !(await one(`SELECT 1 FROM organizations LIMIT 1`)) };
    const a = req.auth;
    const user = await one<any>(`SELECT id, email, name, job_title, department, phone, avatar_url, timezone, preferences, mfa_enabled, last_login_at, password_changed_at FROM users WHERE id = $1`, [a.userId]);
    const orgs = await q(`SELECT o.id, o.name, o.slug, o.is_demo, r.name AS role_name FROM memberships m JOIN organizations o ON o.id = m.org_id JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = $1 AND m.status = 'active' ORDER BY o.name`, [a.userId]);
    const org = a.orgId ? await one<any>(`SELECT id, name, slug, is_demo, branding, timezone, locale, date_format, setup_completed FROM organizations WHERE id = $1`, [a.orgId]) : null;
    const sites = a.orgId ? await q(`SELECT id, parent_id, kind, code, name, timezone, status FROM sites WHERE org_id = $1 ${a.allowedSites ? 'AND id = ANY($2::uuid[])' : ''} ORDER BY kind, name`,
      a.allowedSites ? [a.orgId, a.allowedSites] : [a.orgId]) : [];
    const policy = await authPolicy(a.orgId);
    return {
      authenticated: true,
      user: { ...user, roleKey: a.roleKey, roleName: a.roleName },
      org, orgs, sites,
      permissions: [...a.permissions],
      allSites: !a.allowedSites,
      mfaSetupRequired: policy.mfaRequired && !user.mfa_enabled,
      version: config.version,
    };
  });

  app.post('/auth/switch-org', async (req) => {
    const a = req.auth;
    if (!a?.sessionId) throw unauthorized();
    const { orgId } = z.object({ orgId: z.string().uuid() }).parse(req.body);
    const m = await one(`SELECT 1 FROM memberships WHERE user_id = $1 AND org_id = $2 AND status = 'active'`, [a.userId, orgId]);
    if (!m) throw forbidden('You are not a member of that organisation');
    await q(`UPDATE sessions SET org_id = $2 WHERE id = $1`, [a.sessionId, orgId]);
    await audit({ ...a, orgId }, { action: 'auth.switch_org' });
    return { ok: true };
  });

  // ---- Password reset ----------------------------------------------------------------
  app.post('/auth/forgot', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const user = await one<any>(`SELECT id, email, name FROM users WHERE lower(email) = lower($1) AND status = 'active'`, [email]);
    if (user) {
      const orgId = await defaultOrgFor(user.id);
      const policy = await authPolicy(orgId);
      if (policy.selfServiceReset) {
        const token = randomToken();
        await q(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2, now() + ($3 || ' minutes')::interval)`, [user.id, sha256(token), String(policy.resetLinkMinutes)]);
        const org = orgId ? await one<any>(`SELECT branding FROM organizations WHERE id = $1`, [orgId]) : null;
        const mail = await emailFromTemplate(orgId, 'password_reset', {
          productName: org?.branding?.productName ?? 'OT Security Operations', minutes: policy.resetLinkMinutes, name: user.name,
          link: `${config.appOrigin}/auth/reset-password?token=${token}`,
        });
        await sendEmail(orgId, { to: user.email, subject: mail.subject, template: 'password_reset', text: mail.text });
      }
      await audit({ userId: user.id, name: user.name, orgId, ip: req.ip }, { action: 'auth.password_reset_request', outcome: policy.selfServiceReset ? 'success' : 'denied' });
    }
    return { ok: true }; // never reveal whether the account exists
  });

  app.get('/auth/reset/validate', async (req) => {
    const { token } = z.object({ token: z.string().min(10).max(200) }).parse(req.query);
    const r = await one<any>(`SELECT expires_at FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`, [sha256(token)]);
    return { valid: !!r, expiresAt: r?.expires_at ?? null };
  });

  app.post('/auth/reset', SENSITIVE_LIMIT, async (req) => {
    const body = z.object({ token: z.string().min(10).max(200), password: PASSWORD }).parse(req.body);
    const hash = await bcrypt.hash(body.password, 12);
    const r = await tx(async (db) => {
      // Consume the token atomically so it is single-use even under concurrent submissions.
      const [row] = await db.query<any>(`UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING *`, [sha256(body.token)]);
      if (!row) throw badRequest('This reset link is invalid or has expired');
      await db.query(`UPDATE users SET password_hash = $2, password_changed_at = now(), failed_logins = 0, status = CASE WHEN status = 'locked' THEN 'active' ELSE status END WHERE id = $1`,
        [row.user_id, hash]);
      // Any other outstanding reset links for the account stop working as well.
      await db.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [row.user_id]);
      await db.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [row.user_id]);
      return row;
    });
    await audit({ userId: r.user_id, ip: req.ip }, { action: 'auth.password_reset' });
    return { ok: true };
  });

  // ---- Invitations -------------------------------------------------------------------
  app.get('/auth/invitation/:token', async (req) => {
    const { token } = req.params as { token: string };
    const inv = await one<any>(`SELECT i.email, i.expires_at, i.accepted_at, o.name AS org_name, r.name AS role_name FROM invitations i
      JOIN organizations o ON o.id = i.org_id JOIN roles r ON r.id = i.role_id WHERE i.token_hash = $1`, [sha256(token)]);
    if (!inv || inv.accepted_at || new Date(inv.expires_at) < new Date()) throw notFound('This invitation is invalid or has expired');
    const existing = await one(`SELECT 1 FROM users WHERE lower(email) = lower($1) AND password_hash IS NOT NULL`, [inv.email]);
    return { email: inv.email, orgName: inv.org_name, roleName: inv.role_name, existingAccount: !!existing };
  });

  app.post('/auth/invitation/accept', SENSITIVE_LIMIT, async (req, reply) => {
    const body = z.object({ token: z.string(), name: z.string().min(2).max(120).optional(), password: PASSWORD.optional(), currentPassword: z.string().max(200).optional() }).parse(req.body);
    const inv = await one<any>(`SELECT * FROM invitations WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > now()`, [sha256(body.token)]);
    if (!inv) throw badRequest('This invitation is invalid or has expired');
    // Existing accounts must prove they own the account (password) and still complete MFA if enrolled.
    const existing = await one<any>(`SELECT id, password_hash, mfa_enabled, status FROM users WHERE lower(email) = lower($1)`, [inv.email]);
    if (existing?.password_hash) {
      if (existing.status !== 'active') throw forbidden('This account is not active. Contact your administrator.');
      if (!body.currentPassword || !(await bcrypt.compare(body.currentPassword, existing.password_hash))) throw badRequest('Enter the current password of your existing account to accept');
    }
    const userId = await tx(async (db) => {
      let user = (await db.query<any>(`SELECT * FROM users WHERE lower(email) = lower($1)`, [inv.email]))[0];
      if (!user || !user.password_hash) {
        if (!body.name || !body.password) throw badRequest('Name and password are required');
        const hash = await bcrypt.hash(body.password, 12);
        user = user
          ? (await db.query<any>(`UPDATE users SET name = $2, password_hash = $3, status = 'active', password_changed_at = now() WHERE id = $1 RETURNING *`, [user.id, body.name, hash]))[0]
          : (await db.query<any>(`INSERT INTO users (email, name, password_hash, status, password_changed_at) VALUES ($1,$2,$3,'active', now()) RETURNING *`, [inv.email, body.name, hash]))[0];
      }
      await db.query(`INSERT INTO memberships (org_id, user_id, role_id, site_ids, status) VALUES ($1,$2,$3,$4,'active')
        ON CONFLICT (org_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id, site_ids = EXCLUDED.site_ids, status = 'active'`,
        [inv.org_id, user.id, inv.role_id, inv.site_ids]);
      await db.query(`UPDATE invitations SET accepted_at = now() WHERE id = $1`, [inv.id]);
      return user.id as string;
    });
    const mfaPending = !!existing?.password_hash && !!existing.mfa_enabled;
    const { token } = await createSession(userId, inv.org_id, !mfaPending, req);
    setSessionCookie(reply, token);
    await audit({ userId, orgId: inv.org_id, ip: req.ip }, { action: 'auth.invitation_accept', targetType: 'invitation', targetId: inv.id, changes: { existingAccount: !!existing?.password_hash } });
    return { ok: true, mfaRequired: mfaPending };
  });

  // ---- Account security ----------------------------------------------------------------
  app.post('/auth/password', SENSITIVE_LIMIT, async (req) => {
    const a = requireAuth(req);
    const body = z.object({ current: z.string(), next: PASSWORD }).parse(req.body);
    const user = await one<any>(`SELECT password_hash FROM users WHERE id = $1`, [a.userId]);
    if (!user?.password_hash || !(await bcrypt.compare(body.current, user.password_hash))) throw badRequest('Current password is incorrect');
    await q(`UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1`, [a.userId, await bcrypt.hash(body.next, 12)]);
    await q(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id IS DISTINCT FROM $2 AND revoked_at IS NULL`, [a.userId, a.sessionId]);
    await q(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [a.userId]);
    await audit(a, { action: 'auth.password_change' });
    return { ok: true };
  });

  app.post('/auth/mfa/setup', async (req) => {
    const a = requireAuth(req);
    const secret = newTotpSecret();
    await putSecret(a.orgId, `mfa_pending:${a.userId}`, secret);
    const org = await one<any>(`SELECT branding FROM organizations WHERE id = $1`, [a.orgId]);
    return { secret, otpauthUrl: otpauthUrl(secret, a.email, org?.branding?.productName ?? 'OT Security Operations') };
  });

  app.post('/auth/mfa/enable', SENSITIVE_LIMIT, async (req) => {
    const a = requireAuth(req);
    const { code } = z.object({ code: z.string().length(6) }).parse(req.body);
    const secret = await getSecret(a.orgId, `mfa_pending:${a.userId}`);
    if (!secret || !verifyTotp(secret, code)) throw badRequest('The code does not match. Check your authenticator app time settings.');
    const id = await putSecret(a.orgId, `mfa:${a.userId}`, secret);
    await q(`DELETE FROM secrets WHERE org_id = $1 AND name = $2`, [a.orgId, `mfa_pending:${a.userId}`]);
    const codes = Array.from({ length: 8 }, () => randomToken(6).replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase().padEnd(8, 'X'));
    await q(`UPDATE users SET mfa_enabled = true, mfa_secret_id = $2, recovery_codes = $3 WHERE id = $1`,
      [a.userId, id, JSON.stringify(await Promise.all(codes.map((c) => bcrypt.hash(c, 10))))]);
    await audit(a, { action: 'auth.mfa_enable' });
    return { recoveryCodes: codes };
  });

  app.post('/auth/mfa/disable', SENSITIVE_LIMIT, async (req) => {
    const a = requireAuth(req);
    const { password } = z.object({ password: z.string() }).parse(req.body);
    const user = await one<any>(`SELECT password_hash FROM users WHERE id = $1`, [a.userId]);
    if (!(await bcrypt.compare(password, user.password_hash ?? ''))) throw badRequest('Password is incorrect');
    const policy = await authPolicy(a.orgId);
    if (policy.mfaRequired) throw forbidden('Your organisation requires MFA');
    await q(`UPDATE users SET mfa_enabled = false, mfa_secret_id = NULL, recovery_codes = '[]' WHERE id = $1`, [a.userId]);
    await audit(a, { action: 'auth.mfa_disable' });
    return { ok: true };
  });

  app.get('/auth/sessions', async (req) => {
    const a = requireAuth(req);
    return q(`SELECT id, ip, user_agent, created_at, last_seen_at, expires_at, (id = $2) AS current FROM sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_seen_at DESC`, [a.userId, a.sessionId]);
  });

  app.delete('/auth/sessions/:id', async (req) => {
    const a = requireAuth(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await q(`UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2`, [id, a.userId]);
    await audit(a, { action: 'auth.session_revoke', targetId: id });
    return { ok: true };
  });

  app.post('/auth/sessions/revoke-others', async (req) => {
    const a = requireAuth(req);
    await q(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`, [a.userId, a.sessionId]);
    await audit(a, { action: 'auth.session_revoke_all' });
    return { ok: true };
  });

  app.get('/auth/login-history', async (req) => {
    const a = requireAuth(req);
    return q(`SELECT outcome, ip, user_agent, at FROM login_history WHERE user_id = $1 ORDER BY at DESC LIMIT 50`, [a.userId]);
  });

  // ---- Profile & preferences ---------------------------------------------------------------
  app.patch('/me/profile', async (req) => {
    const a = requireAuth(req);
    const body = z.object({
      name: z.string().min(2).max(120).optional(), job_title: z.string().max(120).nullable().optional(),
      department: z.string().max(120).nullable().optional(), phone: z.string().max(40).nullable().optional(),
      timezone: z.string().max(60).nullable().optional(), avatar_url: z.string().max(400_000).nullable().optional(),
    }).parse(req.body);
    const keys = Object.keys(body);
    if (body.avatar_url && !/^data:image\/(png|jpeg|webp);base64,/.test(body.avatar_url)) throw badRequest('Avatar must be a PNG, JPEG or WebP image');
    if (keys.length) await q(`UPDATE users SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [a.userId, ...keys.map((k) => (body as any)[k])]);
    await audit(a, { action: 'profile.update', changes: { fields: keys } });
    return { ok: true };
  });

  app.patch('/me/preferences', async (req) => {
    const a = requireAuth(req);
    const prefs = z.record(z.string(), z.any()).parse(req.body);
    const allowed = ['theme', 'language', 'timezone', 'dateFormat', 'density', 'defaultDashboard', 'defaultSite', 'reducedMotion', 'favourites', 'recent',
      'notifications', 'sidebarCollapsed', 'tableColumns', 'dashboardLayout'];
    const clean = Object.fromEntries(Object.entries(prefs).filter(([k]) => allowed.includes(k)));
    if (JSON.stringify(clean).length > 100_000) throw badRequest('Preferences too large');
    await q(`UPDATE users SET preferences = preferences || $2::jsonb WHERE id = $1`, [a.userId, JSON.stringify(clean)]);
    return { ok: true };
  });

  // ---- First-time setup ------------------------------------------------------------------------
  app.get('/setup/status', async () => ({ needsSetup: !(await one(`SELECT 1 FROM organizations WHERE NOT is_demo LIMIT 1`)) && !(await one(`SELECT 1 FROM users LIMIT 1`)) }));

  app.post('/setup/initialize', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (await one(`SELECT 1 FROM users LIMIT 1`)) throw conflict('This platform has already been initialised. Sign in as an administrator.');
    const body = z.object({
      orgName: z.string().min(2).max(120), timezone: z.string().min(1), adminName: z.string().min(2), adminEmail: z.string().email(), password: PASSWORD,
    }).parse(req.body);
    const { orgId, userId } = await provisionOrganisation({ name: body.orgName, timezone: body.timezone, admin: { name: body.adminName, email: body.adminEmail, password: body.password } });
    const { token } = await createSession(userId, orgId, true, req);
    setSessionCookie(reply, token);
    return { ok: true, orgId };
  });
};

export default routes;
