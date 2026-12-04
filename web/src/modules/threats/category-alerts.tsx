import { Activity, Network, ScanSearch } from 'lucide-react';
import { fmtRelative } from '@/lib/format';
import { filterLink } from '@/lib/list-state';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page, Section } from '@/components/app/page';
import type { ColumnSpec } from '@/components/app/resource-table';
import { RelatedList } from '@/components/app/record-detail';
import { useResourceList } from '@/hooks/use-resource';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { AlertEvidenceCard, ALERT_COLUMNS, AlertsTable } from './alerts-table';
import { useAlertSummary } from './alerts-list';
import { KpiGrid, Notice, QuickFilters } from './common';
import type { AlertRow } from './alert-dialogs';

/** Columns that put baseline deviation and collection limitations alongside severity. */
const EVIDENCE_COLUMNS: ColumnSpec<AlertRow>[] = [
  ...ALERT_COLUMNS.filter((c) => ['severity', 'ref', 'title', 'confidence', 'asset_names'].includes(c.key)),
  { key: 'baseline_deviation', label: 'Baseline deviation', width: 280, render: (r) => r.baseline_deviation ? <span className="line-clamp-2 text-xs" title={r.baseline_deviation}>{r.baseline_deviation}</span> : <span className="text-xs text-muted-foreground">Unknown — no baseline</span> },
  { key: 'evidence', label: 'Evidence', width: 95, render: (r) => <span className="tabular text-xs">{r.evidence?.length ?? 0} item{r.evidence?.length === 1 ? '' : 's'}</span> },
  { key: 'collection_limitations', label: 'Collection limitations', width: 240, render: (r) => r.collection_limitations ? <span className="line-clamp-2 text-xs text-warning" title={r.collection_limitations}>{r.collection_limitations}</span> : <span className="text-xs text-muted-foreground">None recorded</span> },
  ...ALERT_COLUMNS.filter((c) => ['site_name', 'last_seen', 'owner_name', 'status'].includes(c.key)),
  ...ALERT_COLUMNS.filter((c) => ['source', 'first_seen', 'rule_name'].includes(c.key)).map((c) => ({ ...c, hidden: true })),
];

const FLOW_COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'Flow', kind: 'mono', width: 100 },
  { key: 'src_name', label: 'Source', width: 190, render: (r) => <span className="truncate">{r.src_name ?? <span className="font-mono text-xs">{r.src_ip}</span>}</span> },
  { key: 'dst_name', label: 'Destination', width: 190, render: (r) => <span className="truncate">{r.dst_name ?? <span className="font-mono text-xs">{r.dst_ip}</span>}</span> },
  { key: 'protocol', label: 'Protocol', width: 120, render: (r) => `${r.protocol}${r.port ? ` / ${r.port}` : ''}` },
  { key: 'unusual_reason', label: 'Why unusual', width: 280, render: (r) => <span className="text-xs">{r.unusual_reason ?? 'Not in communication baseline'}</span> },
  { key: 'approval_status', label: 'Approval', width: 120, render: (r) => <StatusBadge value={r.approval_status} /> },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'last_seen', label: 'Last seen', kind: 'relative', width: 110 },
  { key: 'sessions_24h', label: 'Sessions (24h)', kind: 'number', hidden: true },
];

/** Unusual flows (kept out of the URL list state so it doesn't clash with the alerts table filters). */
function UnusualFlows() {
  const list = useResourceList<any>('network_flows', { filters: { unusual: true }, sort: '-last_seen', pageSize: 15 }, { refetchInterval: 60_000 });
  const total = list.data?.total ?? 0;
  return (
    <RelatedList rows={list.data?.data} href={(r) => `/network/flows/${r.id}`}
      title={list.isLoading ? 'Loading…' : `${total} unusual flow${total === 1 ? '' : 's'}${total > 15 ? ' (15 most recent shown)' : ''}`}
      actions={<Button size="sm" variant="outline" asChild><Link to={filterLink('/network/flows', { unusual: true })}><Network className="size-3.5" />Open in Communication Flows</Link></Button>}
      empty={list.isError ? 'Network flows could not be loaded.' : 'No observed flow is currently outside the communication baseline.'}
      columns={FLOW_COLUMNS.filter((c) => !c.hidden).map((c) => ({ key: c.key, label: c.label ?? c.key, render: c.render ?? ((r: any) => c.kind === 'relative' ? fmtRelative(r[c.key]) : c.kind === 'mono' ? <span className="font-mono text-xs">{r[c.key]}</span> : r[c.key] ?? '—') }))} />
  );
}

const OPEN = ['new', 'acknowledged', 'investigating', 'escalated'];

function CategoryPage({ category, title, description, icon, intro }: { category: string; title: string; description: string; icon: React.ReactNode; intro: React.ReactNode }) {
  const s = useAlertSummary(category);
  const d = s.data;
  const key = `alerts:${category}`;
  const base = `/threats/${category === 'protocol_anomaly' ? 'anomalies' : 'suspicious'}`;
  return (
    <>
      <Notice tone="info" title="How to read these detections">{intro}</Notice>
      <KpiGrid cols={4}>
        <KpiCard index={0} label="Open" value={d?.open} icon={icon} href={filterLink(base, { status: OPEN })} definition={`Open ${title.toLowerCase()} alerts (not closed or suppressed) within your site scope.`} footnote={d?.latest ? `Latest ${fmtRelative(d.latest)}` : 'No detections recorded'} />
        <KpiCard index={1} label="Critical & high" value={d?.open_high} tone={d?.open_high ? 'bad' : 'good'} href={filterLink(base, { status: OPEN, severity: ['critical', 'high'] })} definition="Open detections of critical or high severity." />
        <KpiCard index={2} label="Awaiting triage" value={d?.new} tone={d?.new ? 'warn' : 'neutral'} href={filterLink(base, { status: ['new'] })} definition="Detections not yet acknowledged." />
        <KpiCard index={3} label="Active in last 24h" value={d?.active_24h} definition="Detections observed (first or repeat occurrence) in the last 24 hours." />
      </KpiGrid>
      <QuickFilters stateKey={key} items={[
        { key: 'open', label: 'Open', filters: { status: OPEN }, count: d?.open },
        { key: 'new', label: 'Needs triage', filters: { status: ['new'] }, count: d?.new },
        { key: 'crit', label: 'Critical & high', filters: { status: OPEN, severity: ['critical', 'high'] }, count: d?.open_high },
        { key: 'all', label: 'All', filters: {} },
      ]} />
      <AlertsTable stateKey={key} baseFilters={{ category: [category] }} columns={EVIDENCE_COLUMNS} renderCard={(r) => <AlertEvidenceCard a={r} />}
        emptyState={<EmptyState icon={icon} title={`No ${title.toLowerCase()} detected`} description="Nothing has been detected in your scope. This depends on collector coverage — zones without passive monitoring cannot produce detections." />} />
    </>
  );
}

export function SuspiciousActivityPage() {
  return (
    <Page title="Suspicious Activity" description="Behaviour that deviates from the learned baseline of users, engineering workstations and assets — e.g. off-hours programming, new remote sessions or unexpected logons.">
      <CategoryPage category="suspicious_activity" title="Suspicious activity" icon={<ScanSearch />}
        description=""
        intro={<>Each detection shows how it deviates from the baseline, the supporting evidence collected, and any <strong>collection limitations</strong> (for example encrypted sessions or a collector gap) that limit how much can be concluded. Switch to card view for an evidence-first layout.</>} />
    </Page>
  );
}

export function ProtocolAnomaliesPage() {
  const { can } = useAuth();
  return (
    <Page title="Protocol Anomalies" description="Industrial protocol behaviour outside the expected baseline — unusual function codes, writes from non-engineering hosts, malformed or unexpected traffic.">
      <CategoryPage category="protocol_anomaly" title="Protocol anomalies" icon={<Activity />}
        description=""
        intro={<>Anomalies compare observed industrial protocol use with each asset’s communication baseline. Deviation details, evidence and collection limitations (such as SPAN port packet loss or unsupported protocol versions) are shown for every detection.</>} />
      <Section title="Related network flows marked unusual" description="Flows observed by passive collectors that fall outside the communication baseline. They are not necessarily malicious — review them with the alerts above.">
        {can('network:read') ? <UnusualFlows /> : <Notice tone="neutral">Viewing network flows requires the Network Visibility read permission.</Notice>}
      </Section>
    </Page>
  );
}
