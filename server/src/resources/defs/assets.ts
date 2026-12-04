import { q } from '../../db/index.js';
import { badRequest, unprocessable } from '../../lib/errors.js';
import { buildWhere, getResource, registerResource, setRefTable } from '../engine.js';
import { arr, bool, CRITICALITY, date, dt, en, int, json, lbl, long, owner, ownerName, ref, site, siteName, text, W, WF, WR } from '../fields.js';
import type { ResourceDef } from '../types.js';

export const SITE_KIND = ['site', 'plant', 'area'] as const;

const sites: ResourceDef = {
  name: 'sites', label: 'Site', plural: 'Sites & Plants', module: 'assets', table: 'sites', view: 'v_sites',
  titleField: 'name', siteColumn: 'id', defaultSort: 'code', create: true, update: true, remove: false,
  writePerm: 'admin:write', route: '/assets/sites/:id',
  fields: {
    code: text('Code', { ...WR, search: true }),
    name: text('Name', { ...WR, search: true }),
    kind: en('Level', SITE_KIND, WR),
    parent_id: ref('Parent', 'sites', 'parent_name', W),
    parent_name: lbl('Parent'),
    location: text('Location', { ...W, search: true }),
    country: text('Country', WF),
    latitude: { label: 'Latitude', type: 'number', write: true },
    longitude: { label: 'Longitude', type: 'number', write: true },
    timezone: text('Timezone', { ...WR, filter: true }),
    owner_id: owner(),
    owner_name: ownerName(),
    contacts: json('Contacts', W),
    description: long('Description', W),
    status: en('Status', ['operational', 'commissioning', 'maintenance', 'decommissioned'], W),
    asset_count: int('Assets'),
  },
  beforeWrite: async (d, ctx, existing) => {
    const kind = d.kind ?? existing?.kind;
    const parentId = d.parent_id !== undefined ? d.parent_id : existing?.parent_id;
    if (kind === 'site' && parentId) throw badRequest('A site cannot have a parent');
    if ((kind === 'plant' || kind === 'area') && !parentId) throw badRequest('Plants and areas require a parent');
    if (parentId && (kind === 'plant' || kind === 'area')) {
      const parent = (await ctx.db.query<any>(`SELECT kind FROM sites WHERE org_id = $1 AND id = $2`, [ctx.auth.orgId, parentId]))[0];
      if (existing && parentId === existing.id) throw badRequest('A level cannot be its own parent');
      if (kind === 'plant' && parent?.kind !== 'site') throw badRequest('A plant must belong to a site');
      if (kind === 'area' && parent?.kind !== 'plant') throw badRequest('A production area must belong to a plant');
    }
    if (existing && d.kind && d.kind !== existing.kind) {
      const children = await ctx.db.query(`SELECT 1 FROM sites WHERE parent_id = $1 LIMIT 1`, [existing.id]);
      if (children.length) throw badRequest('Change the level only when it has no plants or areas below it');
    }
    if (d.timezone) {
      try { new Intl.DateTimeFormat('en', { timeZone: d.timezone }); } catch { throw badRequest(`Unknown timezone "${d.timezone}"`); }
    }
    if (d.contacts !== undefined) {
      if (!Array.isArray(d.contacts) || d.contacts.length > 30) throw badRequest('Contacts must be a list (max 30)');
      d.contacts = d.contacts.map((c: any) => ({
        name: String(c?.name ?? '').trim().slice(0, 120), role: String(c?.role ?? '').trim().slice(0, 120),
        phone: String(c?.phone ?? '').trim().slice(0, 60), email: String(c?.email ?? '').trim().slice(0, 200),
      })).filter((c: any) => c.name);
    }
    return d;
  },
};

const zones: ResourceDef = {
  name: 'zones', label: 'Zone', plural: 'Zones', module: 'network', table: 'zones', view: 'v_zones',
  titleField: 'name', siteColumn: 'site_id', defaultSort: 'name', create: true, update: true, remove: true,
  route: '/network/zones/:id',
  fields: {
    name: text('Name', { ...WR, search: true }),
    site_id: site({ required: true }),
    site_name: siteName(),
    purdue_level: en('Purdue level', ['L0', 'L1', 'L2', 'L3', 'L3.5 DMZ', 'L4', 'L5'], WR),
    security_level_target: int('SL-T', { ...W, filter: true }),
    description: long('Description', W),
    owner_id: owner(),
    owner_name: ownerName(),
    asset_count: int('Assets'),
  },
};

const categories: ResourceDef = {
  name: 'asset_categories', label: 'Asset category', plural: 'Asset Categories', module: 'assets', table: 'asset_categories',
  view: 'v_asset_categories', titleField: 'name', defaultSort: 'name', create: true, update: true, remove: false,
  route: '/assets/categories/:id',
  fields: {
    key: text('Key', { ...WR, search: true }),
    name: text('Name', { ...WR, search: true }),
    description: long('Description', W),
    icon: text('Icon', W),
    default_criticality: en('Default criticality', CRITICALITY, W),
    custom_fields: json('Custom fields', W),
    asset_count: int('Assets'),
  },
  beforeWrite: (d) => {
    if (d.custom_fields !== undefined) d.custom_fields = normaliseCustomFieldDefs(d.custom_fields);
    if (d.key !== undefined && d.key !== null && !/^[a-z][a-z0-9_]{1,40}$/.test(d.key)) throw badRequest('Key must be lowercase letters, digits or underscores (e.g. "plc")');
    return d;
  },
};

export const CUSTOM_FIELD_TYPES = ['text', 'number', 'date', 'bool', 'select'] as const;
export interface CustomFieldDef { key: string; label: string; type: (typeof CUSTOM_FIELD_TYPES)[number]; required?: boolean; options?: string[] }

/** Validate and normalise a category's custom field definitions ([{key,label,type,required,options}]). */
export function normaliseCustomFieldDefs(v: unknown): CustomFieldDef[] {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw badRequest('Custom fields must be a list');
  if (v.length > 40) throw badRequest('A category can define at most 40 custom fields');
  const seen = new Set<string>();
  return v.map((raw: any, i) => {
    const key = String(raw?.key ?? '').trim();
    const label = String(raw?.label ?? '').trim();
    const type = String(raw?.type ?? 'text');
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(key)) throw badRequest(`Custom field ${i + 1}: key must be lowercase letters, digits or underscores`);
    if (seen.has(key)) throw badRequest(`Custom field key "${key}" is used twice`);
    seen.add(key);
    if (!label || label.length > 80) throw badRequest(`Custom field "${key}": a label is required (max 80 characters)`);
    if (!(CUSTOM_FIELD_TYPES as readonly string[]).includes(type)) throw badRequest(`Custom field "${key}": type must be one of ${CUSTOM_FIELD_TYPES.join(', ')}`);
    const options = type === 'select'
      ? (Array.isArray(raw.options) ? raw.options : String(raw.options ?? '').split(',')).map((o: unknown) => String(o).trim()).filter(Boolean)
      : undefined;
    if (type === 'select' && !options?.length) throw badRequest(`Custom field "${key}": a select field needs at least one option`);
    return { key, label, type: type as CustomFieldDef['type'], required: !!raw.required, ...(options ? { options } : {}) };
  });
}

/** Check asset custom values against the category's definitions. Unknown keys are kept (legacy data); defined keys must be valid. */
export function validateCustomValues(defs: CustomFieldDef[], values: Record<string, unknown>) {
  const errors: string[] = [];
  const out: Record<string, unknown> = { ...values };
  for (const f of defs) {
    const v = values[f.key];
    if (v === undefined || v === null || v === '') { if (f.required) errors.push(`${f.label} is required`); out[f.key] = null; continue; }
    if (f.type === 'number') { const n = Number(v); if (Number.isNaN(n)) errors.push(`${f.label} must be a number`); else out[f.key] = n; }
    else if (f.type === 'date') { if (Number.isNaN(new Date(String(v)).getTime())) errors.push(`${f.label} must be a date`); else out[f.key] = String(v).slice(0, 10); }
    else if (f.type === 'bool') out[f.key] = v === true || v === 'true' || v === 'yes';
    else if (f.type === 'select') { if (!f.options?.includes(String(v))) errors.push(`${f.label} must be one of: ${f.options?.join(', ')}`); }
    else if (String(v).length > 500) errors.push(`${f.label} is too long`);
  }
  return { errors, values: out };
}

export const ASSET_MATERIAL = ['firmware', 'zone_id', 'criticality', 'safety_relevant'];

const assets: ResourceDef = {
  name: 'assets', label: 'Asset', plural: 'Assets', module: 'assets', table: 'assets', view: 'v_assets', refPrefix: 'AST',
  titleField: 'name', siteColumn: 'site_id', defaultSort: '-criticality', create: true, update: true, remove: false,
  route: '/assets/:id',
  description: 'Operational technology asset inventory with stable identifiers and reconciliation.',
  fields: {
    ref: text('Asset ID', { search: true, filter: true }),
    name: text('Name', { ...WR, search: true }),
    hostname: text('Hostname', { ...W, search: true }),
    ip_addresses: arr('IP addresses', 'text', { ...W, search: true, filter: true }),
    primary_ip: text('Primary IP', { search: true }),
    mac_addresses: arr('MAC addresses', 'text', { ...W, search: true }),
    serial_number: text('Serial number', { ...W, search: true }),
    fingerprint: text('Fingerprint', { noExport: true }),
    category_id: ref('Category', 'asset_categories', 'category_name', W),
    category_name: lbl('Category', { filter: false }),
    category_key: text('Category key', { filter: true, noExport: true }),
    vendor: text('Vendor', { ...WF, search: true }),
    model: text('Model', { ...WF, search: true }),
    firmware: text('Firmware', { ...W, search: true }),
    os: text('Operating system', WF),
    site_id: site({ required: true }),
    site_name: siteName(),
    plant_id: ref('Plant', 'sites', 'plant_name', W),
    plant_name: lbl('Plant'),
    area_id: ref('Production area', 'sites', 'area_name', W),
    area_name: lbl('Production area'),
    zone_id: ref('Zone', 'zones', 'zone_name', W),
    zone_name: lbl('Zone'),
    purdue_level: en('Purdue level', ['L0', 'L1', 'L2', 'L3', 'L3.5 DMZ', 'L4', 'L5'], W),
    owner_id: owner(),
    owner_name: ownerName(),
    backup_owner_id: ref('Backup owner', 'users', 'backup_owner_name', W),
    backup_owner_name: lbl('Backup owner'),
    operational_role: text('Operational role', { ...W, search: true }),
    criticality: en('Criticality', CRITICALITY, W),
    safety_relevant: bool('Safety relevant', W),
    protocols: arr('Protocols', 'text', { ...W, filter: true }),
    first_seen: dt('First seen', W),
    last_seen: dt('Last seen', W),
    discovery_source: text('Discovery source', WF),
    id_confidence: int('ID confidence %', { ...W, filter: true }),
    management_status: en('Management', ['managed', 'unmanaged', 'unidentified'], W),
    lifecycle_status: en('Lifecycle', ['planned', 'commissioning', 'active', 'end_of_support', 'end_of_life', 'retired'], W),
    support_status: en('Support', ['supported', 'extended', 'unsupported', 'unknown'], W),
    procurement_date: date('Procured', W),
    commission_date: date('Commissioned', W),
    support_expiry: date('Support expiry', W),
    eol_date: date('End of life', W),
    retirement_date: date('Retirement', W),
    replacement_plan: long('Replacement plan', W),
    patch_status: en('Patch status', ['current', 'behind', 'critical_missing', 'unknown', 'not_applicable'], W),
    backup_status: en('Config backup', ['current', 'stale', 'failed', 'none', 'unknown', 'not_applicable'], W),
    monitoring_coverage: en('Monitoring', ['full', 'partial', 'none', 'unknown'], W),
    vuln_count: int('Open vulns', { filter: true }),
    critical_vuln_count: int('Critical vulns', { filter: true }),
    tags: arr('Tags', 'text', { ...W, filter: true, search: true }),
    custom: json('Custom fields', W),
    description: long('Description', W),
  },
  materialFields: ASSET_MATERIAL,
  beforeWrite: async (d, ctx, existing) => {
    // Reconciliation fingerprint: serial+vendor+model, falling back to first MAC. IP address is never identity.
    const serial = d.serial_number ?? existing?.serial_number;
    const vendor = d.vendor ?? existing?.vendor;
    const model = d.model ?? existing?.model;
    const mac = (d.mac_addresses ?? existing?.mac_addresses ?? [])[0];
    const fp = serial ? `sn:${String(vendor ?? '').toLowerCase()}|${String(model ?? '').toLowerCase()}|${String(serial).toLowerCase()}` : mac ? `mac:${String(mac).toLowerCase()}` : null;
    if (fp) {
      const dup = await ctx.db.query<{ ref: string }>(`SELECT ref FROM assets WHERE org_id = $1 AND fingerprint = $2 AND id::text <> $3`,
        [ctx.auth.orgId, fp, existing?.id ?? '']);
      if (dup.length) throw badRequest(`Possible duplicate of ${dup[0].ref} (same identity fingerprint). Reconcile instead of creating a new asset.`);
      d.fingerprint = fp;
    }
    if (!existing && !d.first_seen) d.first_seen = new Date().toISOString();
    if (d.custom !== undefined) {
      if (d.custom === null || typeof d.custom !== 'object' || Array.isArray(d.custom)) throw badRequest('Custom fields must be an object');
      const catId = d.category_id ?? existing?.category_id;
      const cat = catId ? (await ctx.db.query<any>(`SELECT custom_fields FROM asset_categories WHERE org_id = $1 AND id = $2`, [ctx.auth.orgId, catId]))[0] : null;
      const res = validateCustomValues(Array.isArray(cat?.custom_fields) ? cat.custom_fields : [], d.custom);
      if (res.errors.length) throw unprocessable('Please correct the custom fields', { fields: { custom: res.errors.join('; ') } });
      d.custom = res.values;
    }
    if (d.lifecycle_status === 'retired' && existing?.lifecycle_status !== 'retired' && !d.retirement_date && !existing?.retirement_date) {
      d.retirement_date = new Date().toISOString().slice(0, 10);
    }
    return d;
  },
  related: async (row) => {
    const [vulns, flows, rels, patches, configs, alerts, risks, backups, tasks, incidents] = await Promise.all([
      q(`SELECT v.id, v.ref, v.title, v.severity, v.status, v.priority, v.cve, va.status AS asset_status, va.detected_version
         FROM vulnerability_assets va JOIN vulnerabilities v ON v.id = va.vulnerability_id WHERE va.asset_id = $1 ORDER BY v.cvss_score DESC NULLS LAST`, [row.id]),
      q(`SELECT id, ref, src_asset_id, dst_asset_id, src_name, dst_name, protocol, port, approval_status, unusual, last_seen, origin
         FROM v_network_flows WHERE src_asset_id = $1 OR dst_asset_id = $1 ORDER BY last_seen DESC LIMIT 100`, [row.id]),
      q(`SELECT r.id, r.kind, r.origin, r.description, r.source_asset_id, r.target_asset_id, sa.name AS source_name, ta.name AS target_name,
                sa.criticality AS source_criticality, ta.criticality AS target_criticality, ta.safety_relevant AS target_safety, sa.safety_relevant AS source_safety
         FROM asset_relationships r JOIN assets sa ON sa.id = r.source_asset_id JOIN assets ta ON ta.id = r.target_asset_id
         WHERE r.source_asset_id = $1 OR r.target_asset_id = $1`, [row.id]),
      q(`SELECT p.id, p.ref, p.title, p.update_type, p.severity, p.compatibility_status, p.test_status, p.approval_status, pa.status AS asset_status, pa.installed_version, p.target_version
         FROM patch_assets pa JOIN patches p ON p.id = pa.patch_id WHERE pa.asset_id = $1 ORDER BY p.release_date DESC NULLS LAST`, [row.id]),
      q(`SELECT id, ref, name, config_type, current_version, last_collected_at, drift_status, backup_available, baseline_name FROM v_config_items WHERE asset_id = $1`, [row.id]),
      q(`SELECT a.id, a.ref, a.title, a.severity, a.status, a.last_seen, a.category FROM alert_assets aa JOIN alerts a ON a.id = aa.alert_id WHERE aa.asset_id = $1 ORDER BY a.last_seen DESC LIMIT 50`, [row.id]),
      q(`SELECT r.id, r.ref, r.title, r.rating, r.status, r.treatment, r.inherent_score, r.residual_score FROM risk_assets ra JOIN v_risks r ON r.id = ra.risk_id WHERE ra.asset_id = $1`, [row.id]),
      q(`SELECT id, ref, backup_type, status, last_success_at, integrity_status, encryption_status, restore_status, restore_verified_at, storage_ref FROM backup_records WHERE asset_id = $1`, [row.id]),
      q(`SELECT id, ref, title, type, status, priority, due_date, owner_name FROM v_tasks WHERE org_id = $1 AND links @> $2::jsonb ORDER BY due_date NULLS LAST LIMIT 50`,
        [row.org_id, JSON.stringify([{ type: 'asset', id: row.id }])]),
      q(`SELECT i.id, i.ref, i.title, i.severity, i.status, i.detected_at FROM incident_links l JOIN incidents i ON i.id = l.incident_id WHERE l.record_type = 'asset' AND l.record_id = $1`, [row.id]),
    ]);
    const maintenance = await q(`SELECT d.id, d.ref, d.title, d.status, d.finished_at, d.started_at, dt.status AS target_status, d.patch_title
      FROM deployment_targets dt JOIN v_deployments d ON d.id = dt.deployment_id WHERE dt.asset_id = $1 ORDER BY coalesce(d.finished_at, d.created_at) DESC`, [row.id]);
    const access = await q(`SELECT id, ref, username, account_type, privilege, status, mfa_status, last_used_at FROM ot_accounts WHERE $1 = ANY(asset_ids)`, [row.id]);
    const sessions = await q(`SELECT id, ref, identity_label, identity_type, started_at, ended_at, source_platform, recording_url FROM access_sessions WHERE asset_id = $1 ORDER BY started_at DESC LIMIT 20`, [row.id]);
    const observations = await q(`SELECT id, source, observed_at, attributes FROM asset_observations WHERE asset_id = $1 ORDER BY observed_at DESC LIMIT 20`, [row.id]);
    const groups = await q(`SELECT g.id, g.name, g.kind FROM asset_group_members m JOIN asset_groups g ON g.id = m.group_id WHERE m.asset_id = $1 ORDER BY g.name`, [row.id]);
    return { vulnerabilities: vulns, flows, relationships: rels, patches, configs, alerts, risks, backups, tasks, incidents, maintenance, access, sessions, observations, groups };
  },
};

const groups: ResourceDef = {
  name: 'asset_groups', label: 'Asset group', plural: 'Asset Groups', module: 'assets', table: 'asset_groups', view: 'v_asset_groups',
  titleField: 'name', defaultSort: 'name', create: true, update: true, remove: true, route: '/assets/groups/:id',
  fields: {
    name: text('Name', { ...WR, search: true }),
    kind: en('Type', ['static', 'dynamic'], WR),
    rule: json('Dynamic rule', W),
    description: long('Description', W),
    owner_id: owner(),
    owner_name: ownerName(),
    member_count: int('Members'),
  },
  beforeWrite: (d, ctx, existing) => {
    const kind = d.kind ?? existing?.kind;
    if (existing && d.kind && d.kind !== existing.kind) throw badRequest('The group type cannot be changed after creation');
    if (kind === 'dynamic') {
      const rule = d.rule !== undefined ? d.rule : existing?.rule;
      if (!rule || typeof rule !== 'object' || Array.isArray(rule) || !Object.keys(rule).length) throw badRequest('A dynamic group needs at least one rule condition');
      // Same filter definition as the asset list API: building the query rejects unknown fields and operators.
      buildWhere(getResource('assets'), ctx.auth, { filters: rule });
    } else if (d.rule !== undefined && d.rule !== null) {
      d.rule = null;
    }
    return d;
  },
};

const owners: ResourceDef = {
  name: 'asset_owners', label: 'Asset owner', plural: 'Asset Owners', module: 'assets', table: 'users', view: 'v_asset_owners',
  titleField: 'name', defaultSort: '-primary_count', route: '/assets/owners/:id',
  fields: {
    name: text('Name', { search: true }),
    email: text('Email', { search: true }),
    job_title: text('Job title', { filter: true }),
    department: text('Department', { filter: true }),
    primary_count: int('Primary assets', { filter: true }),
    backup_count: int('Backup assets'),
    critical_count: int('Critical assets'),
  },
};

const collectors: ResourceDef = {
  name: 'collectors', label: 'Collector', plural: 'Collectors', module: 'integrations', table: 'collectors', view: 'v_collectors',
  titleField: 'name', siteColumn: 'site_id', defaultSort: 'name', create: false, update: true, remove: false, // enrol via POST /collectors (one-time token)
  writePerm: 'integrations:write', route: '/integrations/collectors/:id',
  fields: {
    name: text('Name', { ...WR, search: true }),
    site_id: site(),
    site_name: siteName(),
    version: text('Version', { filter: true }),
    latest_version: text('Latest version'),
    mode: en('Mode', ['passive', 'active_capable'], W),
    status: en('Status', ['pending', 'online', 'degraded', 'offline', 'disabled']), // reported by heartbeats; disable/enable via /collectors/:id
    is_demo: bool('Demonstration'),
    last_heartbeat: dt('Last heartbeat'),
    protocols: arr('Protocols', 'text', { ...W, filter: true }),
    scope: arr('Collection scope', 'text', W),
    update_status: en('Update', ['current', 'available', 'updating', 'failed']),
    connectivity: en('Connectivity', ['outbound', 'inbound', 'offline_import'], W),
    enrolled_at: dt('Enrolled'),
  },
};

const discoveryJobs: ResourceDef = {
  name: 'discovery_jobs', label: 'Discovery job', plural: 'Discovery Jobs', module: 'assets', table: 'discovery_jobs', view: 'v_discovery_jobs',
  refPrefix: 'DSC', titleField: 'ref', siteColumn: 'site_id', defaultSort: '-created_at',
  fields: {
    ref: text('Job', { search: true }),
    kind: en('Method', ['passive', 'import', 'connector', 'active']),
    status: en('Status', ['queued', 'running', 'completed', 'failed', 'cancelled', 'awaiting_approval']),
    collector_id: ref('Collector', 'collectors', 'collector_name'),
    collector_name: lbl('Collector'),
    site_id: site({ write: false }),
    site_name: siteName(),
    started_at: dt('Started'),
    finished_at: dt('Finished'),
    summary: json('Summary'),
    requested_by_name: lbl('Requested by'),
  },
};

setRefTable('users', 'users');
registerResource(sites, zones, categories, assets, groups, owners, collectors, discoveryJobs);
