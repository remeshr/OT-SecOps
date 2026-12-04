/**
 * Full-page create/edit forms for assets, asset lifecycle data and asset categories
 * (these replaced the former pop-up record dialogs).
 */
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { useRecord } from '@/hooks/use-resource';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { Panel } from '@/components/app/record-detail';
import { ASSET_FORM } from './assets-list';
import { CATEGORY_ICON_OPTIONS, CRITICALITY_OPTIONS } from './shared';

export const ASSET_SECTIONS: FormSectionSpec[] = [
  { title: 'Identity', description: 'How the asset is named and classified.', fields: ['name', 'hostname', 'category_id', 'criticality', 'safety_relevant', 'management_status'] },
  { title: 'Location & ownership', description: 'Where the asset is installed and who is accountable for it.', fields: ['site_id', 'plant_id', 'area_id', 'zone_id', 'owner_id', 'backup_owner_id'] },
  { title: 'Technical', description: 'Hardware, software and network identity.', fields: ['vendor', 'model', 'firmware', 'os', 'serial_number', 'ip_addresses', 'mac_addresses', 'protocols'] },
  { title: 'Role & notes', fields: ['operational_role', 'tags', 'description'] },
];

const ASSET_CREATE_KEYS = new Set(ASSET_FORM.map((f) => f.key));

function NoteAside({ title, children }: { title: string; children: ReactNode }) {
  return <Panel title={title}><div className="text-xs text-muted-foreground flex flex-col gap-2">{children}</div></Panel>;
}

export function AssetCreatePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Allow prefill from query parameters (e.g. /assets/new?primary_ip=… or ?site_id=…), forwarded from /assets?create=1.
  const prefill = Object.fromEntries([...params.entries()].filter(([k]) => ASSET_CREATE_KEYS.has(k)).map(([k, v]) => {
    const f = ASSET_FORM.find((x) => x.key === k);
    return [k, f?.kind === 'tags' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v];
  }));
  return (
    <RecordFormPage resource="assets" fields={ASSET_FORM} sections={ASSET_SECTIONS}
      title="Add asset" description="Manually documented assets are labelled as such until a collector observes them."
      crumbs={[{ title: 'Add asset' }]} backTo="/assets" submitLabel="Create asset"
      initial={{ criticality: 'medium', management_status: 'managed', discovery_source: 'Manual entry', ...prefill }}
      transform={(v) => ({ ...v, discovery_source: 'Manual entry' })}
      onSaved={(row) => navigate(`/assets/${row.id}`, { replace: true })}
      aside={<NoteAside title="Identity guidance">
        <p>Vendor, model and serial number form the stable identity fingerprint. IP addresses are recorded but never used as identity.</p>
        <p>Safety-relevant assets (SIS or safety functions) require a process-safety review before any maintenance or change.</p>
      </NoteAside>} />
  );
}

export function AssetEditPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<Record<string, any>>('assets', id);
  const a = rec.data?.data;
  return (
    <RecordFormPage resource="assets" id={id} fields={ASSET_FORM} sections={ASSET_SECTIONS}
      title={a ? `Edit ${a.ref}` : 'Edit asset'} description="Changes to firmware, zone, criticality or safety relevance invalidate pending approvals that reference this asset."
      crumbs={[{ title: a?.ref ?? 'Asset', path: `/assets/${id}` }, { title: 'Edit' }]} backTo={`/assets/${id}`}
      onSaved={() => navigate(`/assets/${id}`, { replace: true })} />
  );
}

export const LIFECYCLE_FORM: FormField[] = [
  { key: 'lifecycle_status' }, { key: 'support_status' },
  { key: 'procurement_date' }, { key: 'commission_date' }, { key: 'support_expiry' }, { key: 'eol_date', label: 'End of life' },
  { key: 'replacement_plan', wide: true, help: 'Planned replacement, budget reference or compensating measures until replacement.' },
];

export function AssetLifecycleEditPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const rec = useRecord<Record<string, any>>('assets', id);
  const a = rec.data?.data;
  const back = params.get('from') === 'detail' ? `/assets/${id}` : '/assets/lifecycle';
  return (
    <RecordFormPage resource="assets" id={id} fields={LIFECYCLE_FORM}
      sections={[
        { title: 'Status', description: 'Current lifecycle stage and vendor support.', fields: ['lifecycle_status', 'support_status'] },
        { title: 'Key dates', fields: ['procurement_date', 'commission_date', 'support_expiry', 'eol_date'] },
        { title: 'Replacement planning', fields: ['replacement_plan'] },
      ]}
      title={a ? `Lifecycle — ${a.ref} ${a.name}` : 'Edit lifecycle'} crumbs={[{ title: a?.ref ?? 'Asset', path: `/assets/${id}` }, { title: 'Lifecycle' }]}
      backTo={back} submitLabel="Save lifecycle"
      onSaved={() => { qc.invalidateQueries({ queryKey: ['assets-lifecycle'] }); navigate(back, { replace: true }); }} />
  );
}

export const CATEGORY_FORM: FormField[] = [
  { key: 'name', required: true },
  { key: 'key', required: true, placeholder: 'e.g. plc', help: 'Lowercase letters, digits and underscores. Used in imports and rules.' },
  { key: 'default_criticality', kind: 'select', options: CRITICALITY_OPTIONS },
  { key: 'icon', kind: 'select', options: CATEGORY_ICON_OPTIONS.map((i) => ({ value: i, label: humanize(i.replace(/-/g, ' ')) })) },
  { key: 'description', wide: true },
];

export function CategoryFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<Record<string, any>>('asset_categories', id);
  const c = rec.data?.data;
  return (
    <RecordFormPage resource="asset_categories" id={id} fields={CATEGORY_FORM}
      sections={[{ title: 'Category', description: id ? 'Changing the key affects imports and dynamic group rules that reference it.' : 'Custom fields can be defined after the category is created.', fields: ['name', 'key', 'default_criticality', 'icon', 'description'] }]}
      title={id ? `Edit ${c?.name ?? 'category'}` : 'New asset category'}
      crumbs={id ? [{ title: c?.name ?? 'Category', path: `/assets/categories/${id}` }, { title: 'Edit' }] : [{ title: 'New category' }]}
      backTo={id ? `/assets/categories/${id}` : '/assets/categories'} submitLabel={id ? 'Save changes' : 'Create category'}
      initial={id ? undefined : { default_criticality: 'medium', custom_fields: [] }}
      onSaved={(row) => navigate(`/assets/categories/${id ?? row.id}`, { replace: true })} />
  );
}
