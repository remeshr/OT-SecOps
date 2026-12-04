import type { AuthCtx } from '../../auth/context.js';
import type { orgBranding } from '../../auth/principal.js';
import type { DocChart, DocColumn, DocKpi, DocTable } from '../../exports/doc.js';

/** Filters a report may support. Each report type declares the subset relevant to it. */
export type FilterKey =
  | 'site' | 'plant' | 'zone' | 'asset_group' | 'category' | 'vendor' | 'severity' | 'criticality' | 'owner' | 'status' | 'period';

export interface ReportFilters {
  site?: string | null;
  plant?: string | null;
  zone?: string[];
  asset_group?: string | null;
  category?: string[];
  vendor?: string[];
  severity?: string[];
  criticality?: string[];
  owner?: string[];
  status?: string[];
  period?: '7d' | '30d' | '90d' | '12m' | 'all';
  /** Dashboard export only: comparison period. */
  comparison?: 'previous' | 'yoy' | 'none';
}

export interface ReportInput {
  filters: ReportFilters;
  /** Section keys to include; undefined = all default sections. */
  sections?: string[];
  /** Column keys for the main table; undefined = default columns. */
  columns?: string[];
  title?: string;
}

export type ReportCategory = 'executive' | 'assets' | 'vulnerabilities' | 'patches' | 'risks' | 'compliance' | 'operations' | 'dashboard';

export interface FilterSpec {
  key: FilterKey;
  label: string;
  /** Allowed values for enum filters (severity, criticality, status). */
  options?: { value: string; label: string }[];
  help?: string;
}

export interface MainTableSpec {
  key: string;
  title: string;
  columns: DocColumn[];
  defaultColumns: string[];
}

export interface PeriodInfo { key: string; days: number | null; from: Date | null; label: string }

export interface BuildCtx {
  /** Principal with site scope narrowed by the site/plant filter. */
  auth: AuthCtx;
  filters: ReportFilters;
  period: PeriodInfo;
  preview: boolean;
  brand: Awaited<ReturnType<typeof orgBranding>>;
  /** Asset ids of the selected asset group (static membership), when that filter is set. */
  groupAssetIds: string[] | null;
  /** Plant filter resolved to the plant id (assets carry plant_id separately from site_id). */
  plantId: string | null;
}

export interface BuiltTable extends DocTable { key: string }

export interface ReportBody {
  subtitle?: string;
  executiveSummary: string[];
  kpis: DocKpi[];
  charts: DocChart[];
  tables: BuiltTable[];
  recommendations: string[];
  dataNotes: string[];
  landscape?: boolean;
}

export interface ReportDefinition {
  key: string;
  name: string;
  /** Module whose read permission is required to see the data. */
  module: string;
  category: ReportCategory;
  description: string;
  audience: string;
  filters: FilterSpec[];
  /** Additional tables (beyond the main table) that can be toggled as sections. */
  extraTables: { key: string; title: string }[];
  mainTable: MainTableSpec;
  /** Hidden from the reporting centre (e.g. dashboard export). */
  hidden?: boolean;
  build: (ctx: BuildCtx) => Promise<ReportBody>;
}
