import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { SYSTEM_ROLES } from '../auth/permissions.js';
import { nextRef } from '../lib/util.js';
import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS, INTEGRATION_CATALOG, REPORT_TYPES } from './catalog.js';

export interface ProvisionInput {
  name: string;
  slug?: string;
  timezone: string;
  isDemo?: boolean;
  branding?: Record<string, unknown>;
  admin?: { name: string; email: string; password: string; jobTitle?: string };
}

export async function provisionOrganisation(input: ProvisionInput, db?: Queryable) {
  const run = async (t: Queryable) => {
    const slug = (input.slug ?? input.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';
    const [org] = await t.query<any>(
      `INSERT INTO organizations (name, slug, is_demo, timezone, branding, setup_completed) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [input.name, slug, !!input.isDemo, input.timezone,
        JSON.stringify({ productName: 'OT Security Operations', primaryColor: '#1E4E8C', accentColor: '#0F766E', ...(input.branding ?? {}) }), !!input.isDemo],
    );
    const orgId = org.id as string;
    const roleIds: Record<string, string> = {};
    for (const r of SYSTEM_ROLES) {
      const [row] = await t.query<any>(`INSERT INTO roles (org_id, key, name, description, permissions, is_system) VALUES ($1,$2,$3,$4,$5,true) RETURNING id`,
        [orgId, r.key, r.name, r.description, r.permissions]);
      roleIds[r.key] = row.id;
    }
    for (const c of DEFAULT_CATEGORIES) {
      await t.query(`INSERT INTO asset_categories (org_id, key, name, description, icon, default_criticality) VALUES ($1,$2,$3,$4,$5,$6)`,
        [orgId, c.key, c.name, c.description, c.icon, c.default_criticality]);
    }
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await t.query(`INSERT INTO org_settings (org_id, key, value) VALUES ($1,$2,$3)`, [orgId, key, JSON.stringify(value)]);
    }
    await t.query(`INSERT INTO licenses (org_id, plan, seats, asset_limit, site_limit, features, starts_at, expires_at)
      VALUES ($1, $2, 50, 5000, 25, $3, current_date, current_date + 365)`,
      [orgId, input.isDemo ? 'Enterprise (demonstration)' : 'Enterprise', ['ai_assistant', 'reporting', 'integrations', 'multi_site', 'api']]);
    for (const i of INTEGRATION_CATALOG) {
      await t.query(`INSERT INTO integrations (org_id, category, provider, name, description, capabilities, support_level, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [orgId, i.category, i.provider, i.name, i.description, i.capabilities, i.support_level, i.support_level === 'unsupported' ? 'disabled' : 'not_configured']);
    }
    for (const r of REPORT_TYPES) {
      const ref = await nextRef(orgId, 'RPT', t);
      await t.query(`INSERT INTO report_templates (org_id, ref, name, report_type, description, is_system) VALUES ($1,$2,$3,$4,$5,true)`,
        [orgId, ref, r.name, r.key, `Standard ${r.name.toLowerCase()} report.`]);
    }
    let userId = '';
    if (input.admin) {
      const existing = (await t.query<any>(`SELECT id FROM users WHERE lower(email) = lower($1)`, [input.admin.email]))[0];
      userId = existing?.id ?? (await t.query<any>(
        `INSERT INTO users (email, name, job_title, password_hash, status, password_changed_at) VALUES ($1,$2,$3,$4,'active', now()) RETURNING id`,
        [input.admin.email.toLowerCase(), input.admin.name, input.admin.jobTitle ?? 'Organisation Administrator', await bcrypt.hash(input.admin.password, 12)]))[0].id;
      await t.query(`INSERT INTO memberships (org_id, user_id, role_id) VALUES ($1,$2,$3)`, [orgId, userId, roleIds.org_admin]);
      await t.query(`INSERT INTO audit_events (org_id, actor_id, actor_label, action, source, target_type, target_label) VALUES ($1,$2,$3,'org.provision','system','organization',$4)`,
        [orgId, userId, input.admin.name, input.name]);
    }
    return { orgId, userId, roleIds };
  };
  return db ? run(db) : tx(run);
}

/** On startup: in demo mode make sure the clearly-labelled demo tenant exists. */
export async function ensureBootstrap() {
  if (config.demoMode && !(await one(`SELECT id FROM organizations WHERE is_demo LIMIT 1`))) {
    const { seedDemo } = await import('./demo.js');
    console.log('Seeding demonstration organisation (synthetic data)…');
    await seedDemo();
    console.log('Demo data ready.');
  }
  await ensureSuperAdmin();
}

/**
 * Ensures the platform super administrator exists and administers every organisation.
 * Credentials come from SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD, defaulting to the owner's account.
 * An existing account's password is never overwritten here (only set when the account is created).
 */
export async function ensureSuperAdmin() {
  // Never pre-empt the first-time setup wizard on an empty platform.
  if (!(await one(`SELECT 1 FROM organizations LIMIT 1`))) return;
  const { SUPER_ADMIN } = await import('./demo.js');
  const email = (process.env.SUPERADMIN_EMAIL || SUPER_ADMIN.email).toLowerCase();
  const password = process.env.SUPERADMIN_PASSWORD || SUPER_ADMIN.password;
  let user = await one<any>(`SELECT id FROM users WHERE lower(email) = $1`, [email]);
  if (!user) {
    // Upgrade the previous demo administrator in place so existing data and history are kept.
    const legacy = await one<any>(`SELECT id FROM users WHERE lower(email) = 'admin@demo.otsentinel.local'`);
    const hash = await bcrypt.hash(password, 12);
    user = legacy
      ? await one<any>(`UPDATE users SET email = $2, name = $3, job_title = 'Super Administrator', password_hash = $4, password_changed_at = now(), status = 'active', failed_logins = 0 WHERE id = $1 RETURNING id`, [legacy.id, email, SUPER_ADMIN.name, hash])
      : await one<any>(`INSERT INTO users (email, name, job_title, password_hash, status, password_changed_at) VALUES ($1,$2,'Super Administrator',$3,'active', now()) RETURNING id`, [email, SUPER_ADMIN.name, hash]);
    console.log(`Super administrator account ready: ${email}`);
  }
  // Organisation Administrator in every organisation (all sites).
  await q(`INSERT INTO memberships (org_id, user_id, role_id, site_ids, status)
    SELECT o.id, $1, r.id, NULL, 'active' FROM organizations o JOIN roles r ON r.org_id = o.id AND r.key = 'org_admin'
    ON CONFLICT (org_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id, site_ids = NULL, status = 'active'`, [user.id]);
}

export async function resetAll() {
  await q(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`).catch(async () => {
    await q(`DROP SCHEMA public CASCADE`);
    await q(`CREATE SCHEMA public`);
  });
}
