import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowUpFromLine, KeyRound, Pencil, Power, PowerOff, Radio } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { ConfirmStrip, InlinePanel } from '@/components/app/form-page';
import { FieldList, Panel, Timeline } from '@/components/app/record-detail';
import { CollectorDiscoveryPanel } from './collector-discovery';
import { ErrorState, PageSkeleton, StaleBanner } from '@/components/app/states';
import { DemoBadge, Pill, StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EnrolmentInstructions, type CollectorRow } from './collectors';

interface Detail {
  data: CollectorRow & { token_issued_at?: string; last_heartbeat_ip?: string; heartbeat_stats?: Record<string, any>; has_token: boolean; created_at: string };
  jobs: { id: string; ref: string; kind: string; status: string; started_at?: string; finished_at?: string }[];
  observations: { n7d: number; assets7d: number };
  history: { id: string; action: string; actor_label: string; outcome: string; source: string; at: string }[];
  latestVersion: string;
}

export default function CollectorDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const q = useQuery({ queryKey: ['collector', id], queryFn: () => get<Detail>(`/collectors/${id}`), enabled: !!id, refetchInterval: 30_000 });
  const [token, setToken] = useState<{ token: string; heartbeatUrl: string } | null>(null);
  const [confirm, setConfirm] = useState<null | 'token' | 'disable'>(null);
  const act = useMutation({
    mutationFn: (a: 'disable' | 'enable' | 'request-update' | 'token') => post<any>(`/collectors/${id}/${a}`, {}),
    onSuccess: (r, a) => {
      setConfirm(null);
      if (a === 'token') { setToken(r); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else toast.success(a === 'disable' ? 'Collector disabled — its heartbeats are now rejected' : a === 'enable' ? 'Collector enabled' : 'Update requested — the collector picks it up at its next heartbeat');
      q.refetch(); invalidate('collectors');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <Page title="Collector"><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></Page>;
  const c = q.data.data;
  const write = can('integrations:write');
  const stats = Object.entries(c.heartbeat_stats ?? {}).filter(([k, v]) => k !== 'message' && v !== null);
  return (
    <Page title={c.name} crumbs={[{ title: 'Collectors', path: '/integrations' }, { title: c.name }]} description={`${c.site_name ?? 'No site'} · ${c.connectivity === 'outbound' ? 'Outbound HTTPS' : humanize(c.connectivity)}`}
      meta={<div className="flex items-center gap-1.5"><StatusBadge value={c.status} label={c.status === 'pending' ? 'Awaiting first heartbeat' : undefined} />{c.is_demo && <DemoBadge label="Demonstration collector — simulated" />}</div>}
      actions={write && !c.is_demo && <>
        <Button variant="outline" asChild><Link to={`/integrations/collectors/${c.id}/edit`}><Pencil className="size-4" />Edit scope</Link></Button>
        {c.update_status === 'available' && <Button variant="outline" onClick={() => act.mutate('request-update')} disabled={act.isPending}><ArrowUpFromLine className="size-4" />Request update</Button>}
        {can('integrations:admin') && <Button variant="outline" onClick={() => setConfirm('token')}><KeyRound className="size-4" />New token</Button>}
        {c.status === 'disabled'
          ? <Button onClick={() => act.mutate('enable')} disabled={act.isPending}><Power className="size-4" />Enable</Button>
          : <Button variant="destructive" onClick={() => setConfirm('disable')} disabled={act.isPending}><PowerOff className="size-4" />Disable</Button>}
      </>}>
      <ConfirmStrip open={confirm === 'token'} tone="default" message="Issue a new enrolment token? The current token stops working immediately and the collector must be reconfigured."
        confirmLabel="Issue new token" onConfirm={() => act.mutate('token')} onCancel={() => setConfirm(null)} busy={act.isPending} />
      <ConfirmStrip open={confirm === 'disable'} message="Disable this collector? Its heartbeats and data are rejected until re-enabled." confirmLabel="Disable collector"
        onConfirm={() => act.mutate('disable')} onCancel={() => setConfirm(null)} busy={act.isPending} />
      <InlinePanel open={!!token} title="New enrolment token" description="The previous token no longer works. Reconfigure the collector with this one — it is shown only once."
        onCancel={() => setToken(null)} onSubmit={() => setToken(null)} submitLabel="I have copied the token">
        {token && <EnrolmentInstructions token={token.token} url={token.heartbeatUrl} name={c.name} />}
      </InlinePanel>
      {c.status === 'offline' && <StaleBanner tone="bad" title="This collector is offline" lastSeen={c.last_heartbeat}>Assets and flows from its scope are not being updated.</StaleBanner>}
      {c.status === 'pending' && <StaleBanner tone="info" title="Waiting for the first heartbeat">Install the collector and configure it with its enrolment token. Issue a new token if the original was lost.</StaleBanner>}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-5 min-w-0">
          <Panel title="Health & version">
            <FieldList columns={3} items={[
              { label: 'Last heartbeat', value: c.last_heartbeat ? `${fmtRelative(c.last_heartbeat)}` : 'Never', hint: c.last_heartbeat ? fmtDateTime(c.last_heartbeat, undefined, true) : undefined },
              { label: 'Reporting from', value: c.last_heartbeat_ip ? <span className="font-mono text-xs">{c.last_heartbeat_ip}</span> : null },
              { label: 'Enrolled', value: c.enrolled_at ? fmtDateTime(c.enrolled_at) : 'Not yet' },
              { label: 'Version', value: c.version ? <span className="font-mono">{c.version}</span> : null },
              { label: 'Latest release', value: <span className="font-mono">{q.data.latestVersion}</span> },
              { label: 'Update status', value: <StatusBadge value={c.update_status} /> },
              { label: 'Observations (7 days)', value: fmtNumber(q.data.observations.n7d) },
              { label: 'Assets observed (7 days)', value: fmtNumber(q.data.observations.assets7d) },
              { label: 'Token issued', value: c.token_issued_at ? fmtRelative(c.token_issued_at) : c.is_demo ? 'Not applicable' : null },
            ]} />
            {stats.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{stats.map(([k, v]) => <Pill key={k} tone="neutral" icon={false}>{humanize(k)}: {String(v)}</Pill>)}</div>}
            {c.heartbeat_stats?.message && <p className="mt-3 text-xs text-muted-foreground">Collector message: “{c.heartbeat_stats.message}”</p>}
          </Panel>
          <CollectorDiscoveryPanel collectorId={c.id} isDemo={c.is_demo} />
          <Panel title="Recent discovery jobs">
            {q.data.jobs.length ? (
              <ul className="divide-y divide-border -my-2">{q.data.jobs.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"><span className="font-mono text-xs">{j.ref}</span><Pill tone={j.kind === 'active' ? 'warn' : 'neutral'} icon={false}>{humanize(j.kind)}</Pill><StatusBadge value={j.status} /><span className="ms-auto text-xs text-muted-foreground">{fmtRelative(j.finished_at ?? j.started_at)}</span></li>
              ))}</ul>
            ) : <p className="text-sm text-muted-foreground">No discovery jobs recorded for this collector.</p>}
          </Panel>
          <Panel title="Audit history">
            {q.data.history.length ? <Timeline items={q.data.history.map((h) => ({ id: h.id, at: h.at, title: humanize(h.action.replace(/\./g, ' ')), actor: h.actor_label, tone: h.outcome === 'success' ? 'neutral' : 'bad', badge: h.source }))} /> : <p className="text-sm text-muted-foreground">No history.</p>}
          </Panel>
        </div>
        <aside className="flex flex-col gap-5">
          <Panel title="Collection">
            <FieldList columns={1} items={[
              { label: 'Mode', value: <Pill tone={c.mode === 'passive' ? 'good' : 'warn'} icon={<Radio aria-hidden />}>{c.mode === 'passive' ? 'Passive (observe only)' : 'Active-capable — approval required per job'}</Pill> },
              { label: 'Supported protocols', value: <Tags values={c.protocols} max={20} /> },
              { label: 'Collection scope', value: <Tags values={c.scope} max={20} /> },
              { label: 'Site', value: c.site_name },
            ]} />
          </Panel>
          <Panel title="Network posture"><p className="text-xs text-muted-foreground">The collector initiates every connection outbound over TLS. The platform never opens connections into plant networks; disabling the collector rejects its heartbeats immediately.</p></Panel>
        </aside>
      </div>
    </Page>
  );
}
