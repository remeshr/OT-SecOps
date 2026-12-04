import { useState } from 'react';
import { Ban, KeyRound, Plug, Plus, Power, RadioReceiver } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { patch, post } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { ConfirmStrip, InlinePanel } from '@/components/app/form-page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ForbiddenState, StaleBanner } from '@/components/app/states';
import { DemoBadge, Pill, StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TokenField } from './discovery-forms';
import type { DiscoveryOverview } from './discovery-page';

interface CollectorRow {
  id: string; name: string; site_name?: string; site_id?: string; version?: string; latest_version?: string; mode: string; status: string; is_demo: boolean;
  last_heartbeat?: string; protocols: string[]; scope: string[]; update_status: string; connectivity: string; enrolled_at?: string;
}

/** Effective health: a collector reporting "online" without a recent heartbeat is stale, never healthy. */
export function CollectorHealth({ c, staleHours = 24 }: { c: Pick<CollectorRow, 'status' | 'last_heartbeat'>; staleHours?: number }) {
  const stale = (c.status === 'online' || c.status === 'degraded') && (!c.last_heartbeat || Date.now() - new Date(c.last_heartbeat).getTime() > staleHours * 3600_000);
  if (stale) return <StatusBadge value="stale" label="Stale heartbeat" />;
  return <StatusBadge value={c.status} />;
}

function TokenPanel({ value, onClose }: { value: { token: string; note: string; name: string } | null; onClose: () => void }) {
  return (
    <InlinePanel open={!!value} title={`Enrollment token — ${value?.name ?? ''}`} description={value?.note} onCancel={onClose}>
      <div className="flex flex-col gap-3">
        <TokenField token={value?.token ?? ''} />
        <p className="text-xs text-muted-foreground">The token is single-use and is not stored in readable form. If it is lost before enrolment, generate a new one from the collector's row menu.</p>
        <div className="flex flex-col sm:flex-row sm:justify-end"><Button type="button" onClick={onClose}>Done</Button></div>
      </div>
    </InlinePanel>
  );
}

export function CollectorsTab({ overview }: { overview?: DiscoveryOverview }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [disable, setDisable] = useState<CollectorRow | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [token, setToken] = useState<{ token: string; note: string; name: string } | null>(null);
  const stale = overview?.policy?.staleAfterHours ?? 24;
  const toggle = async (r: CollectorRow) => {
    setDisabling(true);
    try { await patch(`/r/collectors/${r.id}`, { status: r.status === 'disabled' ? 'pending' : 'disabled' }); invalidate('collectors'); toast.success(r.status === 'disabled' ? 'Re-enabled — waiting for the next heartbeat' : 'Collector disabled'); setDisable(null); }
    catch (e: any) { toast.error(e.message); }
    finally { setDisabling(false); }
  };
  if (!can('integrations:read')) {
    return <Card><ForbiddenState message="Collector health is part of Integrations. Ask an administrator for Integrations read access to see collectors." /></Card>;
  }
  const columns: ColumnSpec<CollectorRow>[] = [
    { key: 'name', label: 'Collector', kind: 'title', width: 230, sub: (r) => r.site_name ?? 'No site' },
    { key: 'status', label: 'Health', width: 150, render: (r) => <CollectorHealth c={r} staleHours={stale} /> },
    { key: 'last_heartbeat', label: 'Last heartbeat', kind: 'relative', width: 130 },
    { key: 'version', label: 'Version', width: 150, render: (r) => <span className="inline-flex items-center gap-1.5"><span className="font-mono text-xs">{r.version ?? '—'}</span>{r.update_status === 'available' && <Pill tone="info" icon={false}>Update {r.latest_version}</Pill>}{r.update_status === 'failed' && <StatusBadge value="failed" label="Update failed" />}</span> },
    { key: 'mode', label: 'Mode', width: 120, render: (r) => <StatusBadge value={r.mode === 'passive' ? 'enabled' : 'pending'} label={r.mode === 'passive' ? 'Passive only' : 'Active-capable'} /> },
    { key: 'protocols', label: 'Protocols', kind: 'tags', width: 220 },
    { key: 'scope', label: 'Scope', width: 200, render: (r) => r.scope?.length ? <Tags values={r.scope} max={2} /> : <span className="text-warning text-xs">Not defined</span> },
    { key: 'connectivity', label: 'Connectivity', width: 130, render: (r) => humanize(r.connectivity) },
    { key: 'is_demo', label: 'Source', width: 110, render: (r) => r.is_demo ? <DemoBadge label="Demo" /> : <span className="text-xs text-muted-foreground">Production</span> },
    { key: 'enrolled_at', label: 'Enrolled', kind: 'datetime', hidden: true },
  ];
  return (
    <div className="flex flex-col gap-4">
      {overview && overview.collectors.offline > 0 && (
        <StaleBanner title={`${overview.collectors.offline} collector(s) offline or without a recent heartbeat`} lastSeen={overview.collectors.last_heartbeat} tone="bad">
          Assets and flows behind these collectors may be out of date. Their last state is shown as stale, not healthy.
        </StaleBanner>
      )}
      <ConfirmStrip open={!!disable} message={`Disable ${disable?.name ?? ''}? It will stop reporting until re-enabled.`} confirmLabel="Disable collector"
        busy={disabling} onConfirm={() => disable && toggle(disable)} onCancel={() => setDisable(null)} />
      <TokenPanel value={token} onClose={() => setToken(null)} />
      <ResourceTable<CollectorRow>
        resource="collectors" columns={columns} defaultSort="name" searchPlaceholder="Search collectors…" stateKey="discovery-collectors"
        filters={[{ key: 'site_id', label: 'Site' }, { key: 'status' }, { key: 'mode' }, { key: 'connectivity' }]}
        rowHref={(r) => `/integrations/collectors/${r.id}`}
        toolbar={can('integrations:write') && <Button size="sm" className="h-8" onClick={() => navigate('/assets/discovery/collectors/new')}><Plus className="size-3.5" />Register collector</Button>}
        bulkActions={[{ label: 'Disable', icon: Ban, perm: 'integrations:write', patch: { status: 'disabled' }, confirm: 'Disable {n} collector(s)? They will stop reporting until re-enabled.' }]}
        rowActions={(r) => [
          { label: 'Open in Integrations', icon: Plug, onSelect: () => navigate(`/integrations/collectors/${r.id}`) },
          { label: 'Generate new enrollment token', icon: KeyRound, perm: 'integrations:write', hidden: (x) => !!x.enrolled_at,
            onSelect: async () => { try { const res = await post<{ enrollmentToken: string }>(`/discovery/collectors/${r.id}/token`); setToken({ token: res.enrollmentToken, name: r.name, note: 'The previous token no longer works.' }); } catch (e: any) { toast.error(e.message); } } },
          { label: r.status === 'disabled' ? 'Re-enable (pending heartbeat)' : 'Disable collector', icon: Power, perm: 'integrations:write',
            onSelect: () => (r.status === 'disabled' ? toggle(r) : setDisable(r)) },
        ]}
        emptyState={
          <EmptyState icon={<RadioReceiver />} title="No collectors registered"
            description={overview?.sensorIntegration ? `${overview.sensorIntegration.name} is available (${humanize(overview.sensorIntegration.support_level)}).` : 'Register a passive collector for each plant network you want to observe.'}
            guidance={['Connect the collector to a SPAN or TAP port on the plant core or cell switch.', 'Register it here and enrol it with the one-time token. It connects outbound over TLS only.', 'Assets and flows appear as traffic is observed; review unknown devices in the review queue.']}
            action={can('integrations:write') ? <Button onClick={() => navigate('/assets/discovery/collectors/new')}><Plus className="size-4" />Register collector</Button> : <Button variant="outline" asChild><Link to="/integrations">Open Integrations</Link></Button>} />
        }
      />
      {overview?.collectors.last_heartbeat && <p className="text-xs text-muted-foreground">Most recent heartbeat from any collector: {fmtDateTime(overview.collectors.last_heartbeat)} ({fmtRelative(overview.collectors.last_heartbeat)}).</p>}
    </div>
  );
}
