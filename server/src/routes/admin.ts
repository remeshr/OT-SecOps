import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, type AuthCtx } from '../auth/context.js';
import { ACTIONS, ALL_PERMISSIONS, MODULES, SYSTEM_ROLES } from '../auth/permissions.js';
import { config } from '../config.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { getSecret, putSecret, randomToken, secretHint, sha256 } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { enqueue } from '../jobs/queue.js';
import { retentionPreview } from '../jobs/retention.js';
import { sendEmail, testSmtp } from '../services/email.js';
import { probe } from '../services/outbound.js';
import {
  AI_MODELS, AI_PRICING, EXTRA_DEFAULTS, NOTIFICATION_EVENTS, ONBOARDING_STEPS, SETTING_KEYS, defaultsFor, emailFromTemplate, getSetting, saveSetting, settingMeta,
} from '../services/settings.js';
import { DEFAULT_WORKFLOWS } from '../services/approvals.js';

/** Secrets an administrator may set per settings area. Values are write-only; only hints are returned. */
const SECRET_NAMES: Record<string, string> = { smtp_password: 'smtp', ai_api_key: 'ai', sso_client_secret: 'auth' };

const UUID = z.string().uuid();

async function secretsFor(orgId: string, key: string) {
  const out: Record<string, unknown> = {};
  for (const [name, area] of Object.entries(SECRET_NAMES)) if (area === key) out[name] = await secretHint(orgId, name);
  return out;
}

/** Active members holding admin:admin, optionally excluding one user. */
async function adminCount(orgId: string, excludeUserId?: string, db: Queryable = { query: q }) {
  const r = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM memberships m JOIN roles r ON r.id = m.role_id JOIN users u ON u.id = m.user_id
     WHERE m.org_id = $1 AND m.status = 'active' AND u.status = 'active' AND 'admin:admin' = ANY(r.permissions) AND ($2::uuid IS NULL OR m.user_id <> $2)`,
    [orgId, excludeUserId ?? null]);
  return r[0]?.n ?? 0;
}

async function memberOrThrow(auth: AuthCtx, userId: string) {
  const m = await one<any>(
    `SELECT m.*, u.name, u.email, u.status AS user_status, u.is_emergency, u.mfa_enabled, r.key AS role_key, r.name AS role_name, r.permissions
     FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id WHERE m.org_id = $1 AND m.user_id = $2`, [auth.orgId, userId]);
  if (!m) throw notFound('User not found in this organisation');
  return m;
}

async function validateSites(orgId: string, ids: string[] | null | undefined) {
  if (!ids?.length) return null;
  const rows = await q<{ id: string }>(`SELECT id FROM sites WHERE org_id = $1 AND id = ANY($2::uuid[])`, [orgId, ids]);
  if (rows.length !== new Set(ids).size) throw unprocessable('One or more sites were not found', { fields: { siteIds: 'Unknown site' } });
  return [...new Set(ids)];
}

async function roleInOrg(orgId: string, roleId: string) {
  const r = await one<any>(`SELECT * FROM roles WHERE id = $1 AND org_id = $2`, [roleId, orgId]);
  if (!r) throw unprocessable('Role not found', { fields: { roleId: 'Unknown role' } });
  return r;
}

const LOGO_MAX = 300 * 1024;
/** Accept PNG/JPEG/SVG logos as data URLs; SVG must not contain scripts, event handlers, external references or entities. */
export function sanitiseLogo(dataUrl: string) {
  const m = /^data:image\/(png|jpeg|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) throw badRequest('The logo must be a PNG, JPEG or SVG image');
  const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!buf.length) throw badRequest('The logo file is empty');
  if (buf.length > LOGO_MAX) throw badRequest(`The logo is ${Math.round(buf.length / 1024)} KB. The maximum is 300 KB.`);
  if (m[1] === 'png' && !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw badRequest('The file is not a valid PNG image');
  if (m[1] === 'jpeg' && !(buf[0] === 0xff && buf[1] === 0xd8)) throw badRequest('The file is not a valid JPEG image');
  if (m[1] === 'svg+xml') {
    const text = buf.toString('utf8');
    if (!/<svg[\s>]/i.test(text)) throw badRequest('The file is not a valid SVG image');
    const banned = /<script|<foreignObject|<iframe|<embed|<object|<!ENTITY|<!DOCTYPE|<\?xml-stylesheet|\son[a-z]+\s*=|javascript:|data:text\/html|@import|(?:xlink:)?href\s*=\s*["']\s*(?!#)|url\(\s*["']?\s*(?!#)/i;
    if (banned.test(text)) throw badRequest('The SVG contains scripts, event handlers or external references and was rejected. Export a plain SVG and try again.');
  }
  return `data:image/${m[1]};base64,${buf.toString('base64')}`;
}

function validTimezone(tz: string) {
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch { return false; }
}

const routes: FastifyPluginAsync = async (app) => {
  // ---------------------------------------------------------------- Overview & catalogue
  app.get('/admin/permissions', async (req) => {
    requirePerm(req, 'admin:read');
    return {
      modules: Object.entries(MODULES).map(([key, label]) => ({ key, label })),
      actions: Object.entries(ACTIONS).map(([key, label]) => ({ key, label })),
      all: ALL_PERMISSIONS,
      systemRoles: SYSTEM_ROLES.map((r) => ({ key: r.key, name: r.name })),
    };
  });

  app.get('/admin/overview', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const c = await one<any>(`SELECT
      (SELECT count(*) FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.status = 'active' AND u.status = 'active')::int AS users_active,
      (SELECT count(*) FROM memberships WHERE org_id = $1 AND status = 'suspended')::int AS users_suspended,
      (SELECT count(*) FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND u.status = 'locked')::int AS users_locked,
      (SELECT count(*) FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.status = 'active' AND u.mfa_enabled)::int AS users_mfa,
      (SELECT count(*) FROM memberships WHERE org_id = $1 AND status = 'active' AND (last_reviewed_at IS NULL OR last_reviewed_at < now() - interval '90 days'))::int AS reviews_due,
      (SELECT count(*) FROM invitations WHERE org_id = $1 AND accepted_at IS NULL AND expires_at > now())::int AS invitations_pending,
      (SELECT count(*) FROM roles WHERE org_id = $1 AND NOT is_system)::int AS custom_roles,
      (SELECT count(*) FROM sites WHERE org_id = $1 AND kind = 'site')::int AS sites,
      (SELECT count(*) FROM sites WHERE org_id = $1 AND kind = 'plant')::int AS plants,
      (SELECT count(*) FROM api_keys WHERE org_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()))::int AS api_keys_active,
      (SELECT count(*) FROM api_keys WHERE org_id = $1 AND revoked_at IS NULL AND expires_at BETWEEN now() AND now() + interval '30 days')::int AS api_keys_expiring,
      (SELECT count(*) FROM integrations WHERE org_id = $1 AND status = 'connected')::int AS integrations_connected,
      (SELECT count(*) FROM integrations WHERE org_id = $1 AND status IN ('error','degraded'))::int AS integrations_failing,
      (SELECT count(*) FROM collectors WHERE org_id = $1 AND status = 'online')::int AS collectors_online,
      (SELECT count(*) FROM collectors WHERE org_id = $1 AND status IN ('offline','degraded'))::int AS collectors_attention,
      (SELECT count(*) FROM jobs WHERE org_id = $1 AND status = 'failed' AND created_at > now() - interval '7 days')::int AS jobs_failed_7d,
      (SELECT count(*) FROM audit_events WHERE org_id = $1 AND at > now() - interval '24 hours')::int AS audit_24h,
      (SELECT count(*) FROM audit_events WHERE org_id = $1 AND outcome = 'denied' AND at > now() - interval '7 days')::int AS denied_7d,
      (SELECT count(*) FROM email_log WHERE org_id = $1 AND status = 'failed' AND created_at > now() - interval '7 days')::int AS email_failed_7d`, [a.orgId]);
    const [authS, smtp, ai, retention, onboarding] = await Promise.all(['auth', 'smtp', 'ai', 'retention', 'onboarding'].map((k) => getSetting<any>(a.orgId, k)));
    const updated = await q(`SELECT s.key, s.updated_at, u.name AS updated_by_name FROM org_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.org_id = $1`, [a.orgId]);
    const lic = await one<any>(`SELECT plan, seats, expires_at FROM licenses WHERE org_id = $1`, [a.orgId]);
    return {
      counts: c,
      auth: { mfaRequired: !!authS.mfaRequired, localAuth: authS.localAuth !== false, ssoEnabled: !!authS.sso?.enabled, sessionHours: authS.sessionHours },
      smtp: { enabled: !!smtp.enabled, host: smtp.host ?? null, passwordSet: (await secretHint(a.orgId, 'smtp_password')).configured },
      ai: { enabled: !!ai.enabled, model: ai.model, keyConfigured: (await secretHint(a.orgId, 'ai_api_key')).configured || !!config.anthropicApiKey, lastTest: ai.lastTest ?? null },
      retention: { legalHold: !!retention.legalHold },
      onboarding: { dismissed: !!onboarding.dismissed, completedAt: onboarding.completedAt ?? null },
      license: lic ?? null,
      updated: Object.fromEntries(updated.map((u: any) => [u.key, { at: u.updated_at, by: u.updated_by_name }])),
      isDemo: a.isDemo,
    };
  });

  // ---------------------------------------------------------------- Settings documents
  app.get('/admin/settings/:key', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const { key } = req.params as { key: string };
    if (!SETTING_KEYS.includes(key as any)) throw notFound(`Unknown setting: ${key}`);
    const meta = await settingMeta(a.orgId, key);
    return { key, value: await getSetting(a.orgId, key), defaults: defaultsFor(key), updatedAt: meta?.updated_at ?? null, updatedBy: meta?.updated_by_name ?? null, secrets: await secretsFor(a.orgId, key) };
  });

  app.put('/admin/settings/:key', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { key } = req.params as { key: string };
    if (!SETTING_KEYS.includes(key as any)) throw notFound(`Unknown setting: ${key}`);
    const body = req.body as any;
    if (!body || typeof body !== 'object') throw badRequest('A settings object is required');
    if (key === 'ai') {
      // Prompt versions are immutable and managed by /admin/ai/prompts; test results are written by the server only.
      delete body.promptTemplates;
      delete body.lastTest;
      if (body.promptVersion !== undefined) {
        const cur = await getSetting<any>(a.orgId, 'ai');
        const known = [defaultsFor('ai').promptVersion, ...(cur.promptTemplates ?? []).map((p: any) => p.version)];
        if (!known.includes(body.promptVersion)) throw unprocessable('Unknown prompt version', { fields: { promptVersion: 'Unknown version' } });
      }
    }
    if (key === 'auth') {
      const merged = { ...(await getSetting<any>(a.orgId, 'auth')), ...body };
      if (merged.localAuth === false) {
        const emergency = await one<{ n: number }>(`SELECT count(*)::int AS n FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.org_id = $1 AND m.status = 'active' AND u.status = 'active' AND u.is_emergency AND u.password_hash IS NOT NULL`, [a.orgId]);
        if (!merged.emergencyAccessEnabled || !emergency?.n) {
          throw unprocessable('Local sign-in cannot be disabled until emergency access is enabled and at least one active emergency access account exists. SSO sign-in is not available in this release, so emergency accounts are the only way in.', { fields: { localAuth: 'Requires an emergency access account' } });
        }
      }
      if (merged.sso?.defaultRoleKey && !(await one(`SELECT 1 FROM roles WHERE org_id = $1 AND key = $2`, [a.orgId, merged.sso.defaultRoleKey]))) {
        throw unprocessable('Unknown default role', { fields: { 'sso.defaultRoleKey': 'Unknown role' } });
      }
    }
    if (key === 'notifications') {
      const bad = [...(body.mandatory ?? []), ...Object.keys(body.routing ?? {}), ...Object.keys(body.channels ?? {})].filter((e: string) => !NOTIFICATION_EVENTS.includes(e as any));
      if (bad.length) throw unprocessable(`Unknown notification events: ${bad.join(', ')}`);
    }
    if (key === 'approval_workflows') {
      const roles = new Set((await q<{ key: string }>(`SELECT key FROM roles WHERE org_id = $1`, [a.orgId])).map((r) => r.key));
      for (const [subject, wf] of Object.entries<any>(body)) {
        if (!DEFAULT_WORKFLOWS[subject]) throw unprocessable(`Unknown workflow: ${subject}`);
        for (const s of wf?.stages ?? []) if (s.role && !roles.has(s.role)) throw unprocessable(`Unknown role "${s.role}" in ${subject}`);
        const keys = (wf?.stages ?? []).map((s: any) => s.key);
        if (new Set(keys).size !== keys.length) throw unprocessable(`Stage keys must be unique in ${subject}`);
      }
    }
    const value = await tx((db) => saveSetting(a, key, body, db));
    if (key === 'onboarding' && (value as any).completedAt) await q(`UPDATE organizations SET setup_completed = true, updated_at = now() WHERE id = $1`, [a.orgId]);
    return { key, value, secrets: await secretsFor(a.orgId, key) };
  });

  app.put('/admin/secrets/:name', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { name } = req.params as { name: string };
    if (!SECRET_NAMES[name]) throw notFound('Unknown secret');
    const { value } = z.object({ value: z.string().min(1).max(4000) }).parse(req.body);
    await putSecret(a.orgId, name, value.trim());
    await audit(a, { action: 'secret.replace', targetType: 'secret', targetLabel: name });
    return secretHint(a.orgId, name);
  });

  app.delete('/admin/secrets/:name', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { name } = req.params as { name: string };
    if (!SECRET_NAMES[name]) throw notFound('Unknown secret');
    await q(`DELETE FROM secrets WHERE org_id = $1 AND name = $2`, [a.orgId, name]);
    await audit(a, { action: 'secret.remove', targetType: 'secret', targetLabel: name });
    return { configured: false };
  });

  // ---------------------------------------------------------------- Organisation
  app.get('/admin/organisation', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const org = await one<any>(`SELECT id, name, slug, is_demo, branding, timezone, locale, date_format, contacts, setup_completed, created_at, updated_at FROM organizations WHERE id = $1`, [a.orgId]);
    return { ...org, defaultPreferences: await getSetting(a.orgId, 'default_preferences') };
  });

  app.patch('/admin/organisation', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const b = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      timezone: z.string().refine(validTimezone, 'Unknown timezone').optional(),
      locale: z.enum(['en-GB', 'en-US', 'en-AU', 'en-ZA', 'en-IE', 'en-CA']).optional(),
      date_format: z.enum(['dd MMM yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd']).optional(),
      contacts: z.array(z.object({
        role: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(120),
        email: z.union([z.string().trim().email(), z.literal('')]).optional(), phone: z.string().trim().max(40).optional(),
      })).max(20).optional(),
      branding: z.object({
        productName: z.string().trim().min(2).max(60).optional(),
        primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      }).optional(),
    }).parse(req.body);
    const before = await one<any>(`SELECT name, timezone, locale, date_format, contacts, branding FROM organizations WHERE id = $1`, [a.orgId]);
    const branding = b.branding ? { ...(before.branding ?? {}), ...b.branding } : before.branding;
    await q(`UPDATE organizations SET name = coalesce($2, name), timezone = coalesce($3, timezone), locale = coalesce($4, locale), date_format = coalesce($5, date_format),
      contacts = coalesce($6, contacts), branding = $7, updated_at = now() WHERE id = $1`,
      [a.orgId, b.name ?? null, b.timezone ?? null, b.locale ?? null, b.date_format ?? null, b.contacts ? JSON.stringify(b.contacts) : null, JSON.stringify(branding)]);
    await audit(a, { action: 'organization.update', targetType: 'organization', targetId: a.orgId, targetLabel: b.name ?? before.name, changes: b });
    return one(`SELECT id, name, slug, is_demo, branding, timezone, locale, date_format, contacts, setup_completed FROM organizations WHERE id = $1`, [a.orgId]);
  });

  app.put('/admin/organisation/logo', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { dataUrl } = z.object({ dataUrl: z.string().max(450_000) }).parse(req.body);
    const clean = sanitiseLogo(dataUrl);
    await q(`UPDATE organizations SET branding = branding || jsonb_build_object('logoUrl', $2::text), updated_at = now() WHERE id = $1`, [a.orgId, clean]);
    await audit(a, { action: 'organization.logo_update', targetType: 'organization', targetId: a.orgId, changes: { bytes: Math.round(clean.length * 0.75) } });
    return { ok: true };
  });

  app.delete('/admin/organisation/logo', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    await q(`UPDATE organizations SET branding = branding - 'logoUrl', updated_at = now() WHERE id = $1`, [a.orgId]);
    await audit(a, { action: 'organization.logo_remove', targetType: 'organization', targetId: a.orgId });
    return { ok: true };
  });

  // ---------------------------------------------------------------- Users
  app.get('/admin/users/:id', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const { id } = req.params as { id: string };
    if (!UUID.safeParse(id).success) throw notFound();
    const m = await memberOrThrow(a, id);
    const user = await one<any>(`SELECT id, email, name, job_title, department, phone, avatar_url, timezone, status, mfa_enabled, is_emergency, failed_logins,
      last_login_at, password_changed_at, created_at, updated_at, (password_hash IS NOT NULL) AS has_password FROM users WHERE id = $1`, [id]);
    const sites = m.site_ids?.length ? await q(`SELECT id, name, kind, code FROM sites WHERE org_id = $1 AND id = ANY($2::uuid[]) ORDER BY name`, [a.orgId, m.site_ids]) : [];
    const sessions = await q(`SELECT id, ip, user_agent, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = $1 AND (org_id = $2 OR org_id IS NULL)
      AND revoked_at IS NULL AND expires_at > now() ORDER BY last_seen_at DESC`, [id, a.orgId]);
    const logins = await q(`SELECT outcome, ip, user_agent, at FROM login_history WHERE user_id = $1 ORDER BY at DESC LIMIT 25`, [id]);
    const activity = await q(`SELECT id, action, target_type, target_label, outcome, source, at FROM audit_events WHERE org_id = $1 AND (actor_id = $2 OR target_id = $2) ORDER BY at DESC LIMIT 30`, [a.orgId, id]);
    const apiKeys = await q(`SELECT id, name, prefix, expires_at, revoked_at, last_used_at FROM api_keys WHERE org_id = $1 AND created_by = $2 ORDER BY created_at DESC`, [a.orgId, id]);
    return {
      user, sites, sessions, logins, activity, apiKeys,
      membership: { status: m.status, role_id: m.role_id, role_key: m.role_key, role_name: m.role_name, permissions: m.permissions, site_ids: m.site_ids, last_reviewed_at: m.last_reviewed_at, created_at: m.created_at },
      isSelf: id === a.userId,
      isLastAdmin: m.permissions.includes('admin:admin') && (await adminCount(a.orgId, id)) === 0,
    };
  });

  app.post('/admin/users/invite', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const b = z.object({ email: z.string().trim().toLowerCase().email(), roleId: UUID, siteIds: z.array(UUID).max(200).nullable().optional(), message: z.string().max(500).optional() }).parse(req.body);
    const role = await roleInOrg(a.orgId, b.roleId);
    // Same rule as role assignment: an inviter cannot hand out permissions they do not hold themselves.
    if (!role.permissions.every((p: string) => a.permissions.has(p))) throw forbidden('You cannot invite someone with a role that has permissions you do not hold');
    const siteIds = await validateSites(a.orgId, b.siteIds);
    const existing = await one<any>(`SELECT m.status FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND lower(u.email) = $2`, [a.orgId, b.email]);
    if (existing?.status === 'active') throw conflict('This person is already an active member of the organisation');
    const lic = await one<any>(`SELECT seats FROM licenses WHERE org_id = $1`, [a.orgId]);
    const used = await one<{ n: number }>(`SELECT count(*)::int AS n FROM memberships WHERE org_id = $1 AND status = 'active'`, [a.orgId]);
    if (lic && used && used.n >= lic.seats) throw conflict(`All ${lic.seats} licensed seats are in use. Suspend an unused account or extend the subscription.`);
    const token = randomToken();
    await q(`UPDATE invitations SET expires_at = now() WHERE org_id = $1 AND lower(email) = $2 AND accepted_at IS NULL AND expires_at > now()`, [a.orgId, b.email]);
    const inv = await one<any>(`INSERT INTO invitations (org_id, email, role_id, site_ids, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '7 days') RETURNING id, email, expires_at`,
      [a.orgId, b.email, role.id, siteIds, sha256(token), a.userId]);
    const link = `${config.appOrigin}/auth/accept-invite?token=${token}`;
    const org = await one<any>(`SELECT name, branding FROM organizations WHERE id = $1`, [a.orgId]);
    const mail = await emailFromTemplate(a.orgId, 'invitation', { orgName: org.name, productName: org.branding?.productName ?? 'OT Security Operations', inviterName: a.name, roleName: role.name, link });
    const delivery = await sendEmail(a.orgId, { to: b.email, subject: mail.subject, text: b.message ? `${b.message}\n\n${mail.text}` : mail.text, template: 'invitation' });
    await audit(a, { action: 'user.invite', targetType: 'invitation', targetId: inv.id, targetLabel: b.email, changes: { role: role.key, siteIds, delivery: delivery.status } });
    // The link is only returned when the email was not actually delivered, so the administrator can share it securely.
    return { invitation: inv, delivery: delivery.status, error: delivery.error ?? null, link: delivery.status === 'sent' ? null : link };
  });

  app.get('/admin/invitations', async (req) => {
    const a = requirePerm(req, 'admin:read');
    return q(`SELECT i.id, i.email, i.site_ids, i.expires_at, i.accepted_at, i.created_at, r.name AS role_name, u.name AS invited_by_name,
      CASE WHEN i.accepted_at IS NOT NULL THEN 'accepted' WHEN i.expires_at < now() THEN 'expired' ELSE 'pending' END AS status
      FROM invitations i JOIN roles r ON r.id = i.role_id LEFT JOIN users u ON u.id = i.invited_by WHERE i.org_id = $1 ORDER BY i.created_at DESC LIMIT 200`, [a.orgId]);
  });

  app.post('/admin/invitations/:id/resend', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const inv = await one<any>(`SELECT i.*, r.name AS role_name FROM invitations i JOIN roles r ON r.id = i.role_id WHERE i.id = $1 AND i.org_id = $2 AND i.accepted_at IS NULL`, [id, a.orgId]);
    if (!inv) throw notFound('Invitation not found or already accepted');
    const token = randomToken();
    await q(`UPDATE invitations SET token_hash = $2, expires_at = now() + interval '7 days' WHERE id = $1`, [id, sha256(token)]);
    const link = `${config.appOrigin}/auth/accept-invite?token=${token}`;
    const org = await one<any>(`SELECT name, branding FROM organizations WHERE id = $1`, [a.orgId]);
    const mail = await emailFromTemplate(a.orgId, 'invitation', { orgName: org.name, productName: org.branding?.productName ?? 'OT Security Operations', inviterName: a.name, roleName: inv.role_name, link });
    const delivery = await sendEmail(a.orgId, { to: inv.email, subject: mail.subject, text: mail.text, template: 'invitation' });
    await audit(a, { action: 'user.invite_resend', targetType: 'invitation', targetId: id, targetLabel: inv.email, changes: { delivery: delivery.status } });
    return { delivery: delivery.status, error: delivery.error ?? null, link: delivery.status === 'sent' ? null : link };
  });

  app.delete('/admin/invitations/:id', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const inv = await one<any>(`UPDATE invitations SET expires_at = now() WHERE id = $1 AND org_id = $2 AND accepted_at IS NULL RETURNING email`, [id, a.orgId]);
    if (!inv) throw notFound('Invitation not found or already accepted');
    await audit(a, { action: 'user.invite_revoke', targetType: 'invitation', targetId: id, targetLabel: inv.email });
    return { ok: true };
  });

  app.post('/admin/users/:id/status', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const { status, reason } = z.object({ status: z.enum(['active', 'suspended']), reason: z.string().max(500).optional() }).parse(req.body);
    const m = await memberOrThrow(a, id);
    if (status === 'suspended') {
      if (id === a.userId) throw forbidden('You cannot suspend your own account');
      if (m.permissions.includes('admin:admin') && (await adminCount(a.orgId, id)) === 0) throw forbidden('This is the last active administrator. Assign another administrator first.');
    }
    await tx(async (db) => {
      await db.query(`UPDATE memberships SET status = $3 WHERE org_id = $1 AND user_id = $2`, [a.orgId, id, status]);
      if (status === 'suspended') await db.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND org_id = $2 AND revoked_at IS NULL`, [id, a.orgId]);
      if (status === 'active' && m.user_status === 'locked') await db.query(`UPDATE users SET status = 'active', failed_logins = 0 WHERE id = $1`, [id]);
      await audit(a, { action: status === 'suspended' ? 'user.suspend' : 'user.activate', targetType: 'user', targetId: id, targetLabel: m.name, changes: { reason } }, db);
    });
    return { ok: true };
  });

  app.post('/admin/users/:id/unlock', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const m = await memberOrThrow(a, id);
    if (m.user_status !== 'locked') throw badRequest('This account is not locked');
    await q(`UPDATE users SET status = 'active', failed_logins = 0 WHERE id = $1`, [id]);
    await audit(a, { action: 'user.unlock', targetType: 'user', targetId: id, targetLabel: m.name });
    return { ok: true };
  });

  app.patch('/admin/users/:id/access', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const b = z.object({ roleId: UUID.optional(), siteIds: z.array(UUID).max(200).nullable().optional() }).parse(req.body);
    const m = await memberOrThrow(a, id);
    const role = b.roleId ? await roleInOrg(a.orgId, b.roleId) : null;
    if (role && m.permissions.includes('admin:admin') && !role.permissions.includes('admin:admin') && (await adminCount(a.orgId, id)) === 0) {
      throw forbidden('This is the last active administrator. Assign another administrator before changing this role.');
    }
    const siteIds = b.siteIds === undefined ? m.site_ids : await validateSites(a.orgId, b.siteIds);
    if (role && !role.permissions.every((p: string) => a.permissions.has(p))) throw forbidden('You cannot assign a role with permissions you do not hold');
    await q(`UPDATE memberships SET role_id = $3, site_ids = $4 WHERE org_id = $1 AND user_id = $2`, [a.orgId, id, role?.id ?? m.role_id, siteIds]);
    await audit(a, { action: 'user.access_change', targetType: 'user', targetId: id, targetLabel: m.name,
      changes: { role: { from: m.role_key, to: role?.key ?? m.role_key }, siteIds: { from: m.site_ids, to: siteIds } } });
    return { ok: true };
  });

  app.post('/admin/users/review', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { ids, note } = z.object({ ids: z.array(UUID).min(1).max(500), note: z.string().max(500).optional() }).parse(req.body);
    const rows = await q<{ user_id: string }>(`UPDATE memberships SET last_reviewed_at = now() WHERE org_id = $1 AND user_id = ANY($2::uuid[]) RETURNING user_id`, [a.orgId, ids]);
    for (const r of rows) await audit(a, { action: 'user.access_review', targetType: 'user', targetId: r.user_id, changes: { note } });
    return { reviewed: rows.length };
  });

  app.post('/admin/users/:id/revoke-sessions', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const m = await memberOrThrow(a, id);
    const rows = await q(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND (org_id = $2 OR org_id IS NULL) AND revoked_at IS NULL AND id IS DISTINCT FROM $3 RETURNING id`, [id, a.orgId, a.sessionId]);
    await audit(a, { action: 'user.sessions_revoke', targetType: 'user', targetId: id, targetLabel: m.name, changes: { count: rows.length } });
    return { revoked: rows.length };
  });

  app.post('/admin/users/:id/emergency', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const m = await memberOrThrow(a, id);
    if (!enabled) {
      const s = await getSetting<any>(a.orgId, 'auth');
      if (s.localAuth === false) {
        const others = await one<{ n: number }>(`SELECT count(*)::int AS n FROM memberships mm JOIN users u ON u.id = mm.user_id WHERE mm.org_id = $1 AND mm.status = 'active' AND u.is_emergency AND u.id <> $2`, [a.orgId, id]);
        if (!others?.n) throw forbidden('Local sign-in is disabled; at least one emergency access account must remain.');
      }
    }
    if (enabled && !m.mfa_enabled) throw unprocessable('Emergency access accounts must have MFA enabled. Ask the user to enrol in Account Security first.');
    await q(`UPDATE users SET is_emergency = $2, updated_at = now() WHERE id = $1`, [id, enabled]);
    await audit(a, { action: enabled ? 'user.emergency_grant' : 'user.emergency_revoke', targetType: 'user', targetId: id, targetLabel: m.name });
    return { ok: true };
  });

  app.post('/admin/users/:id/reset-mfa', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const { reason } = z.object({ reason: z.string().trim().max(500).optional() }).parse(req.body ?? {});
    if (id === a.userId) throw badRequest('Manage your own MFA from Account Security');
    const m = await memberOrThrow(a, id);
    const policy = await getSetting<any>(a.orgId, 'auth');
    if (policy.recovery?.adminMfaResetRequiresReason !== false && !reason) throw unprocessable('A reason is required to reset MFA', { fields: { reason: 'Required' } });
    await tx(async (db) => {
      await db.query(`UPDATE users SET mfa_enabled = false, mfa_secret_id = NULL, recovery_codes = '[]' WHERE id = $1`, [id]);
      await db.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
      await audit(a, { action: 'user.mfa_reset', targetType: 'user', targetId: id, targetLabel: m.name, changes: { reason } }, db);
      await notify(a.orgId, [id], { kind: 'security_account', title: 'Your multi-factor authentication was reset', body: `An administrator reset MFA on your account${reason ? `: ${reason}` : ''}. Enrol again at next sign-in.`, link: '/account/security?enrol=1', severity: 'high', mandatory: true }, db);
    });
    return { ok: true };
  });

  // ---------------------------------------------------------------- Roles
  app.get('/admin/roles', async (req) => {
    const a = requirePerm(req, 'admin:read');
    return q(`SELECT r.id, r.key, r.name, r.description, r.permissions, r.is_system, r.created_at, r.updated_at,
      (SELECT count(*) FROM memberships m WHERE m.role_id = r.id AND m.status = 'active')::int AS member_count
      FROM roles r WHERE r.org_id = $1 ORDER BY r.is_system DESC, r.name`, [a.orgId]);
  });

  const roleBody = z.object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500).optional(),
    permissions: z.array(z.string()).max(ALL_PERMISSIONS.length),
  });
  const checkPerms = (a: AuthCtx, perms: string[]) => {
    const unknown = perms.filter((p) => !ALL_PERMISSIONS.includes(p));
    if (unknown.length) throw unprocessable(`Unknown permissions: ${unknown.join(', ')}`);
    const missing = perms.filter((p) => !a.permissions.has(p));
    if (missing.length) throw forbidden(`You cannot grant permissions you do not hold: ${missing.join(', ')}`);
    return [...new Set(perms)].sort();
  };
  const roleKey = (name: string) => `custom_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)}_${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '')}`;

  app.post('/admin/roles', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const b = roleBody.parse(req.body);
    const perms = checkPerms(a, b.permissions);
    if (await one(`SELECT 1 FROM roles WHERE org_id = $1 AND lower(name) = lower($2)`, [a.orgId, b.name])) throw conflict('A role with this name already exists');
    const row = await one<any>(`INSERT INTO roles (org_id, key, name, description, permissions, is_system) VALUES ($1,$2,$3,$4,$5,false) RETURNING *`,
      [a.orgId, roleKey(b.name), b.name, b.description ?? null, perms]);
    await audit(a, { action: 'role.create', targetType: 'role', targetId: row.id, targetLabel: b.name, changes: { permissions: perms } });
    return row;
  });

  app.post('/admin/roles/:id/duplicate', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const src = await one<any>(`SELECT * FROM roles WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!src) throw notFound('Role not found');
    const { name } = z.object({ name: z.string().trim().min(2).max(80).optional() }).parse(req.body ?? {});
    let n = name ?? `${src.name} (copy)`;
    for (let i = 2; await one(`SELECT 1 FROM roles WHERE org_id = $1 AND lower(name) = lower($2)`, [a.orgId, n]); i++) n = `${src.name} (copy ${i})`;
    const perms = checkPerms(a, src.permissions);
    const row = await one<any>(`INSERT INTO roles (org_id, key, name, description, permissions, is_system) VALUES ($1,$2,$3,$4,$5,false) RETURNING *`,
      [a.orgId, roleKey(n), n, src.description, perms]);
    await audit(a, { action: 'role.duplicate', targetType: 'role', targetId: row.id, targetLabel: n, changes: { from: src.key } });
    return row;
  });

  app.patch('/admin/roles/:id', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const b = roleBody.partial().parse(req.body);
    const r = await one<any>(`SELECT * FROM roles WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!r) throw notFound('Role not found');
    if (r.is_system) throw forbidden('System roles are read-only. Duplicate the role to customise it.');
    const perms = b.permissions ? checkPerms(a, b.permissions) : r.permissions;
    if (r.permissions.includes('admin:admin') && !perms.includes('admin:admin')) {
      const others = await one<{ n: number }>(`SELECT count(*)::int AS n FROM memberships m JOIN roles rr ON rr.id = m.role_id JOIN users u ON u.id = m.user_id
        WHERE m.org_id = $1 AND m.status = 'active' AND u.status = 'active' AND 'admin:admin' = ANY(rr.permissions) AND rr.id <> $2`, [a.orgId, id]);
      if (!others?.n) throw forbidden('Removing Administer from this role would leave the organisation without an administrator.');
    }
    if (b.name && b.name !== r.name && (await one(`SELECT 1 FROM roles WHERE org_id = $1 AND lower(name) = lower($2) AND id <> $3`, [a.orgId, b.name, id]))) throw conflict('A role with this name already exists');
    const row = await one<any>(`UPDATE roles SET name = $3, description = $4, permissions = $5, updated_at = now() WHERE id = $1 AND org_id = $2 RETURNING *`,
      [id, a.orgId, b.name ?? r.name, b.description ?? r.description, perms]);
    const added = perms.filter((p: string) => !r.permissions.includes(p));
    const removed = r.permissions.filter((p: string) => !perms.includes(p));
    await audit(a, { action: 'role.update', targetType: 'role', targetId: id, targetLabel: row.name, changes: { added, removed, name: b.name } });
    return row;
  });

  app.delete('/admin/roles/:id', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const r = await one<any>(`SELECT * FROM roles WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!r) throw notFound('Role not found');
    if (r.is_system) throw forbidden('System roles cannot be deleted');
    const used = await one<{ n: number }>(`SELECT (SELECT count(*) FROM memberships WHERE role_id = $1) + (SELECT count(*) FROM invitations WHERE role_id = $1 AND accepted_at IS NULL AND expires_at > now()) AS n`, [id]);
    if (Number(used?.n)) throw conflict('Reassign the members and pending invitations that use this role before deleting it');
    await q(`DELETE FROM invitations WHERE role_id = $1`, [id]);
    await q(`DELETE FROM roles WHERE id = $1`, [id]);
    await audit(a, { action: 'role.delete', targetType: 'role', targetId: id, targetLabel: r.name });
    return { ok: true };
  });

  // ---------------------------------------------------------------- Authentication & SSO
  app.get('/admin/auth/emergency', async (req) => {
    const a = requirePerm(req, 'admin:read');
    return q(`SELECT u.id, u.name, u.email, u.mfa_enabled, u.last_login_at, u.status AS user_status, m.status, r.name AS role_name
      FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id WHERE m.org_id = $1 AND u.is_emergency ORDER BY u.name`, [a.orgId]);
  });

  app.post('/admin/auth/sso/test', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const s = await getSetting<any>(a.orgId, 'auth');
    const issuer = String(s.sso?.issuer ?? '').trim().replace(/\/+$/, '');
    let result: { ok: boolean; message: string; details?: Record<string, unknown> };
    if (!issuer) result = { ok: false, message: 'Save an issuer URL first.' };
    else if (!issuer.startsWith('https://')) result = { ok: false, message: 'The issuer must be an HTTPS URL.' };
    else {
      const r = await probe(`${issuer}/.well-known/openid-configuration`, { readBody: true, headers: { Accept: 'application/json' } });
      if (!r.ok) result = { ok: false, message: `Discovery document could not be retrieved: ${r.message}` };
      else {
        let doc: any = null;
        try { doc = JSON.parse(r.body ?? ''); } catch { /* not JSON */ }
        const missing = ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri'].filter((k) => !doc?.[k]);
        if (!doc) result = { ok: false, message: 'The discovery endpoint did not return JSON.' };
        else if (missing.length) result = { ok: false, message: `The discovery document is missing: ${missing.join(', ')}` };
        else if (String(doc.issuer).replace(/\/+$/, '') !== issuer) result = { ok: false, message: `Issuer mismatch: the document declares ${doc.issuer}` };
        else result = { ok: true, message: `Discovery document valid (${r.ms} ms).`, details: { authorization_endpoint: doc.authorization_endpoint, token_endpoint: doc.token_endpoint, scopes_supported: doc.scopes_supported?.slice?.(0, 12) } };
      }
    }
    const lastTest = { ok: result.ok, at: new Date().toISOString(), message: result.message.slice(0, 500) };
    await q(`UPDATE org_settings SET value = jsonb_set(value, '{sso,lastTest}', $2::jsonb, true) WHERE org_id = $1 AND key = 'auth' AND value ? 'sso'`, [a.orgId, JSON.stringify(lastTest)]);
    await audit(a, { action: 'auth.sso_test', targetType: 'org_setting', targetLabel: 'auth', outcome: result.ok ? 'success' : 'failure', changes: { message: result.message } });
    return { ...result, at: lastTest.at, clientSecret: await secretHint(a.orgId, 'sso_client_secret') };
  });

  // ---------------------------------------------------------------- AI configuration
  app.post('/admin/ai/test', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const s = await getSetting<any>(a.orgId, 'ai');
    const stored = await getSecret(a.orgId, 'ai_api_key');
    // The platform-wide key is only ever sent to the official provider endpoint, never to an organisation-configured URL.
    const endpointIsDefault = String(s.endpoint || 'https://api.anthropic.com').replace(/\/+$/, '') === 'https://api.anthropic.com';
    const envKey = endpointIsDefault ? config.anthropicApiKey : '';
    const key = stored ?? envKey;
    const source = stored ? 'organisation key' : envKey ? 'server environment key' : null;
    let result: { ok: boolean; message: string; status?: number; ms?: number; model?: string };
    if (!key) result = { ok: false, message: 'No API key is configured. Add the provider API key, then test again.' };
    else if (!AI_MODELS.includes(s.model)) result = { ok: false, message: `Model ${s.model} is not supported.` };
    else {
      const endpoint = String(s.endpoint || 'https://api.anthropic.com').replace(/\/+$/, '');
      const r = await probe(`${endpoint}/v1/messages`, {
        method: 'POST', readBody: true, timeoutMs: 5000,
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: s.model, max_tokens: 16, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Reply with the single word OK.' }] }),
      });
      let body: any = null;
      try { body = JSON.parse(r.body ?? ''); } catch { /* ignore */ }
      if (r.ok) result = { ok: true, status: r.status, ms: r.ms, model: body?.model ?? s.model, message: `Connected using the ${source}. The provider answered with model ${body?.model ?? s.model} in ${r.ms} ms.` };
      else if (r.reachable) result = { ok: false, status: r.status, ms: r.ms, message: `The provider rejected the request (HTTP ${r.status}): ${String(body?.error?.message ?? 'no detail').slice(0, 300)}` };
      else result = { ok: false, ms: r.ms, message: r.message };
    }
    const lastTest = { ok: result.ok, at: new Date().toISOString(), message: result.message, model: s.model };
    await q(`UPDATE org_settings SET value = value || jsonb_build_object('lastTest', $2::jsonb) WHERE org_id = $1 AND key = 'ai'`, [a.orgId, JSON.stringify(lastTest)]);
    await audit(a, { action: 'ai.connection_test', targetType: 'org_setting', targetLabel: 'ai', outcome: result.ok ? 'success' : 'failure', changes: { model: s.model, status: result.status } });
    return { ...result, at: lastTest.at };
  });

  app.get('/admin/ai/usage', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const s = await getSetting<any>(a.orgId, 'ai');
    const priced = (m: string) => AI_PRICING[m] ?? { input: 0, output: 0 };
    const estimate = (r: any) => Number(r.cost_usd) > 0 ? Number(r.cost_usd) : (Number(r.tokens_in) * priced(r.model).input + Number(r.tokens_out) * priced(r.model).output) / 1_000_000;
    const byModel = await q<any>(`SELECT model, count(*)::int AS requests, sum(tokens_in)::bigint AS tokens_in, sum(tokens_out)::bigint AS tokens_out, sum(cost_usd)::float AS cost_usd, sum(tool_calls)::int AS tool_calls
      FROM ai_usage WHERE org_id = $1 AND at >= date_trunc('month', now()) GROUP BY model ORDER BY requests DESC`, [a.orgId]);
    const daily = await q<any>(`SELECT to_char(date_trunc('day', at), 'YYYY-MM-DD') AS day, model, count(*)::int AS requests, sum(tokens_in)::bigint AS tokens_in, sum(tokens_out)::bigint AS tokens_out, sum(cost_usd)::float AS cost_usd
      FROM ai_usage WHERE org_id = $1 AND at >= now() - interval '30 days' GROUP BY 1, 2 ORDER BY 1`, [a.orgId]);
    const byUser = await q<any>(`SELECT u.name, au.model, count(*)::int AS requests, sum(au.tokens_in)::bigint AS tokens_in, sum(au.tokens_out)::bigint AS tokens_out, sum(au.cost_usd)::float AS cost_usd
      FROM ai_usage au LEFT JOIN users u ON u.id = au.user_id WHERE au.org_id = $1 AND au.at >= date_trunc('month', now()) GROUP BY u.name, au.model ORDER BY requests DESC LIMIT 50`, [a.orgId]);
    const days: Record<string, { day: string; requests: number; cost: number }> = {};
    for (const d of daily) { const x = (days[d.day] ??= { day: d.day, requests: 0, cost: 0 }); x.requests += d.requests; x.cost += estimate(d); }
    const users: Record<string, { name: string; requests: number; tokens: number; cost: number }> = {};
    for (const u of byUser) { const k = u.name ?? 'Deleted user'; const x = (users[k] ??= { name: k, requests: 0, tokens: 0, cost: 0 }); x.requests += u.requests; x.tokens += Number(u.tokens_in) + Number(u.tokens_out); x.cost += estimate(u); }
    const models = byModel.map((m) => ({ ...m, tokens_in: Number(m.tokens_in), tokens_out: Number(m.tokens_out), cost: estimate(m), estimated: !(Number(m.cost_usd) > 0) }));
    const monthCost = models.reduce((t, m) => t + m.cost, 0);
    return {
      month: { requests: models.reduce((t, m) => t + m.requests, 0), tokensIn: models.reduce((t, m) => t + m.tokens_in, 0), tokensOut: models.reduce((t, m) => t + m.tokens_out, 0), cost: monthCost, budget: s.monthlyBudgetUsd, budgetUsedPct: s.monthlyBudgetUsd ? (monthCost / s.monthlyBudgetUsd) * 100 : null },
      models, daily: Object.values(days), users: Object.values(users).sort((x, y) => y.requests - x.requests).slice(0, 15), pricing: AI_PRICING,
    };
  });

  app.post('/admin/ai/prompts', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const b = z.object({ label: z.string().trim().min(2).max(120), system: z.string().trim().min(20).max(20_000), activate: z.boolean().default(false) }).parse(req.body);
    const s = await getSetting<any>(a.orgId, 'ai');
    const list: any[] = Array.isArray(s.promptTemplates) ? s.promptTemplates : [];
    const nums = [...list.map((p) => Number(String(p.version).replace(/^v/, ''))), Number(String(s.promptVersion ?? 'v0').replace(/^v/, ''))].filter((n) => Number.isFinite(n));
    const version = `v${Math.max(0, ...nums) + 1}`;
    const next = [...list, { version, label: b.label, system: b.system, createdAt: new Date().toISOString(), createdBy: a.name }];
    const value = await tx((db) => saveSetting(a, 'ai', { promptTemplates: next, ...(b.activate ? { promptVersion: version } : {}) }, db));
    return { version, value };
  });

  app.post('/admin/ai/prompts/:version/activate', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { version } = req.params as { version: string };
    const s = await getSetting<any>(a.orgId, 'ai');
    const exists = (s.promptTemplates ?? []).some((p: any) => p.version === version) || version === defaultsFor('ai').promptVersion;
    if (!exists) throw notFound('Prompt version not found');
    return tx((db) => saveSetting(a, 'ai', { promptVersion: version }, db));
  });

  // ---------------------------------------------------------------- SMTP & email
  app.post('/admin/smtp/test', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const s = await getSetting<any>(a.orgId, 'smtp');
    if (a.isDemo) return { ok: false, simulated: true, message: 'Demonstration organisation: no connection was attempted. Real SMTP servers are only contacted for live organisations.' };
    if (!s.host) throw badRequest('Save the SMTP host first');
    const started = Date.now();
    let result: { ok: boolean; message: string };
    try {
      await testSmtp(a.orgId, s);
      result = { ok: true, message: `Connected to ${s.host}:${s.port} and authenticated in ${Date.now() - started} ms.` };
    } catch (e: any) {
      result = { ok: false, message: `Connection failed: ${String(e?.message ?? e).slice(0, 300)}` };
    }
    await audit(a, { action: 'smtp.test', targetType: 'org_setting', targetLabel: 'smtp', outcome: result.ok ? 'success' : 'failure', changes: { host: s.host } });
    return { ...result, simulated: false };
  });

  app.post('/admin/smtp/send-test', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { to } = z.object({ to: z.string().trim().email() }).parse(req.body);
    const r = await sendEmail(a.orgId, { to, subject: 'OT Security Operations test email', template: 'smtp_test',
      text: `This is a test message sent by ${a.name} from Administration › SMTP & Email.\n\nIf you received it, outbound email is working for ${a.orgName}.` });
    await audit(a, { action: 'smtp.send_test', targetType: 'org_setting', targetLabel: 'smtp', outcome: r.status === 'failed' ? 'failure' : 'success', changes: { to, status: r.status } });
    return r;
  });

  // ---------------------------------------------------------------- Workflows
  app.get('/admin/workflows', async (req) => {
    const a = requirePerm(req, 'admin:read');
    return {
      current: await getSetting(a.orgId, 'approval_workflows'),
      defaults: EXTRA_DEFAULTS.approval_workflows,
      roles: await q(`SELECT key, name FROM roles WHERE org_id = $1 ORDER BY name`, [a.orgId]),
      permissions: ALL_PERMISSIONS.filter((p) => p.endsWith(':approve')),
      pending: await q(`SELECT subject_type, count(*)::int AS n FROM approvals WHERE org_id = $1 AND status = 'pending' GROUP BY subject_type`, [a.orgId]),
    };
  });

  // ---------------------------------------------------------------- Retention
  app.get('/admin/retention/preview', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const p = await retentionPreview(a.orgId);
    const last = await one(`SELECT id, status, result, error, created_at, finished_at FROM jobs WHERE org_id = $1 AND type = 'retention' ORDER BY created_at DESC LIMIT 1`, [a.orgId]);
    return { ...p, lastRun: last ?? null };
  });

  app.post('/admin/retention/run', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const running = await one(`SELECT id FROM jobs WHERE org_id = $1 AND type = 'retention' AND status IN ('queued','running')`, [a.orgId]);
    if (running) throw conflict('A retention job is already queued or running');
    const job = await enqueue({ orgId: a.orgId, userId: a.userId, type: 'retention', title: 'Data retention (manual run)', payload: { manual: true } });
    await audit(a, { action: 'retention.run_requested', targetType: 'job', targetId: job.id });
    return { job: { id: job.id, title: job.title } };
  });

  // ---------------------------------------------------------------- Licensing
  app.get('/admin/licensing', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const lic = await one<any>(`SELECT plan, seats, asset_limit, site_limit, features, starts_at::text, expires_at::text, updated_at FROM licenses WHERE org_id = $1`, [a.orgId]);
    const u = await one<any>(`SELECT
      (SELECT count(*) FROM memberships WHERE org_id = $1 AND status = 'active')::int AS users,
      (SELECT count(*) FROM assets WHERE org_id = $1 AND lifecycle_status <> 'retired')::int AS assets,
      (SELECT count(*) FROM sites WHERE org_id = $1 AND kind = 'site')::int AS sites,
      (SELECT count(*) FROM collectors WHERE org_id = $1 AND status <> 'disabled')::int AS collectors,
      (SELECT count(*) FROM invitations WHERE org_id = $1 AND accepted_at IS NULL AND expires_at > now())::int AS pending_invites`, [a.orgId]);
    const days = lic ? Math.ceil((new Date(lic.expires_at).getTime() - Date.now()) / 86_400_000) : null;
    return { license: lic ?? null, usage: u, daysRemaining: days, isDemo: a.isDemo };
  });

  // ---------------------------------------------------------------- Collector client
  /** Metadata about the built Windows collector installer (file name, version, size, build time). Read-only. */
  app.get('/admin/collector-client', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const path = await import('node:path');
    const fs = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../collector/dist');
    const file = fs.existsSync(dist) ? fs.readdirSync(dist).filter((f) => /Setup.*\.exe$/i.test(f)).sort().pop() : undefined;
    const st = file ? fs.statSync(path.join(dist, file)) : null;
    const c = await one<any>(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE status = 'online')::int AS online,
        count(*) FILTER (WHERE status = 'pending')::int AS pending
      FROM collectors WHERE org_id = $1`, [a.orgId]);
    return {
      available: !!file, fileName: file ?? null, version: file?.match(/(\d+\.\d+\.\d+)/)?.[1] ?? null,
      sizeBytes: st?.size ?? null, builtAt: st?.mtime.toISOString() ?? null, consoleVersion: config.version,
      platform: 'Windows x64', collectors: c,
    };
  });

  // ---------------------------------------------------------------- Onboarding
  app.get('/admin/onboarding', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const s = await getSetting<any>(a.orgId, 'onboarding');
    const c = await one<any>(`SELECT
      (SELECT count(*) FROM sites WHERE org_id = $1)::int AS sites,
      (SELECT count(*) FROM memberships WHERE org_id = $1)::int AS users,
      (SELECT count(*) FROM invitations WHERE org_id = $1 AND accepted_at IS NULL AND expires_at > now())::int AS invites,
      (SELECT count(*) FROM collectors WHERE org_id = $1)::int AS collectors,
      (SELECT count(*) FROM integrations WHERE org_id = $1 AND status = 'connected')::int AS integrations,
      (SELECT count(*) FROM assets WHERE org_id = $1)::int AS assets`, [a.orgId]);
    const smtp = await getSetting<any>(a.orgId, 'smtp');
    const aiKey = (await secretHint(a.orgId, 'ai_api_key')).configured || !!config.anthropicApiKey;
    const org = await one<any>(`SELECT name, timezone, setup_completed FROM organizations WHERE id = $1`, [a.orgId]);
    const detected: Record<string, boolean> = {
      organisation: !!org?.name && !!org?.timezone, sites: c.sites > 0, users: c.users + c.invites > 1, collectors: c.collectors > 0,
      integrations: c.integrations > 0, smtp: !!smtp.enabled && !!smtp.host, ai: aiKey, assets: c.assets > 0,
    };
    return { steps: ONBOARDING_STEPS.map((k) => ({ key: k, state: s.steps?.[k] ?? 'pending', detected: detected[k] })), counts: c, dismissed: !!s.dismissed, completedAt: s.completedAt ?? null, setupCompleted: !!org?.setup_completed };
  });
};

export default routes;
