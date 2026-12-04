import { GitPullRequestArrow, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { useCreateRedirect } from '@/modules/threats/common';

export { CHANGE_FORM } from './change-form';

const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'Change', kind: 'mono', width: 100 },
  { key: 'title', label: 'Title', kind: 'title', width: 300, sub: (r) => `${r.category} · ${r.change_type} · ${r.asset_count} asset${r.asset_count === 1 ? '' : 's'}` },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'approval_status', label: 'Approval', width: 130, render: (r) => r.approval_status ? <StatusBadge value={r.approval_status} /> : <span className="text-xs text-muted-foreground">Not submitted</span> },
  { key: 'risk_level', label: 'Risk', kind: 'severity', width: 110 },
  { key: 'window_title', label: 'Window', width: 180, sub: undefined },
  { key: 'window_start', label: 'Window start', kind: 'datetime', width: 150 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'requested_by_name', label: 'Requested by', kind: 'user', width: 150 },
  { key: 'safety_review', label: 'Safety review', kind: 'status', hidden: true },
  { key: 'created_at', label: 'Created', kind: 'datetime', hidden: true },
];

export default function ChangesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  // Header 'Create' menu and asset pages link here with ?create=1 (+ prefill such as assets/title/change_type).
  useCreateRedirect('/tasks/changes/new', ['assets', 'title', 'category', 'change_type', 'risk_level', 'safety_review', 'site_id', 'window_id', 'scope', 'reason', 'impact']);
  return (
    <Page title="Change Requests" description="Planned changes to OT systems with scope, impact, implementation, validation and recovery plans. Approval is bound to the exact plan — any material edit invalidates it."
      actions={can('tasks:write') && <Button onClick={() => navigate('/tasks/changes/new')}><Plus className="size-4" />New change request</Button>}>
      <ResourceTable resource="change_requests" columns={COLUMNS} defaultSort="-created_at" rowHref={(r) => `/tasks/changes/${r.id}`} exportTitle="Change requests"
        filters={[{ key: 'status' }, { key: 'approval_status' }, { key: 'category' }, { key: 'change_type' }, { key: 'risk_level' }, { key: 'site_id', label: 'Site' }, { key: 'safety_review' }]}
        searchPlaceholder="Search change ID or title…"
        emptyState={<EmptyState icon={<GitPullRequestArrow />} title="No change requests" description="Raise a change request before modifying PLC logic, firmware, network rules or access to OT systems."
          action={can('tasks:write') && <Button onClick={() => navigate('/tasks/changes/new')}><Plus className="size-4" />New change request</Button>} />} />
    </Page>
  );
}
