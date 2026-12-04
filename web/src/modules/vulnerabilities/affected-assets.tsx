import { Cpu } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';

interface Row {
  id: string; asset_id: string; asset_ref: string; asset_name: string; vulnerability_id: string; vuln_ref: string; vuln_title: string; cve?: string; severity: string; priority?: string;
  vuln_status: string; status: string; criticality: string; safety_relevant: boolean; detected_version?: string; evidence?: string; site_name?: string; zone_name?: string; first_detected: string;
}

const COLUMNS: ColumnSpec<Row>[] = [
  { key: 'asset_ref', label: 'Asset ID', kind: 'mono', width: 110 },
  { key: 'asset_name', label: 'Asset', width: 220, render: (r) => <span className="inline-flex items-center gap-1.5 min-w-0"><Link to={`/assets/${r.asset_id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-primary truncate">{r.asset_name}</Link><SafetyBadge value={r.safety_relevant} /></span> },
  { key: 'criticality', label: 'Asset criticality', kind: 'severity', width: 130 },
  { key: 'vuln_ref', label: 'Finding', width: 280, render: (r) => <span className="flex flex-col min-w-0"><Link to={`/vulnerabilities/${r.vulnerability_id}`} onClick={(e) => e.stopPropagation()} className="hover:text-primary truncate">{r.vuln_title}</Link><span className="font-mono text-[0.6875rem] text-muted-foreground">{r.vuln_ref}{r.cve ? ` · ${r.cve}` : ''}</span></span> },
  { key: 'severity', label: 'Severity', kind: 'severity', width: 110 },
  { key: 'priority', label: 'Priority', width: 90, render: (r) => <SeverityBadge value={r.priority} /> },
  { key: 'detected_version', label: 'Detected version', kind: 'mono', width: 150 },
  { key: 'evidence', label: 'Evidence', width: 280, render: (r) => <span className="text-xs text-secondary-foreground line-clamp-2" title={r.evidence}>{r.evidence ?? 'No evidence recorded'}</span> },
  { key: 'status', label: 'Asset status', width: 120, render: (r) => <StatusBadge value={r.status} /> },
  { key: 'vuln_status', label: 'Finding status', kind: 'status', width: 130 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'zone_name', label: 'Zone', width: 140 },
  { key: 'first_detected', label: 'First detected', kind: 'date', width: 120, hidden: true },
];

export default function AffectedAssetsPage() {
  const navigate = useNavigate();
  return (
    <Page title="Affected Assets" description="Every asset–finding pair with the evidence for the match, the detected version and the asset's operational criticality and safety relevance.">
      <ResourceTable<Row> resource="vulnerability_assets" columns={COLUMNS} defaultSort="-severity" exportTitle="Affected assets"
        filters={[{ key: 'severity' }, { key: 'priority' }, { key: 'status' }, { key: 'vuln_status' }, { key: 'criticality' }, { key: 'safety_relevant' }, { key: 'site_id', label: 'Site' }, { key: 'zone_name', kind: 'enum', facet: true }, { key: 'asset_id', label: 'Asset', kind: 'ref', resource: 'assets' }, { key: 'vulnerability_id', label: 'Finding', kind: 'ref', resource: 'vulnerabilities' }]}
        searchPlaceholder="Search asset, finding, identifier…" selectable={false}
        onRowClick={(r) => navigate(`/vulnerabilities/${r.vulnerability_id}?tab=assets`)}
        emptyState={<EmptyState icon={<Cpu />} title="No affected assets" description="Assets appear here when a finding is linked to them with evidence." />} />
    </Page>
  );
}
