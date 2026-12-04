import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Columns3, GripVertical, Link2, ListTodo, Search, ShieldCheck, Table2, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useAction } from '@/hooks/use-resource';
import { Freshness, Page } from '@/components/app/page';
import { EvidencePanel, FieldList } from '@/components/app/record-detail';
import { UserChip } from '@/components/app/resource-table/cells';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Kanban, KanbanBoard, KanbanColumn, KanbanColumnContent, KanbanItem, KanbanItemHandle, KanbanOverlay } from '@/components/ui/kanban';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, Notice, Segmented } from './kit';

interface Task {
  id: string; ref: string; title: string; description?: string; status: string; priority: string; owner_id?: string; owner_name?: string; site_name?: string; due_date?: string; overdue?: boolean;
  dependencies: string[]; dependency_tasks: { id: string; ref: string; status: string }[]; completion_evidence?: string; requires_retest: boolean; closure_approved_by?: string; closure_approved_by_name?: string;
  completed_at?: string; created_by?: string; created_by_name?: string; created_at: string; updated_at: string; checklist_total: number; checklist_done: number; evidence_count: number;
  vuln_id?: string; vuln_ref?: string; vuln_title?: string; vuln_severity?: string; vuln_priority?: string; retest_status?: string; vuln_status?: string;
}

const COLUMNS = [
  { key: 'todo', title: 'To do' }, { key: 'in_progress', title: 'In progress' }, { key: 'blocked', title: 'Blocked' },
  { key: 'in_review', title: 'Awaiting closure approval' }, { key: 'done', title: 'Closed' },
];

function DepsBadge({ t }: { t: Task }) {
  const open = t.dependency_tasks.filter((d) => !['done', 'cancelled'].includes(d.status));
  if (!t.dependency_tasks.length) return null;
  return <span className={cn('inline-flex items-center gap-1 text-[0.6875rem]', open.length ? 'text-warning' : 'text-muted-foreground')} title={t.dependency_tasks.map((d) => `${d.ref} (${humanize(d.status)})`).join(', ')}><Link2 className="size-3" aria-hidden />{open.length ? `${open.length} open dependenc${open.length === 1 ? 'y' : 'ies'}` : 'Dependencies done'}</span>;
}

function RetestBadge({ t }: { t: Task }) {
  if (!t.requires_retest) return <span className="text-[0.6875rem] text-muted-foreground">No retest required</span>;
  return <StatusBadge value={t.retest_status === 'passed' ? 'passed' : t.retest_status === 'failed' ? 'failed' : 'pending'} label={`Retest ${humanize(t.retest_status === 'not_required' ? 'not recorded' : t.retest_status)}`} />;
}

function TaskCard({ t, onOpen }: { t: Task; onOpen: () => void }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3 shadow-[var(--shadow-card)] flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <KanbanItemHandle className="mt-0.5 text-muted-foreground"><GripVertical className="size-4" aria-label={`Drag ${t.ref}`} /></KanbanItemHandle>
        <button type="button" onClick={onOpen} className="text-left min-w-0 flex-1">
          <div className="font-mono text-[0.6875rem] text-muted-foreground">{t.ref}{t.vuln_ref ? ` · ${t.vuln_ref}` : ''}</div>
          <div className="text-sm font-medium line-clamp-2 hover:text-primary">{t.title}</div>
        </button>
        <SeverityBadge value={t.priority} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-muted-foreground">
        <UserChip name={t.owner_name} />
        <span className={t.overdue ? 'text-danger font-medium' : ''}>{t.due_date ? `Due ${fmtDate(t.due_date)}` : 'No due date'}</span>
        {t.checklist_total > 0 && <span>{t.checklist_done}/{t.checklist_total} steps</span>}
        {t.evidence_count > 0 && <span>{t.evidence_count} evidence file(s)</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2"><DepsBadge t={t} />{t.status !== 'todo' && <RetestBadge t={t} />}</div>
    </div>
  );
}

function ClosurePanel({ t, open, onOpenChange }: { t: Task | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [ev, setEv] = useState('');
  useEffect(() => { if (open) setEv(t?.completion_evidence ?? ''); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = useAction(`/vulns/remediation/${t?.id}/move`, { invalidate: ['remediation', 'tasks', 'vulnerabilities'], success: 'Submitted for closure approval', onSuccess: () => onOpenChange(false) });
  if (!t) return null;
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Submit ${t.ref} for closure`} description="Closure requires completion evidence and approval by an independent holder of vulns:approve (not the owner or creator)."
      onSubmit={() => move.mutate({ status: 'done', evidence: ev })} pending={move.isPending} disabled={ev.trim().length < 10} submitLabel="Submit for closure">
      <Field label="Completion evidence (required)" htmlFor="cl-ev" help="What was done, on which assets, and how it was verified. Attach files from the task panel."><Textarea id="cl-ev" rows={5} value={ev} onChange={(e) => setEv(e.target.value)} /></Field>
      {t.requires_retest && t.retest_status !== 'passed' && <Notice tone="warn" title="Retest required before approval">Record a passed retest on {t.vuln_ref ?? 'the finding'} — the approver cannot close the task until then.</Notice>}
    </ActionPanel>
  );
}

function TaskPanel({ t, onClose, onClosure }: { t: Task | null; onClose: () => void; onClosure: (t: Task) => void }) {
  const { can, user } = useAuth();
  const [comment, setComment] = useState('');
  const approve = useAction(`/vulns/remediation/${t?.id}/approve-closure`, { invalidate: ['remediation', 'tasks', 'vulnerabilities'], success: 'Closure approved', onSuccess: onClose });
  const move = useAction<{ status: string; note?: string }>(`/vulns/remediation/${t?.id}/move`, { invalidate: ['remediation', 'tasks'], success: 'Task updated' });
  const sod = t && (t.owner_id === user?.id || t.created_by === user?.id);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (t?.id) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [t?.id]);
  return (
    t && (
      <section ref={ref} aria-label={`Remediation task ${t.ref}`} className="ots-fade scroll-mt-24 rounded-xl border border-primary/30 bg-card shadow-[var(--shadow-card)] min-w-0">
        <header className="flex items-start justify-between gap-3 px-4 sm:px-5 py-4 border-b border-border">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-mono break-words">{t.title}</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{t.ref} · remediation task</p>
          </div>
          <Button type="button" variant="ghost" mode="icon" size="sm" onClick={onClose} aria-label="Close task details"><X className="size-4" /></Button>
        </header>
        {t && (
          <div className="p-4 sm:p-5 grid gap-5 lg:grid-cols-2 min-w-0">
            <div className="flex flex-col gap-5 min-w-0">
            <div className="flex flex-wrap gap-1.5"><StatusBadge value={t.status} /><SeverityBadge value={t.priority} /><RetestBadge t={t} /></div>
            <FieldList items={[
              { label: 'Finding', value: t.vuln_id ? <Link to={`/vulnerabilities/${t.vuln_id}`} className="hover:text-primary">{t.vuln_ref} — {t.vuln_title}</Link> : null, wide: true },
              { label: 'Owner', value: t.owner_name }, { label: 'Due', value: t.due_date ? `${fmtDate(t.due_date)}${t.overdue ? ' (overdue)' : ''}` : null },
              { label: 'Site', value: t.site_name }, { label: 'Created', value: `${t.created_by_name ?? 'Unknown'} · ${fmtRelative(t.created_at)}` },
              { label: 'Description', value: t.description, wide: true },
              { label: 'Dependencies', value: t.dependency_tasks.length ? t.dependency_tasks.map((d) => `${d.ref} (${humanize(d.status)})`).join(', ') : 'None', wide: true },
              { label: 'Checklist', value: t.checklist_total ? `${t.checklist_done} of ${t.checklist_total} complete` : 'No checklist' },
              { label: 'Completion evidence', value: t.completion_evidence, wide: true },
              { label: 'Closure approved by', value: t.closure_approved_by_name ? `${t.closure_approved_by_name} · ${fmtDate(t.completed_at)}` : null },
            ]} />
            {t.status !== 'done' && can('vulns:write') && (
              <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
                {['todo', 'blocked'].includes(t.status) && <Button size="sm" variant="outline" onClick={() => move.mutate({ status: 'in_progress' })}>Start work</Button>}
                {t.status !== 'blocked' && t.status !== 'in_review' && <Button size="sm" variant="outline" onClick={() => move.mutate({ status: 'blocked' })}>Mark blocked</Button>}
                {t.status !== 'in_review' && <Button size="sm" onClick={() => onClosure(t)}><CheckCircle2 className="size-3.5" />Submit for closure</Button>}
              </div>
            )}
            {t.status === 'in_review' && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 flex flex-col gap-2">
                <div className="text-sm font-medium flex items-center gap-2"><ShieldCheck className="size-4 text-primary" />Closure approval</div>
                {!can('vulns:approve') ? <p className="text-xs text-muted-foreground">Awaiting a holder of vulns:approve.</p>
                  : sod ? <p className="text-xs text-muted-foreground">Separation of duties: as the owner or creator of this task you cannot approve its closure.</p>
                  : (<>
                    <Textarea rows={2} aria-label="Approval comment" placeholder="Comment (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
                    <div><Button size="sm" onClick={() => approve.mutate({ comment })} disabled={approve.isPending}><ShieldCheck className="size-3.5" />Approve closure</Button></div>
                  </>)}
              </div>
            )}
            </div>
            <div className="min-w-0"><EvidencePanel type="tasks" id={t.id} canUpload={can('vulns:write') || can('tasks:write')} /></div>
          </div>
        )}
      </section>
    )
  );
}

export default function RemediationPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'kanban' | 'table'>((params.get('view') as any) === 'table' ? 'table' : 'kanban');
  const [q, setQ] = useState('');
  const [closure, setClosure] = useState<Task | null>(null);
  const list = useQuery({ queryKey: ['r', 'remediation', q], queryFn: () => get<{ data: Task[]; refreshedAt: string }>('/vulns/remediation', { q: q || undefined }) });
  const tasks = list.data?.data ?? [];
  const selected = tasks.find((t) => t.id === params.get('task')) ?? null;
  const openTask = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('task', id); else p.delete('task'); setParams(p, { replace: true }); };
  const grouped = useMemo(() => Object.fromEntries(COLUMNS.map((c) => [c.key, tasks.filter((t) => t.status === c.key)])) as Record<string, Task[]>, [tasks]);
  const [cols, setCols] = useState<Record<string, Task[]>>(grouped);
  useEffect(() => setCols(grouped), [grouped]);
  const move = useAction<{ id: string; status: string }>((b) => `/vulns/remediation/${b.id}/move`, { invalidate: ['remediation', 'tasks', 'vulnerabilities'], success: 'Task moved' });
  const onMove = ({ activeContainer, overContainer, event }: { activeContainer: string; overContainer: string; event: any }) => {
    if (activeContainer === overContainer) return;
    const t = tasks.find((x) => x.id === event.active.id);
    if (!t || !can('vulns:write')) return;
    if (overContainer === 'done' || overContainer === 'in_review') { setClosure(t); return; }
    if (t.status === 'done' && !can('vulns:approve')) return;
    setCols({ ...cols, [activeContainer]: cols[activeContainer].filter((x) => x.id !== t.id), [overContainer]: [{ ...t, status: overContainer }, ...cols[overContainer]] });
    move.mutate({ id: t.id, status: overContainer }, { onError: () => setCols(grouped) });
  };
  const counts = { open: tasks.filter((t) => !['done', 'cancelled'].includes(t.status)).length, overdue: tasks.filter((t) => t.overdue).length, review: tasks.filter((t) => t.status === 'in_review').length };

  return (
    <Page title="Remediation Tracking" description="Remediation tasks linked to findings: ownership, due dates, dependencies, evidence, retesting and independent closure approval."
      meta={<Freshness at={list.data?.refreshedAt} onRefresh={() => list.refetch()} refreshing={list.isFetching} />}
      actions={<Segmented label="View" value={view} onChange={(v) => setView((v || 'kanban') as any)} options={[{ value: 'kanban', label: <span className="inline-flex items-center gap-1"><Columns3 className="size-3.5" />Board</span> }, { value: 'table', label: <span className="inline-flex items-center gap-1"><Table2 className="size-3.5" />Table</span> }]} />}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72"><Search className="absolute start-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden /><Input aria-label="Search tasks" className="ps-8" placeholder="Search task, finding…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <span className="text-xs text-muted-foreground">{counts.open} open · <span className={counts.overdue ? 'text-danger' : ''}>{counts.overdue} overdue</span> · {counts.review} awaiting closure approval</span>
      </div>
      <ClosurePanel t={closure} open={!!closure} onOpenChange={(o) => !o && setClosure(null)} />
      <TaskPanel t={selected} onClose={() => openTask(null)} onClosure={(t) => setClosure(t)} />
      {list.isError ? <Card><ErrorState error={list.error} onRetry={() => list.refetch()} /></Card> : list.isLoading ? <Skeleton className="h-96 w-full ots-skeleton" /> : !tasks.length ? (
        <Card><EmptyState icon={<ListTodo />} title="No remediation tasks" description="Create remediation tasks from a finding, or in bulk from the vulnerability list."
          guidance={['Open a finding and choose “Create remediation task”.', 'Select several findings in All Vulnerabilities and use “Create remediation tasks”.']} action={<Button variant="outline" asChild><Link to="/vulnerabilities">Go to findings</Link></Button>} /></Card>
      ) : view === 'kanban' ? (
        <div className="overflow-x-auto pb-2">
          <Kanban value={cols} onValueChange={setCols} getItemValue={(t: Task) => t.id} onMove={onMove as any}>
            <KanbanBoard className="grid-cols-5 sm:grid-cols-5 min-w-[1100px] auto-rows-auto">
              {COLUMNS.map((c) => (
                <KanbanColumn key={c.key} value={c.key} className="rounded-xl border border-border bg-muted/40 p-2.5">
                  <div className="flex items-center justify-between px-1 pb-2"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{c.title}</h2><span className="tabular text-xs text-muted-foreground">{cols[c.key]?.length ?? 0}</span></div>
                  <KanbanColumnContent value={c.key} className="min-h-24">
                    {(cols[c.key] ?? []).map((t) => (
                      <KanbanItem key={t.id} value={t.id} disabled={!can('vulns:write')}><TaskCard t={t} onOpen={() => openTask(t.id)} /></KanbanItem>
                    ))}
                    {!cols[c.key]?.length && <p className="px-2 py-6 text-center text-xs text-muted-foreground">{c.key === 'in_review' ? 'Drop here to submit for closure' : 'No tasks'}</p>}
                  </KanbanColumnContent>
                </KanbanColumn>
              ))}
            </KanbanBoard>
            <KanbanOverlay>{({ value }) => { const t = tasks.find((x) => x.id === value); return t ? <TaskCard t={t} onOpen={() => {}} /> : null; }}</KanbanOverlay>
          </Kanban>
          <p className="mt-2 text-xs text-muted-foreground">Drag cards between columns, or use the keyboard (focus the handle, Space to pick up, arrows to move). Dropping on “Awaiting closure approval” or “Closed” asks for completion evidence.</p>
        </div>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">
              {['Task', 'Finding', 'Priority', 'Status', 'Owner', 'Due', 'Dependencies', 'Evidence', 'Retest', 'Closure'].map((h) => <th key={h} scope="col" className="px-4 py-2 font-normal whitespace-nowrap">{h}</th>)}
            </tr></thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t.id} className="border-t border-border hover:bg-accent/40 cursor-pointer" tabIndex={0} onClick={() => openTask(t.id)} onKeyDown={(e) => e.key === 'Enter' && openTask(t.id)}>
                  <td className="px-4 py-2.5 max-w-[18rem]"><div className="font-mono text-[0.6875rem] text-muted-foreground">{t.ref}</div><div className="font-medium line-clamp-1">{t.title}</div></td>
                  <td className="px-4 py-2.5">{t.vuln_id ? <Link onClick={(e) => e.stopPropagation()} to={`/vulnerabilities/${t.vuln_id}`} className="hover:text-primary inline-flex items-center gap-1.5"><span className="font-mono text-xs">{t.vuln_ref}</span><SeverityBadge value={t.vuln_severity} /></Link> : '—'}</td>
                  <td className="px-4 py-2.5"><SeverityBadge value={t.priority} /></td>
                  <td className="px-4 py-2.5"><StatusBadge value={t.status} /></td>
                  <td className="px-4 py-2.5"><UserChip name={t.owner_name} /></td>
                  <td className={cn('px-4 py-2.5 tabular whitespace-nowrap', t.overdue && 'text-danger font-medium')}>{fmtDate(t.due_date)}</td>
                  <td className="px-4 py-2.5"><DepsBadge t={t} />{!t.dependency_tasks.length && <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-4 py-2.5 text-xs">{t.completion_evidence ? 'Recorded' : <span className="text-muted-foreground">None</span>}{t.evidence_count ? ` · ${t.evidence_count} file(s)` : ''}</td>
                  <td className="px-4 py-2.5"><RetestBadge t={t} /></td>
                  <td className="px-4 py-2.5 text-xs">{t.closure_approved_by_name ? <span className="inline-flex items-center gap-1 text-success"><ShieldCheck className="size-3.5" />{t.closure_approved_by_name}</span> : t.status === 'in_review' ? <span className="text-warning">Awaiting approval</span> : <span className="text-muted-foreground">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </Page>
  );
}
