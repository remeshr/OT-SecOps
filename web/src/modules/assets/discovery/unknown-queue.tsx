import { useEffect, useState } from 'react';
import { BadgeCheck, Ban, Cpu, Network, SearchCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { useInvalidate } from '@/hooks/use-resource';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { ScoreBar } from '@/components/app/status';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, DialogField } from '../asset-actions';
import type { AssetRow } from '../assets-list';

const COLUMNS: ColumnSpec<AssetRow>[] = [
  { key: 'name', label: 'Device', kind: 'title', width: 230, sub: (r) => [r.vendor, r.model].filter(Boolean).join(' · ') || r.hostname || 'Vendor unknown' },
  { key: 'management_status', label: 'Status', kind: 'status', width: 130 },
  { key: 'primary_ip', label: 'IP address', kind: 'mono', width: 130 },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'zone_name', label: 'Zone', width: 160 },
  { key: 'category_name', label: 'Category', width: 140, render: (r) => r.category_name ?? <span className="text-warning text-xs">Not assigned</span> },
  { key: 'protocols', label: 'Protocols seen', kind: 'tags', width: 200 },
  { key: 'id_confidence', label: 'ID confidence', width: 140, render: (r) => <ScoreBar value={r.id_confidence ?? null} /> },
  { key: 'discovery_source', label: 'Source', width: 170 },
  { key: 'first_seen', label: 'First seen', kind: 'relative', width: 120 },
  { key: 'last_seen', label: 'Last seen', kind: 'relative', width: 120 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150, hidden: true },
];

function IgnorePanel({ asset, onClose }: { asset: AssetRow | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [reason, setReason] = useState('');
  useEffect(() => { if (asset) setReason(''); }, [asset]);
  return (
    <ActionPanel open={!!asset} onOpenChange={(o) => !o && onClose()} title={`Mark ${asset?.name ?? ''} as not OT`} submitLabel="Mark as not OT" destructive disabled={reason.trim().length < 5}
      description="The device is removed from the active OT inventory (retired, tagged not-ot). Its history is kept and it can be restored by editing its lifecycle status."
      onSubmit={async () => { await post(`/assets/${asset!.id}/triage`, { action: 'ignore', reason: reason.trim() }); invalidate('assets'); toast.success(`${asset!.name} removed from the OT inventory`); }}>
      <DialogField label="Reason" htmlFor="ig-reason" required help="e.g. Corporate laptop on the guest VLAN mirrored by mistake."><Textarea id="ig-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></DialogField>
    </ActionPanel>
  );
}

/** Review queue for unidentified / unmanaged devices (also embedded in Network › Unknown Connections). */
export function UnknownAssetsQueue({ stateKey = 'unknown-assets' }: { stateKey?: string }) {
  const navigate = useNavigate();
  const [ignore, setIgnore] = useState<AssetRow | null>(null);
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <IgnorePanel asset={ignore} onClose={() => setIgnore(null)} />
      <ResourceTable<AssetRow>
        resource="assets" stateKey={stateKey} columns={COLUMNS} defaultSort="-last_seen"
        baseFilters={{ management_status: ['unidentified', 'unmanaged'], lifecycle_status: { neq: 'retired' } }}
        filters={[{ key: 'management_status' }, { key: 'site_id', label: 'Site' }, { key: 'zone_id', label: 'Zone' }, { key: 'discovery_source', kind: 'enum', facet: true }, { key: 'protocols', kind: 'tags' }]}
        searchPlaceholder="Search name, IP, MAC, hostname…" rowHref={(r) => `/assets/${r.id}`} exportTitle="Unknown asset review queue"
        bulkActions={[{ label: 'Assign owner', perm: 'assets:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } }]}
        rowActions={(r) => [
          { label: 'Identify (edit details)', icon: SearchCheck, perm: 'assets:write', onSelect: () => navigate(`/assets/${r.id}/identify`) },
          { label: 'Approve as managed', icon: BadgeCheck, perm: 'assets:write', onSelect: () => navigate(`/assets/${r.id}/approve`) },
          { label: 'Mark as not OT / ignore', icon: Ban, perm: 'assets:write', destructive: true, onSelect: setIgnore },
          { label: 'Open asset', icon: Cpu, onSelect: () => navigate(`/assets/${r.id}`) },
          { label: 'Show on network map', icon: Network, perm: 'network:read', onSelect: () => navigate(`/network/map?focus=${r.id}`) },
        ]}
        emptyState={<EmptyState icon={<BadgeCheck />} title="Review queue is clear" description="Every discovered device is identified and managed. New unknown devices observed by collectors will appear here." />}
      />
    </div>
  );
}
