import { Pencil, Plus, ScrollText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useResourceList } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { BoolBadge, StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Notice } from './kit';

interface PolicyRow {
  id: string; ref: string; name: string; description?: string; allowed_methods: string[]; permitted_targets?: string; excluded_categories: string[];
  exclude_safety_systems: boolean; schedule?: string; approval_rule: string; requires_maintenance_window: boolean; status: string; created_at: string; updated_at: string;
}

export default function PoliciesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const cats = useResourceList<{ id: string; key: string; name: string }>('asset_categories', { pageSize: 100, sort: 'name' });
  const catOptions = (cats.data?.data ?? []).map((c) => ({ value: c.key, label: c.name }));
  const columns: ColumnSpec<PolicyRow>[] = [
    { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
    { key: 'name', label: 'Policy', kind: 'title', width: 300, sub: (r) => r.description ?? '' },
    { key: 'allowed_methods', label: 'Allowed types', width: 220, render: (r) => <Tags values={r.allowed_methods.map(humanize)} max={4} /> },
    { key: 'permitted_targets', label: 'Permitted targets', width: 220 },
    { key: 'excluded_categories', label: 'Excluded categories', width: 200, render: (r) => <Tags values={r.excluded_categories.map((k) => catOptions.find((c) => c.value === k)?.label ?? humanize(k))} max={3} /> },
    { key: 'exclude_safety_systems', label: 'Safety excluded', kind: 'bool', width: 120 },
    { key: 'requires_maintenance_window', label: 'Window required', kind: 'bool', width: 120 },
    { key: 'approval_rule', label: 'Approval rule', kind: 'status', width: 130 },
    { key: 'schedule', label: 'Schedule', width: 180 },
    { key: 'status', label: 'Status', kind: 'status', width: 110 },
  ];
  return (
    <Page title="Assessment Policies" description="Rules that govern how assessments may run: allowed types, permitted targets, schedules, approval rules and sensitive asset exclusions."
      actions={can('vulns:approve') ? <Button onClick={() => navigate('/vulnerabilities/policies/new')}><Plus className="size-4" />New policy</Button> : undefined}>
      {!can('vulns:approve') && <Notice tone="info">Policies are maintained by holders of vulns:approve. You can view them.</Notice>}
      <ResourceTable<PolicyRow> resource="assessment_policies" columns={columns} defaultSort="name" exportTitle="Assessment policies"
        filters={[{ key: 'status' }, { key: 'allowed_methods', kind: 'tags' }]}
        drawer={(r) => (
          <div className="p-5 flex flex-col gap-4">
            <FieldList columns={1} items={[
              { label: 'Description', value: r.description }, { label: 'Allowed assessment types', value: r.allowed_methods.map(humanize).join(', ') },
              { label: 'Permitted targets', value: r.permitted_targets },
              { label: 'Excluded categories', value: r.excluded_categories.length ? r.excluded_categories.map((k) => catOptions.find((c) => c.value === k)?.label ?? humanize(k)).join(', ') : 'None' },
              { label: 'Safety-relevant assets', value: <BoolBadge value={r.exclude_safety_systems} yes="Always excluded" no="Not excluded" invert={false} /> },
              { label: 'Maintenance window', value: r.requires_maintenance_window ? 'Required' : 'Not required' },
              { label: 'Approval rule', value: humanize(r.approval_rule) }, { label: 'Schedule', value: r.schedule }, { label: 'Status', value: <StatusBadge value={r.status} /> },
            ]} />
            {can('vulns:approve') && <Button variant="outline" onClick={() => navigate(`/vulnerabilities/policies/${r.id}/edit`)}><Pencil className="size-4" />Edit policy</Button>}
          </div>
        )}
        emptyState={<EmptyState icon={<ScrollText />} title="No assessment policies" description="Define at least one policy before planning assessments. The default should be passive, connector and import only." />} />
    </Page>
  );
}
