import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CalendarRange, Pencil } from 'lucide-react';
import { get } from '@/lib/api';
import { fmtDate, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { cssVar, Chart } from '@/components/app/charts';
import { KpiCard } from '@/components/app/kpi-card';
import { Freshness, Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Link, useNavigate } from 'react-router-dom';
import { Skeleton } from '@/components/ui/skeleton';
import type { AssetRow } from './assets-list';
import { AssetLink } from './shared';

interface LifecycleData {
  kpis: { active_total: number; eol: number; unsupported: number; expiring_12m: number; unknown_support: number; no_replacement_plan: number; retired: number; critical_unsupported: number };
  byStatus: { status: string; count: number }[];
  events: { id: string; ref: string; name: string; criticality: string; safety_relevant: boolean; site_name: string; category_name: string; lifecycle_status: string; has_plan: boolean; kind: string; date: string }[];
  quarters: { quarter: string; kind: string; count: number }[];
  refreshedAt: string;
}

const EVENT_LABEL: Record<string, string> = { support_expiry: 'Support expires', end_of_life: 'End of life', retirement: 'Planned retirement', commissioning: 'Commissioning' };
const EVENT_TONE: Record<string, string> = { support_expiry: 'bg-warning', end_of_life: 'bg-danger', retirement: 'bg-neutral', commissioning: 'bg-info' };

const COLUMNS: ColumnSpec<AssetRow & Record<string, any>>[] = [
  { key: 'ref', label: 'Asset ID', kind: 'mono', width: 110 },
  { key: 'name', label: 'Asset', kind: 'title', width: 230, sub: (r) => [r.vendor, r.model].filter(Boolean).join(' · ') || '—' },
  { key: 'criticality', label: 'Criticality', width: 120, render: (r) => <span className="inline-flex gap-1"><SeverityBadge value={r.criticality} />{r.safety_relevant && <SafetyBadge value />}</span> },
  { key: 'lifecycle_status', label: 'Lifecycle', kind: 'status', width: 140 },
  { key: 'support_status', label: 'Support', kind: 'status', width: 130 },
  { key: 'support_expiry', label: 'Support expiry', kind: 'date', width: 130 },
  { key: 'eol_date', label: 'End of life', kind: 'date', width: 130 },
  { key: 'replacement_plan', label: 'Replacement plan', width: 240, render: (r) => r.replacement_plan ? <span className="truncate text-xs">{r.replacement_plan}</span>
    : ['end_of_life', 'end_of_support'].includes(r.lifecycle_status) || r.support_status === 'unsupported' ? <span className="text-xs text-danger">Missing</span> : <span className="text-muted-foreground">—</span> },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'category_name', label: 'Category', width: 140 },
  { key: 'procurement_date', label: 'Procured', kind: 'date', hidden: true },
  { key: 'commission_date', label: 'Commissioned', kind: 'date', hidden: true },
  { key: 'retirement_date', label: 'Retirement', kind: 'date', hidden: true },
  { key: 'firmware', label: 'Firmware', kind: 'mono', hidden: true },
  { key: 'owner_name', label: 'Owner', kind: 'user', hidden: true },
];

export default function LifecyclePage() {
  const q = useQuery({ queryKey: ['assets-lifecycle'], queryFn: () => get<LifecycleData>('/assets/lifecycle/summary') });
  const [kinds, setKinds] = useState<string[]>(['support_expiry', 'end_of_life', 'retirement']);
  const navigate = useNavigate();
  const k = q.data?.kpis;
  const today = new Date().toISOString().slice(0, 10);
  const grouped = useMemo(() => {
    const g = new Map<string, LifecycleData['events']>();
    for (const e of (q.data?.events ?? []).filter((x) => kinds.includes(x.kind))) {
      const m = String(e.date).slice(0, 7);
      g.set(m, [...(g.get(m) ?? []), e]);
    }
    return [...g.entries()];
  }, [q.data?.events, kinds]);
  const quarters = [...new Set((q.data?.quarters ?? []).map((x) => x.quarter))];
  const series = ['support_expiry', 'end_of_life'].map((kind) => ({ name: EVENT_LABEL[kind], data: quarters.map((qq) => q.data?.quarters.find((x) => x.quarter === qq && x.kind === kind)?.count ?? 0) }));
  const f = (o: Record<string, any>) => `/assets?f=${encodeURIComponent(JSON.stringify(o))}`;
  return (
    <Page title="Asset Lifecycle" description="Procurement, commissioning, vendor support, end of life, retirement and replacement planning across the inventory."
      actions={<Freshness at={q.data?.refreshedAt} onRefresh={() => q.refetch()} refreshing={q.isFetching} />}>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      <div className="grid gap-3 sm:gap-4 grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-5">
        <KpiCard index={0} label="End of life" value={k?.eol ?? null} definition="Active assets with lifecycle status end of life, or an end-of-life date that has passed." tone={k?.eol ? 'bad' : 'good'} href={f({ lifecycle_status: ['end_of_life'] })} />
        <KpiCard index={1} label="Unsupported" value={k?.unsupported ?? null} definition="Active assets whose vendor support status is unsupported." tone={k?.unsupported ? 'bad' : 'good'} href={f({ support_status: ['unsupported'] })}
          footnote={k?.critical_unsupported ? `${k.critical_unsupported} critical` : undefined} />
        <KpiCard index={2} label="Expiring in 12 months" value={k?.expiring_12m ?? null} definition="Active assets whose support expiry or end-of-life date falls within the next 12 months." tone={k?.expiring_12m ? 'warn' : 'neutral'}
          href={f({ support_expiry: { gte: today, lte: new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10) } })} />
        <KpiCard index={3} label="Support status unknown" value={k?.unknown_support ?? null} definition="Active assets with support status unknown or no support/EoL dates recorded. Unknown is not treated as supported." tone={k?.unknown_support ? 'warn' : 'good'} href={f({ support_status: ['unknown'] })} />
        <KpiCard index={4} label="No replacement plan" value={k?.no_replacement_plan ?? null} definition="Unsupported, end-of-support or end-of-life assets without a documented replacement plan." tone={k?.no_replacement_plan ? 'bad' : 'good'} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Panel title="Support expiry and end of life by quarter" description="Next 36 months, active assets only.">
          {q.isLoading ? <Skeleton className="h-64 ots-skeleton" /> : !quarters.length ? <EmptyState icon={<CalendarRange />} title="No dates in the next 36 months" description="Record support expiry and end-of-life dates on assets to plan replacements." className="py-10" /> : (
            <Chart type="bar" height={280} ariaLabel={`Assets reaching support expiry and end of life per quarter: ${quarters.map((qq, i) => `${qq} ${series[0].data[i]} expiries, ${series[1].data[i]} end of life`).join('; ')}`}
              series={series} options={{ chart: { stacked: true }, xaxis: { categories: quarters }, colors: [cssVar('--warning'), cssVar('--danger')], legend: { position: 'top' }, yaxis: { labels: { formatter: (v: number) => String(Math.round(v)) } } }} />
          )}
        </Panel>
        <Panel title="Upcoming lifecycle events" description="From 6 months ago to 36 months ahead."
          actions={<div className="flex flex-wrap gap-1">{Object.keys(EVENT_LABEL).map((kk) => (
            <button key={kk} type="button" aria-pressed={kinds.includes(kk)} onClick={() => setKinds(kinds.includes(kk) ? kinds.filter((x) => x !== kk) : [...kinds, kk])}
              className={cn('inline-flex items-center gap-1 rounded-full border px-2 h-6 text-[0.6875rem]', kinds.includes(kk) ? 'border-primary/40 bg-primary/5 text-foreground' : 'border-border text-muted-foreground')}>
              <span aria-hidden className={cn('size-2 rounded-full', EVENT_TONE[kk])} />{EVENT_LABEL[kk]}
            </button>
          ))}</div>}>
          <div className="max-h-[300px] overflow-y-auto -me-2 pe-2">
            {q.isLoading ? <Skeleton className="h-48 ots-skeleton" /> : !grouped.length ? <p className="text-sm text-muted-foreground py-6 text-center">No events for the selected types.</p> : (
              <ol className="flex flex-col gap-4">
                {grouped.map(([month, evs]) => (
                  <li key={month}>
                    <div className="sticky top-0 bg-card text-xs font-semibold text-muted-foreground py-1">{new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))}{month < today.slice(0, 7) && ' · past'}</div>
                    <ul className="flex flex-col gap-1.5 border-s border-border ps-3 ms-1">
                      {evs.map((e) => (
                        <li key={`${e.id}${e.kind}`} className="relative text-sm">
                          <span aria-hidden className={cn('absolute -start-[17px] top-1.5 size-2 rounded-full ring-2 ring-card', EVENT_TONE[e.kind])} />
                          <div className="flex items-center gap-2 min-w-0"><AssetLink id={e.id} name={e.name} className="text-[0.8125rem]" /><SeverityBadge value={e.criticality} /></div>
                          <div className="text-xs text-muted-foreground">{EVENT_LABEL[e.kind]} · {fmtDate(e.date)} · {e.site_name}{!e.has_plan && e.kind !== 'commissioning' && <span className="text-danger"> · no replacement plan</span>}</div>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Panel>
      </div>
      {q.data && (
        <div className="flex flex-wrap gap-2 text-xs">
          {q.data.byStatus.map((s) => <Link key={s.status} to={f({ lifecycle_status: [s.status] })} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 h-7 hover:border-primary/40"><StatusBadge value={s.status} /><span className="tabular">{s.count}</span></Link>)}
        </div>
      )}
      <ResourceTable<AssetRow & Record<string, any>>
        resource="assets" stateKey="asset-lifecycle" columns={COLUMNS} defaultSort="eol_date"
        filters={[{ key: 'lifecycle_status' }, { key: 'support_status' }, { key: 'support_expiry', label: 'Support expiry', kind: 'daterange' }, { key: 'eol_date', label: 'End of life', kind: 'daterange' },
          { key: 'site_id', label: 'Site' }, { key: 'category_id', label: 'Category' }, { key: 'criticality' }, { key: 'vendor', kind: 'enum', facet: true }]}
        searchPlaceholder="Search assets…" rowHref={(r) => `/assets/${r.id}`} exportTitle="Asset lifecycle"
        rowActions={() => [{ label: 'Edit lifecycle dates', icon: Pencil, perm: 'assets:write', onSelect: (r) => navigate(`/assets/${r.id}/lifecycle`) }]}
        bulkActions={[{ label: 'Set support status', icon: CalendarClock, perm: 'assets:write', prompt: { field: 'support_status', label: 'Support status', kind: 'enum', options: ['supported', 'extended', 'unsupported', 'unknown'].map((v) => ({ value: v, label: humanize(v) })) } }]}
      />
    </Page>
  );
}

