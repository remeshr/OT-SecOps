import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlarmClock, Bug, CalendarClock, ClipboardPlus, FileWarning, Flame, ListChecks, Plus, ShieldAlert, Upload, UserRoundCog } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { get, post } from '@/lib/api';
import { fmtDate, humanize } from '@/lib/format';
import { useListState } from '@/lib/list-state';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { KPI_GRID, Segmented } from './kit';
import { CONFIDENCE_META, ConfidenceBadge, ExploitInfo, VULN_STATUS, type VulnRow } from './shared';

export const VULN_COLUMNS: ColumnSpec<VulnRow>[] = [
  { key: 'ref', label: 'Finding ID', kind: 'mono', width: 108 },
  { key: 'title', label: 'Vulnerability', kind: 'title', width: 300, sub: (r) => [r.cve, [r.vendor, r.product].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || '—' },
  { key: 'severity', label: 'Severity', width: 150, render: (r) => (
    <span className="flex flex-col gap-0.5"><SeverityBadge value={r.severity} /><span className="text-[0.6875rem] text-muted-foreground truncate" title={r.scoring_source}>{r.cvss_score ? `CVSS ${Number(r.cvss_score).toFixed(1)} · ` : ''}{r.scoring_source ?? 'Source not recorded'}</span></span>
  ) },
  { key: 'priority_score', label: 'Priority', width: 110, sortable: true, render: (r) => <span className="inline-flex items-center gap-1.5"><SeverityBadge value={r.priority} /><span className="tabular text-xs text-muted-foreground">{r.priority_score ?? '—'}</span></span> },
  { key: 'confidence', label: 'Confidence', width: 190, render: (r) => <ConfidenceBadge value={r.confidence} /> },
  { key: 'affected_asset_count', label: 'Affected assets', width: 120, align: 'right', sortable: true, render: (r) => <span className="tabular">{r.affected_asset_count}</span> },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'status', label: 'Status', kind: 'status', width: 140 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'due_date', label: 'Due', width: 120, sortable: true, render: (r) => r.due_date ? <span className={r.overdue ? 'text-danger font-medium tabular' : 'tabular'}>{fmtDate(r.due_date)}{r.overdue ? ' · overdue' : ''}</span> : <span className="text-muted-foreground">Not set</span> },
  { key: 'exploit_status', label: 'Exploit (connected source)', width: 190, render: (r) => <ExploitInfo status={r.exploit_status} source={r.exploit_source} /> },
  { key: 'network_exposure', label: 'Exposure', kind: 'status', width: 120 },
  { key: 'max_asset_criticality', label: 'Max asset criticality', width: 140, render: (r) => <SeverityBadge value={['unknown', 'low', 'medium', 'high', 'critical'][r.max_asset_criticality ?? 0]} /> },
  { key: 'advisory_code', label: 'Advisory', kind: 'mono', width: 160 },
  { key: 'discovery_source', label: 'Discovery source', width: 220 },
  { key: 'first_detected', label: 'First detected', kind: 'date', width: 120 },
  { key: 'last_verified', label: 'Last verified', kind: 'relative', width: 120 },
  { key: 'retest_status', label: 'Retest', kind: 'status', width: 110, hidden: true },
  { key: 'remediation', label: 'Remediation', width: 260, hidden: true },
  { key: 'patch_available', label: 'Patch available', kind: 'bool', hidden: true },
  { key: 'cve', label: 'Identifier', kind: 'mono', hidden: true },
  { key: 'operational_impact', label: 'Operational impact', hidden: true },
  { key: 'age_days', label: 'Age (days)', kind: 'number', hidden: true },
];

export const VULN_FILTERS: FilterSpec[] = [
  { key: 'severity' }, { key: 'priority' }, { key: 'status' }, { key: 'confidence' }, { key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Owner' },
  { key: 'exploit_status' }, { key: 'network_exposure' }, { key: 'vendor', kind: 'enum', facet: true }, { key: 'discovery_source', kind: 'enum', facet: true },
  { key: 'overdue' }, { key: 'patch_available' }, { key: 'retest_status' }, { key: 'first_detected', kind: 'daterange' }, { key: 'due_date', kind: 'daterange' },
];

function VulnCard({ v }: { v: VulnRow }) {
  return (
    <div className="h-full rounded-xl border border-border bg-card p-4 hover:border-primary/40 transition-colors flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="font-mono text-[0.6875rem] text-muted-foreground">{v.ref} · {v.cve ?? 'no identifier'}</div><div className="font-medium text-mono line-clamp-2">{v.title}</div></div>
        <SeverityBadge value={v.priority} />
      </div>
      <div className="flex flex-wrap gap-1.5"><SeverityBadge value={v.severity} /><ConfidenceBadge value={v.confidence} /><StatusBadge value={v.status} /></div>
      <div className="text-xs text-muted-foreground">{v.affected_asset_count} asset(s) · {v.site_name ?? 'No site'} · due {fmtDate(v.due_date)}</div>
    </div>
  );
}

export default function VulnsListPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { state, setFilter } = useListState('vulnerabilities');
  const summary = useQuery({ queryKey: ['r', 'vulnerabilities', 'summary'], queryFn: () => get<any>('/vulns/summary') });
  const s = summary.data;
  const conf = Array.isArray(state.filters.confidence) && state.filters.confidence.length === 1 ? state.filters.confidence[0] : '';
  const [bulkBusy, setBulkBusy] = useState(false);

  return (
    <Page title="All Vulnerabilities"
      description="Findings across authorised sites with evidence confidence, operational context and prioritisation. Suspected matches are kept separate from confirmed findings."
      actions={<>
        {can('vulns:write') && <Button variant="outline" onClick={() => navigate('/vulnerabilities/import')}><Upload className="size-4" />Import findings</Button>}
        {can('vulns:write') && <Button onClick={() => navigate('/vulnerabilities/new')}><Plus className="size-4" />Add finding</Button>}
      </>}>
      <div className={KPI_GRID}>
        <KpiCard index={0} label="Open findings" value={s?.open} icon={<Bug />} definition="Findings not remediated or closed as false positive, in your site scope." href="/vulnerabilities" />
        <KpiCard index={1} label="Critical (unmitigated)" value={s?.critical} tone={s?.critical ? 'bad' : 'neutral'} icon={<Flame />} definition="Critical-severity findings that are not mitigated, risk-accepted or closed." href={`/vulnerabilities?f=${encodeURIComponent(JSON.stringify({ severity: ['critical'], status: ['open', 'triaged', 'in_remediation'] }))}`} />
        <KpiCard index={2} label="P1 priority" value={s?.p1} tone={s?.p1 ? 'bad' : 'neutral'} icon={<ShieldAlert />} definition="Findings with priority P1 (score ≥ 80) under the organisation's prioritisation model." href="/vulnerabilities/prioritisation" />
        <KpiCard index={3} label="Overdue" value={s?.overdue} tone={s?.overdue ? 'warn' : 'neutral'} icon={<AlarmClock />} definition="Open findings past their due date (SLA by severity)." href={`/vulnerabilities?f=${encodeURIComponent(JSON.stringify({ overdue: true }))}`} />
        <KpiCard index={4} label="Known exploited" value={s?.known_exploited} tone={s?.known_exploited ? 'bad' : 'neutral'} icon={<FileWarning />} definition="Open findings marked known-exploited by a recorded/connected exploit source. Findings without a source are not counted." />
        <KpiCard index={5} label="Retests pending" value={s?.retest_pending} icon={<ListChecks />} definition="Findings awaiting retest evidence (e.g. after a deployment)." href={`/vulnerabilities?f=${encodeURIComponent(JSON.stringify({ retest_status: ['pending'] }))}`} />
      </div>
      <ResourceTable<VulnRow>
        resource="vulnerabilities"
        columns={VULN_COLUMNS}
        filters={VULN_FILTERS}
        defaultSort="-priority_score"
        searchPlaceholder="Search finding ID, identifier, title, vendor, product…"
        rowHref={(r) => `/vulnerabilities/${r.id}`}
        renderCard={(r) => <VulnCard v={r} />}
        exportTitle="Vulnerability findings"
        toolbar={
          <Segmented label="Evidence confidence" value={conf} onChange={(v) => setFilter('confidence', v ? [v] : undefined)} options={[
            { value: '', label: 'All' },
            ...Object.entries(CONFIDENCE_META).map(([k, m]) => ({ value: k, label: m.label, count: s?.[k] })),
          ]} />
        }
        bulkActions={[
          { label: 'Assign owner', icon: UserRoundCog, perm: 'vulns:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } },
          { label: 'Set due date', icon: CalendarClock, perm: 'vulns:write', prompt: { field: 'due_date', label: 'Due date', kind: 'date' } },
          { label: 'Change status', perm: 'vulns:write', prompt: { field: 'status', label: 'Status', kind: 'enum', options: VULN_STATUS.filter((x) => !['risk_accepted', 'remediated'].includes(x)).map((v) => ({ value: v, label: humanize(v) })) } },
          { label: bulkBusy ? 'Creating tasks…' : 'Create remediation tasks', icon: ClipboardPlus, perm: 'vulns:write', run: async (ids) => {
            setBulkBusy(true);
            try {
              const r = await post<{ created: number; failed: { error: string }[] }>('/vulns/tasks/bulk', { ids });
              if (r.failed.length) toast.warning(`${r.created} task(s) created, ${r.failed.length} skipped`, { description: r.failed[0].error });
              else toast.success(`${r.created} remediation task(s) created`);
            } finally { setBulkBusy(false); }
          } },
        ]}
        rowActions={(r) => [
          { label: 'Open finding', icon: Bug, onSelect: () => navigate(`/vulnerabilities/${r.id}`) },
          { label: 'View affected assets', onSelect: () => navigate(`/vulnerabilities/affected-assets?f=${encodeURIComponent(JSON.stringify({ vulnerability_id: [r.id] }))}`) },
          { label: 'Priority breakdown', onSelect: () => navigate(`/vulnerabilities/prioritisation?focus=${r.id}`) },
        ]}
        emptyState={
          <EmptyState icon={<Bug />} title="No vulnerability findings yet"
            description="Findings arrive from connected sources (vendor asset management, advisory matching), approved assessments or imported reports."
            guidance={['Connect a vendor asset-management or advisory source in Integrations (read-only).', 'Import a third-party scanner or integrator report — a validation preview is shown first.', 'Plan an assessment job; active checks need an approved policy and maintenance window.']}
            action={can('vulns:write') && <Button onClick={() => navigate('/vulnerabilities/import')}><Upload className="size-4" />Import findings</Button>} />
        }
      />
    </Page>
  );
}
