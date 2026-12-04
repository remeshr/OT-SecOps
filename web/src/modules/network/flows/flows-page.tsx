import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, Ban, CheckCircle2, ListPlus, Map as MapIcon, Plus, Siren } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { get, patch } from '@/lib/api';
import { fmtBytes, fmtNumber } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { toast } from 'sonner';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { type FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill, SeverityBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { AssetLink, OriginBadge } from '@/modules/assets/shared';
import { EscalatePanel, type FlowRow } from './flow-actions';
import { CreateRedirect } from '../create-redirect';

export interface NetworkSummary {
  flows: { total: number; approved: number; unreviewed: number; unapproved: number; escalated: number; unusual: number; outside_baseline: number; unknown_endpoints: number; documented: number; last_seen: string | null };
  deviations: { open: number; in_progress: number; exceptions: number; exceptions_expiring: number; high_open: number };
  assets: { unidentified: number; unmanaged: number };
  refreshedAt: string;
}
export const useNetworkSummary = () => useQuery({ queryKey: ['network-summary'], queryFn: () => get<NetworkSummary>('/network/summary'), refetchInterval: 120_000 });

const endpoint = (id: string | null | undefined, name: string | null | undefined, ip: string) => (
  <span className="flex flex-col min-w-0">
    {id ? <AssetLink id={id} name={name ?? ip} className="text-[0.8125rem]" /> : <span className="text-warning text-[0.8125rem] font-medium">Unknown device</span>}
    <span className="font-mono text-[0.6875rem] text-muted-foreground">{ip}</span>
  </span>
);

export const FLOW_COLUMNS: ColumnSpec<FlowRow>[] = [
  { key: 'ref', label: 'Flow', kind: 'mono', width: 105 },
  { key: 'src_name', label: 'Source', width: 200, render: (r) => endpoint(r.src_asset_id, r.src_name, r.src_ip) },
  { key: 'dst_name', label: 'Destination', width: 200, render: (r) => endpoint(r.dst_asset_id, r.dst_name, r.dst_ip) },
  { key: 'protocol', label: 'Protocol / port', width: 150, sortable: true, render: (r) => <span>{r.protocol}{r.port !== null && r.port !== undefined && <span className="font-mono text-xs text-muted-foreground"> /{r.port}{r.transport !== 'tcp' ? ` ${r.transport}` : ''}</span>}</span> },
  { key: 'direction', label: 'Direction', width: 120, render: (r) => <span className="inline-flex items-center gap-1 text-xs">{r.direction === 'bidirectional' ? <ArrowRightLeft className="size-3.5" aria-hidden /> : '→'}{r.direction === 'bidirectional' ? 'Both ways' : 'One way'}</span> },
  { key: 'approval_status', label: 'Approval', kind: 'status', width: 130 },
  { key: 'in_baseline', label: 'Baseline', width: 120, render: (r) => r.in_baseline ? <Pill tone="good" icon={false}>In baseline</Pill> : <Pill tone="warn" icon={false}>Not in baseline</Pill> },
  { key: 'unusual', label: 'Unusual', width: 200, render: (r) => r.unusual ? <span className="text-xs text-warning" title={r.unusual_reason ?? undefined}>⚑ {r.unusual_reason ?? 'Flagged'}</span> : <span className="text-muted-foreground text-xs">—</span> },
  { key: 'origin', label: 'Origin', width: 120, render: (r) => <OriginBadge origin={r.origin} /> },
  { key: 'max_criticality', label: 'Max criticality', width: 130, render: (r) => <SeverityBadge value={r.max_criticality} /> },
  { key: 'first_seen', label: 'First seen', kind: 'datetime', width: 150 },
  { key: 'last_seen', label: 'Last seen', kind: 'relative', width: 120 },
  { key: 'bytes_total', label: 'Volume', width: 100, align: 'right', render: (r) => <span className="tabular">{r.bytes_total ? fmtBytes(r.bytes_total) : '—'}</span> },
  { key: 'sessions_24h', label: 'Sessions 24h', width: 110, align: 'right', render: (r) => <span className="tabular">{r.sessions_24h ?? '—'}</span> },
  { key: 'site_name', label: 'Site', width: 150, hidden: true },
  { key: 'src_zone_name', label: 'Source zone', width: 160, hidden: true },
  { key: 'dst_zone_name', label: 'Destination zone', width: 160, hidden: true },
  { key: 'conduit_name', label: 'Conduit', width: 180, hidden: true },
  { key: 'src_ip', label: 'Source IP', kind: 'mono', hidden: true },
  { key: 'dst_ip', label: 'Destination IP', kind: 'mono', hidden: true },
  { key: 'packets_total', label: 'Packets', kind: 'number', hidden: true },
];

export const FLOW_FILTERS: FilterSpec[] = [
  { key: 'approval_status', label: 'Approval' },
  { key: 'protocol', kind: 'enum', facet: true },
  { key: 'site_id', label: 'Site' },
  { key: 'unusual' },
  { key: 'in_baseline', label: 'In baseline' },
  { key: 'origin' },
  { key: 'max_criticality', label: 'Max criticality' },
  { key: 'src_asset_id', label: 'Source asset' },
  { key: 'dst_asset_id', label: 'Destination asset' },
  { key: 'src_zone_name', label: 'Source zone', kind: 'enum', facet: true },
  { key: 'dst_zone_name', label: 'Destination zone', kind: 'enum', facet: true },
  { key: 'port', kind: 'numberrange' },
  { key: 'last_seen', label: 'Last seen', kind: 'daterange' },
];

export const FLOW_FORM: FormField[] = [
  { key: 'src_asset_id', label: 'Source asset' }, { key: 'src_ip', label: 'Source IP', required: true },
  { key: 'dst_asset_id', label: 'Destination asset' }, { key: 'dst_ip', label: 'Destination IP', required: true },
  { key: 'protocol', required: true, placeholder: 'e.g. OPC UA' }, { key: 'port', kind: 'number' },
  { key: 'transport' }, { key: 'direction' }, { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } }, { key: 'conduit_id', label: 'Conduit' },
];

export function useFlowActions() {
  const invalidate = useInvalidate();
  const setStatus = async (r: FlowRow, patchBody: Record<string, unknown>, msg: string) => {
    try { await patch(`/r/network_flows/${r.id}`, patchBody); invalidate('network_flows'); toast.success(msg); } catch (e: any) { toast.error(e.message); }
  };
  return { setStatus };
}

export default function FlowsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const s = useNetworkSummary();
  const [escalate, setEscalate] = useState<string[] | null>(null);
  const { setStatus } = useFlowActions();
  const f = s.data?.flows;
  const link = (filters: Record<string, any>) => `/network/flows?f=${encodeURIComponent(JSON.stringify(filters))}`;
  if (params.get('create') === '1') return <CreateRedirect to="/network/flows/new" />;
  return (
    <Page title="Communication Flows" description="Every observed and documented communication between OT assets, with approval status, baseline and unusual behaviour."
      actions={<>
        <Button variant="outline" onClick={() => navigate('/network/map')}><MapIcon className="size-4" />Network map</Button>
        {can('network:write') && <Button onClick={() => navigate('/network/flows/new')}><Plus className="size-4" />Document a flow</Button>}
      </>}>
      <div className="grid gap-3 sm:gap-4 grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-5">
        <KpiCard index={0} label="Flows" value={f?.total ?? null} definition="All communication flows in your site scope (observed by collectors or documented manually)." footnote={f ? `${fmtNumber(f.documented)} documented only` : undefined} />
        <KpiCard index={1} label="Approved" value={f ? Math.round((f.approved / Math.max(1, f.total)) * 1000) / 10 : null} unit="%" definition="Share of flows reviewed and approved as legitimate." tone={!f ? 'neutral' : f.approved / Math.max(1, f.total) > 0.9 ? 'good' : 'warn'} href={link({ approval_status: ['approved'] })} />
        <KpiCard index={2} label="Unreviewed" value={f?.unreviewed ?? null} definition="Flows nobody has approved or rejected yet." tone={f?.unreviewed ? 'warn' : 'good'} href={link({ approval_status: ['unreviewed'] })} />
        <KpiCard index={3} label="Unapproved / escalated" value={f ? f.unapproved + f.escalated : null} definition="Flows marked as not authorised, plus flows escalated to the SOC or an owner." tone={f && f.unapproved + f.escalated ? 'bad' : 'good'} href={link({ approval_status: ['unapproved', 'escalated'] })} />
        <KpiCard index={4} label="Unusual vs baseline" value={f?.unusual ?? null} definition="Flows flagged as unusual compared with the learned communication baseline (new peers, volume, timing)." tone={f?.unusual ? 'warn' : 'good'} href={link({ unusual: true })} />
      </div>
      <EscalatePanel ids={escalate} onClose={() => setEscalate(null)} />
      <ResourceTable<FlowRow>
        resource="network_flows" columns={FLOW_COLUMNS} filters={FLOW_FILTERS} defaultSort="-last_seen"
        searchPlaceholder="Search flow ID, IP, protocol…" rowHref={(r) => `/network/flows/${r.id}`} exportTitle="Communication flows"
        bulkActions={[
          { label: 'Approve', icon: CheckCircle2, perm: 'network:write', patch: { approval_status: 'approved' } },
          { label: 'Approve & add to baseline', icon: ListPlus, perm: 'network:write', patch: { approval_status: 'approved', in_baseline: true } },
          { label: 'Mark unapproved', icon: Ban, perm: 'network:write', patch: { approval_status: 'unapproved' }, confirm: 'Mark {n} flow(s) as unapproved? This records that the communication is not authorised; it does not block traffic.' },
          { label: 'Escalate…', icon: Siren, perm: 'network:write', run: (ids) => setEscalate(ids) },
        ]}
        rowActions={(r) => [
          { label: 'Approve', icon: CheckCircle2, perm: 'network:write', hidden: (x) => x.approval_status === 'approved', onSelect: () => setStatus(r, { approval_status: 'approved' }, `${r.ref} approved`) },
          { label: 'Mark unapproved', icon: Ban, perm: 'network:write', hidden: (x) => x.approval_status === 'unapproved', onSelect: () => setStatus(r, { approval_status: 'unapproved' }, `${r.ref} marked unapproved`) },
          { label: r.in_baseline ? 'Remove from baseline' : 'Add to baseline', icon: ListPlus, perm: 'network:write', onSelect: () => setStatus(r, { in_baseline: !r.in_baseline }, r.in_baseline ? 'Removed from baseline' : 'Added to baseline') },
          { label: 'Escalate…', icon: Siren, perm: 'network:write', onSelect: () => setEscalate([r.id]) },
          { label: 'Show on network map', icon: MapIcon, onSelect: () => navigate(`/network/map?focus=${r.src_asset_id ?? r.dst_asset_id ?? ''}`), hidden: (x) => !x.src_asset_id && !x.dst_asset_id },
        ]}
        emptyState={<EmptyState icon={<ArrowRightLeft />} title="No communication flows yet" description="Flows appear when passive collectors observe traffic between devices, or when you document intended communication."
          guidance={['Register a passive collector in Asset Discovery.', 'Document known flows (e.g. historian replication) so deviations can be spotted.']} />}
      />
      {f?.unknown_endpoints ? <p className="text-xs text-muted-foreground">{f.unknown_endpoints} flow(s) involve devices without an asset record — review them in <Link className="text-primary hover:underline" to="/network/unknown?tab=endpoints">Unknown Connections</Link>.</p> : null}
    </Page>
  );
}
