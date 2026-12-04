import { useQuery } from '@tanstack/react-query';
import { Inbox, ShieldCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Freshness, Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { UserChip } from '@/components/app/resource-table/cells';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { SUBJECT_LABEL } from './lib';

const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'Approval', kind: 'mono', width: 110 },
  { key: 'title', label: 'Request', kind: 'title', width: 340, sub: (r) => `${SUBJECT_LABEL[r.subject_type] ?? r.subject_type}${r.subject_ref ? ` · ${r.subject_ref}` : ''}` },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'current_stage_name', label: 'Stage', width: 210, render: (r) => r.status === 'pending' ? <span className="text-xs">{(r.current_stage ?? 0) + 1}/{r.stage_count} · {r.current_stage_name}</span> : <span className="text-xs text-muted-foreground">{r.stage_count} stage{r.stage_count === 1 ? '' : 's'}</span> },
  { key: 'requested_by_name', label: 'Requested by', kind: 'user', width: 150 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'created_at', label: 'Requested', kind: 'relative', width: 120 },
  { key: 'expires_at', label: 'Expires', width: 130, render: (r) => r.status !== 'pending' || !r.expires_at ? <span className="text-muted-foreground">—</span> : <span className={cn('tabular', new Date(r.expires_at) < new Date(Date.now() + 86_400_000) && 'text-warning font-medium')}>{fmtRelative(r.expires_at)}</span> },
  { key: 'decided_at', label: 'Decided', kind: 'datetime', width: 150, hidden: true },
  { key: 'subject_type', label: 'Type', hidden: true, render: (r) => SUBJECT_LABEL[r.subject_type] ?? r.subject_type },
];

function MineQueue() {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['r', 'approvals', 'mine'], queryFn: () => get<any[]>('/approvals-queue/mine'), refetchInterval: 60_000 });
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border">
        <div className="text-sm"><span className="font-semibold text-mono">Waiting for your decision</span><span className="text-muted-foreground"> — eligible by permission, role, assignment and separation of duties</span></div>
        <Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt) : null} onRefresh={() => q.refetch()} refreshing={q.isFetching} />
      </div>
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? <div className="p-4 flex flex-col gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 ots-skeleton" />)}</div> : !q.data?.length ? (
        <EmptyState icon={<Inbox />} title="Nothing waiting for you" description="Requests you can decide appear here. Requests you raised yourself never appear — you cannot approve your own request." />
      ) : (
        <ul className="divide-y divide-border">
          {q.data.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => navigate(`/tasks/approvals/${a.id}`)} className="w-full text-left px-4 py-3 hover:bg-accent/50 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <ShieldCheck className="size-4 text-primary shrink-0" aria-hidden />
                <div className="flex-1 basis-full sm:basis-0 min-w-0 sm:min-w-64">
                  <div className="text-sm font-medium text-mono">{a.title}</div>
                  <div className="text-xs text-muted-foreground">{a.ref} · {SUBJECT_LABEL[a.subject_type] ?? a.subject_type}{a.site_name ? ` · ${a.site_name}` : ''}</div>
                </div>
                <span className="text-xs">Stage {a.current_stage + 1}/{a.stage_count}: <span className="font-medium">{a.current_stage_name}</span></span>
                <UserChip name={a.requested_by_name} />
                {a.expired ? <Pill tone="bad">Expired</Pill> : <span className="text-xs text-muted-foreground tabular w-28 text-right">expires {fmtRelative(a.expires_at)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function ApprovalsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const scope = params.get('scope') ?? 'mine';
  const set = (s: string) => { const p = new URLSearchParams(); if (s !== 'mine') p.set('scope', s); setParams(p, { replace: true }); };
  return (
    <Page title="Pending Approvals" description="Multi-stage approvals for changes, deployments, assessments, exceptions, risk acceptance, access and response actions. Every decision is recorded in an immutable history.">
      <div role="tablist" aria-label="Approval views" className="flex flex-wrap gap-1 border-b border-border">
        {[['mine', 'Mine to decide'], ['requested', 'Requested by me'], ['all', 'All approvals']].map(([k, l]) => (
          <button key={k} role="tab" type="button" aria-selected={scope === k} onClick={() => set(k)}
            className={cn('px-3 py-2 text-sm -mb-px border-b-2', scope === k ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>
        ))}
      </div>
      {scope === 'mine' && <MineQueue />}
      {scope !== 'mine' && (
        <ResourceTable key={scope} resource="approvals" stateKey={`approvals-${scope}`} columns={COLUMNS} defaultSort="-created_at" selectable={false}
          baseFilters={scope === 'requested' && user ? { requested_by: [user.id] } : undefined}
          filters={[{ key: 'status' }, { key: 'subject_type', label: 'Type' }, { key: 'site_id', label: 'Site' }, { key: 'expires_at', kind: 'daterange' }]}
          rowHref={(r) => `/tasks/approvals/${r.id}`} exportTitle="Approvals" searchPlaceholder="Search approval, title or subject…"
          rowActions={(r) => [{ label: 'Open approval', onSelect: () => navigate(`/tasks/approvals/${r.id}`) }]}
          emptyState={<EmptyState icon={<ShieldCheck />} title={scope === 'requested' ? 'You have not requested any approvals' : 'No approvals yet'} description="Approvals are created when a change, deployment, exception, acceptance or other controlled action is submitted." />} />
      )}
      <p className="text-xs text-muted-foreground">Statuses: <StatusBadge value="pending" /> awaiting a stage · <StatusBadge value="invalidated" /> the plan changed after submission · <StatusBadge value="expired" /> not decided in time.</p>
    </Page>
  );
}
