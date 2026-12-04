import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CheckSquare, Columns3, GripVertical, LayoutList, Plus, UserRoundCog } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, patch } from '@/lib/api';
import { fmtDate, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useResourceList } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { EnumSelect } from '@/components/app/pickers';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { UserChip } from '@/components/app/resource-table/cells';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SeverityBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Kanban, KanbanBoard, KanbanColumn, KanbanColumnContent, KanbanItem, KanbanItemHandle, KanbanOverlay } from '@/components/ui/kanban';
import { Skeleton } from '@/components/ui/skeleton';
import { dayOf } from '@/modules/risks/api';
import { STATUS_LABEL, TASK_STATUSES, TASK_TYPES, type TaskRow } from './lib';
import { MonthCalendar, monthRange } from './month-calendar';
import { ActionPanel, Field, useCreateRedirect } from '@/modules/threats/common';
import { Textarea } from '@/components/ui/textarea';

export const TASK_COLUMNS: ColumnSpec<TaskRow>[] = [
  { key: 'ref', label: 'Task', kind: 'mono', width: 110 },
  { key: 'title', label: 'Title', kind: 'title', width: 300, sub: (r) => [humanize(r.type), r.links?.length ? `${r.links.length} linked` : null, r.checklist_total ? `${r.checklist_done}/${r.checklist_total} checklist` : null].filter(Boolean).join(' · ') },
  { key: 'priority', label: 'Priority', kind: 'severity', width: 110 },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
  { key: 'due_date', label: 'Due', width: 130, sortable: true, render: (r) => <span className={cn('tabular', r.overdue && 'text-danger font-medium')}>{r.due_date ? fmtDate(dayOf(r.due_date)) : '—'}{r.overdue ? ' · overdue' : ''}</span> },
  { key: 'scheduled_for', label: 'Scheduled', kind: 'datetime', width: 150 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'type', label: 'Type', kind: 'status', hidden: true },
  { key: 'created_by_name', label: 'Created by', hidden: true },
  { key: 'completed_at', label: 'Completed', kind: 'datetime', hidden: true },
];
export const TASK_FILTERS: FilterSpec[] = [
  { key: 'status' }, { key: 'priority' }, { key: 'type' }, { key: 'owner_id', label: 'Owner' }, { key: 'site_id', label: 'Site' }, { key: 'overdue' },
  { key: 'due_date', kind: 'daterange' }, { key: 'requires_retest' },
];

const BOARD = TASK_STATUSES.filter((s) => s !== 'cancelled');

function TaskCard({ t }: { t: TaskRow }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3 shadow-[var(--shadow-card)] flex flex-col gap-2">
      <div className="flex items-start gap-1.5">
        <KanbanItemHandle className="mt-0.5 text-muted-foreground"><GripVertical className="size-3.5" aria-label={`Drag ${t.ref}`} /></KanbanItemHandle>
        <Link to={`/tasks/${t.id}`} className="flex-1 min-w-0 text-sm font-medium leading-snug hover:text-primary">{t.title}</Link>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
        <span className="font-mono">{t.ref}</span><SeverityBadge value={t.priority} />
        {t.checklist_total ? <span className="inline-flex items-center gap-0.5"><CheckSquare className="size-3" />{t.checklist_done}/{t.checklist_total}</span> : null}
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <UserChip name={t.owner_name} />
        <span className={cn('tabular shrink-0', t.overdue ? 'text-danger font-medium' : 'text-muted-foreground')}>{t.due_date ? fmtDate(dayOf(t.due_date)) : 'No due date'}</span>
      </div>
    </div>
  );
}

function useTaskData(filters: Record<string, unknown>, enabled = true) {
  return useResourceList<TaskRow>('tasks', { filters, sort: 'due_date', pageSize: 500 }, { enabled });
}

function KanbanView({ filters }: { filters: Record<string, unknown> }) {
  const list = useTaskData(filters);
  const { can } = useAuth();
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const build = (rows: TaskRow[]) => Object.fromEntries(BOARD.map((s) => [s, rows.filter((r) => r.status === s)])) as Record<string, TaskRow[]>;
  const [cols, setCols] = useState<Record<string, TaskRow[]>>(() => build(list.data?.data ?? []));
  useEffect(() => { setCols(build(list.data?.data ?? [])); }, [list.data]);
  const byId = useMemo(() => new Map((list.data?.data ?? []).map((t) => [t.id, t])), [list.data]);
  const [pendingDone, setPendingDone] = useState<{ task: TaskRow; prev: Record<string, TaskRow[]> } | null>(null);
  const [evidence, setEvidence] = useState('');
  const revert = () => { if (pendingDone) setCols(pendingDone.prev); setPendingDone(null); };
  const completeMove = async () => {
    const t = pendingDone!.task;
    await patch(`/r/tasks/${t.id}`, { status: 'done', completion_evidence: evidence });
    toast.success(`${t.ref} → ${STATUS_LABEL.done}`);
    setPendingDone(null);
    invalidate('tasks');
  };
  if (list.isError) return <Card><ErrorState error={list.error} onRetry={() => list.refetch()} /></Card>;
  if (list.isLoading) return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">{BOARD.map((b) => <Skeleton key={b} className="h-72 ots-skeleton" />)}</div>;
  const total = list.data?.total ?? 0;
  return (
    <div className="flex flex-col gap-2">
      {total > 500 && <p className="text-xs text-warning">Showing the first 500 of {total} tasks. Narrow the filters to see all cards.</p>}
      {!can('tasks:write') && <p className="text-xs text-muted-foreground">Read-only board — your role cannot change task status.</p>}
      {pendingDone && (
        <ActionPanel open onOpenChange={(o) => { if (!o) revert(); }} wide title={`Complete ${pendingDone.task.ref}`}
          description={<>Moving <span className="font-medium">{pendingDone.task.title}</span> to Done requires completion evidence. The server also checks the checklist and dependencies — cancel to put the card back.</>}
          submitLabel="Mark done" disabled={!evidence.trim()} onSubmit={completeMove}>
          <Field label="Completion evidence" htmlFor="kb-ev" required help="Attach files from the task page's Evidence tab.">
            <Textarea id="kb-ev" rows={3} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="What was done and how it was verified." />
          </Field>
        </ActionPanel>
      )}
      <Kanban value={cols} getItemValue={(t) => t.id}
        onValueChange={setCols}
        onMove={async ({ activeContainer, overContainer, event }) => {
          if (activeContainer === overContainer || !can('tasks:write')) return;
          const id = String(event.active.id);
          const task = byId.get(id);
          const prev = cols;
          // optimistic move
          const next = (c: Record<string, TaskRow[]>) => ({ ...c, [activeContainer]: c[activeContainer].filter((t) => t.id !== id), [overContainer]: [{ ...task!, status: overContainer }, ...c[overContainer]] });
          if (overContainer === 'done') {
            // Done requires completion evidence — ask for it inline above the board before saving.
            if (pendingDone) setCols(pendingDone.prev);
            setEvidence(task?.completion_evidence ?? '');
            setPendingDone({ task: task!, prev: pendingDone ? pendingDone.prev : prev });
            setCols(next);
            return;
          }
          setCols((c) => ({ ...c, [activeContainer]: c[activeContainer].filter((t) => t.id !== id), [overContainer]: [{ ...task!, status: overContainer }, ...c[overContainer]] }));
          try {
            await patch(`/r/tasks/${id}`, { status: overContainer });
            toast.success(`${task?.ref} → ${STATUS_LABEL[overContainer]}`);
            invalidate('tasks');
          } catch (e) {
            setCols(prev); // server rules (evidence, checklist, dependencies) rejected the move
            toast.error(`Cannot move ${task?.ref} to ${STATUS_LABEL[overContainer]}`, { description: errorMessage(e) });
            qc.invalidateQueries({ queryKey: ['r', 'tasks'] });
          }
        }}>
        <div className="-mx-1 overflow-x-auto overscroll-x-contain snap-x snap-mandatory xl:snap-none px-1 pb-2" role="region" aria-label="Task board (scroll horizontally)" tabIndex={0}>
          <KanbanBoard className="grid-flow-col auto-cols-[minmax(15rem,85vw)] sm:auto-cols-[minmax(15rem,1fr)] grid-cols-none sm:grid-cols-none auto-rows-auto w-max sm:w-full sm:min-w-[1100px]">
            {BOARD.map((s) => (
              <KanbanColumn key={s} value={s} className="snap-start min-w-0 rounded-xl border border-border bg-muted/60 p-2">
                <div className="flex items-center justify-between px-1 pb-2">
                  <h3 className="text-sm font-semibold text-mono">{STATUS_LABEL[s]}</h3>
                  <span className="rounded-full bg-card border border-border px-2 text-xs tabular">{cols[s]?.length ?? 0}</span>
                </div>
                <KanbanColumnContent value={s} className="min-h-24">
                  {(cols[s] ?? []).map((t) => (
                    <KanbanItem key={t.id} value={t.id} disabled={!can('tasks:write')} className="data-[disabled=true]:opacity-100"><TaskCard t={t} /></KanbanItem>
                  ))}
                  {!cols[s]?.length && <p className="text-xs text-muted-foreground text-center py-6">No tasks</p>}
                </KanbanColumnContent>
              </KanbanColumn>
            ))}
          </KanbanBoard>
        </div>
        <KanbanOverlay>{({ value, variant }) => variant === 'item' && byId.get(String(value)) ? <TaskCard t={byId.get(String(value))!} /> : null}</KanbanOverlay>
      </Kanban>
      <p className="text-xs text-muted-foreground">Drag a card by its handle to change its status (swipe sideways to see all columns on small screens). Moving to Done asks for completion evidence; the server also requires a complete checklist and finished dependencies — otherwise the move is reverted with the reason.</p>
    </div>
  );
}

function CalendarView({ filters }: { filters: Record<string, unknown> }) {
  const navigate = useNavigate();
  const [month, setMonth] = useState(new Date());
  const { fromIso, toIso } = monthRange(month);
  const due = useResourceList<TaskRow>('tasks', { filters: { ...filters, due_date: { gte: fromIso, lte: toIso } }, pageSize: 500, sort: 'due_date' });
  const sched = useResourceList<TaskRow>('tasks', { filters: { ...filters, scheduled_for: { gte: `${fromIso}T00:00:00`, lte: `${toIso}T23:59:59` } }, pageSize: 500, sort: 'scheduled_for' });
  const items = useMemo(() => {
    const out = new Map<string, any>();
    for (const t of sched.data?.data ?? []) if (t.scheduled_for) out.set(`s-${t.id}`, { id: `s-${t.id}`, day: dayOfLocal(t.scheduled_for), label: `⏱ ${t.title}`, title: `${t.ref} scheduled · ${t.title}`, tone: 'info', onSelect: () => navigate(`/tasks/${t.id}`) });
    for (const t of due.data?.data ?? []) if (t.due_date) out.set(`d-${t.id}`, { id: `d-${t.id}`, day: dayOf(t.due_date), label: t.title, title: `${t.ref} due · ${t.title} · ${humanize(t.status)}`, tone: t.overdue ? 'bad' : t.status === 'done' ? 'good' : 'brand', onSelect: () => navigate(`/tasks/${t.id}`) });
    return [...out.values()];
  }, [due.data, sched.data, navigate]);
  return (
    <Card className="p-4">
      {due.isError ? <ErrorState error={due.error} onRetry={() => due.refetch()} /> : (
        <MonthCalendar month={month} onMonthChange={setMonth} items={items} loading={due.isFetching || sched.isFetching}
          toolbar={<span className="flex items-center gap-3 text-[0.6875rem] text-muted-foreground"><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-primary/20 border border-primary/30" />Due</span><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-info-soft border border-info/30" />Scheduled</span><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-danger-soft border border-danger/30" />Overdue</span></span>} />
      )}
    </Card>
  );
}
const dayOfLocal = (v: string) => { const d = new Date(v); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export default function TasksPage() {
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = (params.get('layout') ?? 'table') as 'table' | 'kanban' | 'calendar';
  const scope = params.get('scope') ?? 'mine';
  const [boardType, setBoardType] = useState<string | null>(null);
  useCreateRedirect('/tasks/new', ['title', 'type', 'priority', 'owner_id', 'site_id', 'due_date', 'scheduled_for', 'description', 'links']);
  const setParam = (k: string, v: string | null) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const base = useMemo(() => (scope === 'mine' && user ? { owner_id: [user.id] } : {}), [scope, user]);
  const boardFilters = useMemo(() => ({ ...base, ...(boardType ? { type: [boardType] } : {}) }), [base, boardType]);

  return (
    <Page title="Assigned Tasks" description="Security and engineering work across modules — remediation, mitigation, evidence requests, restore tests and reviews."
      actions={can('tasks:write') && <Button onClick={() => navigate('/tasks/new')}><Plus className="size-4" />New task</Button>}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-input overflow-hidden text-sm" role="group" aria-label="Scope">
          {[['mine', 'Assigned to me'], ['all', 'All tasks']].map(([k, l], i) => (
            <button key={k} type="button" aria-pressed={scope === k} onClick={() => setParam('scope', k === 'mine' ? null : k)} className={cn('h-8 px-3 hover:bg-accent', i && 'border-s border-input', scope === k && 'bg-accent text-primary font-medium')}>{l}</button>
          ))}
        </div>
        <div className="sm:ms-auto inline-flex rounded-md border border-input overflow-hidden text-sm" role="group" aria-label="View">
          {([['table', 'Table', LayoutList], ['kanban', 'Board', Columns3], ['calendar', 'Calendar', CalendarDays]] as const).map(([k, l, Icon], i) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setParam('layout', k === 'table' ? null : k)} className={cn('h-8 px-3 inline-flex items-center gap-1.5 hover:bg-accent', i && 'border-s border-input', view === k && 'bg-accent text-primary font-medium')}><Icon className="size-4" />{l}</button>
          ))}
        </div>
      </div>
      {view === 'table' && (
        <ResourceTable<TaskRow> key={scope} resource="tasks" stateKey={`tasks-${scope}`} columns={TASK_COLUMNS} filters={TASK_FILTERS} baseFilters={scope === 'mine' ? base : undefined}
          defaultSort="due_date" rowHref={(r) => `/tasks/${r.id}`} exportTitle="Tasks" searchPlaceholder="Search task ID or title…"
          bulkActions={[
            { label: 'Assign owner', icon: UserRoundCog, perm: 'tasks:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } },
            { label: 'Set due date', perm: 'tasks:write', prompt: { field: 'due_date', label: 'Due date', kind: 'date' } },
            { label: 'Set status', perm: 'tasks:write', prompt: { field: 'status', label: 'Status', kind: 'enum', options: TASK_STATUSES.filter((s) => s !== 'done').map((s) => ({ value: s, label: STATUS_LABEL[s] })) } },
          ]}
          rowActions={(r) => [{ label: 'Open task', onSelect: () => navigate(`/tasks/${r.id}`) }]}
          emptyState={<EmptyState icon={<CheckSquare />} title={scope === 'mine' ? 'Nothing assigned to you' : 'No tasks yet'} description="Tasks are created from risks, findings, vulnerabilities, restore tests and evidence requests — or manually."
            action={can('tasks:write') && <Button onClick={() => navigate('/tasks/new')}><Plus className="size-4" />New task</Button>} />} />
      )}
      {view !== 'table' && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Type</span>
          <div className="w-full sm:w-56"><EnumSelect value={boardType} onChange={setBoardType} options={TASK_TYPES} allowEmpty placeholder="All types" /></div>
          <span className="text-xs text-muted-foreground">Cancelled tasks are hidden from the board.</span>
        </div>
      )}
      {view === 'kanban' && <KanbanView filters={{ ...boardFilters, status: { nin: ['cancelled'] } }} />}
      {view === 'calendar' && <CalendarView filters={{ ...boardFilters, status: { nin: ['cancelled'] } }} />}
    </Page>
  );
}
