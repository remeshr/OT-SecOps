import type { AuthCtx } from '../auth/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { allResources, getResource, getResourceRow, listResource } from '../resources/engine.js';
import type { ResourceDef } from '../resources/types.js';
import { sanitize } from './sanitize.js';
import { canUseModule, type AiSettings } from './settings.js';
import type { Citation, ToolEnv } from './types.js';

/** Resources the assistant may search/read (still subject to category + permission checks). Admin/audit data is never exposed. */
export const AI_RESOURCES = [
  'assets', 'sites', 'zones', 'asset_groups', 'collectors',
  'vulnerabilities', 'vulnerability_assets', 'vendor_advisories', 'vuln_exceptions', 'assessment_jobs',
  'patches', 'patch_tests', 'maintenance_windows', 'deployments', 'rollback_plans',
  'network_flows', 'conduits', 'segmentation_deviations',
  'config_items', 'config_changes', 'baselines',
  'alerts', 'incidents', 'response_actions', 'detection_rules', 'indicators',
  'risks', 'tasks', 'change_requests', 'approvals',
  'controls', 'audit_findings', 'audits', 'policies', 'frameworks',
  'backup_records', 'restore_tests', 'recovery_plans',
  'ot_accounts', 'access_sessions', 'access_requests',
];

/** Resources visible to this user through the assistant. Sites are scoped by the engine; modules by settings + RBAC. */
export function aiResources(auth: AuthCtx, s: AiSettings) {
  const names = new Set(allResources().map((d) => d.name));
  return AI_RESOURCES.filter((n) => names.has(n)).map((n) => getResource(n)).filter((d) => canUseModule(auth, s, d.module));
}

export function resolveDef(auth: AuthCtx, s: AiSettings, name: string): ResourceDef {
  const n = String(name ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const alias: Record<string, string> = { vulnerability: 'vulnerabilities', vulns: 'vulnerabilities', asset: 'assets', incident: 'incidents', alert: 'alerts',
    risk: 'risks', task: 'tasks', patch: 'patches', advisory: 'vendor_advisories', advisories: 'vendor_advisories', change_request: 'change_requests',
    changes: 'change_requests', config: 'config_items', configuration: 'config_items', configurations: 'config_items', control: 'controls',
    finding: 'audit_findings', findings: 'audit_findings', backup: 'backup_records', backups: 'backup_records', site: 'sites', zone: 'zones', flow: 'network_flows', flows: 'network_flows' };
  const key = alias[n] ?? n;
  if (!AI_RESOURCES.includes(key)) throw badRequest(`The assistant cannot access “${name}”. Available: ${aiResources(auth, s).map((d) => d.name).join(', ')}`);
  const def = getResource(key);
  if (!canUseModule(auth, s, def.module)) {
    throw forbidden(auth.permissions.has(`${def.module}:read`)
      ? `${def.plural} are not in the data categories an administrator permitted for the assistant.`
      : `Your role cannot read ${def.plural} (${def.module}:read).`);
  }
  return def;
}

export function recordHref(def: ResourceDef, row: Record<string, any>): string | undefined {
  if (!def.route || !row) return undefined;
  let ok = true;
  const href = def.route.replace(/:([a-z_]+)/g, (_, k) => { const v = row[k]; if (v == null) ok = false; return encodeURIComponent(String(v)); });
  return ok ? href : undefined;
}

const TS_KEYS = ['last_seen', 'last_collected_at', 'detected_at', 'last_verified', 'published_at', 'updated_at', 'created_at'];
export function evidenceTime(row: Record<string, any>): string | null {
  for (const k of TS_KEYS) if (row?.[k]) return new Date(row[k]).toISOString();
  return null;
}

export function recordLabel(def: ResourceDef, row: Record<string, any>) {
  const t = row?.[def.titleField] ?? row?.name ?? row?.title ?? row?.id;
  return row?.ref && row.ref !== t ? `${row.ref} · ${t}` : String(t);
}

export function citeRow(env: ToolEnv | null, def: ResourceDef, row: Record<string, any>): Citation {
  const c: Citation = { label: recordLabel(def, row), resource: def.name, id: String(row.id), href: recordHref(def, row), timestamp: evidenceTime(row) };
  env?.seen.set(`${def.name}:${row.id}`, c);
  return c;
}

const COMPACT = ['id', 'ref', 'name', 'title', 'summary', 'status', 'severity', 'priority', 'criticality', 'safety_relevant', 'rating', 'site_name', 'zone_name',
  'category_name', 'owner_name', 'due_date', 'overdue', 'cve', 'vendor', 'model', 'firmware', 'product', 'exploit_status', 'network_exposure', 'priority_score',
  'vuln_count', 'critical_vuln_count', 'patch_status', 'backup_status', 'monitoring_coverage', 'lifecycle_status', 'drift_status', 'compliance_score',
  'lifecycle', 'compatibility_status', 'approval_status', 'advisory_id', 'advisory_code', 'matched_asset_count', 'asset_name', 'asset_ref', 'vuln_ref', 'vuln_title',
  'vuln_status', 'detected_version', 'first_seen', 'last_seen', 'detected_at', 'last_collected_at', 'published_at', 'updated_at', 'type', 'category',
  'change_type', 'operational_impact', 'safety_impact', 'affected_asset_count', 'asset_count', 'alert_count', 'confidence', 'protocol', 'approval_status',
  'unusual', 'result', 'scheduled_for', 'restore_status', 'last_success_at', 'inherent_score', 'residual_score', 'treatment', 'control_id', 'assessment_status'];

export function compactRow(def: ResourceDef, row: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const k of COMPACT) if (row[k] !== undefined && row[k] !== null && row[k] !== '') out[k] = row[k];
  out[def.titleField] = row[def.titleField];
  return sanitize(out);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Find a record by id, human reference (VUL-00012), advisory/CVE identifier or exact title. Always through the engine (tenant + site + RBAC). */
export async function findRecord(auth: AuthCtx, def: ResourceDef, key: string) {
  const k = String(key ?? '').trim();
  if (!k) throw badRequest('A record identifier is required');
  if (UUID.test(k) || /^[0-9a-f-]{36}:[0-9a-f-]{36}$/i.test(k)) return getResourceRow(def, auth, k);
  const tries: Record<string, unknown>[] = [];
  if (def.fields.ref?.filter) tries.push({ ref: k.toUpperCase() });
  if (def.name === 'vulnerabilities') tries.push({ cve: k.toUpperCase() });
  for (const filters of tries) {
    const r = await listResource(def, auth, { filters: filters as any, pageSize: 1 });
    if (r.data[0]) return r.data[0];
  }
  const r = await listResource(def, auth, { q: k, pageSize: 5 });
  const exact = r.data.find((x: any) => [x.ref, x[def.titleField], x.advisory_id, x.cve].some((v) => String(v ?? '').toLowerCase() === k.toLowerCase()));
  if (exact || r.data.length === 1) return exact ?? r.data[0];
  if (!r.data.length) throw notFound(`No ${def.label.toLowerCase()} matching “${k}” in your scope`);
  throw badRequest(`“${k}” matches several ${def.plural.toLowerCase()}: ${r.data.map((x: any) => recordLabel(def, x)).join('; ')}. Be more specific.`);
}

/** Related-record keys → resource (for links) and module (for permission filtering). */
export const RELATED_MAP: Record<string, { resource?: string; module: string }> = {
  assets: { resource: 'assets', module: 'assets' }, vulnerabilities: { resource: 'vulnerabilities', module: 'vulns' },
  patches: { resource: 'patches', module: 'patches' }, tasks: { resource: 'tasks', module: 'tasks' }, risks: { resource: 'risks', module: 'risks' },
  alerts: { resource: 'alerts', module: 'threats' }, related: { resource: 'alerts', module: 'threats' }, incidents: { resource: 'incidents', module: 'incidents' },
  incident: { resource: 'incidents', module: 'incidents' }, configs: { resource: 'config_items', module: 'config' }, changes: { resource: 'config_changes', module: 'config' },
  versions: { module: 'config' }, checks: { module: 'config' }, baseline: { module: 'config' }, backups: { resource: 'backup_records', module: 'backups' },
  tests: { resource: 'restore_tests', module: 'backups' }, flows: { resource: 'network_flows', module: 'network' }, relationships: { module: 'assets' },
  maintenance: { resource: 'deployments', module: 'patches' }, access: { module: 'access' }, sessions: { module: 'access' }, observations: { module: 'assets' },
  timeline: { module: 'incidents' }, actions: { resource: 'response_actions', module: 'incidents' }, playbook: { module: 'incidents' },
  exceptions: { resource: 'vuln_exceptions', module: 'vulns' }, advisory: { resource: 'vendor_advisories', module: 'vulns' },
  approvals: { resource: 'approvals', module: 'tasks' }, window: { resource: 'maintenance_windows', module: 'patches' }, dependencies: { module: 'assets' },
  rule: { resource: 'detection_rules', module: 'threats' }, findings: { resource: 'audit_findings', module: 'compliance' }, policies: { resource: 'policies', module: 'compliance' },
};

/** Filter a `related` payload to what the user may read and register citations for linked records. */
export function filterRelated(env: ToolEnv, parent: ResourceDef, related: Record<string, any>) {
  const out: Record<string, any> = {};
  const hidden: string[] = [];
  for (const [key, value] of Object.entries(related ?? {})) {
    const m = RELATED_MAP[key] ?? { module: parent.module };
    if (!canUseModule(env.auth, env.settings, m.module)) { hidden.push(key); continue; }
    const rows = Array.isArray(value) ? value.slice(0, 15) : value;
    if (m.resource && Array.isArray(rows)) {
      let def: ResourceDef | null = null;
      try { def = getResource(m.resource); } catch { def = null; }
      if (def) for (const r of rows) if (r?.id) citeRow(env, def, r);
    } else if (m.resource && rows && typeof rows === 'object' && (rows as any).id) {
      try { citeRow(env, getResource(m.resource), rows); } catch { /* ignore */ }
    }
    out[key] = sanitize(rows);
    if (Array.isArray(value) && value.length > 15) out[`${key}_truncated`] = `${value.length - 15} more not shown`;
  }
  return { related: out, hidden };
}
