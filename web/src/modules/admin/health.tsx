import { useQuery } from '@tanstack/react-query';
import { Activity, Database, DatabaseBackup, HardDrive, ListTodo, Mail, Plug, Radio, TriangleAlert, Webhook } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtBytes, fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Freshness, Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { DemoBadge, Pill, StatusBadge, type Tone } from '@/components/app/status';
import { Card } from '@/components/ui/card';

interface Health {
  checkedAt: string; version: string; isDemo: boolean;
  database: { ok: boolean; error: string | null; latencyMs: number; driver: string };
  jobs: { byStatus: Record<string, number>; queued: number; running: number; oldestQueuedSeconds: number | null; lastFinishedAt: string | null;
    failedRecent: { id: string; type: string; title: string; error?: string; attempts: number; finished_at?: string }[]; worker: { lastActivityAt: string | null; recentlyActive: boolean | null } };
  integrations: { status: string; support_level: string; n: number }[];
  collectors: { id: string; name: string; status: string; version?: string; update_status: string; last_heartbeat?: string; is_demo: boolean }[];
  backups: { total: number; succeeded: number; failed: number; stale: number; unknown: number; latest_success?: string; demo: number } | null;
  webhooks: { total: number; failing: number };
  storage: { bytes: number; files: number; truncated: boolean; trackedFiles: number; trackedBytes: number };
  email: { failed: number; sent: number; simulated: number };
  errors: { integrations: { id: string; message: string; kind: string; at: string; integration: string; integration_id: string }[] };
}

function Tile({ icon, label, value, tone, sub }: { icon: React.ReactNode; label: string; value: React.ReactNode; tone: Tone; sub?: React.ReactNode }) {
  return (
    <Card className="p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="[&_svg]:size-3.5" aria-hidden>{icon}</span>{label}</div>
      <div className="flex items-center gap-2">
        <span aria-hidden className={cn('size-2 rounded-full', { good: 'bg-success', bad: 'bg-danger', warn: 'bg-warning', info: 'bg-info', neutral: 'bg-neutral', brand: 'bg-primary' }[tone])} />
        <span className="text-base font-semibold text-mono">{value}</span>
      </div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </Card>
  );
}

export default function HealthPage() {
  const q = useQuery({ queryKey: ['platform', 'health'], queryFn: () => get<Health>('/platform/health'), refetchInterval: 30_000 });
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <Page title="Platform Health"><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></Page>;
  const h = q.data;
  const integ = h.integrations.reduce((acc, r) => { acc[r.status] = (acc[r.status] ?? 0) + r.n; return acc; }, {} as Record<string, number>);
  const demoInteg = h.integrations.filter((r) => r.support_level === 'demo').reduce((t, r) => t + r.n, 0);
  const colCounts = h.collectors.reduce((acc, c) => { acc[c.status] = (acc[c.status] ?? 0) + 1; return acc; }, {} as Record<string, number>);
  const failed7 = h.jobs.byStatus.failed ?? 0;
  const workerTone: Tone = h.jobs.worker.recentlyActive === null ? 'neutral' : h.jobs.worker.recentlyActive || (!h.jobs.queued) ? 'good' : 'warn';

  return (
    <Page title="Platform Health" description="Live status of the platform services your organisation depends on. Signals without data are shown as unknown, never as healthy."
      meta={h.isDemo ? <DemoBadge label="Includes demonstration data" /> : null}
      actions={<Freshness at={h.checkedAt} onRefresh={() => q.refetch()} refreshing={q.isFetching} label="Checked" />}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile icon={<Database />} label="Database" tone={h.database.ok ? (h.database.latencyMs > 250 ? 'warn' : 'good') : 'bad'} value={h.database.ok ? `${h.database.latencyMs} ms` : 'Unavailable'} sub={h.database.error ?? `Driver: ${h.database.driver === 'pglite' ? 'embedded PostgreSQL (development)' : 'PostgreSQL'}`} />
        <Tile icon={<ListTodo />} label="Job queue" tone={failed7 ? 'warn' : workerTone} value={`${h.jobs.queued} queued · ${h.jobs.running} running`}
          sub={h.jobs.worker.lastActivityAt ? `Worker last active ${fmtRelative(h.jobs.worker.lastActivityAt)}${h.jobs.oldestQueuedSeconds ? ` · oldest waiting ${Math.round(h.jobs.oldestQueuedSeconds / 60)} min` : ''}` : 'No worker activity recorded yet'} />
        <Tile icon={<Radio />} label="Collectors" tone={!h.collectors.length ? 'neutral' : (colCounts.offline || colCounts.degraded) ? 'bad' : 'good'} value={h.collectors.length ? `${colCounts.online ?? 0} of ${h.collectors.length} online` : 'None registered'}
          sub={[colCounts.offline && `${colCounts.offline} offline`, colCounts.degraded && `${colCounts.degraded} degraded`, colCounts.pending && `${colCounts.pending} awaiting first heartbeat`].filter(Boolean).join(' · ') || undefined} />
        <Tile icon={<Plug />} label="Integrations" tone={(integ.error || integ.degraded) ? 'bad' : integ.connected ? 'good' : 'neutral'} value={`${integ.connected ?? 0} connected`}
          sub={`${integ.error ?? 0} in error · ${integ.not_configured ?? 0} not configured${demoInteg ? ` · ${demoInteg} demonstration` : ''}`} />
        <Tile icon={<HardDrive />} label="Object storage" tone="neutral" value={fmtBytes(h.storage.bytes)} sub={`${fmtNumber(h.storage.files)} objects${h.storage.truncated ? ' (count truncated)' : ''} · ${fmtNumber(h.storage.trackedFiles)} tracked files`} />
        <Tile icon={<DatabaseBackup />} label="OT backups" tone={!h.backups?.total ? 'neutral' : h.backups.failed ? 'bad' : h.backups.stale ? 'warn' : 'good'}
          value={h.backups?.total ? `${h.backups.succeeded}/${h.backups.total} current` : 'No backup records'}
          sub={h.backups?.total ? `${h.backups.failed} failed · ${h.backups.stale} stale · ${h.backups.unknown} unknown${h.backups.latest_success ? ` · latest success ${fmtRelative(h.backups.latest_success)}` : ''}` : 'Connect a backup integration or record backups manually.'} />
        <Tile icon={<Mail />} label="Email (7 days)" tone={h.email.failed ? 'warn' : h.email.sent ? 'good' : 'neutral'} value={`${h.email.sent} sent`} sub={`${h.email.failed} failed · ${h.email.simulated} simulated (not sent)`} />
        <Tile icon={<Webhook />} label="Webhooks" tone={h.webhooks.failing ? 'bad' : h.webhooks.total ? 'good' : 'neutral'} value={`${h.webhooks.total} configured`} sub={h.webhooks.failing ? `${h.webhooks.failing} failing` : undefined} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Recent failed jobs" actions={<Link to="/jobs" className="text-xs text-primary hover:underline">Job centre</Link>}>
          {h.jobs.failedRecent.length ? (
            <ul className="divide-y divide-border -my-2">{h.jobs.failedRecent.map((j) => (
              <li key={j.id} className="py-2.5 text-sm"><div className="flex items-center gap-2"><span className="font-medium truncate">{j.title}</span><Pill tone="neutral" icon={false}>{humanize(j.type)}</Pill><span className="ms-auto text-xs text-muted-foreground">{fmtRelative(j.finished_at)}</span></div>
                {j.error && <p className="text-xs text-danger mt-0.5 line-clamp-2">{j.error}</p>}</li>
            ))}</ul>
          ) : <p className="text-sm text-muted-foreground">No failed jobs.</p>}
        </Panel>
        <Panel title="Integration errors" actions={<Link to="/integrations/siem" className="text-xs text-primary hover:underline">Integrations</Link>}>
          {h.errors.integrations.length ? (
            <ul className="divide-y divide-border -my-2">{h.errors.integrations.map((e) => (
              <li key={e.id} className="py-2.5 text-sm"><div className="flex items-center gap-2"><Link to={`/integrations/${e.integration_id}`} className="font-medium hover:text-primary truncate">{e.integration}</Link><span className="ms-auto text-xs text-muted-foreground">{fmtRelative(e.at)}</span></div>
                <p className="text-xs text-danger mt-0.5 line-clamp-2">{e.message}</p></li>
            ))}</ul>
          ) : <p className="text-sm text-muted-foreground">No integration errors recorded.</p>}
        </Panel>
        <Panel title="Collectors" className="xl:col-span-2" actions={<Link to="/integrations" className="text-xs text-primary hover:underline">Manage collectors</Link>}>
          {h.collectors.length ? (
            <div className="overflow-x-auto -mx-5"><table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr>{['Collector', 'Status', 'Version', 'Update', 'Last heartbeat'].map((x) => <th key={x} scope="col" className="text-left font-medium px-5 py-1.5">{x}</th>)}</tr></thead>
              <tbody>{h.collectors.map((c) => (
                <tr key={c.id} className="border-t border-border">
                  <td className="px-5 py-2"><Link to={`/integrations/collectors/${c.id}`} className="font-medium hover:text-primary">{c.name}</Link>{c.is_demo && <DemoBadge className="ms-2" label="Demo" />}</td>
                  <td className="px-5 py-2"><StatusBadge value={c.status} /></td><td className="px-5 py-2 font-mono text-xs">{c.version ?? '—'}</td>
                  <td className="px-5 py-2"><StatusBadge value={c.update_status} /></td>
                  <td className="px-5 py-2" title={c.last_heartbeat ? fmtDateTime(c.last_heartbeat) : undefined}>{c.last_heartbeat ? fmtRelative(c.last_heartbeat) : <span className="text-muted-foreground">Never</span>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="text-sm text-muted-foreground">No collectors registered. Network visibility depends on plant collectors.</p>}
        </Panel>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Activity className="size-3.5" aria-hidden />Version {h.version}. Refreshes every 30 seconds.<TriangleAlert className="size-3.5 ms-2" aria-hidden />Demonstration collectors and connectors report simulated status.</p>
    </Page>
  );
}
