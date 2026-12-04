import { Cpu, Plus, Upload, UserRoundCog, ShieldAlert, Tag } from 'lucide-react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';

export interface AssetRow {
  id: string; ref: string; name: string; hostname?: string; primary_ip?: string; ip_addresses: string[]; category_name?: string; vendor?: string; model?: string;
  firmware?: string; site_name?: string; zone_name?: string; criticality: string; safety_relevant: boolean; management_status: string; lifecycle_status: string;
  vuln_count: number; critical_vuln_count: number; last_seen?: string; owner_name?: string; monitoring_coverage: string; patch_status: string; backup_status: string;
  id_confidence?: number; discovery_source?: string; protocols: string[]; tags: string[];
}

export const ASSET_COLUMNS: ColumnSpec<AssetRow>[] = [
  { key: 'ref', label: 'Asset ID', kind: 'mono', width: 110 },
  { key: 'name', label: 'Asset', kind: 'title', width: 250, sub: (r) => [r.vendor, r.model].filter(Boolean).join(' · ') || r.hostname || '—' },
  { key: 'category_name', label: 'Category', width: 150, sortable: true },
  { key: 'site_name', label: 'Site', width: 170, sortable: true },
  { key: 'zone_name', label: 'Zone', width: 160, sortable: true },
  { key: 'primary_ip', label: 'IP address', kind: 'mono', width: 130 },
  { key: 'criticality', label: 'Criticality', width: 130, render: (r) => <span className="inline-flex items-center gap-1"><SeverityBadge value={r.criticality} />{r.safety_relevant && <SafetyBadge value />}</span> },
  { key: 'vuln_count', label: 'Open vulns', width: 110, render: (r) => r.vuln_count ? <span className="tabular">{r.vuln_count}{r.critical_vuln_count ? <span className="text-danger font-medium"> · {r.critical_vuln_count} crit</span> : null}</span> : <span className="text-muted-foreground">0</span> },
  { key: 'management_status', label: 'Management', kind: 'status', width: 130 },
  { key: 'last_seen', label: 'Last seen', kind: 'relative', width: 120 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
  { key: 'hostname', label: 'Hostname', kind: 'mono', hidden: true },
  { key: 'vendor', label: 'Vendor', hidden: true },
  { key: 'model', label: 'Model', hidden: true },
  { key: 'firmware', label: 'Firmware', kind: 'mono', hidden: true },
  { key: 'os', label: 'Operating system', hidden: true },
  { key: 'serial_number', label: 'Serial number', kind: 'mono', hidden: true },
  { key: 'operational_role', label: 'Operational role', hidden: true },
  { key: 'plant_name', label: 'Plant', hidden: true },
  { key: 'area_name', label: 'Production area', hidden: true },
  { key: 'protocols', label: 'Protocols', kind: 'tags', hidden: true },
  { key: 'lifecycle_status', label: 'Lifecycle', kind: 'status', hidden: true },
  { key: 'support_status', label: 'Support', kind: 'status', hidden: true },
  { key: 'patch_status', label: 'Patch status', kind: 'status', hidden: true },
  { key: 'backup_status', label: 'Config backup', kind: 'status', hidden: true },
  { key: 'monitoring_coverage', label: 'Monitoring', kind: 'status', hidden: true },
  { key: 'discovery_source', label: 'Discovery source', hidden: true },
  { key: 'id_confidence', label: 'ID confidence', kind: 'percent', hidden: true },
  { key: 'first_seen', label: 'First seen', kind: 'datetime', hidden: true },
  { key: 'tags', label: 'Tags', kind: 'tags', hidden: true },
];

export const ASSET_FILTERS: FilterSpec[] = [
  { key: 'site_id', label: 'Site' },
  { key: 'category_id', label: 'Category' },
  { key: 'criticality' },
  { key: 'management_status' },
  { key: 'zone_id', label: 'Zone' },
  { key: 'vendor', kind: 'enum', facet: true },
  { key: 'model', kind: 'enum', facet: true },
  { key: 'owner_id', label: 'Owner' },
  { key: 'lifecycle_status' },
  { key: 'support_status' },
  { key: 'patch_status' },
  { key: 'backup_status' },
  { key: 'monitoring_coverage' },
  { key: 'safety_relevant' },
  { key: 'protocols', kind: 'tags' },
  { key: 'discovery_source', kind: 'enum', facet: true },
  { key: 'tags', kind: 'tags' },
  { key: 'last_seen', label: 'Last seen', kind: 'daterange' },
];

export const ASSET_FORM: FormField[] = [
  { key: 'name', required: true },
  { key: 'hostname' },
  { key: 'category_id', label: 'Category', required: true },
  { key: 'criticality', required: true },
  { key: 'site_id', label: 'Site', required: true, refFilters: { kind: ['site'] } },
  { key: 'plant_id', label: 'Plant', refFilters: { kind: ['plant'] } },
  { key: 'area_id', label: 'Production area', refFilters: { kind: ['area'] } },
  { key: 'zone_id', label: 'Zone' },
  { key: 'vendor' },
  { key: 'model' },
  { key: 'firmware' },
  { key: 'os', label: 'Operating system' },
  { key: 'serial_number', help: 'Used with vendor and model as the stable identity fingerprint. IP address is never used as identity.' },
  { key: 'ip_addresses', kind: 'tags', placeholder: '10.10.1.20, 10.10.2.20' },
  { key: 'mac_addresses', kind: 'tags' },
  { key: 'protocols', kind: 'tags', placeholder: 'Modbus/TCP, S7comm' },
  { key: 'owner_id', label: 'Primary owner' },
  { key: 'backup_owner_id', label: 'Backup owner' },
  { key: 'operational_role', wide: true },
  { key: 'safety_relevant', label: 'Safety relevant (SIS or safety function)' },
  { key: 'management_status' },
  { key: 'tags', kind: 'tags', wide: true },
  { key: 'description', wide: true },
];

function AssetCard({ a }: { a: AssetRow }) {
  return (
    <div className="h-full rounded-xl border border-border bg-card p-4 hover:border-primary/40 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[0.6875rem] text-muted-foreground">{a.ref}</div>
          <div className="font-medium text-mono truncate">{a.name}</div>
          <div className="text-xs text-muted-foreground truncate">{[a.vendor, a.model].filter(Boolean).join(' · ') || '—'}</div>
        </div>
        <SeverityBadge value={a.criticality} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div><span className="text-muted-foreground block">Category</span>{a.category_name ?? '—'}</div>
        <div><span className="text-muted-foreground block">Site</span>{a.site_name ?? '—'}</div>
        <div><span className="text-muted-foreground block">IP</span><span className="font-mono">{a.primary_ip ?? '—'}</span></div>
        <div><span className="text-muted-foreground block">Last seen</span>{fmtRelative(a.last_seen)}</div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <StatusBadge value={a.management_status} />
        {a.vuln_count > 0 && <StatusBadge value="open" label={`${a.vuln_count} vulns`} tone={a.critical_vuln_count ? 'bad' : 'warn'} />}
        {a.safety_relevant && <SafetyBadge value />}
      </div>
    </div>
  );
}

export default function AssetsListPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Header "Create › Asset" links to /assets?create=1 — creation now happens on its own page.
  if (params.get('create') === '1') {
    const p = new URLSearchParams(params); p.delete('create');
    const qs = p.toString();
    return <Navigate to={`/assets/new${qs ? `?${qs}` : ''}`} replace />;
  }
  return (
    <Page
      title="All Assets"
      description="Inventory of operational technology assets across every authorised site, reconciled from passive discovery, imports and connectors."
      actions={
        <>
          {can('assets:write') && <Button variant="outline" asChild><Link to="/assets/discovery?import=1"><Upload className="size-4" />Import</Link></Button>}
          {can('assets:write') && <Button onClick={() => navigate('/assets/new')}><Plus className="size-4" />Add asset</Button>}
        </>
      }
    >
      <ResourceTable<AssetRow>
        resource="assets"
        columns={ASSET_COLUMNS}
        filters={ASSET_FILTERS}
        defaultSort="-criticality"
        searchPlaceholder="Search name, ID, IP, hostname, serial…"
        rowHref={(r) => `/assets/${r.id}`}
        renderCard={(r) => <AssetCard a={r} />}
        exportTitle="OT asset inventory"
        bulkActions={[
          { label: 'Assign owner', icon: UserRoundCog, perm: 'assets:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } },
          { label: 'Set criticality', icon: ShieldAlert, perm: 'assets:write', prompt: { field: 'criticality', label: 'Criticality', kind: 'enum', options: ['critical', 'high', 'medium', 'low'].map((v) => ({ value: v, label: humanize(v) })) } },
          { label: 'Mark managed', icon: Tag, perm: 'assets:write', patch: { management_status: 'managed' } },
        ]}
        rowActions={(r) => [
          { label: 'Open asset', icon: Cpu, onSelect: () => navigate(`/assets/${r.id}`) },
          { label: 'View vulnerabilities', onSelect: () => navigate(`/vulnerabilities/affected-assets?f=${encodeURIComponent(JSON.stringify({ asset_id: [r.id] }))}`), perm: 'vulns:read' },
          { label: 'View on network map', onSelect: () => navigate(`/network/map?focus=${r.id}`), perm: 'network:read' },
        ]}
        emptyState={
          <EmptyState icon={<Cpu />} title="No assets discovered yet"
            description="Start building the inventory from passive collectors, a spreadsheet import or by adding assets manually."
            guidance={['Register a plant collector in Integrations › OT Sensors & Collectors (outbound connection only).', 'Import an existing asset register from Excel or CSV — a validation preview is shown before anything is saved.', 'Review unknown devices in Asset Discovery and assign owners.']}
            action={can('assets:write') && <Button asChild><Link to="/assets/discovery?import=1"><Upload className="size-4" />Import assets</Link></Button>} />
        }
      />
    </Page>
  );
}
