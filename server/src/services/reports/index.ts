import { z } from 'zod';
import type { AuthCtx } from '../../auth/context.js';
import { orgBranding } from '../../auth/principal.js';
import { one, q } from '../../db/index.js';
import type { ReportDoc } from '../../exports/doc.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { DASHBOARD_REPORTS } from './dashboard-report.js';
import { EXECUTIVE_REPORTS } from './executive-reports.js';
import { EXPOSURE_REPORTS } from './exposure-reports.js';
import { GOVERNANCE_REPORTS } from './governance-reports.js';
import { describeFilters, narrowToSite, pickColumns, PDF_ROWS, PREVIEW_ROWS, resolvePeriod, rootSiteOf } from './helpers.js';
import { OPERATIONS_REPORTS } from './operations-reports.js';
import type { BuildCtx, ReportDefinition, ReportFilters, ReportInput } from './types.js';

export type { ReportFilters, ReportInput } from './types.js';

const ORDER = ['executive_posture', 'site_security', 'asset_inventory', 'vulnerability_exposure', 'remediation_progress', 'patch_readiness', 'segmentation',
  'alerts_incidents', 'access_reviews', 'config_drift', 'backup_coverage', 'risk_register', 'compliance_evidence', 'platform_health', 'dashboard_snapshot'];
export const REPORT_DEFS: ReportDefinition[] = [...EXECUTIVE_REPORTS, ...EXPOSURE_REPORTS, ...OPERATIONS_REPORTS, ...GOVERNANCE_REPORTS, ...DASHBOARD_REPORTS]
  .sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));

export function getReportDef(key: string) {
  const d = REPORT_DEFS.find((r) => r.key === key);
  if (!d) throw notFound(`Unknown report type: ${key}`);
  return d;
}

/** Fixed section keys; each table is also a section ("table:<key>"). */
export function sectionsFor(d: ReportDefinition) {
  return [
    { key: 'summary', label: 'Executive summary' },
    { key: 'kpis', label: 'Key indicators' },
    { key: 'charts', label: 'Charts' },
    { key: `table:${d.mainTable.key}`, label: d.mainTable.title },
    ...d.extraTables.map((t) => ({ key: `table:${t.key}`, label: t.title })),
    { key: 'recommendations', label: 'Recommendations' },
  ];
}

export const reportPermission = (d: ReportDefinition) => `${d.module}:read`;
export const canUseReport = (a: AuthCtx, d: ReportDefinition) => a.permissions.has('reports:read') && a.permissions.has(reportPermission(d));

export function catalogFor(a: AuthCtx) {
  return REPORT_DEFS.map((d) => ({
    key: d.key, name: d.name, module: d.module, category: d.category, description: d.description, audience: d.audience, hidden: !!d.hidden,
    permission: reportPermission(d), allowed: canUseReport(a, d), canExport: canUseReport(a, d) && a.permissions.has('reports:export'),
    filters: d.filters, sections: sectionsFor(d),
    columns: d.mainTable.columns.map((c) => ({ key: c.key, label: c.label })), defaultColumns: d.mainTable.defaultColumns,
  }));
}

const uuid = z.string().uuid();
const strArr = z.array(z.string().max(120)).max(200).optional();
export const FiltersSchema = z.object({
  site: uuid.nullable().optional(), plant: uuid.nullable().optional(), zone: z.array(uuid).max(100).optional(), asset_group: uuid.nullable().optional(),
  category: z.array(uuid).max(100).optional(), vendor: strArr, severity: strArr, criticality: strArr, owner: z.array(uuid).max(100).optional(), status: strArr,
  period: z.enum(['7d', '30d', '90d', '12m', 'all']).optional(), comparison: z.enum(['previous', 'yoy', 'none']).optional(),
}).partial();

export const InputSchema = z.object({
  reportType: z.string().max(60),
  filters: FiltersSchema.default({}),
  sections: z.array(z.string().max(80)).max(40).optional(),
  columns: z.array(z.string().max(80)).max(60).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  templateId: uuid.optional(),
});
export type ReportRequest = z.infer<typeof InputSchema>;

/** Merge a saved template (filters, sections, columns) underneath explicit request values. */
export async function applyTemplate(orgId: string, req: ReportRequest): Promise<ReportRequest> {
  if (!req.templateId) return req;
  const t = await one<any>(`SELECT * FROM report_templates WHERE id = $1 AND org_id = $2`, [req.templateId, orgId]);
  if (!t) throw notFound('Report template not found');
  if (t.report_type !== req.reportType) throw badRequest('The template belongs to a different report type');
  const tf = FiltersSchema.safeParse(t.filters ?? {});
  return {
    ...req,
    filters: { ...(tf.success ? tf.data : {}), ...stripEmpty(req.filters) },
    sections: req.sections ?? (t.sections?.length ? t.sections : undefined),
    columns: req.columns ?? (t.columns?.length ? t.columns : undefined),
    title: req.title ?? t.name,
  };
}

function stripEmpty(f: ReportFilters): ReportFilters {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length))) as ReportFilters;
}

/** Only keep filters the report type supports (so templates/schedules can't smuggle unsupported filters). */
function supportedFilters(d: ReportDefinition, f: ReportFilters): ReportFilters {
  const keys = new Set<string>(d.filters.map((x) => x.key));
  if (d.key === 'dashboard_snapshot') keys.add('comparison');
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(stripEmpty(f))) {
    if (!keys.has(k)) continue;
    const spec = d.filters.find((x) => x.key === k);
    if (spec?.options && Array.isArray(v)) {
      const allowed = new Set(spec.options.map((o) => o.value));
      const bad = (v as string[]).filter((x) => !allowed.has(x));
      if (bad.length) throw badRequest(`Unsupported ${spec.label.toLowerCase()} value(s): ${bad.join(', ')}`);
    }
    out[k] = v;
  }
  return out as ReportFilters;
}

/**
 * Build a report document. Preview and export call this with the same request so the dataset,
 * filters and calculations are identical; preview only caps the rows shown per table.
 */
export async function buildReport(auth: AuthCtx, req: ReportRequest, opts: { preview?: boolean; generatedBy?: string } = {}): Promise<{ doc: ReportDoc; rowCount: number; def: ReportDefinition }> {
  const d = getReportDef(req.reportType);
  if (!canUseReport(auth, d)) throw forbidden(`You need the “${reportPermission(d)}” permission to use this report`);
  const filters = supportedFilters(d, req.filters ?? {});
  let scoped = auth;
  let plantId: string | null = null;
  if (filters.plant) {
    const plant = await one<any>(`SELECT id, kind FROM sites WHERE id = $1 AND org_id = $2`, [filters.plant, auth.orgId]);
    if (!plant) throw badRequest('The selected plant does not exist');
    plantId = plant.id;
    const root = await rootSiteOf(auth.orgId, plant.id);
    if (filters.site && root !== filters.site) throw badRequest('The selected plant does not belong to the selected site');
    scoped = await narrowToSite(auth, root ?? plant.id);
  } else if (filters.site) {
    scoped = await narrowToSite(auth, filters.site);
  }
  let groupAssetIds: string[] | null = null;
  if (filters.asset_group) {
    const g = await one<any>(`SELECT id FROM asset_groups WHERE id = $1 AND org_id = $2`, [filters.asset_group, auth.orgId]);
    if (!g) throw badRequest('The selected asset group does not exist');
    groupAssetIds = (await q<{ asset_id: string }>(`SELECT asset_id FROM asset_group_members WHERE group_id = $1`, [g.id])).map((r) => r.asset_id);
    if (!groupAssetIds.length) groupAssetIds = ['00000000-0000-0000-0000-000000000000'];
  }
  const period = resolvePeriod(filters.period);
  const brand = await orgBranding(auth.orgId);
  const ctx: BuildCtx = { auth: scoped, filters, period, preview: !!opts.preview, brand, groupAssetIds, plantId };
  const body = await d.build(ctx);

  // ---- sections & columns
  const all = sectionsFor(d).map((s) => s.key);
  const wanted = new Set((req.sections?.length ? req.sections : all).filter((s) => all.includes(s)));
  const mainCols = req.columns?.length ? pickColumns(d.mainTable.columns, req.columns) : pickColumns(d.mainTable.columns, d.mainTable.defaultColumns);
  if (!mainCols.length) throw badRequest('Select at least one column for the main table');
  let rowCount = 0;
  const tables = body.tables
    .filter((t) => wanted.has(`table:${t.key}`))
    .map((t) => {
      const columns = t.key === d.mainTable.key ? mainCols : t.columns;
      rowCount += t.rows.length;
      const cap = opts.preview ? PREVIEW_ROWS : null;
      return { ...t, columns, rows: cap && t.rows.length > cap ? t.rows.slice(0, cap) : t.rows, truncatedFrom: cap && t.rows.length > cap ? t.rows.length : undefined };
    });
  const doc: ReportDoc = {
    title: req.title || d.name,
    subtitle: body.subtitle ?? d.description,
    period: d.filters.some((f) => f.key === 'period') ? period.label : 'Current state',
    orgName: brand.orgName, productName: brand.productName, primaryColor: brand.primaryColor,
    generatedAt: new Date(), timezone: brand.timezone, generatedBy: opts.generatedBy ?? auth.name, isDemo: brand.isDemo,
    filters: await describeFilters(scoped, filters, period, d.filters),
    executiveSummary: wanted.has('summary') ? body.executiveSummary : undefined,
    kpis: wanted.has('kpis') ? body.kpis : undefined,
    charts: wanted.has('charts') ? body.charts.filter((c) => c.data.length) : undefined,
    tables,
    recommendations: wanted.has('recommendations') ? body.recommendations : undefined,
    dataNotes: body.dataNotes,
    confidentiality: brand.confidentiality,
    landscape: body.landscape ?? (tables[0]?.columns.length ?? 0) > 6,
  };
  return { doc, rowCount, def: d };
}

/** Cap rows for PDF output only (Excel keeps every row). */
export function pdfVariant(doc: ReportDoc): ReportDoc {
  return { ...doc, tables: doc.tables.map((t) => (t.rows.length > PDF_ROWS ? { ...t, rows: t.rows.slice(0, PDF_ROWS), truncatedFrom: t.rows.length } : t)) };
}
