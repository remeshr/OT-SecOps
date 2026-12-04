import type { ReactNode } from 'react';
import { AlertTriangle, CloudOff, FileQuestion, Inbox, Lock, RefreshCw, WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

function Frame({ icon, title, children, actions, className, tone = 'neutral' }: { icon: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode; className?: string; tone?: 'neutral' | 'bad' | 'warn' }) {
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cn('flex flex-col items-center justify-center text-center gap-3 py-10 sm:py-12 px-4 sm:px-6', className)}>
      <div className={cn('flex size-12 items-center justify-center rounded-full border [&_svg]:size-5',
        tone === 'bad' ? 'bg-danger-soft text-danger border-danger/20' : tone === 'warn' ? 'bg-warning-soft text-warning border-warning/20' : 'bg-accent text-muted-foreground border-border')}>
        {icon}
      </div>
      <div className="max-w-md">
        <h3 className="text-sm font-semibold text-mono">{title}</h3>
        {children && <div className="text-sm text-muted-foreground mt-1">{children}</div>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap justify-center">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon = <Inbox />, title = 'Nothing here yet', description, action, guidance, className }: {
  icon?: ReactNode; title?: ReactNode; description?: ReactNode; action?: ReactNode; guidance?: string[]; className?: string;
}) {
  return (
    <Frame icon={icon} title={title} actions={action} className={className}>
      {description}
      {guidance?.length ? (
        <ol className="mt-3 text-left list-decimal pl-5 space-y-1 text-xs">
          {guidance.map((g) => <li key={g}>{g}</li>)}
        </ol>
      ) : null}
    </Frame>
  );
}

export function FilteredEmpty({ onClear }: { onClear?: () => void }) {
  return (
    <EmptyState icon={<FileQuestion />} title="No records match these filters" description="Try removing a filter or widening the date range."
      action={onClear && <Button variant="outline" size="sm" onClick={onClear}>Clear filters</Button>} />
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  if (error instanceof ApiError && error.status === 403) return <ForbiddenState message={error.message} className={className} />;
  if (error instanceof ApiError && error.status === 0) return <DisconnectedState onRetry={onRetry} className={className} />;
  if (error instanceof ApiError && error.status === 404) return <NotFoundState className={className} />;
  return (
    <Frame tone="bad" icon={<AlertTriangle />} title="This content could not be loaded" className={className}
      actions={onRetry && <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw /> Try again</Button>}>
      {error instanceof Error ? error.message : 'An unexpected error occurred.'}
    </Frame>
  );
}

export function ForbiddenState({ message, className }: { message?: string; className?: string }) {
  return (
    <Frame tone="warn" icon={<Lock />} title="You don’t have access to this" className={className}
      actions={<Button variant="outline" size="sm" asChild><Link to="/help">Request access</Link></Button>}>
      {message ?? 'Your role or site scope does not include this information. Ask an administrator if you need it.'}
    </Frame>
  );
}

export function DisconnectedState({ onRetry, className }: { onRetry?: () => void; className?: string }) {
  return (
    <Frame tone="warn" icon={<WifiOff />} title="Disconnected from OT Security Operations" className={className}
      actions={onRetry && <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw /> Reconnect</Button>}>
      The last data you saw may be out of date. Nothing will be reported as successful until the server confirms it.
    </Frame>
  );
}

export function NotFoundState({ className, what = 'record' }: { className?: string; what?: string }) {
  return (
    <Frame icon={<FileQuestion />} title={`This ${what} was not found`} className={className}
      actions={<Button variant="outline" size="sm" onClick={() => history.back()}>Go back</Button>}>
      It may have been removed, or it belongs to a site outside your access scope.
    </Frame>
  );
}

/** Banner for stale/disconnected data sources (collectors offline, last sync old). */
export function StaleBanner({ title, children, lastSeen, tone = 'warn', action }: { title: ReactNode; children?: ReactNode; lastSeen?: string | null; tone?: 'warn' | 'bad' | 'info'; action?: ReactNode }) {
  return (
    <div role="status" className={cn('flex items-start gap-3 rounded-lg border px-4 py-3 text-sm',
      tone === 'bad' ? 'bg-danger-soft border-danger/25 text-danger' : tone === 'info' ? 'bg-info-soft border-info/25 text-info' : 'bg-warning-soft border-warning/25 text-warning')}>
      <CloudOff className="size-4 mt-0.5 shrink-0" aria-hidden />
      <div className="flex-1 min-w-0">
        <div className="font-medium">{title}</div>
        {(children || lastSeen) && <div className="text-xs opacity-90 mt-0.5">{children}{lastSeen ? ` Last data received ${fmtRelative(lastSeen)}.` : ''}</div>}
      </div>
      {action}
    </div>
  );
}

export function CardSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('rounded-xl border border-border bg-card p-5 flex flex-col gap-3', className)} aria-hidden>
      <Skeleton className="h-4 w-1/3 ots-skeleton" />
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-3 w-full ots-skeleton" style={{ width: `${90 - i * 12}%` }} />)}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="px-3 sm:px-4 lg:px-6 flex flex-col gap-4 sm:gap-5 min-w-0" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col gap-2"><Skeleton className="h-3 w-48 ots-skeleton" /><Skeleton className="h-6 w-72 max-w-full ots-skeleton" /></div>
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">{Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} rows={1} />)}</div>
      <CardSkeleton rows={8} />
    </div>
  );
}
