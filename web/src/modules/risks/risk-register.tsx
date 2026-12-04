import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, ClipboardList, Plus, Scale, ShieldAlert, ShieldCheck, UserRoundCog } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { filterLink } from '@/lib/list-state';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Chart } from '@/components/app/charts';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DEFAULT_MODEL, useRiskSummary, type RiskRow } from './api';
import { ScorePill, SafetyReviewBadge, TREATMENTS } from './components';
import { HeatLegend, RiskHeatmap } from './heatmap';
import { newTaskHref } from '@/modules/tasks/task-form';
import { useCreateRedirect } from '@/modules/threats/common';

export const RISK_COLUMNS: ColumnSpec<RiskRow>[] = [
  { key: 'ref', label: 'Risk ID', kind: 'mono', width: 110 },
  { key: 'title', label: 'Risk', kind: 'title', width: 300, sub: (r) => [r.category, r.asset_count ? `${r.asset_count} asset${r.asset_count === 1 ? '' : 's'}` : 'No assets linked'].join(' · ') },
  { key: 'inherent_score', label: 'Inherent', width: 120, sortable: true, render: (r) => <ScorePill score={r.inherent_score} l={r.likelihood} i={r.impact} /> },
  { key: 'residual_score', label: 'Residual', width: 120, sortable: true, render: (r) => <ScorePill score={r.residual_score} l={r.residual_likelihood} i={r.residual_impact} /> },
  { key: 'treatment', label: 'Treatment', kind: 'status', width: 120 },
  { key: 'status', label: 'Status', kind: 'status', width: 150 },
  { key: 'safety_review_status', label: 'Safety review', width: 170, render: (r) => <SafetyReviewBadge value={r.safety_review_status} /> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
  { key: 'review_date', label: 'Review date', width: 130, render: (r) => <span className={cn('tabular', r.review_overdue && 'text-danger font-medium')}>{r.review_date ? new Date(r.review_date).toISOString().slice(0, 10) : '—'}{r.review_overdue ? ' · overdue' : ''}</span> },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'category', label: 'Category', hidden: true },
  { key: 'rating', label: 'Rating', kind: 'severity', hidden: true },
  { key: 'acceptance_expiry', label: 'Acceptance expiry', kind: 'date', hidden: true },
  { key: 'safety_impact', label: 'Safety impact', kind: 'number', hidden: true },
  { key: 'production_impact', label: 'Production impact', kind: 'number', hidden: true },
  { key: 'environmental_impact', label: 'Environmental impact', kind: 'number', hidden: true },
  { key: 'updated_at', label: 'Updated', kind: 'relative', hidden: true },
];
export const RISK_FILTERS: FilterSpec[] = [
  { key: 'rating' }, { key: 'status' }, { key: 'treatment' }, { key: 'category' }, { key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Owner' },
  { key: 'safety_review_status' }, { key: 'review_overdue' }, { key: 'likelihood', kind: 'enum', options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })) },
  { key: 'impact', kind: 'enum', options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })) },
  { key: 'residual_likelihood', kind: 'enum', options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })) },
  { key: 'residual_impact', kind: 'enum', options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })) },
  { key: 'review_date', kind: 'daterange' }, { key: 'acceptance_expiry', kind: 'daterange' },
];

export default function RiskRegisterPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  useCreateRedirect('/risks/new');
  const [mode, setMode] = useState<'inherent' | 'residual'>('inherent');
  const summary = useRiskSummary();
  const s = summary.data;
  const model = s?.model ?? DEFAULT_MODEL;

  const selected = useMemo(() => {
    try {
      const f = JSON.parse(params.get('f') ?? '{}');
      const lk = mode === 'inherent' ? 'likelihood' : 'residual_likelihood', ik = mode === 'inherent' ? 'impact' : 'residual_impact';
      const l = Number(f[lk]?.[0] ?? f[lk]), i = Number(f[ik]?.[0] ?? f[ik]);
      return l && i ? { l, i } : null;
    } catch { return null; }
  }, [params, mode]);

  const drill = (l: number, i: number) => {
    const p = new URLSearchParams(params);
    let f: Record<string, unknown> = {};
    try { f = JSON.parse(p.get('f') ?? '{}'); } catch { /* ignore */ }
    for (const k of ['likelihood', 'impact', 'residual_likelihood', 'residual_impact']) delete f[k];
    if (!(selected?.l === l && selected?.i === i)) {
      if (mode === 'inherent') Object.assign(f, { likelihood: [String(l)], impact: [String(i)] });
      else Object.assign(f, { residual_likelihood: [String(l)], residual_impact: [String(i)] });
    }
    if (Object.keys(f).length) p.set('f', JSON.stringify(f)); else p.delete('f');
    p.delete('page');
    setParams(p, { replace: true });
    document.getElementById('risk-register-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const c = s?.counts ?? {};
  const trend = s?.trend ?? [];

  return (
    <Page title="Risk Register"
      description="OT cyber risks with likelihood and impact on the organisation’s configured scales, inherent and residual scoring, treatment and accountable owners."
      actions={can('risks:write') && <Button onClick={() => navigate('/risks/new')}><Plus className="size-4" />New risk</Button>}>
      {summary.isError ? <Panel title="Risk analytics"><ErrorState error={summary.error} onRetry={() => summary.refetch()} /></Panel> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4">
            <KpiCard index={0} icon={<Scale />} label="Open risks" value={s ? c.open : undefined} definition="Risks in the register that are not closed (includes accepted risks)." href="/risks" />
            <KpiCard index={1} icon={<AlertTriangle />} tone={(s?.byRating.find((x) => x.key === 'critical')?.n ?? 0) > 0 ? 'bad' : 'neutral'} label="Critical rating" value={s ? s.byRating.find((x) => x.key === 'critical')?.n ?? 0 : undefined}
              definition={`Open risks whose residual score (or inherent score when residual is not yet scored) is at least ${model.thresholds.critical}.`} href={filterLink('/risks', { rating: ['critical'], status: { nin: ['closed'] } })} />
            <KpiCard index={2} icon={<ShieldAlert />} tone={c.safety_pending ? 'warn' : 'neutral'} label="Safety review pending" value={s ? c.safety_pending : undefined}
              definition="Open risks with safety-relevant impact awaiting a qualified engineering safety review." href={filterLink('/risks', { safety_review_status: ['pending'] })} />
            <KpiCard index={3} icon={<CalendarClock />} tone={c.review_overdue ? 'warn' : 'neutral'} label="Reviews overdue" value={s ? c.review_overdue : undefined}
              definition="Open risks whose review date has passed." href={filterLink('/risks', { review_overdue: true })} footnote={c.review_unscheduled ? `${c.review_unscheduled} without a review date` : undefined} />
            <KpiCard index={4} icon={<ClipboardList />} tone={c.untreated ? 'warn' : 'neutral'} label="Treatment undecided" value={s ? c.untreated : undefined}
              definition="Open risks with no treatment decision yet." href={filterLink('/risks', { treatment: ['undecided'] })} footnote={c.residual_unscored ? `${c.residual_unscored} residual not scored` : undefined} />
            <KpiCard index={5} icon={<ShieldCheck />} tone={c.acceptance_expired ? 'bad' : c.acceptance_expiring ? 'warn' : 'neutral'} label="Accepted risks" value={s ? c.accepted : undefined}
              definition="Risks formally accepted through the multi-stage approval workflow. Acceptance is time-limited (maximum 12 months)." href="/risks/acceptance"
              footnote={s ? `${c.acceptance_pending} pending · ${c.acceptance_expiring} expiring ≤30d · ${c.acceptance_expired} expired` : undefined} />
          </div>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <Panel title="Risk heatmap" description="Open risks by likelihood and impact. Select a cell to filter the register below."
              actions={
                <div className="inline-flex rounded-md border border-input overflow-hidden text-xs" role="group" aria-label="Score basis">
                  {(['inherent', 'residual'] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cn('h-7 px-2.5 hover:bg-accent', m === 'residual' && 'border-s border-input', mode === m && 'bg-accent text-primary font-medium')}>{humanize(m)}</button>
                  ))}
                </div>
              }>
              {!s ? <Skeleton className="h-80 ots-skeleton" /> : (
                <div className="flex flex-col gap-3">
                  <RiskHeatmap cells={s.heatmap[mode]} model={model} mode={mode} onSelect={drill} selected={selected} />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <HeatLegend model={model} />
                    {mode === 'residual' && c.residual_unscored > 0 && <span className="text-[0.6875rem] text-muted-foreground">{c.residual_unscored} open risk(s) without a residual score are not shown.</span>}
                  </div>
                  {!model.configured && <p className="text-[0.6875rem] text-muted-foreground">Using default scales — configure them in Administration › Risk & Severity.</p>}
                </div>
              )}
            </Panel>
            <div className="flex flex-col gap-5 min-w-0">
              <Panel title="Risk trend" description="Average monthly inherent vs residual score from recorded risk history. Months without snapshots are gaps.">
                {!s ? <Skeleton className="h-52 ots-skeleton" /> : trend.length < 2 ? (
                  <EmptyState title="Not enough history yet" description="Trends appear once risk scores have been recorded in at least two months." className="py-8" />
                ) : (
                  <Chart type="line" height={210} ariaLabel="Average inherent and residual risk score per month"
                    series={[{ name: 'Inherent (avg)', data: trend.map((t) => t.inherent_avg) }, { name: 'Residual (avg)', data: trend.map((t) => t.residual_avg) }]}
                    options={{ xaxis: { categories: trend.map((t) => t.month) }, yaxis: { min: 0, max: 25, tickAmount: 5 }, legend: { position: 'top' }, markers: { size: 3 } }} />
                )}
              </Panel>
              <Panel title="By category" description="Open risks per category; select a bar to filter.">
                {!s ? <Skeleton className="h-40 ots-skeleton" /> : !s.byCategory.length ? <p className="text-sm text-muted-foreground py-6 text-center">No open risks.</p> : (
                  <ul className="flex flex-col gap-1.5">
                    {s.byCategory.map((x) => {
                      const max = Math.max(...s.byCategory.map((y) => y.n));
                      return (
                        <li key={x.key}>
                          <Link to={filterLink('/risks', { category: [x.key], status: { nin: ['closed'] } })} className="group grid grid-cols-[9rem_1fr_auto] items-center gap-2 text-xs hover:text-primary">
                            <span className="truncate">{x.key}</span>
                            <span className="h-2 rounded-full bg-accent overflow-hidden"><span className="block h-full rounded-full bg-primary/70 group-hover:bg-primary" style={{ width: `${(x.n / max) * 100}%` }} /></span>
                            <span className="tabular text-muted-foreground w-24 text-right">{x.n} · avg {x.avg_score ?? '—'}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        </>
      )}

      <div id="risk-register-table" className="scroll-mt-20">
        <ResourceTable<RiskRow>
          resource="risks" columns={RISK_COLUMNS} filters={RISK_FILTERS} defaultSort="-inherent_score"
          searchPlaceholder="Search risk ID, title or statement…" rowHref={(r) => `/risks/${r.id}`} exportTitle="OT risk register"
          bulkActions={[
            { label: 'Assign owner', icon: UserRoundCog, perm: 'risks:write', prompt: { field: 'owner_id', label: 'Risk owner', kind: 'user' } },
            { label: 'Set review date', icon: CalendarClock, perm: 'risks:write', prompt: { field: 'review_date', label: 'Review date', kind: 'date' } },
            { label: 'Set treatment', perm: 'risks:write', prompt: { field: 'treatment', label: 'Treatment', kind: 'enum', options: TREATMENTS.filter((t) => t !== 'accept').map((v) => ({ value: v, label: humanize(v) })) } },
          ]}
          rowActions={(r) => [
            { label: 'Open risk', onSelect: () => navigate(`/risks/${r.id}`) },
            { label: 'Create mitigation task', perm: 'tasks:write', onSelect: () => navigate(newTaskHref({ title: 'New mitigation task', links: [{ type: 'risk', id: r.id, label: `${r.ref} ${r.title}` }], initial: { type: 'mitigation', priority: ['critical', 'high'].includes(r.rating) ? 'high' : 'medium' }, returnTo: `/risks/${r.id}?tab=mitigation` })) },
            { label: 'Request acceptance', perm: 'risks:write', hidden: (x) => x.status === 'closed' || x.status === 'accepted', onSelect: () => navigate(`/risks/${r.id}?accept=1`) },
          ]}
          emptyState={<EmptyState icon={<Scale />} title="The risk register is empty"
            description="Record OT cyber risks with their threat scenario, affected assets, likelihood and impact."
            guidance={['Start with crown-jewel processes and safety-relevant assets.', 'Score inherent risk, document existing controls, then score residual risk.', 'Decide a treatment and assign an accountable owner and review date.']}
            action={can('risks:write') && <Button onClick={() => navigate('/risks/new')}><Plus className="size-4" />New risk</Button>} />}
        />
      </div>
    </Page>
  );
}

