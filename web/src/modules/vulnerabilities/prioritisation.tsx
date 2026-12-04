import { Fragment, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Calculator, ChevronDown, ChevronRight, RefreshCw, Scale } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, post } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useRecord, useResourceList } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Notice, Segmented } from './kit';
import { ConfidenceBadge, FACTOR_LABEL, PriorityBreakdown, breakdown, usePriorityModel, type VulnRow } from './shared';

const OPEN = ['open', 'triaged', 'in_remediation', 'mitigated'];

function ModelPanel() {
  const { can } = useAuth();
  const m = usePriorityModel();
  const invalidate = useInvalidate();
  const recalc = useMutation({
    mutationFn: () => post<{ evaluated: number; changed: number }>('/vulns/prioritise'),
    onSuccess: (r) => { toast.success(`Recalculated ${r.evaluated} findings — ${r.changed} changed priority or score`); invalidate('vulnerabilities', 'vulnerability_assets'); m.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (m.isError) return <Panel title="Prioritisation model"><ErrorState error={m.error} onRetry={() => m.refetch()} /></Panel>;
  const d = m.data;
  const weights = d ? Object.entries(d.weights).filter(([k]) => k !== 'compensatingControlCredit') : [];
  const total = weights.reduce((a, [, v]) => a + v, 0) || 1;
  return (
    <Panel title={<span className="inline-flex items-center gap-2"><Scale className="size-4 text-primary" />How priority is calculated</span>}
      description={d?.lastRecalculated ? `Last recalculated ${fmtDateTime(d.lastRecalculated.at)} by ${d.lastRecalculated.by}` : 'Scores are stored per finding and recalculated on triage, import or on demand.'}
      actions={can('vulns:write') && <Button size="sm" variant="outline" onClick={() => recalc.mutate()} disabled={recalc.isPending}><RefreshCw className={cn('size-3.5', recalc.isPending && 'animate-spin')} />{recalc.isPending ? 'Recalculating…' : 'Recalculate all'}</Button>}>
      {!d ? <Skeleton className="h-40 w-full ots-skeleton" /> : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <div className="rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed text-secondary-foreground">{d.formula}</div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Weights (organisation setting risk.vulnPriorityWeights)</h3>
              <div className="flex h-3 w-full overflow-hidden rounded-full" role="img" aria-label={weights.map(([k, v]) => `${FACTOR_LABEL[k]} ${v}`).join(', ')}>
                {weights.map(([k, v], i) => <span key={k} style={{ width: `${(v / total) * 100}%`, background: `var(--chart-${(i % 6) + 1})` }} />)}
              </div>
              <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                {weights.map(([k, v], i) => <li key={k} className="flex items-center gap-2"><span aria-hidden className="size-2 rounded-full" style={{ background: `var(--chart-${(i % 6) + 1})` }} />{FACTOR_LABEL[k]}<span className="ms-auto tabular">{v}</span></li>)}
                <li className="flex items-center gap-2 col-span-2 text-success"><span aria-hidden className="size-2 rounded-full bg-success" />Compensating-control credit (subtracted)<span className="ms-auto tabular">−{d.weights.compensatingControlCredit}</span></li>
              </ul>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">{d.bands.map((b) => <span key={b.priority} className="inline-flex items-center gap-1"><SeverityBadge value={b.priority} />≥ {b.min}</span>)}</div>
            <ul className="text-xs text-muted-foreground list-disc ps-4 space-y-1">{d.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Factor values (multiplied by the weight)</caption>
              <tbody>
                {Object.entries(d.factors).map(([k, vals]) => (
                  <tr key={k} className="border-t border-border align-top">
                    <th scope="row" className="py-1.5 pe-3 text-left font-medium whitespace-nowrap">{FACTOR_LABEL[k] ?? k}</th>
                    <td className="py-1.5"><span className="flex flex-wrap gap-x-3 gap-y-0.5">{Object.entries(vals).map(([v, n]) => <span key={v}>{humanize(v)} <span className="tabular text-muted-foreground">×{n}</span></span>)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Panel>
  );
}

export default function PrioritisationPage() {
  const [params] = useSearchParams();
  const focus = params.get('focus');
  const [scope, setScope] = useState<'open' | 'all'>('open');
  const [open, setOpen] = useState<Record<string, boolean>>(focus ? { [focus]: true } : {});
  const model = usePriorityModel();
  const list = useResourceList<VulnRow>('vulnerabilities', { sort: '-priority_score', pageSize: 100, filters: scope === 'open' ? { status: OPEN } : {} });
  const focused = useRecord<VulnRow>('vulnerabilities', focus && !list.data?.data.some((v) => v.id === focus) ? focus : undefined);
  const rows = useMemo(() => {
    const r = list.data?.data ?? [];
    return focused.data && !r.some((x) => x.id === focused.data!.data.id) ? [focused.data.data, ...r] : r;
  }, [list.data, focused.data]);
  return (
    <Page title="Risk Prioritisation" description="Priority combines severity, the criticality of affected assets, exposure, exploit evidence and confidence, reduced by compensating controls. The model is transparent and deterministic.">
      <ModelPanel />
      <Panel title="Ranked findings" description={`${list.data?.total ?? 0} findings · top 100 by priority score. Expand a row to see how each factor contributes.`}
        actions={<Segmented label="Scope" value={scope} onChange={(v) => setScope((v || 'all') as any)} options={[{ value: 'open', label: 'Open & mitigated' }, { value: 'all', label: 'All' }]} />}>
        {list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isLoading ? <Skeleton className="h-64 w-full ots-skeleton" /> : !rows.length ? (
          <EmptyState icon={<Calculator />} title="Nothing to prioritise" description="No findings in your site scope match this view." />
        ) : (
          <div className="overflow-x-auto -mx-5">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground bg-muted/60">
                <th scope="col" className="ps-5 py-2 font-normal w-10"><span className="sr-only">Expand</span></th>
                <th scope="col" className="py-2 font-normal">#</th><th scope="col" className="py-2 font-normal">Finding</th><th scope="col" className="py-2 font-normal">Score</th>
                <th scope="col" className="py-2 font-normal">Severity</th><th scope="col" className="py-2 font-normal">Asset criticality</th><th scope="col" className="py-2 font-normal">Exposure</th>
                <th scope="col" className="py-2 font-normal">Confidence</th><th scope="col" className="py-2 pe-5 font-normal">Status</th>
              </tr></thead>
              <tbody>
                {rows.map((v, i) => {
                  const b = breakdown(v, model.data);
                  const isOpen = !!open[v.id];
                  return (
                    <Fragment key={v.id}>
                      <tr className={cn('border-t border-border hover:bg-accent/40', v.id === focus && 'bg-primary/5')}>
                        <td className="ps-5 py-2"><Button size="sm" variant="ghost" mode="icon" aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} factor breakdown for ${v.ref}`} onClick={() => setOpen({ ...open, [v.id]: !isOpen })}>{isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</Button></td>
                        <td className="py-2 tabular text-muted-foreground">{i + 1}</td>
                        <td className="py-2 max-w-[22rem]"><Link to={`/vulnerabilities/${v.id}`} className="font-medium hover:text-primary line-clamp-1">{v.title}</Link><span className="font-mono text-[0.6875rem] text-muted-foreground">{v.ref} · {v.affected_asset_count} asset(s) · {v.site_name ?? 'No site'}</span></td>
                        <td className="py-2"><span className="inline-flex items-center gap-1.5"><SeverityBadge value={v.priority} /><span className="tabular font-semibold">{v.priority_score ?? '—'}</span></span></td>
                        <td className="py-2"><SeverityBadge value={v.severity} /></td>
                        <td className="py-2"><SeverityBadge value={b?.factors.criticality ?? 'unknown'} /></td>
                        <td className="py-2"><StatusBadge value={v.network_exposure} /></td>
                        <td className="py-2"><ConfidenceBadge value={v.confidence} /></td>
                        <td className="py-2 pe-5"><StatusBadge value={v.status} /></td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-muted/30"><td colSpan={9} className="px-5 py-4">
                          <div className="grid gap-4 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
                            <PriorityBreakdown v={v} model={model.data} />
                            <div className="text-sm text-secondary-foreground">
                              <p>{v.priority_factors?.explanation ?? 'No explanation recorded — recalculate to refresh.'}</p>
                              {!v.exploit_source && <Notice tone="info" className="mt-3">Exploit status has no connected source for this finding; the analyst-entered value is used.</Notice>}
                            </div>
                          </div>
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </Page>
  );
}
