import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useRecord } from '@/hooks/use-resource';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import { PageSkeleton } from '@/components/app/states';
import { SITE_FORM } from './sites-page';

const SECTIONS: FormSectionSpec[] = [
  { title: 'Identity', description: 'Where this level sits in the site → plant → production-area hierarchy.', fields: ['kind', 'parent_id', 'code', 'name', 'status'] },
  { title: 'Location', description: 'Address, timezone and coordinates used by maps and the maintenance calendar.', fields: ['location', 'country', 'timezone', 'latitude', 'longitude'] },
  { title: 'Ownership', fields: ['owner_id', 'description'] },
];

/** Create / edit a site, plant or production area. `?parent=<id>` adds a child level below that parent. */
export default function SiteFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const parentId = !id ? params.get('parent') ?? undefined : undefined;
  const parent = useRecord<any>('sites', parentId);

  if (id) {
    return (
      <RecordFormPage resource="sites" id={id} fields={SITE_FORM} sections={SECTIONS} backTo={`/assets/sites/${id}`}
        crumbs={[{ title: 'Edit' }]} transform={(v) => (v.kind === 'site' ? { ...v, parent_id: null } : v)}
        onSaved={() => navigate(`/assets/sites/${id}`)} />
    );
  }

  if (parentId) {
    if (parent.isLoading || !parent.data) return <PageSkeleton />;
    const p = parent.data.data;
    const childKind = p.kind === 'site' ? 'plant' : 'area';
    const label = childKind === 'plant' ? 'plant' : 'production area';
    return (
      <RecordFormPage key={parentId} resource="sites" fields={SITE_FORM.filter((f) => f.key !== 'kind' && f.key !== 'parent_id')} sections={SECTIONS}
        title={`Add ${label} to ${p.name}`} description={`The new ${label} inherits the location and timezone of ${p.name}; adjust them if needed.`}
        crumbs={[{ title: p.name, path: `/assets/sites/${p.id}` }, { title: `New ${label}` }]} submitLabel={`Create ${label}`}
        initial={{ timezone: p.timezone, status: 'operational', location: p.location, country: p.country }}
        transform={(v) => ({ ...v, kind: childKind, parent_id: p.id })} backTo={`/assets/sites/${p.id}`}
        onSaved={(row) => navigate(`/assets/sites/${row.id}`)} />
    );
  }

  return (
    <RecordFormPage resource="sites" fields={SITE_FORM} sections={SECTIONS} title="Add site, plant or production area"
      description="Sites, plants and production areas structure the inventory, scope access and drive the maintenance calendar."
      crumbs={[{ title: 'New' }]} submitLabel="Create"
      initial={{ kind: 'site', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, status: 'operational' }}
      transform={(v) => (v.kind === 'site' ? { ...v, parent_id: null } : v)} backTo="/assets/sites"
      onSaved={(row) => navigate(`/assets/sites/${row.id}`)} />
  );
}
