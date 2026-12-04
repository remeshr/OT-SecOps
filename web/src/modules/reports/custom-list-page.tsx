import { useState } from 'react';
import { CalendarClock, ChartBar, ChartBarBig, ChartLine, ChartPie, Download, Pencil, Plus, Table2, Trash2, WandSparkles, X, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useDeleteRecord, useResourceList } from '@/hooks/use-resource';
import { ConfirmStrip } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { GenerateBar } from './format-picker';
import type { CustomChart, CustomDefinition, CustomSource } from './types';
import { useCustomSources, useGenerateCustom } from './use-reports';

export interface CustomTemplateRow { id: string; ref: string; name: string; description?: string | null; filters: Partial<CustomDefinition>; created_by?: string; created_by_name?: string; updated_at: string }
export const CHART_ICON: Record<CustomChart, LucideIcon> = { pie: ChartPie, donut: ChartPie, bar: ChartBar, hbar: ChartBarBig, line: ChartLine, table: Table2 };

export function useCustomReports(pageSize = 100) {
  return useResourceList<CustomTemplateRow>('report_templates', { filters: { report_type: ['custom'] }, sort: '-updated_at', pageSize });
}

export function CustomReportCard({ row, sources, index = 0, onDelete }: { row: CustomTemplateRow; sources?: CustomSource[]; index?: number; onDelete?: (r: CustomTemplateRow) => void }) {
  const { can, user } = useAuth();
  const generate = useGenerateCustom();
  const [gen, setGen] = useState(false);
  const def = row.filters ?? {};
  const src = sources?.find((s) => s.name === def.source);
  const Icon = CHART_ICON[(def.chart as CustomChart) ?? 'table'] ?? Table2;
  const canExport = can('reports:export') && !!src?.canExport;
  const mine = row.created_by === user?.id || can('reports:admin');
  return (
    <article className="ots-reveal group relative flex flex-col rounded-xl border border-border bg-card p-4 shadow-[var(--shadow-card)] transition-[border-color,box-shadow] hover:border-primary/30 hover:shadow-[var(--shadow-pop)] min-w-0"
      style={{ ['--i' as any]: index }} aria-labelledby={`cr-${row.id}`}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary/15 to-primary/5 text-primary"><Icon className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h3 id={`cr-${row.id}`} className="text-[0.9375rem] font-semibold text-mono leading-snug break-words">
            <Link to={`/reports/custom/${row.id}`} className="hover:underline after:absolute after:inset-0 after:content-['']">{row.name}</Link>
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5 truncate">{src?.plural ?? (src === undefined && sources ? 'Source not available to you' : def.source)}{def.groupBy ? ` · by ${src?.fields.find((f) => f.key === def.groupBy)?.label.toLowerCase() ?? def.groupBy}` : ''}</p>
        </div>
      </div>
      {row.description && <p className="text-[0.8125rem] text-muted-foreground mt-2 line-clamp-2">{row.description}</p>}
      <p className="text-[0.6875rem] text-muted-foreground mt-auto pt-3">{row.created_by_name ? `${row.created_by_name} · ` : ''}updated {fmtRelative(row.updated_at)}</p>
      <div className="relative z-[1] mt-3 pt-3 border-t border-border flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" asChild><Link to={`/reports/custom/${row.id}`}><Pencil className="size-3.5" />Open</Link></Button>
        {canExport && <Button size="sm" variant="outline" aria-expanded={gen} onClick={() => setGen((g) => !g)}>{gen ? <X className="size-3.5" /> : <Download className="size-3.5" />}{gen ? 'Close' : 'Generate'}</Button>}
        <div className="ms-auto flex items-center gap-1">
          {can('reports:write') && canExport && (
            <Button size="sm" variant="ghost" mode="icon" asChild><Link to={`/reports/scheduled/new?type=custom&tpl=${row.id}&name=${encodeURIComponent(row.name)}`} aria-label={`Schedule ${row.name}`} title="Schedule"><CalendarClock className="size-4" /></Link></Button>
          )}
          {onDelete && mine && can('reports:write') && (
            <Button size="sm" variant="ghost" mode="icon" onClick={() => onDelete(row)} aria-label={`Delete ${row.name}`} title="Delete"><Trash2 className="size-4" /></Button>
          )}
        </div>
      </div>
      {gen && (
        <div className="relative z-[1] ots-fade mt-3 rounded-lg border border-primary/25 bg-primary/5 p-3">
          <GenerateBar size="sm" canExport initial={['pdf', 'xlsx']} onGenerate={async (f) => { await generate({ templateId: row.id }, f); setGen(false); }} />
        </div>
      )}
    </article>
  );
}

export function NewCustomTile({ index = 0, className }: { index?: number; className?: string }) {
  return (
    <Link to="/reports/custom/new" style={{ ['--i' as any]: index }}
      className={cn('ots-reveal group flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/30 bg-primary/[0.03] p-5 text-center transition-colors hover:border-primary/60 hover:bg-primary/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      <span className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-transform group-hover:scale-105"><Plus className="size-5" aria-hidden /></span>
      <span className="text-sm font-semibold text-mono">Create custom report</span>
      <span className="text-xs text-muted-foreground max-w-56">Any data source, your columns, filters, grouping and chart.</span>
    </Link>
  );
}

export default function CustomListPage() {
  const list = useCustomReports();
  const sources = useCustomSources();
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<CustomTemplateRow | null>(null);
  const del = useDeleteRecord('report_templates', () => setConfirm(null));
  const rows = (list.data?.data ?? []).filter((r) => !q || `${r.name} ${r.description ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Page title="Custom reports" description="Reports you and your team built from any data source. Open one to change it live, generate PDF, Excel, Word or HTML, or schedule it."
      actions={<Button asChild><Link to="/reports/custom/new"><WandSparkles className="size-4" />Create custom report</Link></Button>}>
      <ConfirmStrip open={!!confirm} message={<>Delete the custom report “{confirm?.name}”? Schedules that use it are deleted too; generated files are kept until they expire.</>}
        confirmLabel="Delete report" busy={del.isPending} onCancel={() => setConfirm(null)} onConfirm={() => confirm && del.mutate(confirm.id)} />
      <Input placeholder="Search custom reports…" aria-label="Search custom reports" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
      {list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} rows={3} className="h-44" />)}</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <NewCustomTile />
          {rows.map((r, i) => <CustomReportCard key={r.id} row={r} sources={sources.data} index={i + 1} onDelete={(x) => { setConfirm(x); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />)}
        </div>
      )}
      {!list.isLoading && !list.isError && !rows.length && (list.data?.data.length ?? 0) > 0 && <EmptyState title="No custom reports match your search" />}
    </Page>
  );
}
