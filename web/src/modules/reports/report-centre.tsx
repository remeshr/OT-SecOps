import { useMemo, useState } from 'react';
import {
  ArrowRight, CalendarClock, Download, Eye, FileStack, FileText, Gauge, History, Layers, Lock, SlidersHorizontal, Sparkles, WandSparkles, X, type LucideIcon,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtNumber, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useResourceList } from '@/hooks/use-resource';
import { Page, Section } from '@/components/app/page';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { GroupChart, toData, type ChartDatum } from './custom-chart';
import { CustomReportCard, NewCustomTile, useCustomReports } from './custom-list-page';
import { GenerateBar } from './format-picker';
import { CATEGORY_PAGES, GROUPS, MODULE_LABEL, previewPath, TYPE_ICON } from './meta';
import { RecentOutputs } from './recent-outputs';
import { ReportCard } from './report-card';
import { CUSTOM_TYPE, describeFrequency } from './schedule-form-page';
import type { CatalogType, CustomChart, OverviewWidget, ReportRequest, ScheduleRow } from './types';
import { useCatalog, useCustomSources, useGenerate, usePreview, useReportsOverview } from './use-reports';

const EXEC_REQ: ReportRequest = { reportType: 'executive_posture', filters: { period: '30d' }, sections: ['summary', 'kpis'] };

function ExecutiveSnapshot({ type }: { type: CatalogType }) {
  const p = usePreview(EXEC_REQ);
  const doc = p.data?.doc;
  const toneCls = (t?: string) => (t === 'bad' ? 'text-danger' : t === 'warn' ? 'text-warning' : t === 'good' ? 'text-success' : 'text-mono');
  return (
    <section className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)] overflow-hidden min-w-0" aria-labelledby="exec-snap">
      <div className="flex flex-wrap items-center gap-3 px-4 sm:px-5 py-4 border-b border-border">
        <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Gauge className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h2 id="exec-snap" className="text-[0.9375rem] font-semibold text-mono">Executive posture · last 30 days</h2>
          <p className="text-xs text-muted-foreground">Every statement is computed from current records in your scope.</p>
        </div>
        <Button variant="outline" size="sm" asChild><Link to={previewPath('executive_posture', { period: '30d' })}><Eye className="size-3.5" />Full report</Link></Button>
        {!type.canExport && <span className="sr-only">Export not permitted</span>}
      </div>
      <div className="p-4 sm:p-5 min-h-48">
        {p.isLoading ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 gap-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16 ots-skeleton" />)}</div>
            <div className="flex flex-col gap-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-3.5 ots-skeleton" style={{ width: `${95 - i * 9}%` }} />)}</div>
          </div>
        ) : p.isError ? <ErrorState error={p.error} onRetry={() => p.refetch()} className="py-6" /> : doc ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <dl className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 gap-2.5 content-start">
              {(doc.kpis ?? []).slice(0, 6).map((k) => (
                <div key={k.label} className="rounded-lg border border-border px-3 py-2 min-w-0">
                  <dt className="text-[0.6875rem] text-muted-foreground leading-tight">{k.label}</dt>
                  <dd className={cn('text-lg font-semibold tabular mt-0.5 truncate', toneCls(k.tone))}>{k.value}</dd>
                </div>
              ))}
            </dl>
            <ul className="list-disc ps-5 space-y-1.5 text-[0.8125rem] text-foreground">{(doc.executiveSummary ?? []).slice(0, 5).map((s, i) => <li key={i}>{s}</li>)}</ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function StatTile({ icon: Icon, label, value, href, note, tone, index }: { icon: LucideIcon; label: string; value: number | undefined; href: string; note?: React.ReactNode; tone?: 'bad'; index: number }) {
  return (
    <Link to={href} style={{ ['--i' as any]: index }}
      className="ots-reveal group flex items-center gap-3 rounded-xl border border-border/70 bg-card/80 px-3.5 py-3 backdrop-blur transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-w-0">
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', tone === 'bad' ? 'bg-danger-soft text-danger' : 'bg-primary/10 text-primary')}><Icon className="size-4" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-xl font-semibold tabular text-mono leading-tight">{value === undefined ? '—' : fmtNumber(value)}</span>
        <span className="block text-[0.6875rem] text-muted-foreground truncate">{label}</span>
        {note}
      </span>
      <ArrowRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
    </Link>
  );
}

function Hero() {
  const ov = useReportsOverview();
  const c = ov.data?.counts;
  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--shadow-card)]" aria-labelledby="rep-hero">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_90%_at_0%_0%,color-mix(in_oklab,var(--primary)_16%,transparent),transparent_70%),radial-gradient(50%_80%_at_100%_100%,color-mix(in_oklab,var(--chart-2)_14%,transparent),transparent_70%)]" />
      <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 size-56 rounded-full border border-primary/10" />
      <div aria-hidden className="pointer-events-none absolute -right-2 top-6 size-36 rounded-full border border-primary/10" />
      <div className="relative grid gap-6 p-5 sm:p-7 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-center">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-primary"><Sparkles className="size-3" aria-hidden />Reporting studio</p>
          <h2 id="rep-hero" className="mt-3 text-2xl sm:text-3xl font-semibold tracking-tight text-mono">Turn live security data into reports people read.</h2>
          <p className="mt-2 text-sm text-muted-foreground max-w-xl">Fourteen standard reports, plus custom reports over any data you can access. Preview live, drill into charts, then export to PDF, Excel, Word or HTML — or schedule it.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild><Link to="/reports/custom/new"><WandSparkles className="size-4" />Create custom report</Link></Button>
            <Button variant="outline" asChild><a href="#standard-reports"><Layers className="size-4" />Standard reports</a></Button>
          </div>
        </div>
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2.5">
          {ov.isLoading ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl ots-skeleton" />) : (
            <>
              <StatTile index={0} icon={WandSparkles} label="Custom reports" value={c?.custom_reports} href="/reports/custom" />
              <StatTile index={1} icon={CalendarClock} label="Active schedules" value={c?.active_schedules} href="/reports/scheduled" tone={c?.failing_schedules ? 'bad' : undefined}
                note={c?.failing_schedules ? <span className="block text-[0.6875rem] text-danger">{c.failing_schedules} failing</span> : undefined} />
              <StatTile index={2} icon={FileStack} label="Outputs · 30 days" value={c?.outputs_30d} href="/reports/exports" />
              <StatTile index={3} icon={Download} label="Files ready to download" value={c?.files_available} href="/reports/exports" />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function InsightCard({ w, index }: { w: OverviewWidget; index: number }) {
  const navigate = useNavigate();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const enumLike = !['category_id', 'site_id'].includes(w.groupBy);
  const data = useMemo(() => toData(w.groups, w.other, enumLike), [w, enumLike]);
  const open = (d: ChartDatum | null) => {
    const p = new URLSearchParams({ source: w.source, groupBy: w.groupBy, chart: w.chart, title: w.title, f: JSON.stringify(w.filters ?? {}) });
    if (d) { p.set('drill', d.key ?? '__null__'); p.set('drillLabel', d.label); }
    navigate(`/reports/custom/new?${p.toString()}`);
  };
  return (
    <article className="ots-reveal flex flex-col rounded-xl border border-border bg-card shadow-[var(--shadow-card)] min-w-0" style={{ ['--i' as any]: index }} aria-labelledby={`ins-${w.key}`}>
      <header className="flex items-start gap-2 px-4 pt-4">
        <div className="min-w-0 flex-1">
          <h3 id={`ins-${w.key}`} className="text-sm font-semibold text-mono">{w.title}</h3>
          <p className="text-[0.6875rem] text-muted-foreground">{fmtNumber(w.total)} records · click a segment to explore</p>
        </div>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => open(null)}>Customise<ArrowRight className="size-3" /></Button>
      </header>
      <div className="p-4 pt-2 flex-1">
        {!data.length ? <p className="py-10 text-center text-xs text-muted-foreground">No records in your scope.</p> : (
          <GroupChart compact data={data} chart={w.chart as Exclude<CustomChart, 'table'>} valueLabel="Records" hidden={hidden}
            onToggle={(k) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
            onSelect={open} height={220} ariaLabel={w.title} />
        )}
      </div>
    </article>
  );
}

function ReportTile({ type, index }: { type: CatalogType; index: number }) {
  const generate = useGenerate();
  const [gen, setGen] = useState(false);
  const Icon = TYPE_ICON[type.key] ?? FileText;
  return (
    <article className="ots-reveal relative flex flex-col rounded-xl border border-border bg-card p-3.5 transition-[border-color,box-shadow] hover:border-primary/30 hover:shadow-[var(--shadow-pop)] min-w-0" style={{ ['--i' as any]: index }} aria-labelledby={`rt-${type.key}`}>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4.5"><Icon aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h3 id={`rt-${type.key}`} className="text-[0.8125rem] font-semibold text-mono leading-snug">
            {type.allowed ? <Link to={previewPath(type.key)} className="hover:underline after:absolute after:inset-0 after:content-['']">{type.name}</Link> : type.name}
          </h3>
          <p className="text-[0.6875rem] text-muted-foreground line-clamp-2 mt-0.5">{type.allowed ? type.description : `Requires the “${type.permission}” permission`}</p>
        </div>
        {!type.allowed && <Lock className="size-3.5 text-muted-foreground shrink-0" aria-hidden />}
      </div>
      {type.allowed && (
        <div className="relative z-[1] mt-3 flex items-center gap-1.5">
          <span className="text-[0.625rem] uppercase tracking-wide text-muted-foreground me-auto truncate">{MODULE_LABEL[type.module] ?? type.module}</span>
          <Button size="sm" variant="ghost" mode="icon" asChild><Link to={`/reports/builder?type=${type.key}`} aria-label={`Customise ${type.name}`} title="Customise"><SlidersHorizontal className="size-3.5" /></Link></Button>
          {type.canExport && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-expanded={gen} onClick={() => setGen((g) => !g)}>{gen ? <X className="size-3.5" /> : <Download className="size-3.5" />}{gen ? 'Close' : 'Generate'}</Button>}
        </div>
      )}
      {gen && (
        <div className="relative z-[1] ots-fade mt-2 rounded-lg border border-primary/25 bg-primary/5 p-2.5">
          <GenerateBar size="sm" canExport onGenerate={async (f) => { await generate({ reportType: type.key, filters: {} }, f); setGen(false); }} />
        </div>
      )}
    </article>
  );
}

function ScheduleStrip() {
  const { can } = useAuth();
  const cat = useCatalog();
  const s = useResourceList<ScheduleRow>('report_schedules', { sort: 'next_run_at', pageSize: 8 });
  const rows = s.data?.data ?? [];
  if (s.isError) return null;
  const name = (k: string) => (k === CUSTOM_TYPE ? 'Custom report' : cat.data?.find((t) => t.key === k)?.name ?? k);
  return (
    <Section title="Scheduled reports" actions={<Link to="/reports/scheduled" className="text-xs font-medium text-primary hover:underline">Manage schedules</Link>}>
      {s.isLoading ? <Skeleton className="h-24 ots-skeleton" /> : !rows.length ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
          <CalendarClock className="size-4" aria-hidden />No reports are scheduled yet.
          {can('reports:write') && <Button size="sm" variant="outline" className="ms-auto" asChild><Link to="/reports/scheduled/new">Schedule a report</Link></Button>}
        </div>
      ) : (
        <ul className="flex gap-3 overflow-x-auto pb-2 snap-x [scrollbar-width:thin]" aria-label="Upcoming scheduled reports">
          {rows.map((r) => (
            <li key={r.id} className="snap-start shrink-0 w-[min(80vw,260px)]">
              <Link to={`/reports/scheduled/${r.id}/edit`} className="flex h-full flex-col gap-1.5 rounded-xl border border-border bg-card p-3.5 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="flex items-center gap-2"><span className="text-[0.8125rem] font-semibold text-mono truncate flex-1">{r.name}</span>
                  <Pill tone={r.status === 'failing' ? 'bad' : r.status === 'paused' ? 'neutral' : 'good'} icon={false}>{r.status}</Pill></span>
                <span className="text-[0.6875rem] text-muted-foreground truncate">{name(r.report_type)} · {r.formats.map((f) => ({ xlsx: 'Excel', docx: 'Word' } as Record<string, string>)[f] ?? f.toUpperCase()).join(', ')}</span>
                <span className="text-[0.6875rem] text-muted-foreground line-clamp-2">{describeFrequency(r)}</span>
                <span className="mt-auto text-xs font-medium">{r.status === 'paused' ? 'Paused' : r.next_run_at ? `Next run ${fmtRelative(r.next_run_at)}` : 'Calculating…'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Dashboard() {
  const { can } = useAuth();
  const cat = useCatalog();
  const ov = useReportsOverview();
  const sources = useCustomSources();
  const custom = useCustomReports(6);
  const [group, setGroup] = useState<string>('all');
  const types = (cat.data ?? []).filter((t) => !t.hidden);
  const byKey = new Map(types.map((t) => [t.key, t]));
  const exec = byKey.get('executive_posture');
  const shown = group === 'all' ? types : (GROUPS.find((g) => g.key === group)?.types ?? []).map((k) => byKey.get(k)).filter(Boolean) as CatalogType[];

  return (
    <Page title="Reporting centre" description="Live, permission-aware reports for executives, site managers and auditors."
      actions={
        <>
          <Button variant="outline" asChild><Link to="/reports/exports"><History className="size-4" />Export history</Link></Button>
          {can('reports:write') && <Button variant="outline" asChild><Link to="/reports/scheduled"><CalendarClock className="size-4" />Scheduled</Link></Button>}
        </>
      }>
      <Hero />

      <Section title="Live insights" description="Breakdowns of current records in your scope. Toggle categories in the legend; click a segment to open it as a custom report.">
        {ov.isError ? <ErrorState error={ov.error} onRetry={() => ov.refetch()} /> : ov.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} rows={4} className="h-72" />)}</div>
        ) : ov.data?.widgets.length ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{ov.data.widgets.map((w, i) => <InsightCard key={w.key} w={w} index={i} />)}</div>
        ) : <EmptyState title="No insights available" description="You don’t have read access to the modules used by these charts." />}
      </Section>

      {exec?.allowed && <ExecutiveSnapshot type={exec} />}

      <Section title="My custom reports" actions={<Link to="/reports/custom" className="text-xs font-medium text-primary hover:underline">All custom reports</Link>}>
        {custom.isLoading ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} rows={3} className="h-40" />)}</div> : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <NewCustomTile />
            {(custom.data?.data ?? []).slice(0, 5).map((r, i) => <CustomReportCard key={r.id} row={r} sources={sources.data} index={i + 1} />)}
          </div>
        )}
      </Section>

      <section id="standard-reports" className="scroll-mt-20 flex flex-col gap-3" aria-labelledby="std-title">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="std-title" className="text-base font-semibold text-mono">Standard reports</h2>
            <p className="text-xs text-muted-foreground">Curated reports with executive summaries, KPIs, charts and recommendations.</p>
          </div>
          <div className="flex gap-1 overflow-x-auto max-w-full pb-1" role="tablist" aria-label="Report group">
            {[{ key: 'all', title: 'All' }, ...GROUPS].map((g) => (
              <button key={g.key} type="button" role="tab" aria-selected={group === g.key} onClick={() => setGroup(g.key)}
                className={cn('h-7 shrink-0 rounded-full border px-3 text-xs font-medium transition-colors', group === g.key ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground')}>{g.title}</button>
            ))}
          </div>
        </div>
        {cat.isError ? <ErrorState error={cat.error} onRetry={() => cat.refetch()} /> : cat.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} rows={2} className="h-28" />)}</div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{shown.map((t, i) => <ReportTile key={t.key} type={t} index={i} />)}</div>
        )}
      </section>

      <ScheduleStrip />
      <RecentOutputs />
    </Page>
  );
}

export default function ReportCentre({ category }: { category?: string }) {
  const { can } = useAuth();
  const cat = useCatalog();
  const page = CATEGORY_PAGES.find((c) => c.key === category);
  if (!page) return <Dashboard />;
  const types = (cat.data ?? []).filter((t) => !t.hidden);
  const byKey = new Map(types.map((t) => [t.key, t]));
  const list = page.types.map((k) => byKey.get(k)).filter(Boolean) as CatalogType[];
  const actions = (
    <>
      <Button variant="outline" asChild><Link to="/reports/exports"><History className="size-4" />Export history</Link></Button>
      {can('reports:write') && <Button variant="outline" asChild><Link to="/reports/scheduled"><CalendarClock className="size-4" />Scheduled</Link></Button>}
      <Button asChild><Link to="/reports/custom/new"><WandSparkles className="size-4" />Custom report</Link></Button>
    </>
  );
  if (cat.isError) return <Page title={page.title} actions={actions}><ErrorState error={cat.error} onRetry={() => cat.refetch()} /></Page>;
  return (
    <Page title={page.title} description={page.description} actions={actions}>
      {cat.isLoading ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} rows={4} className="h-60" />)}</div>
        : list.length ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{list.map((t, i) => <ReportCard key={t.key} type={t} index={i} />)}</div>
        : <EmptyState title="No reports in this category" />}
      <RecentOutputs types={page.types} title={`Recent ${page.title.toLowerCase()}`} />
    </Page>
  );
}
