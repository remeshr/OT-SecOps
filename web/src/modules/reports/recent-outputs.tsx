import { Ban, Download, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { downloadFile, errorMessage, post } from '@/lib/api';
import { fmtBytes, fmtDateTime, fmtRelative } from '@/lib/format';
import { useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatOfMime } from './format-picker';
import type { HistoryFile, HistoryJob } from './types';
import { useReportHistory } from './use-reports';

export function FileButton({ f }: { f: HistoryFile }) {
  const { icon: Icon, label: fmt } = formatOfMime(f.mime_type);
  if (f.expired) {
    return (
      <Tooltip>
        <TooltipTrigger asChild><span tabIndex={0}><Pill tone="neutral" icon={<Icon aria-hidden />}>{fmt} · link expired</Pill></span></TooltipTrigger>
        <TooltipContent>Expired {fmtDateTime(f.expires_at)}. Generate the report again to get a new file.</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Button size="sm" variant="outline" className="h-7" onClick={() => downloadFile(`/files/${f.id}/download`, f.filename).catch((e) => toast.error(errorMessage(e)))}
      aria-label={`Download ${fmt}: ${f.filename}, ${fmtBytes(f.size_bytes)}`} title={`${f.filename} · ${fmtBytes(f.size_bytes)} · link expires ${fmtRelative(f.expires_at)}`}>
      <Icon className="size-3.5" />{fmt}<span className="text-muted-foreground font-normal">{fmtBytes(f.size_bytes)}</span>
    </Button>
  );
}

export function JobActions({ j }: { j: HistoryJob }) {
  const qc = useQueryClient();
  const act = (what: 'cancel' | 'retry') => post(`/jobs/${j.id}/${what}`).then(() => { toast.success(what === 'cancel' ? 'Cancellation requested' : 'Queued again'); qc.invalidateQueries({ queryKey: ['jobs'] }); qc.invalidateQueries({ queryKey: ['r', 'files'] }); }).catch((e) => toast.error(errorMessage(e)));
  return (
    <>
      {(j.status === 'queued' || j.status === 'running') && <Button size="sm" variant="ghost" className="h-7" onClick={() => act('cancel')}><Ban className="size-3.5" />Cancel</Button>}
      {(j.status === 'failed' || j.status === 'cancelled') && <Button size="sm" variant="ghost" className="h-7" onClick={() => act('retry')}><RotateCcw className="size-3.5" />Retry</Button>}
    </>
  );
}

export function JobRow({ j }: { j: HistoryJob }) {
  const active = j.status === 'queued' || j.status === 'running';
  return (
    <li className="py-3 flex flex-col gap-2 sm:flex-row sm:items-center min-w-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[0.8125rem] font-medium text-mono break-words min-w-0">{j.title}</span>
          <StatusBadge value={j.status} />
          {j.type === 'scheduled_report' && <Pill tone="info" icon={false}>Scheduled</Pill>}
        </div>
        <div className="text-[0.6875rem] text-muted-foreground mt-0.5">
          Requested {fmtRelative(j.created_at)}{j.finished_at ? ` · finished ${fmtRelative(j.finished_at)}` : ''}{j.result?.rows != null ? ` · ${j.result.rows.toLocaleString()} rows` : ''}
          {j.status === 'failed' && j.error ? <span className="text-danger"> · {j.error}</span> : null}
          {j.status === 'queued' && j.attempts > 0 && j.error ? <span className="text-warning"> · retrying after: {j.error}</span> : null}
        </div>
        {active && <Progress value={j.progress} className="h-1.5 mt-1.5 max-w-sm" aria-label={`${j.title} progress`} />}
        {j.result?.delivery?.length > 0 && (
          <div className="text-[0.6875rem] text-muted-foreground mt-0.5">Delivery: {j.result.delivery.map((d: any) => `${d.to} — ${d.status}`).join('; ')}</div>
        )}
      </div>
      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
        {j.files.map((f) => <FileButton key={f.id} f={f} />)}
        <JobActions j={j} />
      </div>
    </li>
  );
}

/** Recent report outputs (jobs + files) for the current user, optionally restricted to some report types. */
export function RecentOutputs({ types, limit = 6, title = 'Recent outputs' }: { types?: string[]; limit?: number; title?: string }) {
  const h = useReportHistory(types, limit);
  return (
    <section className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)]" aria-labelledby="recent-outputs">
      <div className="flex items-center justify-between gap-2 px-5 py-3 border-b border-border">
        <h2 id="recent-outputs" className="text-[0.9375rem] font-semibold text-mono">{title}</h2>
        <Link to="/reports/exports" className="text-xs font-medium text-primary hover:underline">Export history</Link>
      </div>
      <div className="px-5 min-h-28">
        {h.isLoading ? <div className="py-4 flex flex-col gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 ots-skeleton" />)}</div>
          : h.isError ? <ErrorState error={h.error} onRetry={() => h.refetch()} className="py-6" />
          : !h.data?.length ? <EmptyState className="py-6" icon={<Download />} title="No reports generated yet" description="Generated PDF, Excel, Word and HTML files appear here with download links valid for 7 days." />
          : <ul className="divide-y divide-border">{h.data.map((j) => <JobRow key={j.id} j={j} />)}</ul>}
      </div>
    </section>
  );
}
