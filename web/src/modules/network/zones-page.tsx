import { ArrowLeftRight, ArrowRight, Layers3, Plus, Waypoints } from 'lucide-react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { type FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CreateRedirect } from './create-redirect';

export interface ZoneRow { id: string; name: string; site_id: string; site_name: string; purdue_level: string; security_level_target?: number; description?: string; owner_id?: string; owner_name?: string; asset_count: number }
export interface ConduitRow {
  id: string; ref: string; name: string; from_zone_id: string; from_zone_name: string; to_zone_id: string; to_zone_name: string; site_name?: string; allowed_protocols: string[]; allowed_ports: number[];
  direction: string; enforcement_point?: string; owner_id?: string; owner_name?: string; description?: string; status: string; flow_count: number;
}

export const ZONE_FORM: FormField[] = [
  { key: 'name', required: true }, { key: 'site_id', label: 'Site', required: true, refFilters: { kind: ['site'] } },
  { key: 'purdue_level', required: true }, { key: 'security_level_target', label: 'Target security level (IEC 62443 SL-T, 0–4)', kind: 'number' },
  { key: 'owner_id', label: 'Zone owner' }, { key: 'description', wide: true },
];
export const CONDUIT_FORM: FormField[] = [
  { key: 'name', required: true, wide: true }, { key: 'from_zone_id', label: 'From zone', required: true }, { key: 'to_zone_id', label: 'To zone', required: true },
  { key: 'allowed_protocols', kind: 'tags', placeholder: 'OPC UA, HTTPS', help: 'Authorised protocols across this conduit.' },
  { key: 'allowed_ports', kind: 'tags', placeholder: '4840, 443' }, { key: 'direction' }, { key: 'status' },
  { key: 'enforcement_point', placeholder: 'e.g. NFD-FW-02' }, { key: 'owner_id', label: 'Conduit owner' },
  { key: 'description', label: 'Description & supporting evidence', wide: true, help: 'Rationale, firewall rule references and review notes. Attach rule exports as evidence.' },
];

const ZONE_COLUMNS: ColumnSpec<ZoneRow>[] = [
  { key: 'name', label: 'Zone', kind: 'title', width: 240, sub: (r) => r.description ?? '' },
  { key: 'purdue_level', label: 'Purdue level', width: 120, sortable: true },
  { key: 'site_name', label: 'Site', width: 180 },
  { key: 'security_level_target', label: 'SL-T', width: 80, align: 'right', render: (r) => r.security_level_target ?? <span className="text-muted-foreground">—</span> },
  { key: 'asset_count', label: 'Assets', kind: 'number', width: 90, align: 'right' },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 170 },
];
const CONDUIT_COLUMNS: ColumnSpec<ConduitRow>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Conduit', kind: 'title', width: 260, sub: (r) => r.site_name ?? '' },
  { key: 'from_zone_name', label: 'Zones', width: 280, render: (r) => <span className="inline-flex items-center gap-1.5 text-xs">{r.from_zone_name}{r.direction === 'bidirectional' ? <ArrowLeftRight className="size-3.5" aria-label="both ways" /> : <ArrowRight className="size-3.5" aria-label={r.direction} />}{r.to_zone_name}</span> },
  { key: 'allowed_protocols', label: 'Authorised protocols', kind: 'tags', width: 230 },
  { key: 'allowed_ports', label: 'Ports', width: 140, render: (r) => r.allowed_ports?.length ? <span className="font-mono text-xs">{r.allowed_ports.join(', ')}</span> : <span className="text-muted-foreground">Any</span> },
  { key: 'status', label: 'Status', kind: 'status', width: 130 },
  { key: 'flow_count', label: 'Observed flows', kind: 'number', width: 120, align: 'right' },
  { key: 'enforcement_point', label: 'Enforcement point', width: 160 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
];

export default function ZonesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const conduit = params.get('conduit');
  const tab = params.get('tab') === 'conduits' ? 'conduits' : 'zones';
  // Legacy deep links: ?conduit=<id> (conduit detail) and ?create=1 (header / other modules).
  if (conduit) return <Navigate to={`/network/zones/conduits/${conduit}`} replace />;
  if (params.get('create') === '1') return <CreateRedirect to="/network/zones/new" />;
  return (
    <Page title="Zones & Conduits" description="IEC 62443 zones with their Purdue level and owners, and the conduits that authorise communication between them."
      actions={can('network:write') && <>
        <Button variant="outline" onClick={() => navigate('/network/zones/conduits/new')}><Waypoints className="size-4" />New conduit</Button>
        <Button onClick={() => navigate('/network/zones/new')}><Plus className="size-4" />New zone</Button>
      </>}>
      <Tabs value={tab} onValueChange={(v) => { const p = new URLSearchParams(params); p.set('tab', v); p.delete('conduit'); setParams(p, { replace: true }); }}>
        <TabsList variant="line"><TabsTrigger value="zones"><Layers3 className="size-4" />Zones</TabsTrigger><TabsTrigger value="conduits"><Waypoints className="size-4" />Conduits</TabsTrigger></TabsList>
        <TabsContent value="zones" className="mt-4">
          <ResourceTable<ZoneRow> resource="zones" columns={ZONE_COLUMNS} defaultSort="name" selectable={false}
            filters={[{ key: 'site_id', label: 'Site' }, { key: 'purdue_level' }, { key: 'owner_id', label: 'Owner' }]}
            onRowClick={(r) => navigate(`/network/zones/${r.id}`)} searchPlaceholder="Search zones…" exportTitle="Network zones"
            emptyState={<EmptyState icon={<Layers3 />} title="No zones defined" description="Define zones per site and Purdue level to group assets with similar security requirements." />} />
        </TabsContent>
        <TabsContent value="conduits" className="mt-4">
          <ResourceTable<ConduitRow> resource="conduits" columns={CONDUIT_COLUMNS} defaultSort="name" selectable={false}
            filters={[{ key: 'status' }, { key: 'from_zone_id', label: 'From zone' }, { key: 'to_zone_id', label: 'To zone' }, { key: 'allowed_protocols', kind: 'tags' }, { key: 'direction' }]}
            onRowClick={(r) => navigate(`/network/zones/conduits/${r.id}`)} searchPlaceholder="Search conduits…" exportTitle="Conduits"
            emptyState={<EmptyState icon={<Waypoints />} title="No conduits documented" description="Conduits document which protocols and ports are authorised between two zones. Observed flows are compared against them." />} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
