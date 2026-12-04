import { useMemo, useState, type ReactNode } from 'react';
import { BellOff, CheckCheck, CircleX, ExternalLink, FileSearch, Siren, UserRoundCog } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { fmtRelative, humanize } from '@/lib/format';
import type { Filters } from '@/lib/list-state';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { AlertDialogs, type AlertDialogState, type AlertRow } from './alert-dialogs';

export const CONFIDENCE_TONE: Record<string, string> = { high: 'text-foreground', medium: 'text-secondary-foreground', low: 'text-muted-foreground' };

export const ALERT_COLUMNS: ColumnSpec<AlertRow>[] = [
  { key: 'severity', label: 'Severity', width: 110, sortable: true },
  { key: 'ref', label: 'Alert', kind: 'mono', width: 105 },
  { key: 'title', label: 'Alert', kind: 'title', width: 300, sub: (r) => [humanize(r.category), r.rule_name].filter(Boolean).join(' · ') },
  { key: 'confidence', label: 'Confidence', width: 105, render: (r) => <span className={CONFIDENCE_TONE[r.confidence] ?? ''}>{humanize(r.confidence)}</span> },
  { key: 'asset_names', label: 'Affected assets', width: 200, render: (r) => r.asset_count ? <span className="truncate" title={r.asset_names}>{r.asset_names}</span> : <span className="text-muted-foreground">None identified</span> },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'source', label: 'Source', width: 170 },
  { key: 'first_seen', label: 'First seen', kind: 'datetime', width: 150, sortable: true },
  { key: 'last_seen', label: 'Last seen', kind: 'relative', width: 115, sortable: true },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'status', label: 'Status', width: 125, render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge value={r.status} />{r.incident_ref && <span className="font-mono text-[0.6875rem] text-muted-foreground">{r.incident_ref}</span>}</span> },
  { key: 'occurrence_count', label: 'Occurrences', kind: 'number', hidden: true },
  { key: 'category', label: 'Category', kind: 'status', hidden: true },
  { key: 'rule_name', label: 'Detection rule', hidden: true },
  { key: 'outcome', label: 'Outcome', kind: 'status', hidden: true },
  { key: 'suppressed_until', label: 'Suppressed until', kind: 'datetime', hidden: true },
  { key: 'baseline_deviation', label: 'Baseline deviation', hidden: true, width: 260 },
];

export const ALERT_FILTERS: FilterSpec[] = [
  { key: 'severity' },
  { key: 'status' },
  { key: 'site_id', label: 'Site' },
  { key: 'confidence' },
  { key: 'category' },
  { key: 'owner_id', label: 'Owner' },
  { key: 'source', kind: 'enum', facet: true },
  { key: 'rule_id', label: 'Detection rule' },
  { key: 'outcome' },
  { key: 'last_seen', label: 'Last seen', kind: 'daterange' },
  { key: 'first_seen', label: 'First seen', kind: 'daterange' },
];

/** Card variant used by Suspicious Activity / Protocol Anomalies, putting baseline deviation and limitations first. */
export function AlertEvidenceCard({ a }: { a: AlertRow }) {
  return (
    <div className="h-full rounded-xl border border-border bg-card p-4 hover:border-primary/40 transition-colors flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[0.6875rem] text-muted-foreground">{a.ref} · {a.site_name ?? 'No site'}</div>
          <div className="font-medium text-mono line-clamp-2">{a.title}</div>
        </div>
        <SeverityBadge value={a.severity} />
      </div>
      <dl className="flex flex-col gap-2 text-xs">
        <div className="rounded-lg bg-warning-soft/60 border border-warning/20 px-2.5 py-2">
          <dt className="font-medium text-warning">Baseline deviation</dt>
          <dd className="text-foreground mt-0.5">{a.baseline_deviation || <span className="text-muted-foreground">No baseline comparison recorded — deviation unknown.</span>}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Supporting evidence</dt>
          <dd className="mt-0.5">{a.evidence?.length ? `${a.evidence.length} item${a.evidence.length === 1 ? '' : 's'} · latest: ${String(a.evidence[a.evidence.length - 1]?.detail ?? '').slice(0, 110)}` : <span className="text-muted-foreground">No evidence recorded yet</span>}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Collection limitations</dt>
          <dd className="mt-0.5">{a.collection_limitations || <span className="text-muted-foreground">None recorded</span>}</dd>
        </div>
      </dl>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <StatusBadge value={a.status} />
        <span>{humanize(a.confidence)} confidence</span>
        <span aria-hidden>·</span>
        <span>last seen {fmtRelative(a.last_seen)}</span>
      </div>
    </div>
  );
}

/**
 * Live alert triage table. Polls every 30 s without resetting scroll, selection or pagination
 * (previous data is kept while refreshing). Critical alerts sort first.
 */
export function AlertsTable({ stateKey = 'alerts', baseFilters, emptyState, renderCard, toolbar, columns = ALERT_COLUMNS }: {
  stateKey?: string; baseFilters?: Filters; emptyState?: ReactNode; renderCard?: (r: AlertRow) => ReactNode; toolbar?: ReactNode; columns?: ColumnSpec<AlertRow>[];
}) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<AlertDialogState | null>(null);
  const open = (kind: AlertDialogState['kind'], rows: AlertRow[]) => setDialog({ kind, ids: rows.map((r) => r.id), alerts: rows.map((r) => ({ id: r.id, ref: r.ref, title: r.title, severity: r.severity, status: r.status })) });
  const filters = useMemo(() => (baseFilters?.category ? ALERT_FILTERS.filter((f) => f.key !== 'category') : ALERT_FILTERS), [baseFilters]);
  const isOpen = (r: AlertRow) => !['closed'].includes(r.status);
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <AlertDialogs state={dialog} onClose={() => setDialog(null)} />
      <ResourceTable<AlertRow>
        resource="alerts"
        stateKey={stateKey}
        columns={columns}
        filters={filters}
        baseFilters={baseFilters}
        defaultSort="-severity,-last_seen"
        refetchInterval={30_000}
        searchPlaceholder="Search alert ID or title…"
        rowHref={(r) => `/threats/alerts/${r.id}`}
        renderCard={renderCard}
        toolbar={toolbar}
        exportTitle="Threat alerts"
        bulkActions={[
          { label: 'Acknowledge', icon: CheckCheck, perm: 'threats:write', run: (_ids, rows) => open('acknowledge', rows) },
          { label: 'Assign', icon: UserRoundCog, perm: 'threats:write', run: (_ids, rows) => open('assign', rows) },
          { label: 'Escalate to incident', icon: Siren, perm: 'incidents:write', run: (_ids, rows) => open('escalate', rows) },
          { label: 'Close with outcome', icon: CircleX, perm: 'threats:write', run: (_ids, rows) => open('close', rows) },
        ]}
        rowActions={(r) => [
          { label: 'Open alert', icon: ExternalLink, onSelect: () => navigate(`/threats/alerts/${r.id}`) },
          { label: 'Acknowledge', icon: CheckCheck, perm: 'threats:write', hidden: (x) => x.status !== 'new', onSelect: (x) => open('acknowledge', [x]) },
          { label: 'Assign', icon: UserRoundCog, perm: 'threats:write', hidden: (x) => !isOpen(x), onSelect: (x) => open('assign', [x]) },
          { label: 'Add evidence', icon: FileSearch, perm: 'threats:write', onSelect: (x) => open('evidence', [x]) },
          { label: 'Escalate to incident', icon: Siren, perm: 'incidents:write', hidden: (x) => !isOpen(x) || !!x.incident_id, onSelect: (x) => open('escalate', [x]) },
          { label: 'Suppress…', icon: BellOff, perm: 'threats:write', hidden: (x) => ['closed', 'escalated', 'suppressed'].includes(x.status), onSelect: (x) => open('suppress', [x]) },
          { label: 'Close with outcome', icon: CircleX, perm: 'threats:write', hidden: (x) => !isOpen(x), onSelect: (x) => open('close', [x]) },
        ]}
        emptyState={emptyState ?? (
          <EmptyState icon={<Siren />} title="No alerts in your scope"
            description="Alerts appear here when connected collectors, detection rules or integrations raise them. Missing alerts do not mean the environment is healthy — check collector coverage."
            guidance={['Confirm OT sensors and collectors are online in Integrations.', 'Activate detection rules under Detection Rules (each activation is approved).', 'Connect threat-intelligence feeds to match indicators against assets.']} />
        )}
      />
    </div>
  );
}
