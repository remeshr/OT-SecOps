import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Archive, ChevronDown, ChevronRight, ClipboardCheck, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Freshness, Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { EmptyState, ErrorState } from '@/components/app/states';
import { BoolBadge, ScoreBar, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { KPI_GRID, Notice, Segmented } from '../vulnerabilities/kit';
import { CheckResult, DriftBadge } from './shared';

// ---------------------------------- Backups -----------------------------------------------------------

export function ConfigBackupsPage() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [view, setView] = useState('');
  const list = useQuery({ queryKey: ['r', 'config_items', 'backups'], queryFn: () => get<{ data: any[]; refreshedAt: string }>('/config/backups') });
  const rows = (list.data?.data ?? []).filter((r) => (!q || `${r.name} ${r.asset_name} ${r.ref}`.toLowerCase().includes(q.toLowerCase()))
    && (!view || (view === 'none' ? !r.backup_available : view === 'no_procedure' ? !r.restore_procedure : view === 'untested' ? r.backup_id && r.restore_status !== 'verified' : true)));
  const all = list.data?.data ?? [];
  return (
    <Page title="Configuration Backups" description="Backup availability for each tracked configuration, the latest configuration/project backup record and the documented restore procedure. Restores always go through approved change management."
      meta={<Freshness at={list.data?.refreshedAt} onRefresh={() => list.refetch()} refreshing={list.isFetching} />}>
      <div className={KPI_GRID}>
        <KpiCard index={0} label="Configurations" value={list.data ? all.length : null} icon={<Archive />} definition="Tracked configuration items in your scope." />
        <KpiCard index={1} label="Without backup" value={list.data ? all.filter((r) => !r.backup_available).length : null} tone="bad" definition="Items with no available backup recorded." />
        <KpiCard index={2} label="No restore procedure" value={list.data ? all.filter((r) => !r.restore_procedure).length : null} tone="warn" definition="Items without a documented restore procedure reference." />
        <KpiCard index={3} label="Restore not verified" value={list.data ? all.filter((r) => r.backup_id && r.restore_status !== 'verified').length : null} tone="warn" definition="Items whose latest backup has not had a verified restore test." href={can('backups:read') ? '/backups' : undefined} />
      </div>
      <Notice tone="info" title="Restore is a change, not a button">Use “Request restore” on a configuration. It creates a change request and an approval; after approval an engineer performs the restore manually and records verification.</Notice>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 p-3 border-b border-border">
          <div className="relative w-full sm:w-72"><Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden /><Input aria-label="Search configurations" className="ps-8" placeholder="Search configuration, asset…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Segmented label="Backup view" value={view} onChange={setView} options={[{ value: '', label: 'All' }, { value: 'none', label: 'No backup' }, { value: 'no_procedure', label: 'No procedure' }, { value: 'untested', label: 'Restore unverified' }]} />
        </div>
        {list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isLoading ? <Skeleton className="h-64 m-4 ots-skeleton" /> : !rows.length ? <EmptyState icon={<Archive />} title="Nothing in this view" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">{['Configuration', 'Asset', 'Criticality', 'Backup available', 'Latest backup', 'Integrity', 'Restore test', 'Restore procedure'].map((h) => <th key={h} scope="col" className="px-4 py-2 font-normal whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border align-top">
                    <td className="px-4 py-2.5"><Link to={`/configuration/${r.id}?tab=restore`} className="font-medium hover:text-primary">{r.name}</Link><div className="font-mono text-[0.6875rem] text-muted-foreground">{r.ref} · v{r.current_version}</div></td>
                    <td className="px-4 py-2.5"><Link to={`/assets/${r.asset_id}`} className="hover:text-primary">{r.asset_name}</Link><div className="text-xs text-muted-foreground">{r.site_name}</div></td>
                    <td className="px-4 py-2.5"><SeverityBadge value={r.criticality} /></td>
                    <td className="px-4 py-2.5"><BoolBadge value={r.backup_available} yes="Available" no="None" /></td>
                    <td className="px-4 py-2.5 text-xs">{r.backup_id ? <><StatusBadge value={r.backup_status} /><div className="mt-1 text-muted-foreground">{r.last_success_at ? `Last success ${fmtRelative(r.last_success_at)}` : 'Never succeeded'} · {r.backup_source}</div></> : <span className="text-muted-foreground">No backup record</span>}</td>
                    <td className="px-4 py-2.5">{r.backup_id ? <StatusBadge value={r.integrity_status} /> : '—'}</td>
                    <td className="px-4 py-2.5">{r.backup_id ? <><StatusBadge value={r.restore_status} />{r.restore_verified_at && <div className="text-[0.6875rem] text-muted-foreground mt-1">{fmtDateTime(r.restore_verified_at)}</div>}</> : '—'}</td>
                    <td className="px-4 py-2.5 text-xs max-w-[18rem]">{r.restore_procedure ?? <span className="text-warning">Not documented</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}

// ---------------------------------- Compliance ------------------------------------------------------------

export function ConfigCompliancePage() {
  const c = useQuery({ queryKey: ['r', 'config_items', 'compliance'], queryFn: () => get<any>('/config/compliance') });
  const [mode, setMode] = useState<'baselines' | 'items'>('baselines');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const d = c.data;
  const items = useMemo(() => (d?.items ?? []).filter((i: any) => !q || `${i.name} ${i.asset_name}`.toLowerCase().includes(q.toLowerCase())), [d, q]);
  const evaluated = d ? d.totals.pass + d.totals.fail : 0;
  return (
    <Page title="Configuration Compliance" description="Evidence-based results per baseline rule: pass, fail or not evaluated (with the collected evidence). Not evaluated is never counted as compliant."
      meta={<Freshness at={d?.refreshedAt} onRefresh={() => c.refetch()} refreshing={c.isFetching} />}>
      {c.isError ? <Card><ErrorState error={c.error} onRetry={() => c.refetch()} /></Card> : (
        <>
          <div className={KPI_GRID}>
            <KpiCard index={0} label="Rule checks passed" value={d?.totals.pass} tone="good" icon={<ClipboardCheck />} definition="Rule evaluations with a pass result and evidence." />
            <KpiCard index={1} label="Failed" value={d?.totals.fail} tone={d?.totals.fail ? 'bad' : 'neutral'} definition="Rule evaluations that failed." />
            <KpiCard index={2} label="Not evaluated" value={d?.totals.not_evaluated} tone={d?.totals.not_evaluated ? 'warn' : 'neutral'} definition="Rules with no evaluation result for an assigned configuration. Unknown is not compliant." />
            <KpiCard index={3} label="Excepted" value={d?.totals.exception} definition="Rules covered by an active baseline exception." />
            <KpiCard index={4} label="Pass rate (evaluated)" value={evaluated ? Math.round((d.totals.pass / evaluated) * 1000) / 10 : null} unit="%" definition="Passed ÷ (passed + failed). Not-evaluated and excepted rules are excluded and shown separately." />
            <KpiCard index={5} label="No baseline" value={d?.noBaseline} tone={d?.noBaseline ? 'warn' : 'neutral'} definition="Configurations without an assigned baseline — compliance cannot be assessed." href={`/configuration?f=${encodeURIComponent(JSON.stringify({ baseline_id: ['__null__'] }))}`} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Group by" value={mode} onChange={(v) => setMode((v || 'baselines') as any)} options={[{ value: 'baselines', label: 'By baseline rule' }, { value: 'items', label: 'By configuration' }]} />
            {mode === 'items' && <div className="relative w-full sm:w-72"><Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden /><Input aria-label="Search configurations" className="ps-8" placeholder="Search configuration, asset…" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
          </div>
          {!d ? <Skeleton className="h-96 w-full ots-skeleton" /> : mode === 'baselines' ? (
            !d.baselines.length ? <Card><EmptyState icon={<ClipboardCheck />} title="No baselines assigned" description="Assign baselines to configurations to evaluate compliance." /></Card> : d.baselines.map((b: any) => (
              <Panel key={b.id} title={<Link to={`/configuration/baselines/${b.id}`} className="hover:text-primary">{b.name} v{b.version}</Link>} description={`${b.items} configuration(s)`}
                actions={<span className="text-xs tabular"><span className="text-success">{b.pass} pass</span> · <span className="text-danger">{b.fail} fail</span> · <span className="text-warning">{b.not_evaluated} not evaluated</span> · {b.exception} exception</span>}>
                <div className="overflow-x-auto -mx-5">
                  <table className="w-full text-sm">
                    <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">{['Rule', 'Requirement', 'Severity', 'Pass', 'Fail', 'Not evaluated', 'Exception', 'Pass rate'].map((h) => <th key={h} scope="col" className="px-5 py-2 font-normal">{h}</th>)}</tr></thead>
                    <tbody>
                      {b.rules.map((r: any) => {
                        const ev = r.pass + r.fail;
                        return (
                          <tr key={r.rule_id} className="border-t border-border">
                            <td className="px-5 py-2 font-mono text-xs">{r.rule_id}</td><td className="px-5 py-2">{r.title}</td><td className="px-5 py-2"><SeverityBadge value={r.severity} /></td>
                            <td className="px-5 py-2 tabular text-success">{r.pass}</td><td className={cn('px-5 py-2 tabular', r.fail && 'text-danger font-medium')}>{r.fail}</td>
                            <td className={cn('px-5 py-2 tabular', r.not_evaluated && 'text-warning')}>{r.not_evaluated}</td><td className="px-5 py-2 tabular">{r.exception}</td>
                            <td className="px-5 py-2 w-40">{ev ? <ScoreBar value={(r.pass / ev) * 100} /> : <span className="text-xs text-muted-foreground">Not evaluated</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>
            ))
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground"><th scope="col" className="w-10 px-3 py-2"><span className="sr-only">Expand</span></th>{['Configuration', 'Baseline', 'Drift', 'Pass', 'Fail', 'Not evaluated', 'Pass rate', 'Last collected'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-normal">{h}</th>)}</tr></thead>
                <tbody>
                  {items.map((i: any) => (
                    <Fragment key={i.id}>
                      <tr className="border-t border-border">
                        <td className="px-3 py-2"><Button size="sm" variant="ghost" mode="icon" aria-expanded={!!open[i.id]} aria-label={`Show rule results for ${i.name}`} onClick={() => setOpen({ ...open, [i.id]: !open[i.id] })}>{open[i.id] ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</Button></td>
                        <td className="px-3 py-2"><Link to={`/configuration/${i.id}?tab=checks`} className="font-medium hover:text-primary">{i.name}</Link><div className="text-xs text-muted-foreground">{i.asset_name} · {i.site_name}</div></td>
                        <td className="px-3 py-2">{i.baseline_name ?? <span className="text-warning text-xs">None</span>}</td>
                        <td className="px-3 py-2"><DriftBadge value={i.drift_status} /></td>
                        <td className="px-3 py-2 tabular text-success">{i.pass}</td><td className={cn('px-3 py-2 tabular', i.fail && 'text-danger font-medium')}>{i.fail}</td><td className={cn('px-3 py-2 tabular', i.not_evaluated && 'text-warning')}>{i.not_evaluated}</td>
                        <td className="px-3 py-2 w-40">{i.evaluatedPct !== null ? <ScoreBar value={i.evaluatedPct} /> : <span className="text-xs text-muted-foreground">Not evaluated</span>}</td>
                        <td className="px-3 py-2 text-xs">{fmtRelative(i.last_collected_at)}</td>
                      </tr>
                      {open[i.id] && (
                        <tr className="bg-muted/30"><td colSpan={9} className="px-6 py-3">
                          {!i.results.length ? <p className="text-sm text-muted-foreground">No baseline rules to evaluate.</p> : (
                            <ul className="flex flex-col gap-2">{i.results.map((r: any) => (
                              <li key={r.rule_id} className="grid grid-cols-[6rem_minmax(0,1fr)_8rem] gap-3 text-sm items-start">
                                <span className="font-mono text-xs pt-0.5">{r.rule_id}</span>
                                <span><span className="font-medium">{r.title}</span><span className="block text-xs text-muted-foreground">{r.evidence ?? 'No evidence collected'}{r.checked_at ? ` · ${fmtRelative(r.checked_at)}` : ''}</span></span>
                                <CheckResult value={r.result} />
                              </li>
                            ))}</ul>
                          )}
                        </td></tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          <p className="text-xs text-muted-foreground">Results come from collected evidence (read-only collection). OT Security Operations does not modify devices to test compliance.</p>
        </>
      )}
    </Page>
  );
}
