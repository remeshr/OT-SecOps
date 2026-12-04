import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Download, FileSpreadsheet, FileText, LayoutDashboard, Radio, Settings2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post, put } from '@/lib/api';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth, useSiteScope } from '@/providers/auth-provider';
import { useLive } from '@/providers/live-events';
import { useFirstLoad } from '@/hooks/use-motion';
import { KpiCard } from '@/components/app/kpi-card';
import { Freshness, Page } from '@/components/app/page';
import { SiteSelectInline } from '@/components/app/pickers';
import { CardSkeleton, ErrorState, StaleBanner } from '@/components/app/states';
import { DemoBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CustomisePanel } from './customise';
import { getPreset, presetForRole, PRESETS } from './presets';
import type { Comparison, DashboardData, LayoutItem, Period, SavedLayout } from './types';
import { SIZE_CLASS } from './widget-card';
import { widgetDef } from './widgets';

const PERIODS: { value: Period; label: string; long: string }[] = [
  { value: '7d', label: '7D', long: 'Last 7 days' }, { value: '30d', label: '30D', long: 'Last 30 days' },
  { value: '90d', label: '90D', long: 'Last 90 days' }, { value: '12m', label: '12M', long: 'Last 12 months' },
];
const COMPARISONS: { value: Comparison; label: string }[] = [
  { value: 'previous', label: 'vs previous period' }, { value: 'yoy', label: 'vs same period last year' }, { value: 'none', label: 'No comparison' },
];
const HIGHER_IS_BETTER = new Set(['backup_coverage', 'compliance_coverage']);
/** Critical alerts first so the most urgent number is never behind an entrance animation. */
const KPI_ORDER = ['open_crit_alerts', 'assets_crit_vulns', 'high_risks', 'overdue_tasks', 'total_assets', 'critical_assets', 'unmanaged', 'eol_assets',
  'patches_validation', 'deployments_pending', 'backup_coverage', 'compliance_coverage'];

export default function DashboardPage() {
  const { user, can, canAny, isDemo } = useAuth();
  const { siteScope, sites, setSiteScope, site } = useSiteScope();
  const { trackJob } = useLive();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const period = (PERIODS.some((p) => p.value === params.get('period')) ? params.get('period') : '30d') as Period;
  const comparison = (COMPARISONS.some((c) => c.value === params.get('cmp')) ? params.get('cmp') : 'previous') as Comparison;
  const setParam = (k: string, v: string, def: string) => { const p = new URLSearchParams(params); if (v === def) p.delete(k); else p.set(k, v); setParams(p, { replace: true }); };
  const animate = useFirstLoad('dashboard');

  const dash = useQuery({
    queryKey: ['dashboard', 'data', period, comparison, siteScope],
    queryFn: ({ signal }) => get<DashboardData>('/dashboard', { period, comparison }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 5 * 60_000,
  });
  const layoutQ = useQuery({ queryKey: ['dashboard', 'layout'], queryFn: () => get<SavedLayout[]>('/dashboard/layout'), staleTime: 5 * 60_000 });

  // ---- layout: saved default > role preset
  const saved = layoutQ.data?.find((l) => l.is_default) ?? layoutQ.data?.[0];
  const rolePreset = presetForRole(user?.roleKey);
  const baseLayout: LayoutItem[] = saved?.layout?.length ? saved.layout : rolePreset.layout;
  const basePreset = saved?.preset ?? rolePreset.key;
  const [customising, setCustomising] = useState(false);
  const [draft, setDraft] = useState<LayoutItem[] | null>(null);
  const [draftPreset, setDraftPreset] = useState(basePreset);
  useEffect(() => { if (!customising) setDraftPreset(basePreset); }, [basePreset, customising]);
  const layout = (draft ?? baseLayout).filter((i) => { const w = widgetDef(i.widget); return w && canAny(...w.perms); });
  const presetName = getPreset(customising ? draftPreset : basePreset)?.name ?? 'Custom';
  const isCustom = !!saved && JSON.stringify(saved.layout) !== JSON.stringify(getPreset(saved.preset)?.layout);

  const save = useMutation({
    mutationFn: () => put('/dashboard/layout', { name: 'My dashboard', preset: draftPreset, layout: draft ?? baseLayout, is_default: true }),
    onSuccess: () => { toast.success('Dashboard layout saved'); qc.invalidateQueries({ queryKey: ['dashboard', 'layout'] }); setCustomising(false); setDraft(null); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const switchPreset = useMutation({
    mutationFn: (key: string) => put('/dashboard/layout', { name: 'My dashboard', preset: key, layout: getPreset(key)!.layout, is_default: true }),
    onSuccess: (_r, key) => { toast.success(`Switched to the ${getPreset(key)?.name} view`); qc.invalidateQueries({ queryKey: ['dashboard', 'layout'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  // ---- export (same dataset as the dashboard, generated in the background)
  const canExport = can('reports:read') && can('reports:export');
  const exportAs = async (formats: ('pdf' | 'xlsx')[]) => {
    try {
      const res = await post<{ job: { id: string; title: string } }>('/reports/generate', {
        reportType: 'dashboard_snapshot', formats, filters: { period, comparison },
        title: `Security dashboard — ${presetName}${site ? ` — ${site.name}` : ''}`,
      });
      trackJob(res.job);
    } catch (e) { toast.error(errorMessage(e)); }
  };

  const data = dash.data;
  const kpis = useMemo(() => [...(data?.kpis ?? [])].sort((a, b) => KPI_ORDER.indexOf(a.key) - KPI_ORDER.indexOf(b.key)), [data?.kpis]);
  const fr = data?.freshness;
  const offline = fr?.stale.filter((c) => c.status === 'offline' || c.status === 'disabled') ?? [];
  const degraded = fr?.stale.filter((c) => c.status !== 'offline' && c.status !== 'disabled') ?? [];

  return (
    <Page
      title="Security dashboard"
      description={<>OT security posture for {site ? <b className="font-medium text-foreground">{site.name}</b> : 'all permitted sites'} · {presetName} view{isCustom ? ' (customised)' : ''}</>}
      meta={isDemo ? <DemoBadge /> : undefined}
      actions={
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline"><LayoutDashboard className="size-4" />{presetName}<ChevronDown className="size-3.5 opacity-60" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel>Dashboard view</DropdownMenuLabel>
              {PRESETS.map((p) => (
                <DropdownMenuItem key={p.key} onSelect={() => switchPreset.mutate(p.key)} className="flex-col items-start gap-0">
                  <span className={cn('text-sm', p.key === basePreset && 'font-medium text-primary')}>{p.name}</span>
                  <span className="text-xs text-muted-foreground">{p.description}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { setDraft(baseLayout); setDraftPreset(basePreset); setCustomising(true); }}><Settings2 className="size-4" />Customise widgets…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" onClick={() => { setDraft(baseLayout); setDraftPreset(basePreset); setCustomising(true); }} aria-pressed={customising}><Settings2 className="size-4" />Customise</Button>
          {canExport ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button disabled={!data}><Download className="size-4" />Export</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Same scope, period and comparison as shown</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => exportAs(['pdf'])}><FileText className="size-4" />PDF report</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportAs(['xlsx'])}><FileSpreadsheet className="size-4" />Excel workbook</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => exportAs(['pdf', 'xlsx'])}><Download className="size-4" />PDF and Excel</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild><span tabIndex={0}><Button disabled><Download className="size-4" />Export</Button></span></TooltipTrigger>
              <TooltipContent>Exporting requires the Reports “Export” permission.</TooltipContent>
            </Tooltip>
          )}
        </>
      }
    >
      <CustomisePanel open={customising} draft={draft ?? baseLayout} setDraft={setDraft}
        presetKey={draftPreset} onApplyPreset={(k) => { setDraftPreset(k); setDraft(getPreset(k)!.layout); }}
        onSave={() => save.mutate()} saving={save.isPending} onCancel={() => { setDraft(null); setCustomising(false); }} />
      {/* Filters & data status */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 shadow-[var(--shadow-card)]" role="region" aria-label="Dashboard filters">
        <SiteSelectInline value={siteScope} onChange={setSiteScope} sites={sites} className="w-full sm:w-60 h-8" />
        <div className="inline-flex rounded-md border border-input overflow-hidden" role="radiogroup" aria-label="Reporting period">
          {PERIODS.map((p, i) => (
            <button key={p.value} type="button" role="radio" aria-checked={period === p.value} title={p.long} aria-label={p.long}
              onClick={() => setParam('period', p.value, '30d')}
              className={cn('h-8 px-3 text-xs font-medium hover:bg-accent', i > 0 && 'border-s border-input', period === p.value ? 'bg-primary text-primary-foreground hover:bg-primary' : 'text-muted-foreground')}>
              {p.label}
            </button>
          ))}
        </div>
        <Select value={comparison} onValueChange={(v) => setParam('cmp', v, 'previous')}>
          <SelectTrigger className="w-52 h-8" aria-label="Comparison period"><SelectValue /></SelectTrigger>
          <SelectContent>{COMPARISONS.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
        </Select>
        <div className="ms-auto flex items-center gap-3 flex-wrap">
          {fr && (
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="inline-flex items-center gap-1.5 text-xs rounded-md px-2 h-8 hover:bg-accent" aria-label="Collector coverage details">
                  <Radio className={cn('size-3.5', !fr.collectors ? 'text-muted-foreground' : fr.online === fr.collectors ? 'text-success' : 'text-warning')} aria-hidden />
                  <span className="tabular">{fr.collectors ? `${fr.online}/${fr.collectors} collectors online` : 'No collectors'}</span>
                  {fr.collectors > 0 && <span className="text-muted-foreground hidden md:inline">· {fr.sitesCovered}/{fr.sites} sites covered</span>}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))] p-0">
                <div className="px-4 py-3 border-b border-border">
                  <p className="text-sm font-medium">Collector coverage</p>
                  <p className="text-xs text-muted-foreground">{fr.sitesCovered} of {fr.sites} sites have an online collector. Latest asset observation: {fr.lastObservation ? fmtRelative(fr.lastObservation) : 'none'}.</p>
                </div>
                <ul className="max-h-72 overflow-y-auto divide-y divide-border">
                  {!fr.list.length && <li className="px-4 py-3 text-xs text-muted-foreground">No collectors registered in this scope. Data comes from imports and manual records only.</li>}
                  {fr.list.map((c) => (
                    <li key={c.id} className="px-4 py-2 flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[0.8125rem] truncate">{c.name}</div>
                        <div className="text-[0.6875rem] text-muted-foreground truncate">{c.site ?? 'No site'} · heartbeat {c.lastHeartbeat ? fmtRelative(c.lastHeartbeat) : 'never'}</div>
                      </div>
                      {c.isDemo && <DemoBadge label="Demonstration" />}
                      <StatusBadge value={c.status} />
                    </li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>
          )}
          <Freshness at={data?.generatedAt} label="Refreshed" onRefresh={() => dash.refetch()} refreshing={dash.isFetching} />
        </div>
      </div>

      {fr && offline.length > 0 && (
        <StaleBanner tone={offline.length === fr.collectors ? 'bad' : 'warn'} title={`${offline.length} collector${offline.length === 1 ? ' is' : 's are'} offline — data from ${offline.length === 1 ? 'its site' : 'their sites'} may be stale`}>
          {offline.map((c) => `${c.name}${c.site ? ` (${c.site})` : ''}: last heartbeat ${c.lastHeartbeat ? fmtDateTime(c.lastHeartbeat) : 'never'}`).join(' · ')}. Missing data is shown as unknown, never healthy.
        </StaleBanner>
      )}
      {fr && degraded.length > 0 && (
        <StaleBanner tone="warn" title={`${degraded.length} collector${degraded.length === 1 ? '' : 's'} degraded or pending`}>{degraded.map((c) => `${c.name} (${c.status})`).join(', ')}.</StaleBanner>
      )}
      {fr?.demo && (
        <StaleBanner tone="info" title="Demonstration collectors">
          {fr.demoCount} collector{fr.demoCount === 1 ? '' : 's'} in this scope {fr.demoCount === 1 ? 'is a demonstration collector' : 'are demonstration collectors'} producing synthetic data. Nothing shown reflects a real plant.
        </StaleBanner>
      )}

      {dash.isError && !data ? (
        <ErrorState error={dash.error} onRetry={() => dash.refetch()} className="rounded-xl border border-border bg-card" />
      ) : !data ? (
        <DashboardSkeleton layout={layout} />
      ) : (
        <>
          {dash.isError && <StaleBanner tone="warn" title="Refresh failed — showing the last loaded data">{errorMessage(dash.error)}</StaleBanner>}
          <section aria-label="Key indicators" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-6 gap-4">
            {kpis.map((k, i) => {
              const d = data.deltas[k.key];
              return (
                <KpiCard key={k.key} index={animate ? i : 0} label={k.label} value={k.value} unit={k.unit || undefined}
                  definition={`${k.definition}${k.denominator !== undefined ? ` Base: ${k.denominator} record(s).` : ''}`}
                  href={k.drilldown} trend={data.series[k.key]} delta={d?.value ?? null} higherIsBetter={HIGHER_IS_BETTER.has(k.key)} tone={k.tone}
                  footnote={d?.reason ?? 'No comparison data'} />
              );
            })}
          </section>
          {data.snapshots.scoped && (
            <p className="text-xs text-muted-foreground -mt-2">Trends and comparisons are recorded organisation-wide, so they are not shown for a site-scoped view.</p>
          )}
          {!data.snapshots.scoped && data.snapshots.recordedDays < 2 && (
            <p className="text-xs text-muted-foreground -mt-2">Only {data.snapshots.recordedDays} daily snapshot{data.snapshots.recordedDays === 1 ? '' : 's'} recorded in this period — trends fill in as snapshots accumulate. Gaps are never interpolated.</p>
          )}
          {layout.length ? (
            <div className={cn('grid grid-cols-12 gap-5 grid-flow-row-dense', dash.isFetching && 'opacity-90 transition-opacity')} aria-busy={dash.isFetching}>
              {layout.map((item, i) => {
                const w = widgetDef(item.widget)!;
                return <WidgetSlot key={item.widget}>{w.render({ data, size: item.size ?? w.defaultSize, index: i, animate, period })}</WidgetSlot>;
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              No widgets selected. <button type="button" className="text-primary underline" onClick={() => { setDraft([]); setCustomising(true); }}>Customise the dashboard</button> to add some.
            </div>
          )}
        </>
      )}

    </Page>
  );
}

function WidgetSlot({ children }: { children: React.ReactNode }) { return <>{children}</>; }

function DashboardSkeleton({ layout }: { layout: LayoutItem[] }) {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-6 gap-4">
        {Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-[7.4rem] rounded-xl ots-skeleton" />)}
      </div>
      <div className="grid grid-cols-12 gap-5">
        {(layout.length ? layout : [{ widget: 'x', size: 'lg' as const }, { widget: 'y', size: 'sm' as const }]).slice(0, 6).map((l, i) => (
          <div key={i} className={cn('col-span-12', SIZE_CLASS[l.size ?? 'md'])}><CardSkeleton rows={6} className="h-[300px]" /></div>
        ))}
      </div>
    </div>
  );
}

