import { FileCog, Pencil, Plus } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { filterLink } from '@/lib/list-state';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { RecordFormPage } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { useCreateRedirect } from '@/modules/threats/common';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { BoolBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';
import { humanize } from '@/lib/format';

const FORM: FormField[] = [
  { key: 'name', required: true, wide: true },
  { key: 'backup_type', required: true },
  { key: 'frequency', required: true, placeholder: 'e.g. Daily, Weekly, After every logic change' },
  { key: 'retention_days', label: 'Retention (days)', required: true },
  { key: 'restore_test_frequency_days', label: 'Restore test every (days)', help: 'Backups whose last verified restore is older than this are reported as “restore test due”.' },
  { key: 'category_ids', label: 'Asset categories covered', resource: 'asset_categories', kind: 'multiref', help: 'Assets in these categories are counted as requiring backup.' },
  { key: 'storage_location', label: 'Storage location reference', help: 'Reference only (system, vault or share name). Never store credentials here.' },
  { key: 'owner_id', label: 'Policy owner' },
  { key: 'status' },
  { key: 'encryption_required', label: 'Encryption required' },
  { key: 'offline_copy', label: 'Offline / immutable copy required' },
  { key: 'scope', wide: true },
];
const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Policy', kind: 'title', width: 260, sub: (r) => `${humanize(r.backup_type)} · ${r.frequency}` },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
  { key: 'retention_days', label: 'Retention', width: 110, render: (r) => `${r.retention_days} days` },
  { key: 'restore_test_frequency_days', label: 'Restore test', width: 130, render: (r) => r.restore_test_frequency_days ? `every ${r.restore_test_frequency_days} days` : <span className="text-warning text-xs">Not defined</span> },
  { key: 'encryption_required', label: 'Encryption', width: 110, kind: 'bool' },
  { key: 'offline_copy', label: 'Offline copy', width: 110, kind: 'bool' },
  { key: 'record_count', label: 'Backups', width: 100, render: (r) => <Link onClick={(e) => e.stopPropagation()} className="text-primary hover:underline tabular" to={filterLink('/backups/status', { policy_id: [r.id] })}>{r.record_count}</Link> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'storage_location', label: 'Storage reference', hidden: true },
];

export default function BackupPoliciesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/backups/policies/new');
  return (
    <Page title="Backup Policies" description="Backup requirements by asset category: type, frequency, retention, storage, encryption and restore-test frequency."
      actions={can('backups:write') && <Button onClick={() => navigate('/backups/policies/new')}><Plus className="size-4" />New policy</Button>}>
      <ResourceTable resource="backup_policies" columns={COLUMNS} filters={[{ key: 'status' }, { key: 'backup_type' }, { key: 'owner_id', label: 'Owner' }]} exportTitle="Backup policies"
        drawer={(r, closeDrawer) => (
          <div className="p-5 flex flex-col gap-4">
            <div className="flex items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{r.ref}</span><StatusBadge value={r.status} /></div>
            <FieldList columns={1} items={[
              { label: 'Backup type', value: humanize(r.backup_type) }, { label: 'Frequency', value: r.frequency }, { label: 'Retention', value: `${r.retention_days} days` },
              { label: 'Restore test frequency', value: r.restore_test_frequency_days ? `Every ${r.restore_test_frequency_days} days` : 'Not defined — restore verification will never be due' },
              { label: 'Storage location reference', value: r.storage_location }, { label: 'Encryption required', value: <BoolBadge value={r.encryption_required} /> },
              { label: 'Offline copy', value: <BoolBadge value={r.offline_copy} /> }, { label: 'Categories covered', value: r.category_ids?.length ? `${r.category_ids.length} categor${r.category_ids.length === 1 ? 'y' : 'ies'}` : 'None' },
              { label: 'Owner', value: r.owner_name }, { label: 'Scope', value: r.scope },
            ]} />
            {can('backups:write') && <Button variant="outline" onClick={() => { closeDrawer(); navigate(`/backups/policies/${r.id}/edit`); }}><Pencil className="size-4" />Edit policy</Button>}
          </div>
        )}
        emptyState={<EmptyState icon={<FileCog />} title="No backup policies" description="Define backup requirements per asset category so coverage can be measured. Without a policy, only critical and high assets are counted as requiring backup."
          action={can('backups:write') && <Button onClick={() => navigate('/backups/policies/new')}><Plus className="size-4" />New policy</Button>} />} />
    </Page>
  );
}

/** Create / edit a backup policy — /backups/policies/new and /backups/policies/:id/edit. */
export function BackupPolicyFormPage() {
  const { id } = useParams();
  return (
    <RecordFormPage resource="backup_policies" id={id} fields={FORM} backTo="/backups/policies"
      initial={id ? undefined : { status: 'active', encryption_required: true, offline_copy: false, backup_type: 'configuration', retention_days: 365, restore_test_frequency_days: 180 }}
      title={id ? undefined : 'New backup policy'}
      crumbs={[{ title: id ? 'Edit policy' : 'New policy' }]}
      sections={[
        { title: 'Policy', fields: ['name', 'status', 'owner_id', 'scope'] },
        { title: 'Requirements', description: 'How often, how long and how backups are protected.', fields: ['backup_type', 'frequency', 'retention_days', 'restore_test_frequency_days', 'encryption_required', 'offline_copy'] },
        { title: 'Coverage and storage', fields: ['category_ids', 'storage_location'] },
      ]} />
  );
}
