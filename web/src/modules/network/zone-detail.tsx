import { ArrowLeft, Map as MapIcon, Pencil, Waypoints } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { useRecord, useResourceList } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { CommentsPanel, EvidencePanel, FieldList, Panel } from '@/components/app/record-detail';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ASSET_COLUMNS, type AssetRow } from '@/modules/assets/assets-list';
import type { FlowRow } from './flows/flow-actions';
import { FLOW_COLUMNS } from './flows/flows-page';
import type { ConduitRow, ZoneRow } from './zones-page';

/** /network/zones/:id — zone detail page (replaces the former side sheet). */
export function ZoneDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<ZoneRow>('zones', id);
  const z = rec.data?.data;
  const conduits = useResourceList<ConduitRow>('conduits', { pageSize: 100, sort: 'name', filters: {} }, { enabled: !!z });
  const related = (conduits.data?.data ?? []).filter((c) => c.from_zone_id === id || c.to_zone_id === id);
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !z) return <Page title="Zone unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  return (
    <Page title={z.name} crumbs={[{ title: z.name }]} description={`${z.purdue_level} · ${z.site_name}`}
      actions={<>
        <Button variant="ghost" onClick={() => navigate('/network/zones')}><ArrowLeft className="size-4" />Zones</Button>
        <Button variant="outline" onClick={() => navigate(`/network/map?site=${z.site_id}&zone=${z.id}`)}><MapIcon className="size-4" />Map</Button>
        {rec.data?.permissions.write && <Button variant="outline" onClick={() => navigate(`/network/zones/${z.id}/edit`)}><Pencil className="size-4" />Edit</Button>}
      </>}>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5 min-w-0">
          <Panel title="Zone details">
            <FieldList columns={3} items={[
              { label: 'Purdue level', value: z.purdue_level }, { label: 'Target security level', value: z.security_level_target ?? null },
              { label: 'Owner', value: z.owner_name ?? <span className="text-warning">Unassigned</span> }, { label: 'Description', value: z.description, wide: true },
            ]} />
          </Panel>
          <Panel title={`Assets in this zone (${z.asset_count})`} className="min-w-0">
            <ResourceTable<AssetRow> resource="assets" stateKey={`zone-assets-${id}`} compact selectable={false} pageSize={10}
              columns={ASSET_COLUMNS.filter((c) => ['ref', 'name', 'category_name', 'criticality', 'management_status'].includes(c.key))}
              baseFilters={{ zone_id: [id] }} defaultSort="-criticality" rowHref={(a) => `/assets/${a.id}`} exportTitle={`Assets in ${z.name}`} />
          </Panel>
        </div>
        <div className="flex flex-col gap-5 min-w-0">
          <Panel title={`Conduits (${related.length})`}>
            {!related.length ? <p className="text-sm text-muted-foreground">No conduits are documented for this zone. Communication with other zones is not covered by an authorised path.</p> : (
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                {related.map((c) => (
                  <li key={c.id}><Link to={`/network/zones/conduits/${c.id}`} className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent">
                    <span className="flex-1 min-w-0"><span className="font-medium block truncate">{c.name}</span><span className="text-xs text-muted-foreground break-words">{c.from_zone_name} → {c.to_zone_name} · {c.allowed_protocols.join(', ') || 'no protocols listed'}</span></span>
                    <StatusBadge value={c.status} />
                  </Link></li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}

/** /network/zones/conduits/:id — conduit detail page (replaces the former side sheet). */
export function ConduitDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<ConduitRow>('conduits', id);
  const c = rec.data?.data;
  const flows = useResourceList<FlowRow>('network_flows', { filters: { conduit_id: [id] }, pageSize: 200, sort: '-last_seen' }, { enabled: !!c });
  const outside = (flows.data?.data ?? []).filter((f) => c && c.allowed_protocols.length && !c.allowed_protocols.includes(f.protocol));
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !c) return <Page title="Conduit unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  return (
    <Page title={c.name} crumbs={[{ title: 'Conduits', path: '/network/zones?tab=conduits' }, { title: c.ref }]}
      description={<span className="inline-flex items-center gap-1.5 flex-wrap"><Waypoints className="size-3.5" aria-hidden />{c.ref} · {c.from_zone_name} {c.direction === 'bidirectional' ? '↔' : '→'} {c.to_zone_name}</span>}
      meta={<StatusBadge value={c.status} />}
      actions={<>
        <Button variant="ghost" onClick={() => navigate('/network/zones?tab=conduits')}><ArrowLeft className="size-4" />Conduits</Button>
        {rec.data?.permissions.write && <Button variant="outline" onClick={() => navigate(`/network/zones/conduits/${c.id}/edit`)}><Pencil className="size-4" />Edit</Button>}
      </>}>
      {outside.length > 0 && (
        <div role="status" className="rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-sm text-warning">
          {outside.length} observed flow(s) use protocols not authorised for this conduit: {[...new Set(outside.map((f) => f.protocol))].join(', ')}. Review them in <Link className="underline" to="/network/segmentation">Network Segmentation</Link>.
        </div>
      )}
      <Tabs defaultValue="overview">
        <TabsList variant="line" className="overflow-x-auto max-w-full"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="flows">Observed flows ({flows.data?.total ?? '…'})</TabsTrigger><TabsTrigger value="evidence">Evidence</TabsTrigger><TabsTrigger value="notes">Notes</TabsTrigger></TabsList>
        <TabsContent value="overview" className="mt-4">
          <Panel title="Conduit details">
            <FieldList items={[
              { label: 'From zone', value: c.from_zone_name }, { label: 'To zone', value: c.to_zone_name },
              { label: 'Direction', value: humanize(c.direction) }, { label: 'Status', value: <StatusBadge value={c.status} /> },
              { label: 'Authorised protocols', value: c.allowed_protocols.length ? <Tags values={c.allowed_protocols} max={12} /> : <span className="text-warning">None listed</span>, wide: true },
              { label: 'Authorised ports', value: c.allowed_ports.length ? <span className="font-mono text-xs">{c.allowed_ports.join(', ')}</span> : 'Any', wide: true },
              { label: 'Enforcement point', value: c.enforcement_point }, { label: 'Owner', value: c.owner_name ?? <span className="text-warning">Unassigned</span> },
              { label: 'Description & supporting evidence', value: c.description, wide: true },
            ]} />
          </Panel>
        </TabsContent>
        <TabsContent value="flows" className="mt-4">
          <ResourceTable<FlowRow> resource="network_flows" stateKey={`conduit-flows-${id}`} compact selectable={false} pageSize={10}
            columns={FLOW_COLUMNS.filter((x) => ['ref', 'src_name', 'dst_name', 'protocol', 'approval_status', 'last_seen'].includes(x.key))}
            baseFilters={{ conduit_id: [id] }} defaultSort="-last_seen" rowHref={(f) => `/network/flows/${f.id}`} exportTitle={`Flows across ${c.name}`}
            emptyState={<EmptyState title="No flows observed across this conduit" className="py-8" />} />
        </TabsContent>
        <TabsContent value="evidence" className="mt-4"><EvidencePanel type="conduits" id={id} canUpload={!!rec.data?.permissions.write} /></TabsContent>
        <TabsContent value="notes" className="mt-4"><CommentsPanel type="conduits" id={id} /></TabsContent>
      </Tabs>
    </Page>
  );
}
