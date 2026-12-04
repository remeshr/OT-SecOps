import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CheckCircle2, Flag, LifeBuoy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { KpiCard } from '@/components/app/kpi-card';
import { Freshness, Page } from '@/components/app/page';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { KpiGrid } from '@/modules/threats/common';
import { ImpactBadge, type Milestone } from './shared';

interface RecoveryRow {
  id: string; ref: string; title: string; severity: string; status: string; site_name?: string; owner_name?: string; operational_impact: string; safety_impact: string;
  detected_at: string; milestones: Milestone[]; total: number; done: number; progress: number | null; overdue: number;
}

export default function RecoveryPage() {
  const q = useQuery({ queryKey: ['r', 'incidents', 'recovery'], queryFn: () => get<RecoveryRow[]>('/incidents/recovery'), refetchInterval: 60_000 });
  const [show, setShow] = useState<'open' | 'overdue' | 'all'>('open');
  const rows = useMemo(() => (q.data ?? []).filter((r) => show === 'all' || (show === 'overdue' ? r.overdue > 0 : r.status !== 'closed')), [q.data, show]);
  const all = q.data ?? [];
  const milestones = all.filter((r) => r.status !== 'closed').flatMap((r) => r.milestones);
  const done = milestones.filter((m) => m.status === 'done').length;
  const overdue = milestones.filter((m) => m.overdue).length;
  const unowned = milestones.filter((m) => m.status !== 'done' && !m.ownerName).length;
  return (
    <Page title="Recovery Tracking" description="Recovery milestones across open incidents — progress, owners and overdue items until operations are restored to a known-good state."
      actions={<Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt) : null} onRefresh={() => q.refetch()} refreshing={q.isFetching} />}>
      <KpiGrid cols={4}>
        <KpiCard index={0} label="Incidents in recovery tracking" value={all.filter((r) => r.status !== 'closed').length} icon={<LifeBuoy />} definition="Open incidents with recovery milestones, or in the eradication / recovery stages." />
        <KpiCard index={1} label="Milestones complete" value={milestones.length ? Math.round((done / milestones.length) * 100) : null} unit="%" icon={<CheckCircle2 />} tone="neutral" definition="Completed milestones as a share of all planned (non-cancelled) milestones on open incidents." footnote={`${done} of ${milestones.length}`} />
        <KpiCard index={2} label="Overdue milestones" value={overdue} icon={<CalendarClock />} tone={overdue ? 'bad' : 'good'} definition="Milestones past their target date that are not done." />
        <KpiCard index={3} label="Milestones without owner" value={unowned} icon={<Flag />} tone={unowned ? 'warn' : 'good'} definition="Open milestones with no accountable owner." />
      </KpiGrid>
      <div role="group" aria-label="Show" className="flex gap-1.5">
        {(['open', 'overdue', 'all'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={cn('rounded-full border px-3 h-7 text-xs font-medium', show === k ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-card hover:bg-accent')}>
            {k === 'open' ? 'Open incidents' : k === 'overdue' ? 'With overdue milestones' : 'Including recently closed'}
          </button>
        ))}
      </div>
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
        : q.isLoading ? <div className="flex flex-col gap-4">{[0, 1].map((i) => <CardSkeleton key={i} rows={4} />)}</div>
        : !rows.length ? <Card><EmptyState icon={<LifeBuoy />} title="Nothing to track" description="Recovery milestones are planned on an incident’s Recovery tab. Incidents in eradication or recovery also appear here." /></Card>
        : (
          <div className="flex flex-col gap-4">
            {rows.map((r) => (
              <Card key={r.id} className="p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to={`/incidents/${r.id}?tab=recovery`} className="font-medium text-mono hover:text-primary">{r.ref} · {r.title}</Link>
                    <div className="text-xs text-muted-foreground">{r.site_name ?? 'No site'} · owner {r.owner_name ?? 'unassigned'} · detected {fmtRelative(r.detected_at)}</div>
                  </div>
                  <div className="flex flex-wrap gap-1.5"><SeverityBadge value={r.severity} /><StatusBadge value={r.status} /><ImpactBadge kind="operational" value={r.operational_impact} /></div>
                </div>
                {r.total ? (
                  <>
                    <div className="flex items-center gap-3"><Progress value={r.progress ?? 0} className="h-2" aria-label={`${r.ref} recovery progress`} /><span className="text-sm tabular whitespace-nowrap">{r.done}/{r.total}{r.overdue ? <span className="text-danger"> · {r.overdue} overdue</span> : null}</span></div>
                    <ul className="grid gap-1.5 md:grid-cols-2">
                      {r.milestones.map((m) => (
                        <li key={m.id} className="flex items-center gap-2 text-sm">
                          <CheckCircle2 className={cn('size-4 shrink-0', m.status === 'done' ? 'text-success' : 'text-muted-foreground/40')} aria-hidden />
                          <span className={cn('flex-1 truncate', m.status === 'done' && 'text-muted-foreground')}>{m.title}</span>
                          <span className={cn('text-xs whitespace-nowrap', m.overdue ? 'text-danger font-medium' : 'text-muted-foreground')}>{m.ownerName ?? 'No owner'}{m.due ? ` · ${fmtDate(m.due)}` : ''}</span>
                          <StatusBadge value={m.overdue ? 'overdue' : m.status} />
                        </li>
                      ))}
                    </ul>
                  </>
                ) : <p className="text-sm text-warning">No recovery milestones planned yet for an incident in {r.status}.</p>}
              </Card>
            ))}
          </div>
        )}
    </Page>
  );
}
