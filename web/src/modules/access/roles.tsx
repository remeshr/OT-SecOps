import { Plus, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { PrivilegeBadge } from './accounts';
import { OtAccessNotice } from './shared';

interface RoleRow { id: string; ref: string; name: string; system: string; description?: string; privilege: string; permissions: string[]; member_count: number; owner_name?: string }

const COLUMNS: ColumnSpec<RoleRow>[] = [
  { key: 'name', label: 'Role', kind: 'title', width: 230, sub: (r) => r.description ?? '' },
  { key: 'system', label: 'System', width: 200 },
  { key: 'privilege', label: 'Privilege', width: 140, render: (r) => <PrivilegeBadge value={r.privilege} /> },
  { key: 'permissions', label: 'Permissions', width: 320, render: (r) => <Tags values={r.permissions} max={4} /> },
  { key: 'member_count', label: 'Members', kind: 'number', width: 95 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'ref', label: 'ID', kind: 'mono', hidden: true },
];

export default function RolesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <Page title="Roles & Permissions" description="Roles defined on OT systems (HMI, SCADA, engineering software, OT domain) and what they allow — the basis for least-privilege reviews."
      actions={can('access:write') && <Button onClick={() => navigate('/access/roles/new')}><Plus className="size-4" />Add role</Button>}>
      <OtAccessNotice />
      <ResourceTable<RoleRow> resource="ot_roles" columns={COLUMNS} filters={[{ key: 'system' }, { key: 'privilege' }, { key: 'owner_id', label: 'Owner' }]} defaultSort="name"
        selectable={false} onRowClick={(r) => can('access:write') && navigate(`/access/roles/${r.id}/edit`)} searchPlaceholder="Search role or system…" exportTitle="OT roles and permissions"
        emptyState={<EmptyState icon={<ShieldCheck />} title="No OT roles recorded" description="Document the roles each OT system defines and the permissions they grant." />} />
    </Page>
  );
}
