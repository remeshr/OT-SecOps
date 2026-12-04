import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Hourglass, Send } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { EmptyState, ErrorState } from '@/components/app/states';
import { InlinePanel } from '@/components/app/form-page';
import { Pill, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

export interface Work {
  tasks: { id: string; ref: string; title: string; type: string; priority: string; status: string; due_date?: string; updated_at: string }[];
  awaiting: { id: string; ref: string; subject_type: string; subject_id: string; subject_ref?: string; title: string; summary?: string; expires_at?: string; created_at: string; requested_by_name?: string; stage_name?: string; stage_number: number; stage_count: number }[];
  requests: { id: string; ref: string; subject_type: string; title: string; status: string; stage_name?: string; current_stage: number; stage_count: number; created_at: string; decided_at?: string; expires_at?: string }[];
  mentions: { id: string; kind: string; title: string; body?: string; link?: string; severity: string; read_at?: string; created_at: string }[];
  canReadTasks: boolean;
}

export const useMyWork = () => useQuery({ queryKey: ['me', 'work'], queryFn: () => get<Work>('/me/work'), refetchInterval: 60_000 });

const overdue = (d?: string) => !!d && new Date(d) < new Date(new Date().toDateString());
const SUBJECT_LABEL = (s: string) => humanize(s);

function ListCard({ title, icon, count, children, empty }: { title: string; icon: React.ReactNode; count: number; children: React.ReactNode; empty: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
        <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>{icon}</span>
        <h2 className="text-sm font-semibold text-mono">{title}</h2>
        <span className="rounded-full bg-accent px-2 text-xs tabular">{count}</span>
      </div>
      {count ? <ul className="divide-y divide-border">{children}</ul> : empty}
    </Card>
  );
}

export function TasksList({ w }: { w: Work }) {
  return (
    <ListCard title="Assigned to me" icon={<ClipboardList />} count={w.tasks.length}
      empty={<EmptyState icon={<ClipboardList />} title={w.canReadTasks ? 'No open tasks' : 'Tasks are not available to your role'} description={w.canReadTasks ? 'Tasks assigned to you will appear here.' : undefined} className="py-8" />}>
      {w.tasks.map((t) => (
        <li key={t.id}>
          <Link to={`/tasks/${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-accent">
            <span className="font-mono text-[0.6875rem] text-muted-foreground">{t.ref}</span>
            <span className="font-medium text-sm flex-1 min-w-48">{t.title}</span>
            <SeverityBadge value={t.priority} />
            <StatusBadge value={t.status} />
            <span className={cn('text-xs tabular sm:w-28 sm:text-right', overdue(t.due_date) ? 'text-danger font-medium' : 'text-muted-foreground')}>{t.due_date ? `${overdue(t.due_date) ? 'Overdue · ' : 'Due '}${fmtDate(t.due_date)}` : 'No due date'}</span>
          </Link>
        </li>
      ))}
    </ListCard>
  );
}

export function ApprovalsList({ w, onOpen }: { w: Work; onOpen?: (id: string) => void }) {
  return (
    <ListCard title="Awaiting my approval" icon={<Hourglass />} count={w.awaiting.length}
      empty={<EmptyState icon={<Hourglass />} title="Nothing awaiting your decision" description="Approval requests where you are an eligible approver appear here." className="py-8" />}>
      {w.awaiting.map((a) => (
        <li key={a.id}>
          <button type="button" onClick={() => onOpen?.(a.id)} className="w-full text-left flex flex-col gap-1 px-4 py-3 hover:bg-accent">
            <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-[0.6875rem] text-muted-foreground">{a.ref}</span><Pill tone="neutral" icon={false}>{SUBJECT_LABEL(a.subject_type)}</Pill><span className="font-medium text-sm">{a.title}</span></div>
            <div className="text-xs text-muted-foreground">Stage {a.stage_number} of {a.stage_count}: {a.stage_name} · requested by {a.requested_by_name ?? 'unknown'} {fmtRelative(a.created_at)}
              {a.expires_at && <span className={cn(new Date(a.expires_at).getTime() - Date.now() < 864e5 && 'text-warning')}> · expires {fmtRelative(a.expires_at)}</span>}</div>
          </button>
        </li>
      ))}
    </ListCard>
  );
}

export function RequestsList({ w, onOpen }: { w: Work; onOpen?: (id: string) => void }) {
  return (
    <ListCard title="My requests" icon={<Send />} count={w.requests.length}
      empty={<EmptyState icon={<Send />} title="You have not requested any approvals" className="py-8" />}>
      {w.requests.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onOpen?.(r.id)} className="w-full text-left flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-accent">
            <span className="font-mono text-[0.6875rem] text-muted-foreground">{r.ref}</span>
            <span className="font-medium text-sm flex-1 min-w-48">{r.title}</span>
            <StatusBadge value={r.status} />
            <span className="text-xs text-muted-foreground">{r.status === 'pending' ? `Stage ${r.current_stage + 1}/${r.stage_count}: ${r.stage_name}` : r.decided_at ? `Decided ${fmtRelative(r.decided_at)}` : fmtRelative(r.created_at)}</span>
          </button>
        </li>
      ))}
    </ListCard>
  );
}

export function WorkSkeleton() {
  return <div className="grid gap-5">{[0, 1].map((i) => <Skeleton key={i} className="h-48 rounded-xl ots-skeleton" />)}</div>;
}
export { ErrorState };

/**
 * Inline (non-modal) approval review: renders the full approval (stages, decide / delegate / withdraw, immutable history)
 * in the page flow. Place `drawer` where the panel should appear (top of the page); `open(id)` shows it and scrolls to it.
 */
export function useApprovalDrawer() {
  const qc = useQueryClient();
  const [id, setId] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (id) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [id]);
  const drawer = (
    <div ref={ref} className="scroll-mt-24">
      <InlinePanel open={!!id} title="Approval" description="Review the request and record your decision." onCancel={() => setId(null)}>
        {id && <ApprovalPanel approvalId={id} onDecided={() => { qc.invalidateQueries({ queryKey: ['me', 'work'] }); qc.invalidateQueries({ queryKey: ['badges'] }); }} />}
      </InlinePanel>
    </div>
  );
  return { open: setId, drawer };
}
