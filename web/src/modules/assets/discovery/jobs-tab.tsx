import { History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';

interface JobRow { id: string; ref: string; kind: string; status: string; collector_name?: string; site_name?: string; started_at?: string; finished_at?: string; summary: Record<string, any>; requested_by_name?: string }

function Summary({ s }: { s: Record<string, any> }) {
  if (!s || !Object.keys(s).length) return <span className="text-muted-foreground">—</span>;
  if (s.import_id) return <span className="text-xs"><Link className="text-primary hover:underline" to={`/imports/${s.import_id}`} onClick={(e) => e.stopPropagation()}>{s.import}</Link> · {s.created ?? 0} created · {s.updated ?? 0} updated{s.failed ? ` · ${s.failed} failed` : ''}</span>;
  const parts = Object.entries(s).filter(([, v]) => typeof v === 'number' || typeof v === 'string').slice(0, 4).map(([k, v]) => `${humanize(k)}: ${v}`);
  return <span className="text-xs truncate">{parts.join(' · ')}</span>;
}

const COLUMNS: ColumnSpec<JobRow>[] = [
  { key: 'ref', label: 'Job', kind: 'mono', width: 110 },
  { key: 'kind', label: 'Method', width: 120, render: (r) => <span>{humanize(r.kind)}{r.kind === 'active' && <span className="ms-1 text-xs text-warning">(approved)</span>}</span> },
  { key: 'status', label: 'Status', kind: 'status', width: 140 },
  { key: 'site_name', label: 'Site', width: 170 },
  { key: 'collector_name', label: 'Collector', width: 160 },
  { key: 'summary', label: 'Result', width: 300, render: (r) => <Summary s={r.summary} /> },
  { key: 'requested_by_name', label: 'Requested by', kind: 'user', width: 150 },
  { key: 'started_at', label: 'Started', kind: 'datetime', width: 160 },
  { key: 'finished_at', label: 'Finished', kind: 'datetime', width: 160 },
];

export function JobsTab() {
  return (
    <ResourceTable<JobRow>
      resource="discovery_jobs" columns={COLUMNS} defaultSort="-created_at" selectable={false} stateKey="discovery-jobs"
      filters={[{ key: 'kind', label: 'Method' }, { key: 'status' }, { key: 'site_id', label: 'Site' }, { key: 'started_at', label: 'Started', kind: 'daterange' }]}
      searchPlaceholder="Search job ID…" exportTitle="Discovery job history"
      emptyState={<EmptyState icon={<History />} title="No discovery jobs yet" description="Passive collection runs, connector synchronisations and imports are recorded here with their results." />}
    />
  );
}
