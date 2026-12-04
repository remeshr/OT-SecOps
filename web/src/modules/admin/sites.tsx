import { useEffect } from 'react';
import { MapPin, Pencil, Plus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { TimezoneSelect } from './organisation';

interface SiteRow { id: string; code: string; name: string; kind: string; parent_name?: string; location?: string; country?: string; timezone: string; owner_name?: string; status: string; asset_count?: number }

const KIND_TONE: Record<string, 'brand' | 'info' | 'neutral'> = { site: 'brand', plant: 'info', area: 'neutral' };

const COLUMNS: ColumnSpec<SiteRow>[] = [
  { key: 'code', label: 'Code', kind: 'mono', width: 110 },
  { key: 'name', label: 'Name', kind: 'title', width: 240, sub: (r) => r.location ?? r.country ?? '' },
  { key: 'kind', label: 'Level', width: 110, render: (r) => <Pill tone={KIND_TONE[r.kind] ?? 'neutral'} icon={false}>{humanize(r.kind)}</Pill> },
  { key: 'parent_name', label: 'Parent', width: 180 },
  { key: 'timezone', label: 'Timezone', width: 170 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
  { key: 'status', label: 'Status', width: 140, render: (r) => <StatusBadge value={r.status} /> },
  { key: 'asset_count', label: 'Assets', kind: 'number', width: 90, align: 'right' },
  { key: 'country', label: 'Country', hidden: true },
];

export const SITE_FORM: FormField[] = [
  { key: 'code', required: true, placeholder: 'e.g. ASH-01', help: 'Short unique code used in references and reports.' },
  { key: 'name', required: true },
  { key: 'kind', label: 'Level', required: true, options: [{ value: 'site', label: 'Site' }, { value: 'plant', label: 'Plant' }, { value: 'area', label: 'Production area' }] },
  { key: 'parent_id', label: 'Parent', help: 'Plants belong to a site; production areas belong to a plant.', hidden: (v) => v.kind === 'site' || !v.kind },
  { key: 'timezone', required: true, kind: 'custom', render: (v, set) => <TimezoneSelect value={v} onChange={set} /> },
  { key: 'status' },
  { key: 'location' },
  { key: 'country' },
  { key: 'owner_id', label: 'Site owner' },
  { key: 'description', wide: true },
];

export default function AdminSitesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const canWrite = can('admin:write');
  // Legacy deep link (?create=1 from the header "Create" menu / onboarding) opens the new-location page.
  useEffect(() => { if (params.get('create') === '1') navigate('/admin/sites/new', { replace: true }); }, [params, navigate]);
  const addBtn = (label: string) => canWrite && <Button asChild><Link to="/admin/sites/new"><Plus className="size-4" />{label}</Link></Button>;
  return (
    <Page title="Sites & Locations" description="The organisation → site → plant → production-area hierarchy. Site scope on user accounts includes everything below the selected site."
      actions={<>
        <Button variant="outline" asChild><Link to="/assets/sites"><MapPin className="size-4" />Open in Asset Management</Link></Button>
        {addBtn('Add location')}
      </>}>
      <ResourceTable<SiteRow>
        resource="sites" stateKey="admin-sites" columns={COLUMNS} defaultSort="code"
        filters={[{ key: 'kind', label: 'Level' }, { key: 'status' }, { key: 'country', kind: 'enum', facet: true }, { key: 'timezone', kind: 'enum', facet: true }]}
        rowHref={canWrite ? (r) => `/admin/sites/${r.id}/edit` : undefined}
        rowActions={() => [{ label: 'Edit', icon: Pencil, perm: 'admin:write', onSelect: (r) => navigate(`/admin/sites/${r.id}/edit`) }]}
        emptyState={<EmptyState icon={<MapPin />} title="No sites yet" description="Add your first site, then its plants and production areas. Assets, collectors and user access are scoped to these locations."
          action={addBtn('Add site')} />}
      />
    </Page>
  );
}
