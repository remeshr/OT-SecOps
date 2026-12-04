import { Building2, Plus } from 'lucide-react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { useResourceList } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SiteTree, type SiteNode } from './site-tree';

export const TIMEZONES = (() => {
  try { return (Intl as any).supportedValuesOf('timeZone') as string[]; } catch { return ['UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'Asia/Singapore', 'Africa/Lusaka', 'Australia/Sydney']; }
})();

export const SITE_FORM: FormField[] = [
  { key: 'kind', label: 'Level', required: true, options: [{ value: 'site', label: 'Site' }, { value: 'plant', label: 'Plant' }, { value: 'area', label: 'Production area' }] },
  { key: 'parent_id', label: 'Parent', hidden: (v) => v.kind === 'site' || !v.kind, help: 'A plant belongs to a site; a production area belongs to a plant.' },
  { key: 'code', required: true, placeholder: 'e.g. NFD or NFD-P1', help: 'Short unique code, also accepted in asset imports.' },
  { key: 'name', required: true },
  { key: 'location', wide: true, placeholder: 'Street, city' },
  { key: 'country' },
  { key: 'timezone', required: true, kind: 'select', options: TIMEZONES.map((t) => ({ value: t, label: t.replace(/_/g, ' ') })) },
  { key: 'latitude', kind: 'number' },
  { key: 'longitude', kind: 'number' },
  { key: 'owner_id', label: 'Site owner' },
  { key: 'status' },
  { key: 'description', wide: true },
];

const COLUMNS: ColumnSpec<SiteNode & Record<string, any>>[] = [
  { key: 'code', label: 'Code', kind: 'mono', width: 110 },
  { key: 'name', label: 'Name', kind: 'title', width: 240, sub: (r) => r.parent_name ? `in ${r.parent_name}` : r.location ?? '' },
  { key: 'kind', label: 'Level', kind: 'status', width: 110, render: (r) => <span className="capitalize">{r.kind === 'area' ? 'Production area' : r.kind}</span> },
  { key: 'location', label: 'Location', width: 200 },
  { key: 'timezone', label: 'Timezone', width: 170 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
  { key: 'asset_count', label: 'Assets', kind: 'number', width: 90, align: 'right' },
  { key: 'status', label: 'Status', kind: 'status', width: 140 },
  { key: 'country', label: 'Country', hidden: true },
];

export default function SitesPage() {
  const { can, org } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const all = useResourceList<SiteNode>('sites', { pageSize: 500, sort: 'code' });
  if (params.get('create') === '1') {
    const p = new URLSearchParams(params); p.delete('create');
    const qs = p.toString();
    return <Navigate to={`/assets/sites/new${qs ? `?${qs}` : ''}`} replace />;
  }
  return (
    <Page title="Sites & Plants" description="Organisation hierarchy of sites, plants and production areas with their location, timezone, owners and maintenance calendar."
      actions={can('admin:write') && <Button onClick={() => navigate('/assets/sites/new')}><Plus className="size-4" />Add site, plant or area</Button>}>
      <div className="grid gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Panel title="Hierarchy" description="Select a level to open it.">
          {all.isLoading ? <div className="flex flex-col gap-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-6 ots-skeleton" />)}</div>
            : all.isError ? <ErrorState error={all.error} onRetry={() => all.refetch()} className="py-6" />
            : !all.data?.data.length ? <EmptyState icon={<Building2 />} title="No sites yet" description="Add your first site to start organising assets." className="py-6" />
            : <SiteTree sites={all.data.data} orgName={org?.name ?? 'Organisation'} onSelect={(id) => navigate(`/assets/sites/${id}`)} />}
          {all.data && all.data.total > 500 && <p className="text-xs text-warning mt-2">Showing the first 500 levels.</p>}
        </Panel>
        <ResourceTable<SiteNode & Record<string, any>>
          resource="sites" columns={COLUMNS} defaultSort="code" searchPlaceholder="Search code, name, location…" selectable={false}
          filters={[{ key: 'kind', label: 'Level' }, { key: 'status' }, { key: 'country', kind: 'enum', facet: true }, { key: 'timezone', kind: 'enum', facet: true }, { key: 'owner_id', label: 'Owner' }]}
          rowHref={(r) => `/assets/sites/${r.id}`} exportTitle="Sites and plants"
          emptyState={<EmptyState icon={<Building2 />} title="No sites yet" description="Sites, plants and production areas structure the inventory and scope access."
            action={can('admin:write') && <Button onClick={() => navigate('/assets/sites/new')}><Plus className="size-4" />Add site</Button>} />}
        />
      </div>
    </Page>
  );
}
