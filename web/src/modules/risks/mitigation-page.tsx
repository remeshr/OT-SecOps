import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ListChecks, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { EmptyState, ErrorState, CardSkeleton } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { newTaskHref } from '@/modules/tasks/task-form';
import { dayOf } from './api';
import { ScorePill } from './components';

interface Plan { id: string; ref: string; title: string; rating: string; inherent_score: number; residual_score: number | null; treatment: string; status: string; owner_name?: string; site_name?: string; tasks: any[]; total: number; done: number; overdue: number }

export default function MitigationPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['r', 'tasks', 'mitigation-plans'], queryFn: () => get<Plan[]>('/risks/mitigation') });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'gaps' | 'overdue'>('all');
  const plans = useMemo(() => (q.data ?? []).filter((p) => (!search || `${p.ref} ${p.title}`.toLowerCase().includes(search.toLowerCase()))
    && (filter === 'all' || (filter === 'gaps' ? p.total === 0 : p.overdue > 0))), [q.data, search, filter]);
  const all = q.data ?? [];
  const tasksTotal = all.reduce((s, p) => s + p.total, 0), tasksDone = all.reduce((s, p) => s + p.done, 0);
  return (
    <Page title="Mitigation Plans" description="Mitigation tasks grouped by risk with progress. Risks set to “mitigate” without any task are shown as gaps.">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard index={0} label="Risks under mitigation" value={q.data ? all.length : undefined} definition="Open risks with treatment “mitigate” or at least one linked mitigation task." />
        <KpiCard index={1} label="Mitigation tasks done" value={q.data ? tasksDone : undefined} footnote={q.data ? `of ${tasksTotal} active tasks` : undefined} definition="Completed mitigation tasks (cancelled tasks excluded)." tone="good" />
        <KpiCard index={2} icon={<AlertTriangle />} label="Plans with overdue tasks" value={q.data ? all.filter((p) => p.overdue).length : undefined} tone={all.some((p) => p.overdue) ? 'warn' : 'neutral'} definition="Risks with at least one mitigation task past its due date." />
        <KpiCard index={3} label="Plans without tasks" value={q.data ? all.filter((p) => !p.total).length : undefined} tone={all.some((p) => !p.total) ? 'bad' : 'neutral'} definition="Risks whose treatment is “mitigate” but no mitigation task exists — treatment is not being tracked." />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-full sm:w-64" placeholder="Search risks…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search mitigation plans" />
        <div className="inline-flex rounded-md border border-input overflow-hidden text-sm" role="group" aria-label="Show">
          {(['all', 'overdue', 'gaps'] as const).map((f, i) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={cn('h-8 px-3 hover:bg-accent', i > 0 && 'border-s border-input', filter === f && 'bg-accent text-primary font-medium')}>
              {f === 'all' ? 'All plans' : f === 'overdue' ? 'Overdue tasks' : 'No tasks'}
            </button>
          ))}
        </div>
      </div>
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isLoading ? <div className="grid gap-4 lg:grid-cols-2"><CardSkeleton /><CardSkeleton /></div> : !plans.length ? (
        <Card><EmptyState icon={<ListChecks />} title={all.length ? 'No plans match' : 'No mitigation plans yet'} description="Set a risk’s treatment to “mitigate” and create mitigation tasks from the risk page." /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {plans.map((p, idx) => {
            const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
            return (
              <Card key={p.id} className="p-4 flex flex-col gap-3 ots-reveal" style={{ ['--i' as any]: idx }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to={`/risks/${p.id}?tab=mitigation`} className="font-medium text-mono hover:text-primary">{p.title}</Link>
                    <div className="text-xs text-muted-foreground">{p.ref} · {p.owner_name ?? 'No owner'}{p.site_name ? ` · ${p.site_name}` : ''}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1"><ScorePill score={p.residual_score ?? p.inherent_score} /><StatusBadge value={p.treatment} /></div>
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1"><span className="text-muted-foreground">Progress</span><span className="tabular">{p.total ? `${p.done}/${p.total} done · ${pct}%` : 'No tasks'}</span></div>
                  <div className="h-2 rounded-full bg-accent overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.ref} mitigation progress`}>
                    <div className="h-full bg-success rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                {p.tasks.length ? (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {p.tasks.slice(0, 5).map((t) => (
                      <li key={t.id} className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-3 py-2 text-sm">
                        <Link to={`/tasks/${t.id}`} className="basis-full sm:basis-auto flex-1 min-w-0 truncate hover:text-primary">{t.title}</Link>
                        <SeverityBadge value={t.priority} />
                        <StatusBadge value={t.status} />
                        <span className={cn('text-xs tabular sm:w-24 sm:text-right ms-auto', t.overdue ? 'text-danger font-medium' : 'text-muted-foreground')}>{t.due_date ? fmtDate(dayOf(t.due_date)) : 'No due date'}</span>
                      </li>
                    ))}
                    {p.tasks.length > 5 && <li className="px-3 py-1.5 text-xs"><Link className="text-primary hover:underline" to={`/risks/${p.id}?tab=mitigation`}>View all {p.tasks.length} tasks</Link></li>}
                  </ul>
                ) : <p className="text-sm text-danger flex items-center gap-1.5"><AlertTriangle className="size-4" />Treatment is “mitigate” but no tasks exist.</p>}
                {can('tasks:write') && <Button size="sm" variant="outline" className="self-start" onClick={() => navigate(newTaskHref({ title: 'New mitigation task', links: [{ type: 'risk', id: p.id, label: `${p.ref} ${p.title}` }], initial: { type: 'mitigation' }, returnTo: '/risks/mitigation' }))}><Plus className="size-3.5" />Add mitigation task</Button>}
              </Card>
            );
          })}
        </div>
      )}
    </Page>
  );
}
