import { siteClause, type AuthCtx } from '../../auth/context.js';
import { one, q } from '../../db/index.js';
import { humanize, type DocColumn, type DocKpi } from '../../exports/doc.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { getResource, iterateResource } from '../../resources/engine.js';
import type { FilterValue } from '../../resources/types.js';
import type { BuildCtx, FilterSpec, PeriodInfo, ReportFilters } from './types.js';

/** Hard ceiling on rows pulled into a single report dataset (the Excel output contains all of them). */
export const MAX_ROWS = 20_000;
/** Rows shown per table in the on-screen preview. */
export const PREVIEW_ROWS = 25;
/** Rows per table in the PDF; Excel always contains all rows. */
export const PDF_ROWS = 1_500;

export const SEVERITY_OPTS = ['critical', 'high', 'medium', 'low', 'info'].map((v) => ({ value: v, label: humanize(v) }));
export const SEV4_OPTS = SEVERITY_OPTS.slice(0, 4);
export const CRIT_OPTS = ['critical', 'high', 'medium', 'low', 'unknown'].map((v) => ({ value: v, label: humanize(v) }));
export const opts = (values: string[]) => values.map((v) => ({ value: v, label: humanize(v) }));

export const F = {
  site: { key: 'site', label: 'Site' } as FilterSpec,
  plant: { key: 'plant', label: 'Plant', help: 'Applies to asset-level data; other records are filtered to the plant’s site.' } as FilterSpec,
  zone: { key: 'zone', label: 'Zone' } as FilterSpec,
  group: { key: 'asset_group', label: 'Asset group', help: 'Static group membership.' } as FilterSpec,
  category: { key: 'category', label: 'Asset category' } as FilterSpec,
  vendor: { key: 'vendor', label: 'Vendor' } as FilterSpec,
  severity: (o = SEVERITY_OPTS): FilterSpec => ({ key: 'severity', label: 'Severity', options: o }),
  criticality: { key: 'criticality', label: 'Asset criticality', options: CRIT_OPTS } as FilterSpec,
  owner: { key: 'owner', label: 'Owner' } as FilterSpec,
  status: (values: string[]): FilterSpec => ({ key: 'status', label: 'Status', options: opts(values) }),
  period: { key: 'period', label: 'Reporting period' } as FilterSpec,
};

export function resolvePeriod(p?: string): PeriodInfo {
  const map: Record<string, [number | null, string]> = {
    '7d': [7, 'Last 7 days'], '30d': [30, 'Last 30 days'], '90d': [90, 'Last 90 days'], '12m': [365, 'Last 12 months'], all: [null, 'All time'],
  };
  const [days, label] = map[p ?? '30d'] ?? map['30d'];
  return { key: p && map[p] ? p : '30d', days, from: days ? new Date(Date.now() - days * 86400_000) : null, label };
}

const RECURSIVE_SITES = `WITH RECURSIVE t AS (SELECT id FROM sites WHERE id = $1 AND org_id = $2 UNION ALL SELECT s.id FROM sites s JOIN t ON s.parent_id = t.id) SELECT id FROM t`;

/** Narrow the principal's site scope to a site (and its descendants), never widening it. */
export async function narrowToSite(auth: AuthCtx, siteId: string): Promise<AuthCtx> {
  const ids = (await q<{ id: string }>(RECURSIVE_SITES, [siteId, auth.orgId])).map((r) => r.id);
  if (!ids.length) throw badRequest('The selected site does not exist');
  const scope = auth.siteScope ? ids.filter((i) => auth.siteScope!.includes(i)) : ids;
  if (!scope.length) throw forbidden('The selected site is outside your access scope');
  return { ...auth, siteScope: scope };
}

/** The top-level site that contains a plant/area. */
export async function rootSiteOf(orgId: string, id: string): Promise<string | null> {
  const r = await one<{ id: string }>(`WITH RECURSIVE up AS (SELECT id, parent_id, kind FROM sites WHERE id = $1 AND org_id = $2
      UNION ALL SELECT s.id, s.parent_id, s.kind FROM sites s JOIN up ON s.id = up.parent_id) SELECT id FROM up WHERE parent_id IS NULL LIMIT 1`, [id, orgId]);
  return r?.id ?? null;
}

/** Fetch rows of a resource through the resource engine (tenant + site scope + filter validation). */
export async function fetchRows<T = any>(ctx: BuildCtx, resource: string, filters: Record<string, FilterValue | undefined> = {}, opts: { sort?: string; ids?: string[]; max?: number } = {}) {
  const def = getResource(resource);
  if (!ctx.auth.permissions.has(`${def.module}:read`)) throw forbidden(`Missing permission: ${def.module}:read`);
  const clean = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length))) as Record<string, FilterValue>;
  const rows: T[] = [];
  const max = opts.max ?? MAX_ROWS;
  for await (const batch of iterateResource(def, ctx.auth, { filters: clean, sort: opts.sort, ids: opts.ids }, 1000, max + 1)) {
    rows.push(...(batch as T[]));
  }
  const truncated = rows.length > max;
  return { rows: truncated ? rows.slice(0, max) : rows, truncated };
}

/** Common asset-dimension filters for resources that expose those columns. */
export function assetFilters(ctx: BuildCtx, cols: { zone?: string; category?: string; vendor?: string; criticality?: string; owner?: string; plant?: string } = {}) {
  const f = ctx.filters;
  const out: Record<string, FilterValue | undefined> = {};
  if (cols.zone && f.zone?.length) out[cols.zone] = f.zone;
  if (cols.category && f.category?.length) out[cols.category] = f.category;
  if (cols.vendor && f.vendor?.length) out[cols.vendor] = f.vendor;
  if (cols.criticality && f.criticality?.length) out[cols.criticality] = f.criticality;
  if (cols.owner && f.owner?.length) out[cols.owner] = f.owner;
  if (cols.plant && ctx.plantId) out[cols.plant] = [ctx.plantId];
  return out;
}

export const sinceFilter = (ctx: BuildCtx) => (ctx.period.from ? { gte: ctx.period.from.toISOString() } : undefined);

export function countBy<T>(rows: T[], key: (r: T) => unknown, order?: string[]) {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r);
    const label = k === null || k === undefined || k === '' ? 'unknown' : String(k);
    m.set(label, (m.get(label) ?? 0) + 1);
  }
  const out = [...m].map(([label, value]) => ({ label, value }));
  if (order) out.sort((a, b) => (order.indexOf(a.label) === -1 ? 99 : order.indexOf(a.label)) - (order.indexOf(b.label) === -1 ? 99 : order.indexOf(b.label)));
  else out.sort((a, b) => b.value - a.value);
  return out;
}

export const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'info', 'observation', 'unknown'];
export const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
export const fmtPct = (v: number | null) => (v === null ? 'No data' : `${v}%`);
export const n = (v: number) => v.toLocaleString('en-GB');
export const plural = (c: number, w: string, p?: string) => `${n(c)} ${c === 1 ? w : p ?? w + 's'}`;

export const kpi = (label: string, value: number | string | null, note?: string, tone?: DocKpi['tone']): DocKpi =>
  ({ label, value: value === null ? 'No data' : typeof value === 'number' ? n(value) : value, note, tone: value === null ? 'neutral' : tone });

export function pickColumns(all: DocColumn[], keys: string[]) {
  const byKey = new Map(all.map((c) => [c.key, c]));
  return keys.map((k) => byKey.get(k)).filter(Boolean) as DocColumn[];
}

export const daysBetween = (a: string | Date | null | undefined, b = new Date()) => (a ? Math.floor((b.getTime() - new Date(a).getTime()) / 86400_000) : null);

/** Data-source and freshness notes: collector heartbeats and inventory observation recency within scope. */
export async function freshnessNotes(ctx: BuildCtx): Promise<string[]> {
  const p: unknown[] = [ctx.auth.orgId];
  const sc = siteClause(ctx.auth, 'site_id', p);
  const cols = await q<any>(`SELECT name, status, is_demo, last_heartbeat FROM collectors WHERE org_id = $1 AND ${sc} ORDER BY name`, p);
  const notes: string[] = [];
  if (!cols.length) notes.push('No passive collectors are registered for the selected scope; asset and network data come from imports and manual records only.');
  else {
    const online = cols.filter((c) => c.status === 'online');
    const latest = cols.reduce((m, c) => (c.last_heartbeat && (!m || c.last_heartbeat > m) ? c.last_heartbeat : m), null as any);
    notes.push(`Collectors: ${online.length} of ${cols.length} online${latest ? `; most recent heartbeat ${fmtDt(latest, ctx.brand.timezone)}` : ''}.`);
    const offline = cols.filter((c) => c.status !== 'online');
    if (offline.length) notes.push(`Not reporting: ${offline.map((c) => `${c.name} (${humanize(c.status)}${c.last_heartbeat ? `, last heartbeat ${fmtDt(c.last_heartbeat, ctx.brand.timezone)}` : ', never connected'})`).join('; ')}. Data from these sources may be stale.`);
    if (cols.some((c) => c.is_demo)) notes.push('Some collectors are demonstration collectors producing synthetic data.');
  }
  notes.push(`All dates and times are shown in ${ctx.brand.timezone}. Data was queried live at generation time with the requester’s permissions and site scope.`);
  notes.push('Missing values are shown as “—” and mean unknown — they are never treated as healthy.');
  return notes;
}

export async function snapshotNote(orgId: string) {
  const r = await one<any>(`SELECT min(day) AS first, max(day) AS last, count(DISTINCT day)::int AS days FROM metric_snapshots WHERE org_id = $1 AND site_id IS NULL AND metric = 'posture_score'`, [orgId]);
  if (!r?.days) return 'No daily KPI snapshots have been recorded yet, so no historical trend is shown.';
  return `Trends use ${r.days} recorded daily snapshot(s) between ${fmtD(r.first)} and ${fmtD(r.last)}; days without a snapshot are left as gaps.`;
}

export const fmtDt = (v: any, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(v));
export const fmtD = (v: any) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(v));

/** Human-readable applied-filter list for the report header (names resolved; ids never shown). */
export async function describeFilters(auth: AuthCtx, f: ReportFilters, period: PeriodInfo, specs: FilterSpec[]) {
  const out: { label: string; value: string }[] = [];
  const has = (k: string) => specs.some((s) => s.key === k);
  const names = async (table: string, ids: string[], col = 'name') =>
    ids.length ? (await q<any>(`SELECT ${col} AS n FROM ${table} WHERE org_id = $1 AND id = ANY($2::uuid[])`, [auth.orgId, ids])).map((r) => r.n).join(', ') : '';
  if (f.site && has('site')) out.push({ label: 'Site', value: await names('sites', [f.site]) || 'Unknown site' });
  if (f.plant && has('plant')) out.push({ label: 'Plant', value: await names('sites', [f.plant]) || 'Unknown plant' });
  if (f.zone?.length && has('zone')) out.push({ label: 'Zone', value: await names('zones', f.zone) });
  if (f.asset_group && has('asset_group')) out.push({ label: 'Asset group', value: await names('asset_groups', [f.asset_group]) });
  if (f.category?.length && has('category')) out.push({ label: 'Asset category', value: await names('asset_categories', f.category) });
  if (f.vendor?.length && has('vendor')) out.push({ label: 'Vendor', value: f.vendor.join(', ') });
  if (f.severity?.length && has('severity')) out.push({ label: 'Severity', value: f.severity.map(humanize).join(', ') });
  if (f.criticality?.length && has('criticality')) out.push({ label: 'Asset criticality', value: f.criticality.map(humanize).join(', ') });
  if (f.owner?.length && has('owner')) {
    const r = await q<any>(`SELECT u.name FROM users u JOIN memberships m ON m.user_id = u.id AND m.org_id = $1 WHERE u.id = ANY($2::uuid[])`, [auth.orgId, f.owner]);
    out.push({ label: 'Owner', value: r.map((x) => x.name).join(', ') });
  }
  if (f.status?.length && has('status')) out.push({ label: 'Status', value: f.status.map(humanize).join(', ') });
  if (has('period')) out.push({ label: 'Reporting period', value: period.label });
  if (!auth.siteScope) out.push({ label: 'Site scope', value: 'All authorised sites' });
  else {
    const r = await q<any>(`SELECT name, kind FROM sites WHERE org_id = $1 AND id = ANY($2::uuid[]) ORDER BY (kind = 'site') DESC, name`, [auth.orgId, auth.siteScope]);
    const top = r.filter((x) => x.kind === 'site').map((x) => x.name);
    out.push({ label: 'Site scope', value: top.length ? top.join(', ') : r.slice(0, 5).map((x) => x.name).join(', ') || 'No accessible sites' });
  }
  return out;
}
