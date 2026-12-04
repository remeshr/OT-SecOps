import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Freshness, Page } from '@/components/app/page';
import { ErrorState, ForbiddenState, NotFoundState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { GenerateBar } from './format-picker';
import { ReportDocument } from './report-document';
import { ReportFiltersForm } from './report-filters';
import type { ReportFilters, ReportRequest } from './types';
import { cleanFilters, useCatalog, useGenerate, usePreview } from './use-reports';

function parseJson<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

export function GenerateButtons({ req, canExport, size = 'md' }: { req: ReportRequest; canExport: boolean; size?: 'sm' | 'md' }) {
  const generate = useGenerate();
  return <GenerateBar canExport={canExport} size={size} onGenerate={(f) => generate(req, f)} />;
}

export default function PreviewPage() {
  const { type: typeKey = '' } = useParams();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const cat = useCatalog();
  const type = cat.data?.find((t) => t.key === typeKey);
  const applied = useMemo<ReportFilters>(() => parseJson(params.get('f'), { period: '30d' }), [params]);
  const sections = useMemo(() => parseJson<string[] | undefined>(params.get('sections'), undefined), [params]);
  const columns = useMemo(() => parseJson<string[] | undefined>(params.get('columns'), undefined), [params]);
  const templateId = params.get('tpl') ?? undefined;
  const [draft, setDraft] = useState<ReportFilters>(applied);
  useEffect(() => setDraft(applied), [applied]);
  const req = useMemo<ReportRequest | null>(() => (type?.allowed ? { reportType: typeKey, filters: applied, sections, columns, templateId } : null), [type?.allowed, typeKey, applied, sections, columns, templateId]);
  const preview = usePreview(req);
  const dirty = JSON.stringify(cleanFilters(draft)) !== JSON.stringify(cleanFilters(applied));

  const apply = (f: ReportFilters) => {
    const p = new URLSearchParams(params);
    const clean = cleanFilters(f);
    if (Object.keys(clean).length) p.set('f', JSON.stringify(clean)); else p.delete('f');
    setParams(p, { replace: true });
  };

  if (cat.isLoading) return <PageSkeleton />;
  if (cat.isError) return <Page title="Report preview"><ErrorState error={cat.error} onRetry={() => cat.refetch()} /></Page>;
  if (!type || type.hidden) return <Page title="Report preview"><NotFoundState what="report type" /></Page>;
  if (!type.allowed) return <Page title={type.name}><ForbiddenState message={`This report requires the “${type.permission}” permission.`} /></Page>;

  const builderLink = `/reports/builder?type=${type.key}&f=${encodeURIComponent(JSON.stringify(cleanFilters(applied)))}${templateId ? `&tpl=${templateId}` : ''}`;
  return (
    <Page title={type.name} description={type.description} crumbs={[{ title: 'Preview' }]}
      actions={
        <>
          <Button variant="outline" asChild><Link to={builderLink}><SlidersHorizontal className="size-4" />Customise</Link></Button>
          {can('reports:write') && type.canExport && <Button variant="outline" asChild><Link to={`/reports/scheduled/new?type=${type.key}&f=${encodeURIComponent(JSON.stringify(cleanFilters(applied)))}`}><CalendarClock className="size-4" />Schedule</Link></Button>}
          {req && <GenerateButtons req={req} canExport={type.canExport} />}
        </>
      }>
      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)] items-start">
        <Card className="lg:sticky lg:top-4">
          <CardHeader className="min-h-12"><CardTitle className="text-sm">Filters</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4">
            {type.filters.length ? (
              <form onSubmit={(e) => { e.preventDefault(); apply(draft); }} className="flex flex-col gap-4">
                <ReportFiltersForm type={type} value={draft} onChange={setDraft} idPrefix="pv" />
                <div className="flex gap-2">
                  <Button type="submit" className="flex-1" disabled={!dirty}>Apply filters</Button>
                  <Button type="button" variant="ghost" onClick={() => { setDraft({ period: '30d' }); apply({ period: '30d' }); }} aria-label="Reset filters"><RotateCcw className="size-4" /></Button>
                </div>
                {dirty && <p className="text-[0.6875rem] text-warning">Filters changed — apply to refresh the preview. Generated files always use the applied filters.</p>}
              </form>
            ) : <p className="text-xs text-muted-foreground">This report has no filters; it reflects the current state for your site scope.</p>}
            <p className="text-[0.6875rem] text-muted-foreground border-t border-border pt-3">Preview and export use the same filter definition and dataset. Your site scope is always applied.</p>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground min-h-8">
            <span>{preview.data ? `${preview.data.rowCount.toLocaleString()} records in the dataset · tables are shortened in the preview` : preview.isFetching ? 'Building preview…' : ''}</span>
            <Freshness at={preview.data?.doc.generatedAt} label="Built" onRefresh={() => preview.refetch()} refreshing={preview.isFetching} />
          </div>
          {preview.isError && !preview.data ? <ErrorState error={preview.error} onRetry={() => preview.refetch()} className="rounded-xl border border-border bg-card" />
            : !preview.data ? (
              <div className="rounded-xl border border-border bg-muted p-6 flex flex-col gap-4" aria-busy="true" aria-label="Building preview">
                <Skeleton className="h-[460px] max-w-[860px] w-full mx-auto rounded-sm ots-skeleton" />
              </div>
            ) : (
              <div className={cn('relative transition-opacity', preview.isFetching && 'opacity-60')} aria-busy={preview.isFetching}>
                {preview.isError && <p role="alert" className="mb-2 text-xs text-danger inline-flex items-center gap-1"><RefreshCw className="size-3" />Refresh failed: showing the previous preview.</p>}
                <ReportDocument doc={preview.data.doc} />
              </div>
            )}
        </div>
      </div>
    </Page>
  );
}
