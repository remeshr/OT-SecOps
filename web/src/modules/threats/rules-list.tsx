import { FlaskConical, Plus, Radar } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { QuickFilters, useCreateRedirect } from './common';

export interface RuleRow {
  id: string; ref: string; name: string; description?: string; category: string; severity: string; data_sources: string[]; logic: string; version: number;
  status: string; false_positive_rate?: number | null; last_tuned_at?: string; last_deployed_at?: string; history: any[]; deployments: any[]; last_test?: any;
  alert_count: number; alert_count_30d: number; approval_id?: string; approval_status?: string; owner_id?: string; owner_name?: string; updated_at: string;
}

export const RULE_CATEGORIES = ['suspicious_activity', 'protocol_anomaly', 'policy_violation', 'threat_intel', 'asset_change'];

export const RULE_FORM: FormField[] = [
  { key: 'name', required: true, wide: true },
  { key: 'category', required: true },
  { key: 'severity', required: true },
  { key: 'data_sources', kind: 'tags', required: true, wide: true, placeholder: 'Passive collector (SPAN), Historian events, Firewall logs', help: 'Coverage gaps are flagged when a required data source has not delivered data recently.' },
  { key: 'logic', kind: 'textarea', required: true, wide: true, placeholder: 'e.g. modbus.function IN (5,6,15,16) AND src NOT IN engineering_workstations', help: 'Stored and versioned. Activation requires a historical replay test and an approval.' },
  { key: 'description', wide: true },
  { key: 'owner_id', label: 'Rule owner', permission: 'threats:write' },
];

const COLUMNS: ColumnSpec<RuleRow>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Rule', kind: 'title', width: 300, sub: (r) => humanize(r.category) },
  { key: 'severity', label: 'Severity', width: 110 },
  { key: 'status', label: 'Status', width: 150, render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge value={r.status} />{r.status === 'pending_approval' && r.approval_status === 'pending' && <span className="text-[0.6875rem] text-muted-foreground">awaiting approver</span>}</span> },
  { key: 'version', label: 'Version', width: 85, render: (r) => <span className="tabular">v{r.version}</span> },
  { key: 'data_sources', label: 'Data sources', width: 230, render: (r) => <Tags values={r.data_sources} max={2} /> },
  { key: 'alert_count_30d', label: 'Alerts (30d)', kind: 'number', width: 110 },
  { key: 'false_positive_rate', label: 'FP rate', width: 90, render: (r) => r.false_positive_rate === null || r.false_positive_rate === undefined ? <span className="text-muted-foreground">Unknown</span> : <span className="tabular">{r.false_positive_rate}%</span> },
  { key: 'last_deployed_at', label: 'Last deployed', kind: 'relative', width: 125 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'last_tuned_at', label: 'Last tuned', kind: 'datetime', hidden: true },
  { key: 'alert_count', label: 'Alerts (all time)', kind: 'number', hidden: true },
];

const FILTERS: FilterSpec[] = [{ key: 'status' }, { key: 'category' }, { key: 'severity' }, { key: 'data_sources', kind: 'tags' }, { key: 'owner_id', label: 'Owner' }];

export default function RulesListPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/threats/rules/new');
  return (
    <Page title="Detection Rules"
      description="Versioned detection logic with data-source requirements. New and tuned versions are tested against stored history and activated only after approval."
      actions={can('threats:write') && <Button onClick={() => navigate('/threats/rules/new')}><Plus className="size-4" />New rule</Button>}>
      <QuickFilters stateKey="detection_rules" items={[
        { key: 'all', label: 'All rules', filters: {} },
        { key: 'active', label: 'Active', filters: { status: ['active'] } },
        { key: 'pending', label: 'Awaiting approval', filters: { status: ['pending_approval'] } },
        { key: 'dev', label: 'Draft & testing', filters: { status: ['draft', 'testing'] } },
        { key: 'off', label: 'Disabled & retired', filters: { status: ['disabled', 'retired'] } },
      ]} />
      <ResourceTable<RuleRow>
        resource="detection_rules" columns={COLUMNS} filters={FILTERS} defaultSort="name" rowHref={(r) => `/threats/rules/${r.id}`}
        searchPlaceholder="Search rule name or ID…" exportTitle="Detection rules"
        bulkActions={[{ label: 'Assign owner', perm: 'threats:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } }]}
        rowActions={(r) => [
          { label: 'Open rule', icon: Radar, onSelect: () => navigate(`/threats/rules/${r.id}`) },
          { label: 'Test & submit', icon: FlaskConical, perm: 'threats:write', hidden: (x) => ['active', 'retired', 'pending_approval'].includes(x.status), onSelect: () => navigate(`/threats/rules/${r.id}?tab=logic`) },
        ]}
        emptyState={<EmptyState icon={<Radar />} title="No detection rules yet" description="Rules describe what to detect, which data they need and how severe a match is."
          action={can('threats:write') && <Button onClick={() => navigate('/threats/rules/new')}><Plus className="size-4" />New rule</Button>} />}
      />
    </Page>
  );
}
