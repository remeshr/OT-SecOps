import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Ban, CircleHelp, Link2, ListPlus, Plus, Search, ShieldAlert, Siren } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { get, post } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { KpiCard } from '@/components/app/kpi-card';
import { Freshness, Page } from '@/components/app/page';
import { RefSelect } from '@/components/app/pickers';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, DialogField } from '@/modules/assets/asset-actions';
import { UnknownAssetsQueue } from '@/modules/assets/discovery/unknown-queue';
import { AssetLink } from '@/modules/assets/shared';
import { EscalatePanel, type FlowRow } from './flows/flow-actions';
import { FLOW_COLUMNS, useFlowActions, useNetworkSummary } from './flows/flows-page';

interface Endpoint {
  ip: string; site_name?: string; site_id?: string; flow_count: number; protocols: string[]; first_seen: string; last_seen: string; peers: string[];
  critical_peer?: string | null; safety_peer?: boolean; unreviewed: number; initiates: boolean; ip_candidates: { id: string; ref: string; name: string }[] | null;
}

function EndpointsTab({ initialQ }: { initialQ: string }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState(initialQ);
  const [deb, setDeb] = useState(initialQ);
  useEffect(() => { const t = setTimeout(() => setDeb(q), 300); return () => clearTimeout(t); }, [q]);
  const list = useQuery({ queryKey: ['unknown-endpoints', deb], queryFn: () => get<{ data: Endpoint[]; refreshedAt: string }>('/network/unknown-endpoints', { q: deb || undefined }) });
  const [link, setLink] = useState<Endpoint | null>(null);
  const flowsFor = (ip: string) => `/network/flows?q=${encodeURIComponent(ip)}`;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-auto"><Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by IP…" aria-label="Filter unknown endpoints by IP" className="h-8 w-full sm:w-56 ps-8" /></div>
        <p className="text-xs text-muted-foreground flex-1 min-w-0 sm:min-w-60">Addresses seen communicating with known assets but without an asset record. Investigate, then create an asset or attribute the address to an existing one.</p>
        <Freshness at={list.data?.refreshedAt} onRefresh={() => list.refetch()} refreshing={list.isFetching} />
      </div>
      <LinkEndpointPanel ep={link} onClose={() => { setLink(null); list.refetch(); }} />
      {list.isLoading ? <Skeleton className="h-48 ots-skeleton" /> : list.isError ? <Card><ErrorState error={list.error} onRetry={() => list.refetch()} /></Card> : !list.data?.data.length ? (
        <Card><EmptyState icon={<CheckCircle2 />} title={deb ? 'No unknown endpoints match' : 'No unknown endpoints'} description="Every observed flow is attributed to an asset record." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">
                {['Address', 'Site', 'Talks to', 'Protocols', 'Flows', 'Last seen', ''].map((h) => <th key={h} scope="col" className="px-4 py-2 font-normal">{h}</th>)}
              </tr></thead>
              <tbody>
                {list.data.data.map((ep) => (
                  <tr key={ep.ip} className="border-t border-border align-top">
                    <td className="px-4 py-2.5"><div className="flex items-center gap-1.5"><CircleHelp className="size-4 text-warning" aria-hidden /><span className="font-mono text-xs">{ep.ip}</span></div>
                      <div className="text-[0.6875rem] text-muted-foreground mt-0.5">{ep.initiates ? 'Initiates connections' : 'Only receives connections'}</div></td>
                    <td className="px-4 py-2.5 text-xs">{ep.site_name ?? '—'}</td>
                    <td className="px-4 py-2.5 text-xs max-w-64">
                      <div className="truncate">{ep.peers.slice(0, 3).join(', ') || '—'}{ep.peers.length > 3 ? ` +${ep.peers.length - 3}` : ''}</div>
                      {(ep.critical_peer || ep.safety_peer) && <div className="mt-0.5 inline-flex items-center gap-1 text-danger"><ShieldAlert className="size-3" aria-hidden />{ep.safety_peer ? 'Reaches a safety-relevant asset' : 'Reaches a critical asset'}</div>}
                    </td>
                    <td className="px-4 py-2.5"><Tags values={ep.protocols} max={3} /></td>
                    <td className="px-4 py-2.5 tabular text-xs">{ep.flow_count}{ep.unreviewed ? <span className="text-warning"> · {ep.unreviewed} unreviewed</span> : null}</td>
                    <td className="px-4 py-2.5 text-xs tabular">{fmtRelative(ep.last_seen)}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => navigate(flowsFor(ep.ip))}>Investigate</Button>
                        {can('network:write') && <Button size="sm" variant="outline" onClick={() => setLink(ep)}><Link2 className="size-3.5" />Link</Button>}
                        {can('assets:write') && can('network:write') && <Button size="sm" onClick={() => { setLink(null); navigate(`/network/unknown/endpoints/${encodeURIComponent(ep.ip)}/asset${ep.site_id ? `?site=${ep.site_id}` : ''}`); }}><Plus className="size-3.5" />Create asset</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Inline link panel with a real submit handler (closes only after the server confirms). */
function LinkEndpointPanel({ ep, onClose }: { ep: Endpoint | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [asset, setAsset] = useState<string | null>(null);
  const [addIp, setAddIp] = useState(true);
  const [note, setNote] = useState('');
  useEffect(() => { if (ep) { setAsset(ep.ip_candidates?.length === 1 ? ep.ip_candidates[0].id : null); setAddIp(true); setNote(''); } }, [ep]);
  return (
    <ActionPanel open={!!ep} onOpenChange={(o) => !o && onClose()} title={`Attribute ${ep?.ip ?? ''} to an asset`} submitLabel="Link flows to asset" disabled={!asset}
      description="Confirms which asset uses this address. IP addresses are never used to link devices automatically — this is an analyst decision, recorded as an observation and in the audit log."
      onSubmit={async () => {
        const r = await post<{ linked: number; asset: { ref: string } }>('/network/unknown-endpoints/link', { ip: ep!.ip, asset_id: asset, add_ip: addIp, note: note || undefined });
        invalidate('network_flows', 'assets'); toast.success(`${r.linked} flow(s) attributed to ${r.asset.ref}`);
      }}>
      {ep?.ip_candidates?.length ? <p className="text-xs text-muted-foreground">Assets already recording this IP: {ep.ip_candidates.map((c) => <AssetLink key={c.id} id={c.id} name={c.name} refId={c.ref} className="inline me-2" />)}. Verify (MAC address, switch port) before linking.</p> : null}
      <DialogField label="Asset" htmlFor="ln-asset" required><RefSelect id="ln-asset" resource="assets" value={asset} onChange={setAsset} placeholder="Search assets…" /></DialogField>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={addIp} onCheckedChange={(v) => setAddIp(!!v)} />Add {ep?.ip} to the asset's IP addresses</label>
      <DialogField label="Evidence / note" htmlFor="ln-note"><Textarea id="ln-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Confirmed via switch MAC table on NFD-SW-03 port 14" /></DialogField>
    </ActionPanel>
  );
}

function ConnectionsTab() {
  const navigate = useNavigate();
  const { setStatus } = useFlowActions();
  const [escalate, setEscalate] = useState<string[] | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <EscalatePanel ids={escalate} onClose={() => setEscalate(null)} />
      <ResourceTable<FlowRow> resource="network_flows" stateKey="unknown-connections"
        columns={FLOW_COLUMNS.filter((c) => !['approval_status'].includes(c.key))} defaultSort="-last_seen"
        baseFilters={{ approval_status: ['unreviewed'] }}
        filters={[{ key: 'protocol', kind: 'enum', facet: true }, { key: 'site_id', label: 'Site' }, { key: 'unusual' }, { key: 'in_baseline', label: 'In baseline' }, { key: 'max_criticality', label: 'Max criticality' }, { key: 'last_seen', label: 'Last seen', kind: 'daterange' }]}
        searchPlaceholder="Search IP, protocol, flow ID…" rowHref={(r) => `/network/flows/${r.id}`} exportTitle="Unreviewed connections"
        bulkActions={[
          { label: 'Classify as approved', icon: CheckCircle2, perm: 'network:write', patch: { approval_status: 'approved' } },
          { label: 'Approve & add to baseline', icon: ListPlus, perm: 'network:write', patch: { approval_status: 'approved', in_baseline: true } },
          { label: 'Classify as unapproved', icon: Ban, perm: 'network:write', patch: { approval_status: 'unapproved' }, confirm: 'Mark {n} connection(s) as not authorised? Traffic is not blocked by this action.' },
          { label: 'Escalate…', icon: Siren, perm: 'network:write', run: (ids) => setEscalate(ids) },
        ]}
        rowActions={(r) => [
          { label: 'Investigate', onSelect: () => navigate(`/network/flows/${r.id}`) },
          { label: 'Approve', icon: CheckCircle2, perm: 'network:write', onSelect: () => setStatus(r, { approval_status: 'approved' }, `${r.ref} approved`) },
          { label: 'Mark unapproved', icon: Ban, perm: 'network:write', onSelect: () => setStatus(r, { approval_status: 'unapproved' }, `${r.ref} marked unapproved`) },
          { label: 'Escalate…', icon: Siren, perm: 'network:write', onSelect: () => setEscalate([r.id]) },
        ]}
        emptyState={<EmptyState icon={<CheckCircle2 />} title="No unreviewed connections" description="Every observed communication has been classified. New connections seen by collectors will appear here." />} />
    </div>
  );
}

export default function UnknownPage() {
  const [params, setParams] = useSearchParams();
  const s = useNetworkSummary();
  const tab = ['connections', 'endpoints', 'assets'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'connections';
  const setTab = (t: string) => { const p = new URLSearchParams(); p.set('tab', t); setParams(p, { replace: true }); };
  const d = s.data;
  return (
    <Page title="Unknown Connections" description="Review queue for unreviewed communication, addresses without an asset record and unidentified devices."
      actions={<Button variant="outline" asChild><Link to="/network/map">Network map</Link></Button>}>
      <div className="grid gap-4 grid-cols-1 sm:grid-cols-3">
        <KpiCard index={0} label="Unreviewed connections" value={d?.flows.unreviewed ?? null} definition="Observed flows that nobody has approved or rejected." tone={d?.flows.unreviewed ? 'warn' : 'good'} href="/network/unknown?tab=connections" />
        <KpiCard index={1} label="Flows with unknown endpoints" value={d?.flows.unknown_endpoints ?? null} definition="Flows where the source or destination address has no asset record." tone={d?.flows.unknown_endpoints ? 'warn' : 'good'} href="/network/unknown?tab=endpoints" />
        <KpiCard index={2} label="Unknown or unmanaged devices" value={d ? d.assets.unidentified + d.assets.unmanaged : null} definition="Active assets with management status unidentified or unmanaged." tone={d && d.assets.unidentified + d.assets.unmanaged ? 'warn' : 'good'} href="/network/unknown?tab=assets" />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line">
          <TabsTrigger value="connections">Unreviewed connections</TabsTrigger>
          <TabsTrigger value="endpoints">Unknown endpoints</TabsTrigger>
          <TabsTrigger value="assets">Unknown devices</TabsTrigger>
        </TabsList>
        <TabsContent value="connections" className="mt-4"><ConnectionsTab /></TabsContent>
        <TabsContent value="endpoints" className="mt-4"><EndpointsTab initialQ={params.get('q') ?? ''} /></TabsContent>
        <TabsContent value="assets" className="mt-4"><UnknownAssetsQueue stateKey="network-unknown-assets" /></TabsContent>
      </Tabs>
    </Page>
  );
}
