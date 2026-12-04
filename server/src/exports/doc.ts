/** Format-independent report document: rendered to PDF, XLSX, DOCX and HTML from the same definition and dataset. */
export type ColType = 'text' | 'number' | 'integer' | 'date' | 'datetime' | 'bool' | 'enum' | 'array' | 'percent';

export interface DocColumn { key: string; label: string; type?: ColType; width?: number }
export interface DocTable { title: string; columns: DocColumn[]; rows: Record<string, any>[]; note?: string; truncatedFrom?: number }
export interface DocChart { title: string; type: 'bar' | 'hbar' | 'donut' | 'pie' | 'line'; data: { label: string; value: number; color?: string }[]; note?: string }
export interface DocKpi { label: string; value: string | number; note?: string; tone?: 'neutral' | 'good' | 'warn' | 'bad' }

export interface ReportDoc {
  title: string;
  subtitle?: string;
  period?: string;
  orgName: string;
  productName: string;
  primaryColor: string;
  generatedAt: Date;
  timezone: string;
  generatedBy: string;
  filters: { label: string; value: string }[];
  executiveSummary?: string[];
  kpis?: DocKpi[];
  charts?: DocChart[];
  tables: DocTable[];
  recommendations?: string[];
  dataNotes: string[];
  confidentiality: string;
  isDemo?: boolean;
  landscape?: boolean;
}

export const SEVERITY_COLORS: Record<string, string> = {
  critical: '#B42318', high: '#D9480F', medium: '#B7791F', low: '#2F855A', info: '#475569', observation: '#475569',
  p1: '#B42318', p2: '#D9480F', p3: '#B7791F', p4: '#2F855A',
};
export const STATUS_GOOD = new Set(['remediated', 'compliant', 'succeeded', 'verified', 'passed', 'approved', 'completed', 'closed', 'implemented', 'effective', 'current', 'online', 'connected', 'done', 'active_supported']);
export const STATUS_BAD = new Set(['failed', 'drifted', 'rejected', 'ineffective', 'offline', 'error', 'missing', 'unauthorised', 'unsupported', 'overdue', 'critical_missing', 'end_of_life', 'expired']);
export const STATUS_WARN = new Set(['open', 'pending', 'stale', 'degraded', 'in_progress', 'partial', 'partially_implemented', 'needs_validation', 'suspected', 'unreviewed', 'behind', 'end_of_support', 'not_tested']);

export const humanize = (v: unknown) =>
  v == null ? '' : String(v).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Neutralise spreadsheet formula injection for user-controlled strings. */
export function safeCell(v: string) {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

export function formatValue(v: any, type: ColType | undefined, tz: string): string {
  if (v == null || v === '') return '—';
  switch (type) {
    case 'date': return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(v));
    case 'datetime': return new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(v));
    case 'bool': return v ? 'Yes' : 'No';
    case 'enum': return humanize(v);
    case 'array': return Array.isArray(v) ? v.join(', ') : String(v);
    case 'number': return typeof v === 'number' ? v.toLocaleString('en-GB') : String(v);
    case 'percent': return `${Math.round(Number(v))}%`;
    default: return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
