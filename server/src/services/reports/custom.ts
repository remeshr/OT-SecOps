import { z } from 'zod';
import type { AuthCtx } from '../../auth/context.js';
import { orgBranding } from '../../auth/principal.js';
import { one, q } from '../../db/index.js';
import { humanize, type ColType, type DocChart, type DocColumn, type DocKpi, type ReportDoc } from '../../exports/doc.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { allResources, buildOrder, buildWhere, getResource } from '../../resources/engine.js';
import type { FieldDef, FilterValue, ResourceDef } from '../../resources/types.js';
import { describeFilters, resolvePeriod } from './helpers.js';

/**
 * Custom reports: a user-defined dataset over any permitted resource (columns, filters, group-by, aggregation, chart).
 *
 * Security model
 *  - Every identifier (source, column, filter, group-by, aggregate, sort field) is whitelisted against the resource's
 *    field metadata before it reaches SQL; values are always bound parameters.
 *  - Rows are read through the resource engine's WHERE builder with the caller's principal, so tenant isolation,
 *    site scope and filter validation are identical to the rest of the product.
 *  - Preview requires reports:read + <module>:read; generation additionally requires reports:export + <module>:export.
 */

/** Platform internals that make no sense (or are too sensitive) as report sources. */
const DENY = new Set(['jobs', 'files', 'api_keys', 'email_log', 'report_templates', 'report_schedules', 'roles']);
const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
/** Timestamp columns present on every v_* view (not part of field metadata). */
const SYNTHETIC: Record<string, FieldDef> = {
  created_at: { label: 'Created', type: 'datetime', sort: true },
  updated_at: { label: 'Last updated', type: 'datetime', sort: true },
};
export const CHART_TYPES = ['pie', 'donut', 'bar', 'hbar', 'line', 'table'] as const;
export const AGG_FNS = ['count', 'sum', 'avg', 'min', 'max'] as const;
export const DATE_BUCKETS = ['day', 'week', 'month', 'quarter', 'year'] as const;
const FILTER_OPS = ['eq', 'neq', 'in', 'nin', 'contains', 'gte', 'lte', 'gt', 'lt', 'isnull', 'notnull', 'has'] as const;
export const MAX_DETAIL_ROWS = 10_000;
const PREVIEW_DETAIL_ROWS = 100;
const MAX_GROUPS_SCANNED = 1_000;

const ident = z.string().regex(IDENT, 'Invalid field name');
const scalar = z.union([z.string().max(300), z.number().finite(), z.boolean()]);
const filterValue = z.union([
  scalar,
  z.array(z.union([z.string().max(300), z.number().finite()])).max(200),
  z.partialRecord(z.enum(FILTER_OPS), z.union([scalar, z.array(z.union([z.string().max(300), z.number().finite()])).max(200)])),
]);

export const CustomDefinitionSchema = z.object({
  source: ident,
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).nullable().optional(),
  columns: z.array(ident).min(1).max(30),
  filters: z.record(ident, filterValue).default({}),
  q: z.string().trim().max(200).optional(),
  groupBy: ident.nullable().optional(),
  dateBucket: z.enum(DATE_BUCKETS).optional(),
  aggregate: z.object({ fn: z.enum(AGG_FNS), field: ident.nullable().optional() }).default({ fn: 'count' }),
  chart: z.enum(CHART_TYPES).default('donut'),
  sort: z.object({ field: ident, dir: z.enum(['asc', 'desc']) }).nullable().optional(),
  limit: z.number().int().min(1).max(MAX_DETAIL_ROWS).default(500),
  topN: z.number().int().min(3).max(50).default(12),
});
export type CustomDefinition = z.infer<typeof CustomDefinitionSchema>;

// ------------------------------------------------------------------------------------------------
// Field capabilities (derived from resource metadata — the single source of truth for the whitelist)

interface FieldInfo { key: string; label: string; type: string; enum?: readonly string[]; ref?: string; labelField?: string; arrayOf?: string;
  column: boolean; groupable: boolean; numeric: boolean; filterable: boolean; sortable: boolean }

function fieldsOf(def: ResourceDef): FieldInfo[] {
  const out: FieldInfo[] = [];
  const all: [string, FieldDef][] = [...Object.entries(def.fields), ...Object.entries(SYNTHETIC).filter(([k]) => !def.fields[k])];
  for (const [key, f] of all) {
    if (f.sensitive || !IDENT.test(key)) continue;
    const synthetic = !def.fields[key];
    const column = !f.noExport && !['json', 'uuid', 'ref'].includes(f.type) && !(f.type === 'array' && f.arrayOf === 'uuid');
    const groupable = (!!f.filter || synthetic) && ['enum', 'text', 'bool', 'integer', 'ref', 'date', 'datetime', 'array'].includes(f.type) && !(f.type === 'array' && f.arrayOf === 'uuid');
    out.push({
      key, label: f.label, type: f.type, enum: f.enum, ref: f.ref, labelField: f.labelField && def.fields[f.labelField] ? f.labelField : undefined, arrayOf: f.arrayOf,
      column, groupable, numeric: f.type === 'number' || f.type === 'integer', filterable: !!f.filter || synthetic, sortable: f.sort !== false && f.type !== 'json',
    });
  }
  return out;
}

const colType = (f: FieldInfo): ColType =>
  f.type === 'longtext' || f.type === 'ref' || f.type === 'uuid' || f.type === 'json' ? 'text' : f.type === 'integer' ? 'number' : f.type as ColType;

export const eligibleSource = (d: ResourceDef) => !DENY.has(d.name);

/** Sources and their field capabilities for the builder UI (only resources the caller may read). */
export function customSources(a: AuthCtx) {
  return allResources()
    .filter((d) => eligibleSource(d) && a.permissions.has(`${d.module}:read`))
    .map((d) => ({
      name: d.name, label: d.label, plural: d.plural, module: d.module, description: d.description ?? null, route: d.route ?? null,
      titleField: d.titleField, defaultSort: d.defaultSort ?? null, canExport: a.permissions.has(`${d.module}:export`),
      fields: fieldsOf(d),
    }))
    .sort((x, y) => x.plural.localeCompare(y.plural));
}

// ------------------------------------------------------------------------------------------------
// Validation

interface Resolved {
  def: ResourceDef;
  fields: Map<string, FieldInfo>;
  columns: DocColumn[];
  engineFilters: Record<string, FilterValue>;
  extra: { sql: string; values: unknown[] }[];
  group: FieldInfo | null;
  bucket: (typeof DATE_BUCKETS)[number];
  aggField: FieldInfo | null;
  sort: string | undefined;
}

export function assertCustomAccess(a: AuthCtx, source: string, mode: 'read' | 'export') {
  const def = getResource(source);
  if (!eligibleSource(def)) throw badRequest(`“${def.plural}” cannot be used as a report source`);
  if (!a.permissions.has('reports:read')) throw forbidden('You need the “reports:read” permission');
  if (!a.permissions.has(`${def.module}:read`)) throw forbidden(`You need the “${def.module}:read” permission to report on ${def.plural.toLowerCase()}`);
  if (mode === 'export') {
    if (!a.permissions.has('reports:export')) throw forbidden('Generating files requires the “reports:export” permission');
    if (!a.permissions.has(`${def.module}:export`)) throw forbidden(`You need the “${def.module}:export” permission to export ${def.plural.toLowerCase()}`);
  }
  return def;
}

function resolve(a: AuthCtx, d: CustomDefinition, mode: 'read' | 'export'): Resolved {
  const def = assertCustomAccess(a, d.source, mode);
  const fields = new Map(fieldsOf(def).map((f) => [f.key, f]));
  const need = (key: string, what: string, ok: (f: FieldInfo) => boolean) => {
    const f = fields.get(key);
    if (!f || !ok(f)) throw badRequest(`“${key}” cannot be used as ${what} for ${def.plural.toLowerCase()}`);
    return f;
  };
  const columns = [...new Set(d.columns)].map((k) => { const f = need(k, 'a column', (x) => x.column); return { key: k, label: f.label, type: colType(f) }; });

  // Filters: real fields go through the engine (which re-validates); synthetic timestamps get range conditions here.
  const engineFilters: Record<string, FilterValue> = {};
  const extra: Resolved['extra'] = [];
  for (const [k, v] of Object.entries(d.filters ?? {})) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    const f = need(k, 'a filter', (x) => x.filterable);
    if (def.fields[k]) { engineFilters[k] = v as FilterValue; continue; }
    if (typeof v !== 'object' || Array.isArray(v)) throw badRequest(`“${f.label}” only supports date ranges`);
    for (const [op, val] of Object.entries(v)) {
      const sym = { gte: '>=', lte: '<=', gt: '>', lt: '<' }[op];
      if (!sym) throw badRequest(`“${f.label}” only supports date ranges`);
      if (val === '' || val == null) continue;
      if (typeof val !== 'string' || Number.isNaN(new Date(val).getTime())) throw badRequest(`Invalid date for “${f.label}”`);
      extra.push({ sql: `t.${k} ${sym} $?::timestamptz`, values: [val] });
    }
  }
  const group = d.groupBy ? need(d.groupBy, 'a group-by field', (x) => x.groupable) : null;
  const aggField = d.aggregate.fn === 'count' ? null : need(d.aggregate.field ?? '', 'a numeric measure', (x) => x.numeric);
  if (d.aggregate.fn !== 'count' && !d.aggregate.field) throw badRequest('Choose a numeric field to aggregate');
  let sort: string | undefined;
  if (d.sort) { need(d.sort.field, 'a sort field', (x) => x.sortable); sort = `${d.sort.dir === 'desc' ? '-' : ''}${d.sort.field}`; }
  return { def, fields, columns, engineFilters, extra, group, bucket: d.dateBucket ?? 'month', aggField, sort };
}

/** Parse + validate a definition (used before saving templates or schedules). */
export function validateCustomDefinition(a: AuthCtx, raw: unknown, mode: 'read' | 'export' = 'read') {
  const d = CustomDefinitionSchema.parse(raw);
  resolve(a, d, mode);
  return d;
}

// ------------------------------------------------------------------------------------------------
// SQL composition (identifiers come only from the whitelist above; values are bound parameters)

function whereFor(a: AuthCtx, r: Resolved, d: CustomDefinition) {
  const { where, params } = buildWhere(r.def, a, { filters: r.engineFilters, q: d.q });
  const parts = [where];
  for (const x of r.extra) {
    let sql = x.sql;
    for (const v of x.values) { params.push(v); sql = sql.replace('$?', `$${params.length}`); }
    parts.push(sql);
  }
  return { where: parts.join(' AND '), params };
}

function groupExpr(r: Resolved) {
  const g = r.group!;
  if (g.type === 'date' || g.type === 'datetime') return { key: `to_char(date_trunc('${r.bucket}', t.${g.key}::timestamp), 'YYYY-MM-DD')`, from: '' };
  if (g.type === 'array') return { key: `g.v::text`, from: ` LEFT JOIN LATERAL unnest(t.${g.key}) AS g(v) ON true` };
  return { key: `t.${g.key}::text`, from: '' };
}

/** Condition restricting rows to one group (drill-down from a chart slice). */
function drillCondition(r: Resolved, value: string | null, params: unknown[]) {
  const g = r.group!;
  if (value === null) {
    if (g.type === 'array') return `(t.${g.key} IS NULL OR cardinality(t.${g.key}) = 0)`;
    return `t.${g.key} IS NULL`;
  }
  params.push(value);
  const p = `$${params.length}`;
  if (g.type === 'array') return `${p}::text = ANY(t.${g.key}::text[])`;
  if (g.type === 'date' || g.type === 'datetime') return `to_char(date_trunc('${r.bucket}', t.${g.key}::timestamp), 'YYYY-MM-DD') = ${p}`;
  return `t.${g.key}::text = ${p}`;
}

const aggSql = (r: Resolved, fn: CustomDefinition['aggregate']['fn']) => (fn === 'count' ? 'count(*)' : `${fn}(t.${r.aggField!.key}::numeric)`);
const toNum = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);

export interface CustomGroup { key: string | null; label: string; value: number }

function bucketLabel(key: string, bucket: Resolved['bucket']) {
  const d = new Date(`${key}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return key;
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
  switch (bucket) {
    case 'year': return fmt({ year: 'numeric' });
    case 'quarter': return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
    case 'month': return fmt({ month: 'short', year: 'numeric' });
    case 'week': return `Week of ${fmt({ day: '2-digit', month: 'short', year: 'numeric' })}`;
    default: return fmt({ day: '2-digit', month: 'short', year: 'numeric' });
  }
}

async function aggregateGroups(a: AuthCtx, r: Resolved, d: CustomDefinition) {
  const { where, params } = whereFor(a, r, d);
  const agg = aggSql(r, d.aggregate.fn);
  const overallRow = await one<any>(`SELECT count(*)::int AS n${d.aggregate.fn === 'count' ? '' : `, ${agg} AS v`} FROM ${r.def.view} t WHERE ${where}`, params);
  const records = overallRow?.n ?? 0;
  const overall = d.aggregate.fn === 'count' ? records : toNum(overallRow?.v);
  if (!r.group) return { groups: [] as CustomGroup[], other: null as number | null, records, overall, groupCount: 0 };

  const g = groupExpr(r);
  const label = r.group.labelField ? `, max(t.${r.group.labelField}) AS l` : '';
  const rows = await q<any>(`SELECT ${g.key} AS k${label}, ${agg} AS v FROM ${r.def.view} t${g.from} WHERE ${where} GROUP BY 1 ORDER BY v DESC NULLS LAST LIMIT ${MAX_GROUPS_SCANNED}`, params);
  let groups: CustomGroup[] = rows.map((x) => ({
    key: x.k ?? null,
    label: x.k == null ? 'Unknown' : r.group!.type === 'date' || r.group!.type === 'datetime' ? bucketLabel(x.k, r.bucket) : r.group!.type === 'bool' ? (x.k === 'true' ? 'Yes' : 'No') : String(x.l ?? x.k),
    value: toNum(x.v) ?? 0,
  }));
  const isTime = r.group.type === 'date' || r.group.type === 'datetime';
  if (isTime) groups.sort((x, y) => (x.key ?? '9999').localeCompare(y.key ?? '9999'));
  else if (r.group.enum) groups.sort((x, y) => (x.key === null ? 1 : y.key === null ? -1 : r.group!.enum!.indexOf(x.key) - r.group!.enum!.indexOf(y.key)));
  else groups.sort((x, y) => y.value - x.value);
  const groupCount = groups.length;
  let other: number | null = null;
  const cap = isTime ? 60 : d.topN;
  if (groups.length > cap) {
    const kept = isTime ? groups.slice(-cap) : [...groups].sort((x, y) => y.value - x.value).slice(0, cap);
    const keptKeys = new Set(kept.map((x) => x.key));
    const rest = groups.filter((x) => !keptKeys.has(x.key));
    if (d.aggregate.fn === 'count' || d.aggregate.fn === 'sum') other = toNum(rest.reduce((s, x) => s + x.value, 0));
    groups = groups.filter((x) => keptKeys.has(x.key));
  }
  return { groups, other, records, overall, groupCount };
}

async function detailRows(a: AuthCtx, r: Resolved, d: CustomDefinition, max: number, drill?: { value: string | null }) {
  const { where, params } = whereFor(a, r, d);
  let w = where;
  if (drill && r.group) w += ` AND ${drillCondition(r, drill.value, params)}`;
  const cols = ['id', ...r.columns.map((c) => c.key).filter((k) => k !== 'id')];
  const [{ n }] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM ${r.def.view} t WHERE ${w}`, params);
  const rows = await q<any>(`SELECT ${cols.map((k) => `t.${k}`).join(', ')} FROM ${r.def.view} t WHERE ${w} ORDER BY ${buildOrder(r.def, r.sort)} LIMIT ${Math.min(max, MAX_DETAIL_ROWS)}`, params);
  return { rows, matched: n };
}

const valueLabel = (r: Resolved, d: CustomDefinition) =>
  d.aggregate.fn === 'count' ? 'Records' : `${{ sum: 'Total', avg: 'Average', min: 'Minimum', max: 'Maximum' }[d.aggregate.fn]} ${r.aggField!.label.toLowerCase()}`;

// ------------------------------------------------------------------------------------------------
// Public API

/** Interactive preview: groups for the chart + a capped detail table (optionally drilled into one group). */
export async function previewCustom(a: AuthCtx, raw: unknown, drill?: { value: string | null }) {
  const d = CustomDefinitionSchema.parse(raw);
  const r = resolve(a, d, 'read');
  const agg = await aggregateGroups(a, r, d);
  const detail = await detailRows(a, r, d, Math.min(d.limit, PREVIEW_DETAIL_ROWS), drill);
  return {
    definition: d,
    source: { name: r.def.name, label: r.def.label, plural: r.def.plural, route: r.def.route ?? null },
    group: r.group ? { key: r.group.key, label: r.group.label, type: r.group.type, bucket: r.group.type === 'date' || r.group.type === 'datetime' ? r.bucket : null } : null,
    valueLabel: valueLabel(r, d),
    ...agg,
    columns: r.columns,
    rows: detail.rows,
    matched: detail.matched,
    shown: detail.rows.length,
    limit: d.limit,
    canExport: a.permissions.has('reports:export') && a.permissions.has(`${r.def.module}:export`),
    generatedAt: new Date().toISOString(),
  };
}

/** Build the full ReportDoc used by every output format. */
export async function buildCustomDoc(a: AuthCtx, raw: unknown, opts: { generatedBy?: string; mode?: 'read' | 'export' } = {}): Promise<{ doc: ReportDoc; rowCount: number; module: string; source: string }> {
  const d = CustomDefinitionSchema.parse(raw);
  const r = resolve(a, d, opts.mode ?? 'export');
  const brand = await orgBranding(a.orgId);
  const agg = await aggregateGroups(a, r, d);
  const detail = await detailRows(a, r, d, d.limit);
  const vLabel = valueLabel(r, d);
  const fmtN = (v: number | null) => (v === null ? 'No data' : v.toLocaleString('en-GB'));

  const chartData = [...agg.groups.map((g) => ({ label: g.label, value: g.value })), ...(agg.other ? [{ label: 'Other', value: agg.other }] : [])];
  const chartTitle = r.group ? `${vLabel} by ${r.group.label.toLowerCase()}` : vLabel;
  const charts: DocChart[] = r.group && d.chart !== 'table' && chartData.length
    ? [{ title: chartTitle, type: d.chart as DocChart['type'], data: chartData, note: agg.groupCount > agg.groups.length ? `Top ${agg.groups.length} of ${agg.groupCount} groups${agg.other !== null ? '; the rest are combined as “Other”' : ''}.` : undefined }]
    : [];
  const top = [...agg.groups].sort((x, y) => y.value - x.value)[0];
  const totalForShare = chartData.reduce((s, x) => s + x.value, 0);

  const kpis: DocKpi[] = [{ label: `${r.def.plural} matched`, value: fmtN(agg.records) }];
  if (d.aggregate.fn !== 'count') kpis.push({ label: vLabel, value: fmtN(agg.overall as number | null) });
  if (r.group) {
    kpis.push({ label: `${r.group.label} groups`, value: fmtN(agg.groupCount) });
    if (top) kpis.push({ label: `Largest group`, value: top.label, note: `${fmtN(top.value)}${d.aggregate.fn === 'count' || d.aggregate.fn === 'sum' ? ` (${Math.round((top.value / (totalForShare || 1)) * 100)}%)` : ''}` });
  }
  kpis.push({ label: 'Rows in detail table', value: fmtN(detail.rows.length), note: detail.matched > detail.rows.length ? `of ${fmtN(detail.matched)} (row limit ${fmtN(d.limit)})` : undefined });

  const summary = [
    `${fmtN(agg.records)} ${r.def.plural.toLowerCase()} match the report filters within your authorised scope.`,
    ...(d.aggregate.fn !== 'count' ? [`${vLabel}: ${fmtN(agg.overall as number | null)}.`] : []),
    ...(r.group && top ? [`Grouped by ${r.group.label.toLowerCase()} into ${fmtN(agg.groupCount)} group(s); the largest is “${top.label}” with ${fmtN(top.value)}.`] : []),
    ...(detail.matched > detail.rows.length ? [`The detail table is limited to ${fmtN(detail.rows.length)} of ${fmtN(detail.matched)} rows by the report’s row limit.`] : []),
  ];

  // Human-readable filters: names for ref values, labels for fields; ids are resolved where possible.
  const filterLabels: { label: string; value: string }[] = [{ label: 'Data source', value: r.def.plural }];
  for (const [k, v] of Object.entries(d.filters ?? {})) {
    const f = r.fields.get(k);
    if (!f) continue;
    filterLabels.push({ label: f.label, value: await describeFilterValue(a, f, v) });
  }
  if (d.q) filterLabels.push({ label: 'Search', value: d.q });
  if (r.group) filterLabels.push({ label: 'Grouped by', value: `${r.group.label}${r.group.type === 'date' || r.group.type === 'datetime' ? ` (${r.bucket})` : ''}` });
  if (d.sort) filterLabels.push({ label: 'Sorted by', value: `${r.fields.get(d.sort.field)?.label ?? d.sort.field} (${d.sort.dir === 'desc' ? 'descending' : 'ascending'})` });
  const scope = await describeFilters(a, {}, resolvePeriod('all'), []);
  filterLabels.push(...scope);

  const latest = detail.rows.reduce((m: any, x: any) => (x.updated_at && (!m || x.updated_at > m) ? x.updated_at : m), null);
  const tables = [
    ...(r.group ? [{ title: `${chartTitle} — breakdown`, columns: [{ key: 'label', label: r.group.label }, { key: 'value', label: vLabel, type: 'number' as const }, { key: 'share', label: 'Share', type: 'percent' as const }],
      rows: chartData.map((x) => ({ ...x, share: d.aggregate.fn === 'count' || d.aggregate.fn === 'sum' ? (x.value / (totalForShare || 1)) * 100 : null })) }] : []),
    { title: `${r.def.plural} — detail`, columns: r.columns, rows: detail.rows, truncatedFrom: detail.matched > detail.rows.length ? detail.matched : undefined },
  ];
  // Detail first so it becomes the "Detailed Data" sheet in Excel.
  tables.reverse();

  const doc: ReportDoc = {
    title: d.title,
    subtitle: d.description || `Custom report on ${r.def.plural.toLowerCase()}${r.group ? `, grouped by ${r.group.label.toLowerCase()}` : ''}.`,
    period: 'Current state',
    orgName: brand.orgName, productName: brand.productName, primaryColor: brand.primaryColor,
    generatedAt: new Date(), timezone: brand.timezone, generatedBy: opts.generatedBy ?? a.name, isDemo: brand.isDemo,
    filters: filterLabels,
    executiveSummary: summary,
    kpis,
    charts,
    tables,
    dataNotes: [
      `Source: ${brand.productName} ${r.def.plural.toLowerCase()} register, queried live at generation time with the requester’s permissions and site scope.`,
      latest ? `Most recent record update in the detail table: ${new Date(latest).toISOString()}.` : 'No record timestamps available in the detail table.',
      ...(r.group && (r.group.type === 'date' || r.group.type === 'datetime') ? ['Date groups are calculated in UTC.'] : []),
      'Missing values are shown as “—” (or “Unknown” in charts) and mean unknown — they are never treated as healthy.',
    ],
    confidentiality: brand.confidentiality,
    landscape: r.columns.length > 6,
  };
  return { doc, rowCount: detail.rows.length, module: r.def.module, source: r.def.name };
}

async function describeFilterValue(a: AuthCtx, f: FieldInfo, v: unknown): Promise<string> {
  const list = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : x == null ? [] : [String(x)]);
  const names = async (ids: string[]) => {
    if (!f.ref || !ids.length) return ids;
    try {
      const def = getResource(f.ref);
      const valid = ids.filter((i) => /^[0-9a-f-]{36}$/i.test(i));
      if (!valid.length) return ids;
      const rows = await q<any>(`SELECT id, ${def.titleField} AS n FROM ${def.view} WHERE org_id = $1 AND id = ANY($2::uuid[])`, [a.orgId, valid]);
      return ids.map((i) => (i === '__null__' ? 'None' : rows.find((r) => r.id === i)?.n ?? 'Unknown'));
    } catch { return ids; }
  };
  const show = async (x: unknown) => (await names(list(x))).map((s) => (f.type === 'enum' ? humanize(s) : s === '__null__' ? 'None' : s)).join(', ');
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const parts: string[] = [];
    const words: Record<string, string> = { eq: 'is', neq: 'is not', in: 'is any of', nin: 'is none of', contains: 'contains', gte: 'from', lte: 'to', gt: 'after', lt: 'before', has: 'includes' };
    for (const [op, val] of Object.entries(v)) {
      if (op === 'isnull') parts.push('is empty');
      else if (op === 'notnull') parts.push('is set');
      else parts.push(`${words[op] ?? op} ${await show(val)}`);
    }
    return parts.join(' and ');
  }
  return show(v);
}

/** Load a saved custom template (report_type 'custom'); the definition lives in report_templates.filters. */
export async function loadCustomTemplate(orgId: string, id: string) {
  const t = await one<any>(`SELECT * FROM report_templates WHERE id = $1 AND org_id = $2`, [id, orgId]);
  if (!t) throw notFound('Custom report not found');
  if (t.report_type !== 'custom') throw badRequest('This template is not a custom report');
  return { template: t, definition: CustomDefinitionSchema.parse({ ...(t.filters ?? {}), title: t.filters?.title || t.name }) };
}

// ------------------------------------------------------------------------------------------------
// Overview widgets for the reports dashboard (each only when the caller can read the source)

const OVERVIEW: { key: string; title: string; source: string; groupBy: string; chart: CustomDefinition['chart']; filters?: Record<string, FilterValue>; href: string }[] = [
  { key: 'open_vulns', title: 'Open findings by severity', source: 'vulnerabilities', groupBy: 'severity', chart: 'donut', filters: { status: ['open', 'triaged', 'in_remediation'] }, href: '/vulnerabilities' },
  { key: 'assets_category', title: 'Assets by category', source: 'assets', groupBy: 'category_id', chart: 'pie', href: '/assets' },
  { key: 'tasks_status', title: 'Tasks by status', source: 'tasks', groupBy: 'status', chart: 'donut', href: '/tasks' },
  { key: 'alerts_severity', title: 'Alerts by severity', source: 'alerts', groupBy: 'severity', chart: 'bar', filters: { status: ['new', 'acknowledged', 'investigating', 'escalated'] }, href: '/threats/alerts' },
  { key: 'risks_rating', title: 'Risks by rating', source: 'risks', groupBy: 'rating', chart: 'pie', filters: { status: ['identified', 'open', 'treatment_in_progress', 'accepted'] }, href: '/risks' },
  { key: 'assets_criticality', title: 'Assets by criticality', source: 'assets', groupBy: 'criticality', chart: 'hbar', href: '/assets' },
];

export async function reportsOverview(a: AuthCtx) {
  const widgets = [];
  for (const w of OVERVIEW) {
    let def: ResourceDef;
    try { def = getResource(w.source); } catch { continue; }
    if (!a.permissions.has(`${def.module}:read`) || !def.fields[w.groupBy]) continue;
    try {
      const d = CustomDefinitionSchema.parse({ source: w.source, title: w.title, columns: [def.titleField], groupBy: w.groupBy, chart: w.chart, filters: w.filters ?? {}, topN: 8 });
      const r = resolve(a, d, 'read');
      const agg = await aggregateGroups(a, r, d);
      widgets.push({ key: w.key, title: w.title, chart: w.chart, source: w.source, groupBy: w.groupBy, filters: w.filters ?? {}, href: w.href,
        total: agg.records, groups: agg.groups, other: agg.other });
    } catch { /* a widget never breaks the dashboard */ }
  }
  const p: unknown[] = [a.orgId, a.userId];
  const counts = await one<any>(`SELECT
      (SELECT count(*) FROM report_templates WHERE org_id = $1 AND report_type = 'custom')::int AS custom_reports,
      (SELECT count(*) FROM report_schedules WHERE org_id = $1 AND status <> 'paused')::int AS active_schedules,
      (SELECT count(*) FROM report_schedules WHERE org_id = $1 AND status = 'failing')::int AS failing_schedules,
      (SELECT count(*) FROM jobs WHERE org_id = $1 AND user_id = $2 AND type IN ('report','export','scheduled_report') AND created_at > now() - interval '30 days')::int AS outputs_30d,
      (SELECT count(*) FROM files WHERE org_id = $1 AND created_by = $2 AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > now()) AND kind IN ('report','export'))::int AS files_available`, p);
  return { widgets, counts, generatedAt: new Date().toISOString() };
}
