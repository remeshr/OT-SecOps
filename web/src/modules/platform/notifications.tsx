import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, Lock, Settings } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Freshness, Page } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, SeverityBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export interface Notification { id: string; kind: string; severity: string; title: string; body?: string; link?: string; mandatory: boolean; read_at?: string; created_at: string }

export function useNotifications() {
  return useQuery({ queryKey: ['notifications', 'centre'], queryFn: () => get<{ data: Notification[]; unread: number }>('/notifications'), refetchInterval: 60_000 });
}
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => post('/notifications/read', ids ? { ids } : {}),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['notifications'] }); qc.invalidateQueries({ queryKey: ['badges'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

export function NotificationRow({ n, onOpen }: { n: Notification; onOpen: (n: Notification) => void }) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(n)} className={cn('w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-accent', !n.read_at && 'bg-primary/[0.03]')}>
        <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-primary')} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('text-sm', !n.read_at && 'font-semibold')}>{n.title}</span>
            {['critical', 'high'].includes(n.severity) && <SeverityBadge value={n.severity} />}
            {n.mandatory && <Pill tone="neutral" icon={<Lock aria-hidden />}>Mandatory</Pill>}
          </div>
          {n.body && <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2 whitespace-pre-line">{n.body}</p>}
          <div className="text-[0.6875rem] text-muted-foreground mt-1">{humanize(n.kind)} · <span title={fmtDateTime(n.created_at, undefined, true)}>{fmtRelative(n.created_at)}</span>{!n.read_at && <span className="sr-only"> · unread</span>}</div>
        </div>
      </button>
    </li>
  );
}

export default function NotificationCentrePage() {
  const navigate = useNavigate();
  const q = useNotifications();
  const mark = useMarkRead();
  const [tab, setTab] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [kind, setKind] = useState('all');
  const [text, setText] = useState('');
  const items = q.data?.data ?? [];
  const kinds = useMemo(() => [...new Set(items.map((n) => n.kind))].sort(), [items]);
  const filtered = items.filter((n) => (tab === 'unread' ? !n.read_at : tab === 'mandatory' ? n.mandatory : true)
    && (severity === 'all' || n.severity === severity) && (kind === 'all' || n.kind === kind)
    && (!text || `${n.title} ${n.body ?? ''}`.toLowerCase().includes(text.toLowerCase())));
  const open = (n: Notification) => { if (!n.read_at) mark.mutate([n.id]); if (n.link?.startsWith('/')) navigate(n.link); };

  return (
    <Page title="Notification Centre" description="Everything the platform has told you, newest first (last 100)."
      actions={<>
        <Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt) : null} onRefresh={() => q.refetch()} refreshing={q.isFetching} />
        <Button variant="outline" asChild><Link to="/account/notifications"><Settings className="size-4" />Preferences</Link></Button>
        <Button onClick={() => mark.mutate(undefined)} disabled={!q.data?.unread || mark.isPending}><CheckCheck className="size-4" />Mark all read</Button>
      </>}>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border">
          <Tabs value={tab} onValueChange={setTab}><TabsList size="sm"><TabsTrigger value="all">All</TabsTrigger><TabsTrigger value="unread">Unread{q.data?.unread ? <span className="ms-1 text-xs">({q.data.unread})</span> : null}</TabsTrigger><TabsTrigger value="mandatory">Mandatory</TabsTrigger></TabsList></Tabs>
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search notifications…" className="h-8 w-56" aria-label="Search notifications" />
          <Select value={severity} onValueChange={setSeverity}><SelectTrigger className="h-8 w-40" aria-label="Severity"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All severities</SelectItem>{['critical', 'high', 'medium', 'low', 'info'].map((s) => <SelectItem key={s} value={s}>{humanize(s)}</SelectItem>)}</SelectContent></Select>
          <Select value={kind} onValueChange={setKind}><SelectTrigger className="h-8 w-48" aria-label="Type"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All types</SelectItem>{kinds.map((k) => <SelectItem key={k} value={k}>{humanize(k)}</SelectItem>)}</SelectContent></Select>
        </div>
        {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? <div className="h-48 ots-skeleton" /> : filtered.length ? (
          <ul className="divide-y divide-border">{filtered.map((n) => <NotificationRow key={n.id} n={n} onOpen={open} />)}</ul>
        ) : <EmptyState icon={<Bell />} title={items.length ? 'No notifications match these filters' : 'You are all caught up'} description={items.length ? undefined : 'Alerts, approvals, assignments and job results will appear here.'} />}
      </Card>
    </Page>
  );
}
