import { useQuery } from '@tanstack/react-query';
import { HardHat, Microscope, Plus, ShieldAlert, Siren, Timer } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '@/lib/api';
import { filterLink } from '@/lib/list-state';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { KpiGrid, QuickFilters, useCreateRedirect } from '@/modules/threats/common';
import { ImpactBadge, type IncidentRow } from './shared';

export interface IncidentSummary {
  open: number; open_critical: number; safety_impact: number; outage: number; unowned: number; closed_30d: number; mttc_hours: number | null;
  byStatus: { label: string; value: number }[]; actions: { pending_approval: number; awaiting_execution: number; awaiting_verification: number };
}
export const useIncidentSummary = () => useQuery({ queryKey: ['r', 'incidents', 'summary'], queryFn: () => get<IncidentSummary>('/incidents/summary'), refetchInterval: 60_000 });

const OPEN = ['open', 'triage', 'investigating', 'containment', 'eradication', 'recovery'];

const COLUMNS: ColumnSpec<IncidentRow>[] = [
  { key: 'ref', label: 'Incident', kind: 'mono', width: 105 },
  { key: 'title', label: 'Title', kind: 'title', width: 300, sub: (r) => [r.category, r.playbook_name && `Playbook: ${r.playbook_name}`].filter(Boolean).join(' · ') },
  { key: 'severity', label: 'Severity', width: 110 },
  { key: 'status', label: 'Status', kind: 'status', width: 125 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'operational_impact', label: 'Operational impact', width: 170, render: (r) => <ImpactBadge kind="operational" value={r.operational_impact} /> },
  { key: 'safety_impact', label: 'Safety impact', width: 160, render: (r) => <ImpactBadge kind="safety" value={r.safety_impact} /> },
  { key: 'asset_count', label: 'Assets', kind: 'number', width: 80 },
  { key: 'alert_count', label: 'Alerts', kind: 'number', width: 80 },
  { key: 'pending_actions', label: 'Pending actions', width: 120, render: (r) => r.pending_actions ? <StatusBadge value="pending" label={`${r.pending_actions} pending`} /> : <span className="text-muted-foreground">None</span> },
  { key: 'detected_at', label: 'Detected', kind: 'datetime', width: 150, sortable: true },
  { key: 'contained_at', label: 'Contained', kind: 'datetime', hidden: true },
  { key: 'closed_at', label: 'Closed', kind: 'datetime', hidden: true },
  { key: 'updated_at', label: 'Last activity', kind: 'relative', hidden: true },
];
const FILTERS: FilterSpec[] = [
  { key: 'status' }, { key: 'severity' }, { key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Owner' },
  { key: 'operational_impact' }, { key: 'safety_impact' }, { key: 'category', kind: 'enum', facet: true }, { key: 'detected_at', label: 'Detected', kind: 'daterange' },
];

export default function IncidentsListPage() {
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const s = useIncidentSummary();
  const d = s.data;
  useCreateRedirect('/incidents/new');
  return (
    <Page title="All Incidents" description="OT security incidents from detection to closure, with operational and safety impact, response decisions and recovery."
      actions={<>
        <Button variant="outline" asChild><Link to="/incidents/workspace"><Microscope className="size-4" />Investigation workspace</Link></Button>
        {can('incidents:write') && <Button onClick={() => navigate('/incidents/new')}><Plus className="size-4" />Declare incident</Button>}
      </>}>
      <KpiGrid cols={4}>
        <KpiCard index={0} label="Open incidents" value={d?.open} icon={<Siren />} tone={d?.open_critical ? 'bad' : d?.open ? 'warn' : 'good'} href={filterLink('/incidents', { status: OPEN })}
          definition="Incidents not yet closed, within your site scope." footnote={`${d?.open_critical ?? 0} critical`} />
        <KpiCard index={1} label="Safety impact" value={d?.safety_impact} icon={<HardHat />} tone={d?.safety_impact ? 'bad' : 'good'} href={filterLink('/incidents', { status: OPEN, safety_impact: ['potential', 'actual'] })}
          definition="Open incidents with potential or actual safety impact." footnote={`${d?.outage ?? 0} with partial or full outage`} />
        <KpiCard index={2} label="Response actions awaiting decision" value={d?.actions.pending_approval} icon={<ShieldAlert />} tone={d?.actions.pending_approval ? 'warn' : 'neutral'} href="/incidents/approvals"
          definition="Production-affecting response actions waiting for incident commander and safety approval." footnote={`${d?.actions.awaiting_execution ?? 0} approved, awaiting manual execution`} />
        <KpiCard index={3} label="Mean time to contain" value={d?.mttc_hours} unit=" h" icon={<Timer />}
          definition="Average hours from detection to containment for incidents detected in the last 180 days that recorded a containment time." footnote={`${d?.closed_30d ?? 0} closed in the last 30 days`} />
      </KpiGrid>
      <QuickFilters stateKey="incidents" items={[
        { key: 'open', label: 'Open', filters: { status: OPEN }, count: d?.open },
        ...(user ? [{ key: 'mine', label: 'My incidents', filters: { status: OPEN, owner_id: [user.id] } }] : []),
        { key: 'crit', label: 'Critical', filters: { status: OPEN, severity: ['critical'] }, count: d?.open_critical },
        { key: 'unowned', label: 'No owner', filters: { status: OPEN, owner_id: ['__null__'] }, count: d?.unowned },
        { key: 'recovery', label: 'In recovery', filters: { status: ['recovery'] } },
        { key: 'closed', label: 'Closed', filters: { status: ['closed'] } },
        { key: 'all', label: 'All', filters: {} },
      ]} />
      <ResourceTable<IncidentRow>
        resource="incidents" columns={COLUMNS} filters={FILTERS} defaultSort="-detected_at" rowHref={(r) => `/incidents/${r.id}`}
        searchPlaceholder="Search incident ID or title…" exportTitle="OT security incidents" refetchInterval={60_000}
        bulkActions={[{ label: 'Assign owner', perm: 'incidents:write', prompt: { field: 'owner_id', label: 'Incident owner', kind: 'user' } }]}
        rowActions={(r) => [
          { label: 'Open incident', onSelect: () => navigate(`/incidents/${r.id}`) },
          { label: 'Open in workspace', icon: Microscope, onSelect: () => navigate(`/incidents/workspace/${r.id}`) },
        ]}
        emptyState={<EmptyState icon={<Siren />} title="No incidents recorded" description="Incidents are declared here or escalated from alerts in Threat Monitoring."
          action={can('incidents:write') && <Button onClick={() => navigate('/incidents/new')}><Plus className="size-4" />Declare incident</Button>} />}
      />
    </Page>
  );
}
