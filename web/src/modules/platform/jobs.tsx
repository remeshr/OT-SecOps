import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Ban, Download, ListTodo, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { downloadFile, errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useLive } from '@/providers/live-events';
import { Freshness, Page } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface Job { id: string; type: string; title: string; status: string; progress: number; error?: string; result?: any; attempts: number; created_at: string; started_at?: string; finished_at?: string; user_name?: string }

export default function JobsPage() {
  const { can } = useAuth();
  const live = useLive();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [status, setStatus] = useState('all');
  const q = useQuery({ queryKey: ['jobs', scope, status], queryFn: () => get<Job[]>('/jobs', { scope, status: status === 'all' ? undefined : status }), refetchInterval: 15_000 });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/jobs/${id}/cancel`), onSuccess: () => { toast.info('Cancellation requested'); q.refetch(); }, onError: (e) => toast.error(errorMessage(e)) });
  const retry = useMutation({ mutationFn: (j: Job) => post(`/jobs/${j.id}/retry`), onSuccess: (_r, j) => { live.trackJob({ id: j.id, title: j.title }); q.refetch(); }, onError: (e) => toast.error(errorMessage(e)) });
  const rows = (q.data ?? []).map((j) => { const ev = live.jobs[j.id]; return ev ? { ...j, status: ev.status, progress: ev.progress, error: ev.error ?? j.error } : j; });
  return (
    <Page title="Background Jobs" description="Exports, reports, imports and maintenance tasks running in the background. Downloads re-check your permissions."
      actions={<Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt) : null} onRefresh={() => q.refetch()} refreshing={q.isFetching} />}>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border">
          {can('admin:read') && <Tabs value={scope} onValueChange={(v) => setScope(v as 'mine' | 'all')}><TabsList size="sm"><TabsTrigger value="mine">My jobs</TabsTrigger><TabsTrigger value="all">All organisation jobs</TabsTrigger></TabsList></Tabs>}
          <Select value={status} onValueChange={setStatus}><SelectTrigger className="h-8 w-44" aria-label="Status"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All statuses</SelectItem>{['queued', 'running', 'completed', 'failed', 'cancelled'].map((s) => <SelectItem key={s} value={s}>{humanize(s)}</SelectItem>)}</SelectContent></Select>
          <span className="ms-auto text-xs text-muted-foreground">Live updates: {live.status === 'live' ? 'connected' : live.status}</span>
        </div>
        {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !rows.length && !q.isLoading ? <EmptyState icon={<ListTodo />} title="No background jobs" description="Exports and reports you start appear here with their progress and downloads." /> : (
          <ul className="divide-y divide-border">
            {rows.map((j) => {
              const files: { id: string; filename: string; format: string }[] = j.result?.files ?? [];
              const active = j.status === 'queued' || j.status === 'running';
              return (
                <li key={j.id} className="flex flex-col gap-2 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm">{j.title}</span>
                    <Pill tone="neutral" icon={false}>{humanize(j.type)}</Pill>
                    <StatusBadge value={j.status} />
                    {j.user_name && scope === 'all' && <span className="text-xs text-muted-foreground">by {j.user_name}</span>}
                    <span className="ms-auto text-xs text-muted-foreground" title={fmtDateTime(j.created_at, undefined, true)}>{fmtRelative(j.created_at)}</span>
                  </div>
                  {active && <div className="flex items-center gap-3"><Progress value={j.status === 'queued' ? 0 : j.progress} className="h-1.5 flex-1" aria-label={`${j.title} progress`} /><span className="text-xs tabular w-10 text-right">{j.status === 'queued' ? 'Queued' : `${j.progress}%`}</span></div>}
                  {j.status === 'failed' && j.error && <p className="text-xs text-danger">{j.error}{j.attempts > 1 ? ` (after ${j.attempts} attempts)` : ''}</p>}
                  {j.status === 'completed' && j.result && !files.length && <p className="text-xs text-muted-foreground">{j.result.deleted ? `Deleted: ${Object.entries(j.result.deleted).map(([k, v]) => `${humanize(k)} ${v}`).join(', ')}` : j.result.skipped ? `Skipped: ${humanize(j.result.skipped)}` : j.result.rows !== undefined ? `${j.result.rows} rows` : 'Completed'}</p>}
                  <div className="flex flex-wrap gap-1.5">
                    {files.map((f) => <Button key={f.id} size="sm" variant="outline" onClick={() => downloadFile(`/files/${f.id}/download`, f.filename).catch((e) => toast.error(errorMessage(e)))}><Download className="size-3.5" />{f.format.toUpperCase()}</Button>)}
                    {active && <Button size="sm" variant="ghost" onClick={() => cancel.mutate(j.id)} disabled={cancel.isPending}><Ban className="size-3.5" />Cancel</Button>}
                    {(j.status === 'failed' || j.status === 'cancelled') && <Button size="sm" variant="ghost" onClick={() => retry.mutate(j)} disabled={retry.isPending}><RotateCcw className="size-3.5" />Retry</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </Page>
  );
}
