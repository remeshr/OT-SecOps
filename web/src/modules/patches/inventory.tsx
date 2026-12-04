import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, PackageCheck, PackageSearch, Plus, Rocket, ShieldAlert, UserRoundCog } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '@/lib/api';
import { useListState } from '@/lib/list-state';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { KPI_GRID, Notice, Segmented } from '../vulnerabilities/kit';
import { IntegrityBadge, PatchReadiness, UPDATE_TYPES, updateTypeLabel, type PatchRow } from './shared';

export const PATCH_COLUMNS: ColumnSpec<PatchRow>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'title', label: 'Update', kind: 'title', width: 300, sub: (r) => `${r.vendor} · ${r.patch_identifier}` },
  { key: 'update_type', label: 'Type', width: 150, render: (r) => updateTypeLabel(r.update_type) },
  { key: 'severity', label: 'Severity', kind: 'severity', width: 110 },
  { key: 'readiness', label: 'Deployment readiness', width: 190, render: (r) => <PatchReadiness compatibility={r.compatibility_status} test={r.test_status} /> },
  { key: 'affected_asset_count', label: 'Missing on', width: 110, align: 'right', sortable: true, render: (r) => <span className="tabular">{r.affected_asset_count} asset(s)</span> },
  { key: 'installed_count', label: 'Installed', width: 100, align: 'right', render: (r) => <span className="tabular">{r.installed_count}</span> },
  { key: 'target_version', label: 'Target version', kind: 'mono', width: 150 },
  { key: 'applicable_versions', label: 'Applicable versions', width: 170 },
  { key: 'integrity_status', label: 'Integrity', width: 150, render: (r) => <IntegrityBadge value={r.integrity_status} /> },
  { key: 'compatibility_status', label: 'Compatibility', kind: 'status', width: 170 },
  { key: 'test_status', label: 'Test', kind: 'status', width: 110 },
  { key: 'vendor_qualified', label: 'Vendor qualified', kind: 'status', width: 130 },
  { key: 'approval_status', label: 'Approval', kind: 'status', width: 120 },
  { key: 'lifecycle', label: 'Lifecycle', kind: 'status', width: 120 },
  { key: 'release_date', label: 'Released', kind: 'date', width: 110 },
  { key: 'reboot_required', label: 'Reboot', kind: 'bool', width: 90, hidden: true },
  { key: 'downtime_minutes', label: 'Downtime (min)', kind: 'number', width: 120, hidden: true },
  { key: 'deployment_method', label: 'Method', kind: 'status', width: 130, hidden: true },
  { key: 'advisory_code', label: 'Advisory', kind: 'mono', width: 160, hidden: true },
  { key: 'products', label: 'Products', width: 200, hidden: true, render: (r) => <Tags values={r.products} /> },
  { key: 'vuln_count', label: 'Related vulns', kind: 'number', width: 110, hidden: true },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 140, hidden: true },
];

export const PATCH_FILTERS: FilterSpec[] = [
  { key: 'severity' }, { key: 'vendor', kind: 'enum', facet: true }, { key: 'compatibility_status' }, { key: 'test_status' }, { key: 'integrity_status' },
  { key: 'approval_status' }, { key: 'lifecycle' }, { key: 'vendor_qualified' }, { key: 'deployment_method' }, { key: 'owner_id', label: 'Owner' }, { key: 'release_date', kind: 'daterange' },
];

function PatchList({ available }: { available: boolean }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const key = available ? 'patches:available' : 'patches';
  const { state, setFilter } = useListState(key);
  const type = Array.isArray(state.filters.update_type) && state.filters.update_type.length === 1 ? state.filters.update_type[0] : '';
  const summary = useQuery({ queryKey: ['r', 'patches', 'summary'], queryFn: () => get<any>('/patches/summary') });
  const typeCount = (t: string) => summary.data?.types?.find((x: any) => x.update_type === t)?.[available ? 'outstanding' : 'total'];
  return (
    <ResourceTable<PatchRow> resource="patches" stateKey={key} columns={PATCH_COLUMNS} filters={PATCH_FILTERS} defaultSort="-severity"
      baseFilters={available ? { affected_asset_count: { gt: 0 }, lifecycle: { nin: ['superseded', 'rejected', 'deployed'] } } : undefined}
      rowHref={(r) => `/patches/${r.id}`} searchPlaceholder="Search update, identifier, vendor, product…" exportTitle={available ? 'Available updates' : 'Patch inventory'}
      toolbar={<Segmented label="Update type" value={type} onChange={(v) => setFilter('update_type', v ? [v] : undefined)} options={[{ value: '', label: 'All types' }, ...UPDATE_TYPES.map((u) => ({ value: u.value, label: <span className="inline-flex items-center gap-1"><u.icon className="size-3.5" aria-hidden />{u.label}</span>, count: typeCount(u.value) }))]} />}
      bulkActions={[
        { label: 'Assign owner', icon: UserRoundCog, perm: 'patches:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } },
        { label: 'Mark under review', perm: 'patches:write', patch: { lifecycle: 'under_review' } },
      ]}
      rowActions={(r) => [
        { label: 'Open update', onSelect: () => navigate(`/patches/${r.id}`) },
        { label: 'Plan deployment', icon: Rocket, perm: 'patches:write', hidden: (x) => x.affected_asset_count === 0, onSelect: () => navigate(`/patches/deployments/new?patch=${r.id}`) },
        { label: 'Record compatibility test', perm: 'patches:write', onSelect: () => navigate(`/patches/testing/new?patch=${r.id}`) },
      ]}
      emptyState={<EmptyState icon={<PackageSearch />} title={available ? 'No outstanding updates' : 'No updates recorded'} description="Updates are added from vendor advisories, connected vendor sources or manually."
        action={can('patches:write') && <Button variant="outline" onClick={() => navigate('/patches/new')}><Plus className="size-4" />Add update</Button>} />} />
  );
}

export function PatchInventoryPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const s = useQuery({ queryKey: ['r', 'patches', 'summary'], queryFn: () => get<any>('/patches/summary') }).data;
  return (
    <Page title="Patch Inventory" description="OS patches, application updates, firmware and vendor packages with their applicability, integrity, compatibility evidence and deployment state."
      actions={<>{can('patches:write') && <Button variant="outline" onClick={() => navigate('/patches/new')}><Plus className="size-4" />Add update</Button>}{can('patches:write') && <Button asChild><Link to="/patches/deployments/new"><Rocket className="size-4" />Plan deployment</Link></Button>}</>}>
      <div className={KPI_GRID}>
        <KpiCard index={0} label="Outstanding updates" value={s?.outstanding} icon={<PackageSearch />} definition="Updates applicable to at least one asset where they are missing, failed or pending." href="/patches/available" />
        <KpiCard index={1} label="Not validated" value={s?.not_validated} tone={s?.not_validated ? 'warn' : 'neutral'} icon={<ShieldAlert />} definition="Outstanding updates without compatibility evidence and a passed, signed-off test. They must not be treated as safe to deploy." href="/patches/testing" />
        <KpiCard index={2} label="Missing installs" value={s?.missing_installs} icon={<PackageCheck />} definition="Sum of asset × update pairs not yet installed." />
        <KpiCard index={3} label="Critical outstanding" value={s?.critical_outstanding} tone={s?.critical_outstanding ? 'bad' : 'neutral'} icon={<AlertTriangle />} definition="Critical-severity updates still missing on at least one asset." />
        <KpiCard index={4} label="Awaiting approval" value={s?.deployments?.awaiting_approval} icon={<CalendarClock />} definition="Deployment change plans awaiting approval." href="/patches/approvals" />
        <KpiCard index={5} label="Deployments in progress" value={s?.deployments?.in_progress} icon={<Rocket />} definition="Queued, running or paused deployments." href="/patches/deployments" />
      </div>
      <PatchList available={false} />
    </Page>
  );
}

export function AvailableUpdatesPage() {
  return (
    <Page title="Available Updates" description="Updates that apply to assets in your scope and are not yet installed. Availability never implies safety: deploy only after compatibility testing and an approved change plan.">
      <Notice tone="warn" title="Not validated ≠ safe">An update is labelled “Validated” only when compatibility evidence exists and a test has passed and been signed off. Everything else shows “Not validated”.</Notice>
      <PatchList available />
    </Page>
  );
}
