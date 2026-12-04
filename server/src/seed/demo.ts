import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { tx, type Queryable } from '../db/index.js';
import { provisionOrganisation } from './bootstrap.js';

/**
 * Demonstration tenant. All records are synthetic and the organisation is flagged is_demo, which
 * labels the UI, prevents real email/connector actions and marks every simulated operation.
 *
 * Demo credentials (development only) — password for every account: DEMO_PASSWORD below.
 */
export const DEMO_PASSWORD = 'Sentinel!Demo2026';
/** Default super administrator (requested by the platform owner). Change it after first sign-in in production. */
export const SUPER_ADMIN = { email: 'remesh@whizs.ai', name: 'Remesh', password: 'whiz@2026' };

export const DEMO_USERS = [
  { key: 'admin', email: 'remesh@whizs.ai', name: 'Remesh', job: 'Super Administrator', dept: 'Cyber Security', role: 'org_admin' },
  { key: 'ciso', email: 'ciso@demo.otsentinel.local', name: 'Jordan Hale', job: 'Chief Information Security Officer', dept: 'Executive', role: 'ciso' },
  { key: 'analyst', email: 'analyst@demo.otsentinel.local', name: 'Priya Nair', job: 'Senior OT Security Analyst', dept: 'Security Operations', role: 'analyst' },
  { key: 'analyst2', email: 'analyst2@demo.otsentinel.local', name: 'Tomás Ribeiro', job: 'OT Security Analyst', dept: 'Security Operations', role: 'analyst' },
  { key: 'engineer', email: 'engineer@demo.otsentinel.local', name: 'Sam Okafor', job: 'Control Systems Engineer', dept: 'Northfield Engineering', role: 'plant_engineer', sites: ['NFD'] },
  { key: 'engineer2', email: 'engineer.ashby@demo.otsentinel.local', name: 'Elena Kowalski', job: 'Instrumentation Engineer', dept: 'Ashby Operations', role: 'plant_engineer', sites: ['ASH'] },
  { key: 'vuln', email: 'vuln@demo.otsentinel.local', name: 'Chris Delaney', job: 'Vulnerability Manager', dept: 'Cyber Security', role: 'vuln_manager' },
  { key: 'approver', email: 'approver@demo.otsentinel.local', name: 'Morgan Ellis', job: 'Operations Manager', dept: 'Operations', role: 'change_approver' },
  { key: 'approver2', email: 'safety@demo.otsentinel.local', name: 'Dana Whitfield', job: 'Process Safety Lead', dept: 'HSE', role: 'change_approver' },
  { key: 'auditor', email: 'auditor@demo.otsentinel.local', name: 'Ravi Shah', job: 'Internal Auditor', dept: 'Risk & Assurance', role: 'auditor' },
  { key: 'viewer', email: 'viewer@demo.otsentinel.local', name: 'Lee Carter', job: 'Plant Manager', dept: 'Operations', role: 'viewer' },
] as const;

/** Deterministic PRNG so the demo dataset is stable across rebuilds. */
export function rng(seed = 42) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return {
    next,
    int: (min: number, max: number) => Math.floor(next() * (max - min + 1)) + min,
    pick: <T>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)],
    chance: (p: number) => next() < p,
    sample: <T>(arr: readonly T[], n: number) => [...arr].sort(() => next() - 0.5).slice(0, n),
  };
}

export interface DemoCtx {
  db: Queryable;
  orgId: string;
  r: ReturnType<typeof rng>;
  users: Record<string, string>;           // key -> user id
  roles: Record<string, string>;
  sites: Record<string, { id: string; code: string; name: string; timezone: string; parentCode?: string; kind: string }>; // code -> site
  zones: Record<string, { id: string; siteCode: string; level: string; name: string }>;      // `${siteCode}:${level}` -> zone
  categories: Record<string, string>;      // key -> id
  now: Date;
  daysAgo: (d: number, jitterHours?: number) => string;
  daysAhead: (d: number) => string;
  ref: (prefix: string) => Promise<string>;
  /** Shared bag that later modules can read (e.g. asset ids by category). */
  bag: Record<string, any>;
}

const here = path.dirname(fileURLToPath(import.meta.url));

export async function seedDemo() {
  await tx(async (db) => {
    const now = new Date();
    const { orgId, userId: adminId, roleIds } = await provisionOrganisation({
      name: 'Meridian Process Industries (Demo)', slug: 'meridian-demo', timezone: 'Europe/London', isDemo: true,
      admin: { name: DEMO_USERS[0].name, email: DEMO_USERS[0].email, password: SUPER_ADMIN.password, jobTitle: DEMO_USERS[0].job },
    }, db);
    const r = rng(20261020);
    const counters = new Map<string, number>();
    const ctx: DemoCtx = {
      db, orgId, r, users: { admin: adminId }, roles: roleIds, sites: {}, zones: {}, categories: {}, now, bag: {},
      daysAgo: (d, jitter = 0) => new Date(now.getTime() - d * 86400_000 - (jitter ? r.int(0, jitter) * 3600_000 : 0)).toISOString(),
      daysAhead: (d) => new Date(now.getTime() + d * 86400_000).toISOString(),
      ref: async (prefix) => {
        const n = (counters.get(prefix) ?? 0) + 1;
        counters.set(prefix, n);
        return `${prefix}-${String(n).padStart(5, '0')}`;
      },
    };

    // ---- users -------------------------------------------------------------------------------
    const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
    await db.query(`UPDATE users SET job_title = $2, department = $3 WHERE id = $1`, [adminId, DEMO_USERS[0].job, DEMO_USERS[0].dept]);
    for (const u of DEMO_USERS.slice(1)) {
      const [row] = await db.query<any>(
        `INSERT INTO users (email, name, job_title, department, password_hash, status, password_changed_at, last_login_at) VALUES ($1,$2,$3,$4,$5,'active', now(), $6) RETURNING id`,
        [u.email, u.name, u.job, u.dept, hash, ctx.daysAgo(r.int(0, 6), 12)]);
      ctx.users[u.key] = row.id;
    }

    // ---- categories ----------------------------------------------------------------------------
    for (const c of await db.query<any>(`SELECT id, key FROM asset_categories WHERE org_id = $1`, [orgId])) ctx.categories[c.key] = c.id;

    // ---- site hierarchy ------------------------------------------------------------------------
    const SITES = [
      { code: 'NFD', name: 'Northfield Chemical Works', kind: 'site', tz: 'Europe/London', location: 'Northfield, United Kingdom', country: 'GB', lat: 53.48, lon: -2.24, owner: 'engineer' },
      { code: 'NFD-SYN', name: 'Synthesis Plant', kind: 'plant', parent: 'NFD', tz: 'Europe/London', owner: 'engineer' },
      { code: 'NFD-UTL', name: 'Utilities Plant', kind: 'plant', parent: 'NFD', tz: 'Europe/London', owner: 'engineer' },
      { code: 'NFD-SYN-RX', name: 'Reactor Hall', kind: 'area', parent: 'NFD-SYN', tz: 'Europe/London' },
      { code: 'NFD-SYN-PK', name: 'Packaging Line 2', kind: 'area', parent: 'NFD-SYN', tz: 'Europe/London' },
      { code: 'NFD-UTL-BH', name: 'Boiler House', kind: 'area', parent: 'NFD-UTL', tz: 'Europe/London' },
      { code: 'ASH', name: 'Ashby Water Treatment', kind: 'site', tz: 'Europe/London', location: 'Ashby, United Kingdom', country: 'GB', lat: 52.75, lon: -1.47, owner: 'engineer2' },
      { code: 'ASH-INT', name: 'Intake & Filtration', kind: 'plant', parent: 'ASH', tz: 'Europe/London', owner: 'engineer2' },
      { code: 'ASH-INT-FL', name: 'Filtration Gallery', kind: 'area', parent: 'ASH-INT', tz: 'Europe/London' },
      { code: 'ASH-DST', name: 'Distribution Pumping', kind: 'plant', parent: 'ASH', tz: 'Europe/London', owner: 'engineer2' },
      { code: 'PKS', name: 'Port Kessel Packaging', kind: 'site', tz: 'Europe/Amsterdam', location: 'Port Kessel, Netherlands', country: 'NL', lat: 51.92, lon: 4.48, owner: 'admin' },
      { code: 'PKS-HAL', name: 'Packaging Hall', kind: 'plant', parent: 'PKS', tz: 'Europe/Amsterdam', owner: 'admin' },
    ] as const;
    for (const s of SITES) {
      const parent = 'parent' in s ? ctx.sites[s.parent] : undefined;
      const [row] = await db.query<any>(
        `INSERT INTO sites (org_id, parent_id, kind, code, name, location, country, latitude, longitude, timezone, owner_id, contacts, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [orgId, parent?.id ?? null, s.kind, s.code, s.name, 'location' in s ? s.location : null, 'country' in s ? s.country : null,
          'lat' in s ? s.lat : null, 'lon' in s ? s.lon : null, s.tz, 'owner' in s ? ctx.users[s.owner] ?? adminId : null,
          JSON.stringify(s.kind === 'site' ? [{ name: 'Control room (24/7)', role: 'Shift supervisor', phone: '+44 1632 960000' }, { name: 'OT security on-call', role: 'Security', email: 'ot-oncall@demo.otsentinel.local' }] : []),
          s.kind === 'site' ? `Synthetic demonstration site — ${s.name}.` : null]);
      ctx.sites[s.code] = { id: row.id, code: s.code, name: s.name, timezone: s.tz, parentCode: 'parent' in s ? s.parent : undefined, kind: s.kind };
    }

    // ---- zones (Purdue model) per top-level site ------------------------------------------------
    const ZONES = [
      { level: 'L0', name: 'Field devices & safety I/O', sl: 2 },
      { level: 'L1', name: 'Basic control', sl: 3 },
      { level: 'L2', name: 'Supervisory control', sl: 3 },
      { level: 'L3', name: 'Site operations', sl: 2 },
      { level: 'L3.5 DMZ', name: 'Industrial DMZ', sl: 3 },
    ];
    for (const code of ['NFD', 'ASH', 'PKS']) {
      for (const z of ZONES) {
        const [row] = await db.query<any>(`INSERT INTO zones (org_id, site_id, name, purdue_level, security_level_target, description, owner_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [orgId, ctx.sites[code].id, `${code} ${z.name}`, z.level, z.sl, `${z.name} zone for ${ctx.sites[code].name}.`, ctx.users.engineer]);
        ctx.zones[`${code}:${z.level}`] = { id: row.id, siteCode: code, level: z.level, name: `${code} ${z.name}` };
      }
    }
    if (ctx.zones['NFD:L1']) {
      const [row] = await db.query<any>(`INSERT INTO zones (org_id, site_id, name, purdue_level, security_level_target, description, owner_id) VALUES ($1,$2,$3,'L1',4,$4,$5) RETURNING id`,
        [orgId, ctx.sites.NFD.id, 'NFD Safety instrumented systems', 'Isolated safety zone. Changes require process-safety sign-off.', ctx.users.approver2]);
      ctx.zones['NFD:SIS'] = { id: row.id, siteCode: 'NFD', level: 'L1', name: 'NFD Safety instrumented systems' };
    }

    // ---- memberships ------------------------------------------------------------------------------
    for (const u of DEMO_USERS.slice(1)) {
      const siteIds = 'sites' in u ? u.sites.map((c) => ctx.sites[c].id) : null;
      await db.query(`INSERT INTO memberships (org_id, user_id, role_id, site_ids, last_reviewed_at) VALUES ($1,$2,$3,$4,$5)`,
        [orgId, ctx.users[u.key], roleIds[u.role], siteIds, ctx.daysAgo(r.int(20, 120))]);
    }

    // ---- modules (seed/demo/*.ts in filename order) ------------------------------------------------
    const dir = path.join(here, 'demo');
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir).filter((x) => /\.(ts|js)$/.test(x) && !x.endsWith('.d.ts')).sort()) {
        const mod = await import(pathToFileURL(path.join(dir, f)).href);
        if (typeof mod.seed === 'function') await mod.seed(ctx);
      }
    }
    // keep ref counters consistent with seeded refs
    for (const t of await db.query<any>(`SELECT table_name FROM information_schema.columns WHERE column_name = 'ref' AND table_schema = 'public' AND table_name NOT LIKE 'v\\_%'`)) {
      await db.query(`INSERT INTO ref_counters (org_id, prefix, n)
        SELECT org_id, split_part(ref, '-', 1), max(nullif(regexp_replace(split_part(ref, '-', 2), '\\D', '', 'g'), '')::int) FROM ${t.table_name}
        WHERE org_id = $1 AND ref ~ '^[A-Z]+-[0-9]+$' GROUP BY org_id, split_part(ref, '-', 1)
        ON CONFLICT (org_id, prefix) DO UPDATE SET n = greatest(ref_counters.n, EXCLUDED.n)`, [orgId]);
    }
  });
}
