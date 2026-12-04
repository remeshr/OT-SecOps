import { History, Pencil, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtDate, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Notice } from '../vulnerabilities/kit';
import { updateTypeLabel } from './shared';

interface RbRow {
  id: string; ref: string; title: string; patch_id?: string; patch_ref?: string; patch_title?: string; update_type?: string; rollback_supported: string; prerequisites?: string; steps?: string;
  verification_criteria?: string; estimated_minutes?: number; engineer_id?: string; engineer_name?: string; last_validated?: string; status: string; created_at: string; updated_at: string;
}
const supportBadge = (v: string) => <StatusBadge value={v === 'yes' ? 'supported' : v === 'no' ? 'unsupported' : v} label={v === 'yes' ? 'Supported' : v === 'no' ? 'Not supported' : humanize(v)} />;

const COLUMNS: ColumnSpec<RbRow>[] = [
  { key: 'ref', label: 'Plan', kind: 'mono', width: 100 },
  { key: 'title', label: 'Rollback plan', kind: 'title', width: 280, sub: (r) => r.patch_title ? `${r.patch_ref} · ${r.patch_title}` : 'Not linked to an update' },
  { key: 'update_type', label: 'Update type', width: 150, render: (r) => updateTypeLabel(r.update_type) },
  { key: 'rollback_supported', label: 'Rollback supported', width: 150, render: (r) => supportBadge(r.rollback_supported) },
  { key: 'prerequisites', label: 'Prerequisites', width: 240, render: (r) => <span className="text-xs line-clamp-2">{r.prerequisites ?? '—'}</span> },
  { key: 'estimated_minutes', label: 'Est. minutes', kind: 'number', width: 110 },
  { key: 'engineer_name', label: 'Responsible engineer', kind: 'user', width: 170 },
  { key: 'last_validated', label: 'Last validated', kind: 'date', width: 120 },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
];
export default function RollbackPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <Page title="Rollback Plans" description="Whether rollback is supported, prerequisites, recovery steps, the responsible engineer and verification criteria. Every deployment must link a rollback plan."
      actions={can('patches:write') && <Button onClick={() => navigate('/patches/rollback/new')}><Plus className="size-4" />New rollback plan</Button>}>
      <Notice tone="warn" title="Firmware downgrades are not assumed">Many controllers and network devices cannot be downgraded, or require saved images and vendor tools. A firmware plan marked “supported” must document its prerequisites.</Notice>
      <ResourceTable<RbRow> resource="rollback_plans" columns={COLUMNS} defaultSort="title" exportTitle="Rollback plans"
        filters={[{ key: 'rollback_supported' }, { key: 'status' }, { key: 'update_type' }, { key: 'engineer_id', label: 'Engineer' }, { key: 'patch_id', label: 'Update', kind: 'ref', resource: 'patches' }]}
        drawerTitle={(r) => `${r.ref} · ${r.title}`}
        drawer={(r) => (
          <div className="p-4 sm:p-5 flex flex-col gap-4 min-w-0">
            <div className="flex flex-wrap gap-1.5">{supportBadge(r.rollback_supported)}<StatusBadge value={r.status} /></div>
            <FieldList columns={1} items={[
              { label: 'Update', value: r.patch_id ? <Link to={`/patches/${r.patch_id}`} className="hover:text-primary">{r.patch_ref} — {r.patch_title}</Link> : null },
              { label: 'Prerequisites', value: r.prerequisites ? <p className="whitespace-pre-wrap">{r.prerequisites}</p> : null },
              { label: 'Recovery steps', value: r.steps ? <p className="whitespace-pre-wrap">{r.steps}</p> : null },
              { label: 'Verification criteria', value: r.verification_criteria }, { label: 'Estimated duration', value: r.estimated_minutes != null ? `${r.estimated_minutes} min` : null },
              { label: 'Responsible engineer', value: r.engineer_name }, { label: 'Last validated', value: fmtDate(r.last_validated) },
            ]} />
            {can('patches:write') && <Button variant="outline" className="self-start" onClick={() => navigate(`/patches/rollback/${r.id}/edit`)}><Pencil className="size-4" />Edit</Button>}
          </div>
        )}
        emptyState={<EmptyState icon={<History />} title="No rollback plans" description="Document how to recover before planning any deployment." />} />
    </Page>
  );
}
