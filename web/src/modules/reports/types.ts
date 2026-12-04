export type ColType = 'text' | 'number' | 'integer' | 'date' | 'datetime' | 'bool' | 'enum' | 'array' | 'percent';
export interface DocColumn { key: string; label: string; type?: ColType; width?: number }
export interface DocTable { key?: string; title: string; columns: DocColumn[]; rows: Record<string, any>[]; note?: string; truncatedFrom?: number }
export interface DocChart { title: string; type: 'bar' | 'hbar' | 'donut' | 'line'; data: { label: string; value: number; color?: string }[]; note?: string }
export interface DocKpi { label: string; value: string | number; note?: string; tone?: 'neutral' | 'good' | 'warn' | 'bad' }
export interface ReportDoc {
  title: string; subtitle?: string; period?: string; orgName: string; productName: string; primaryColor: string; generatedAt: string; timezone: string;
  generatedBy: string; filters: { label: string; value: string }[]; executiveSummary?: string[]; kpis?: DocKpi[]; charts?: DocChart[]; tables: DocTable[];
  recommendations?: string[]; dataNotes: string[]; confidentiality: string; isDemo?: boolean; landscape?: boolean;
}

export type FilterKey = 'site' | 'plant' | 'zone' | 'asset_group' | 'category' | 'vendor' | 'severity' | 'criticality' | 'owner' | 'status' | 'period';
export interface FilterSpec { key: FilterKey; label: string; options?: { value: string; label: string }[]; help?: string }
export interface ReportFilters {
  site?: string | null; plant?: string | null; zone?: string[]; asset_group?: string | null; category?: string[]; vendor?: string[];
  severity?: string[]; criticality?: string[]; owner?: string[]; status?: string[]; period?: string; comparison?: string;
}
export type ReportCategory = 'executive' | 'assets' | 'vulnerabilities' | 'patches' | 'risks' | 'compliance' | 'operations' | 'dashboard';
export interface CatalogType {
  key: string; name: string; module: string; category: ReportCategory; description: string; audience: string; hidden: boolean;
  permission: string; allowed: boolean; canExport: boolean; filters: FilterSpec[]; sections: { key: string; label: string }[];
  columns: { key: string; label: string }[]; defaultColumns: string[];
}
export interface ReportRequest { reportType: string; filters: ReportFilters; sections?: string[]; columns?: string[]; title?: string; templateId?: string }

export interface HistoryFile { id: string; job_id: string; kind: string; filename: string; mime_type: string; size_bytes: number; resource: string | null; expires_at: string | null; download_count: number; created_at: string; expired: boolean }
export interface HistoryJob {
  id: string; type: string; title: string; status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; progress: number; error: string | null; result: any;
  attempts: number; max_attempts: number; created_at: string; started_at: string | null; finished_at: string | null; report_type: string | null; files: HistoryFile[];
}
export interface TemplateRow { id: string; ref: string; name: string; report_type: string; description?: string; filters: ReportFilters; sections: string[]; columns: string[]; is_system: boolean; created_by_name?: string }
export interface ScheduleRow {
  id: string; ref: string; name: string; template_id: string | null; template_name?: string; report_type: string; filters: ReportFilters; frequency: 'daily' | 'weekly' | 'monthly';
  day_of_week: number | null; day_of_month: number | null; time_of_day: string; timezone: string; formats: string[]; recipients: string[]; link_expiry_days: number;
  owner_id?: string; owner_name?: string; status: 'active' | 'paused' | 'failing'; next_run_at: string | null; last_run_at: string | null; last_status: string | null;
}

export type ExportFormat = 'pdf' | 'xlsx' | 'docx' | 'html';

// ---- Custom reports ------------------------------------------------------------------------------
export type CustomChart = 'pie' | 'donut' | 'bar' | 'hbar' | 'line' | 'table';
export type AggFn = 'count' | 'sum' | 'avg' | 'min' | 'max';
export type DateBucket = 'day' | 'week' | 'month' | 'quarter' | 'year';
export interface SourceField {
  key: string; label: string; type: string; enum?: string[]; ref?: string; labelField?: string; arrayOf?: string;
  column: boolean; groupable: boolean; numeric: boolean; filterable: boolean; sortable: boolean;
}
export interface CustomSource {
  name: string; label: string; plural: string; module: string; description: string | null; route: string | null;
  titleField: string; defaultSort: string | null; canExport: boolean; fields: SourceField[];
}
export type FilterOps = Partial<Record<'eq' | 'neq' | 'in' | 'nin' | 'contains' | 'gte' | 'lte' | 'gt' | 'lt' | 'isnull' | 'notnull' | 'has', unknown>>;
export type CustomFilterValue = string | number | boolean | (string | number)[] | FilterOps;
export interface CustomDefinition {
  source: string; title: string; description?: string | null; columns: string[]; filters: Record<string, CustomFilterValue>; q?: string;
  groupBy?: string | null; dateBucket?: DateBucket; aggregate: { fn: AggFn; field?: string | null }; chart: CustomChart;
  sort?: { field: string; dir: 'asc' | 'desc' } | null; limit: number; topN: number;
}
export interface CustomGroup { key: string | null; label: string; value: number }
export interface CustomPreview {
  definition: CustomDefinition;
  source: { name: string; label: string; plural: string; route: string | null };
  group: { key: string; label: string; type: string; bucket: DateBucket | null } | null;
  valueLabel: string; groups: CustomGroup[]; other: number | null; records: number; overall: number | null; groupCount: number;
  columns: DocColumn[]; rows: Record<string, any>[]; matched: number; shown: number; limit: number; canExport: boolean; generatedAt: string;
}
export interface CustomTemplate {
  id: string; ref: string; name: string; description: string | null; created_by: string | null; created_by_name: string | null; updated_at: string;
  definition: CustomDefinition; allowed: boolean; canExport: boolean;
}
export interface OverviewWidget {
  key: string; title: string; chart: CustomChart; source: string; groupBy: string; filters: Record<string, CustomFilterValue>; href: string;
  total: number; groups: CustomGroup[]; other: number | null;
}
export interface ReportsOverview {
  widgets: OverviewWidget[];
  counts: { custom_reports: number; active_schedules: number; failing_schedules: number; outputs_30d: number; files_available: number };
  generatedAt: string;
}
