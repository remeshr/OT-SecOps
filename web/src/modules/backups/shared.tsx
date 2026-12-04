
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, DatabaseBackup, Lock, RotateCcw, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { filterLink } from '@/lib/list-state';
import { KpiCard } from '@/components/app/kpi-card';
import { Panel, RelatedList } from '@/components/app/record-detail';
import { RecordFormPage } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Skeleton } from '@/components/ui/skeleton';

export const DEVICE_CATEGORIES = ['plc', 'rtu', 'dcs_controller', 'sis', 'hmi', 'network'];

export const BACKUP_EVIDENCE_WARNING = 'Never upload operational passwords, keys or full backup images here. Attach restore logs, checksums and screenshots only; “Restricted” is on by default so that only compliance writers and administrators can download.';

export interface Coverage {
  assets: { required: number; covered: number; not_covered: number; no_record: number; restore_verified: number; backed_up_not_verified: number; not_required: number };
  records: Record<string, number>;
  restoreDue: number;
  uncovered: any[];
  bySite: { site: string; required: number; covered: number; verified: number }[];
  failures: any[];
}
export function useCoverage(categories?: string[]) {
  return useQuery({ queryKey: ['r', 'backup_records', 'coverage', categories?.join(',') ?? 'all'], queryFn: () => get<Coverage>('/backups/coverage', categories ? { categories: categories.join(',') } : undefined) });
}

/** "Backup completed" — the latest backup job status. Unknown is never shown as healthy. */
export function BackupStatusBadge({ value }: { value?: string | null }) {
  const label: Record<string, string> = { succeeded: 'Backup completed', failed: 'Backup failed', missing: 'No backup', stale: 'Backup stale', unknown: 'Backup status unknown' };
  return <StatusBadge value={value ?? 'unknown'} label={label[value ?? 'unknown'] ?? undefined} tone={value === 'unknown' || !value ? 'neutral' : undefined} />;
}
/** "Restore verified" — only set by a passed restore test. */
export function RestoreBadge({ value }: { value?: string | null }) {
  if (value === 'verified') return <Pill tone="good" icon={<ShieldCheck aria-hidden />}>Restore verified</Pill>;
  if (value === 'failed') return <Pill tone="bad">Restore failed</Pill>;
  if (value === 'overdue') return <Pill tone="warn">Restore test overdue</Pill>;
  return <Pill tone="neutral" icon={<RotateCcw aria-hidden />}>Not restore-tested</Pill>;
}

export const BACKUP_COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'Backup', kind: 'mono', width: 100 },
  { key: 'asset_name', label: 'Asset', kind: 'title', width: 230, sub: (r) => [r.asset_ref, r.category_name].filter(Boolean).join(' · ') },
  { key: 'criticality', label: 'Criticality', kind: 'severity', width: 110 },
  { key: 'status', label: 'Backup completed', width: 160, render: (r) => <BackupStatusBadge value={r.status} /> },
  { key: 'last_success_at', label: 'Last successful', kind: 'relative', width: 130 },
  { key: 'restore_status', label: 'Restore verified', width: 170, render: (r) => <RestoreBadge value={r.restore_status} /> },
  { key: 'restore_verified_at', label: 'Verified at', kind: 'relative', width: 120 },
  { key: 'backup_type', label: 'Type', kind: 'status', width: 130 },
  { key: 'source', label: 'Source', width: 160 },
  { key: 'integrity_status', label: 'Integrity', kind: 'status', width: 110 },
  { key: 'encryption_status', label: 'Encryption', kind: 'status', width: 120 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'owner_name', label: 'Responsible', kind: 'user', width: 150 },
  { key: 'policy_name', label: 'Policy', hidden: true },
  { key: 'retention_days', label: 'Retention (days)', kind: 'number', hidden: true },
  { key: 'storage_ref', label: 'Storage reference', hidden: true },
  { key: 'days_since_success', label: 'Days since success', kind: 'number', hidden: true },
  { key: 'last_attempt_at', label: 'Last attempt', kind: 'datetime', hidden: true },
  { key: 'failure_reason', label: 'Failure reason', hidden: true },
];
export const BACKUP_FILTERS: FilterSpec[] = [
  { key: 'status', label: 'Backup status' }, { key: 'restore_status', label: 'Restore verified' }, { key: 'criticality' }, { key: 'backup_type' },
  { key: 'site_id', label: 'Site' }, { key: 'policy_id', label: 'Policy' }, { key: 'integrity_status' }, { key: 'encryption_status' },
  { key: 'source', kind: 'enum', facet: true }, { key: 'owner_id', label: 'Responsible' }, { key: 'last_success_at', kind: 'daterange' },
];
export const BACKUP_FORM: FormField[] = [
  { key: 'asset_id', label: 'Asset', required: true },
  { key: 'policy_id', label: 'Backup policy' },
  { key: 'backup_type', required: true },
  { key: 'source', required: true, placeholder: 'e.g. Vendor engineering tool export, OT backup platform job' },
  { key: 'status', label: 'Backup status', help: 'Use “unknown” if no job result has been confirmed — it counts as not covered.' },
  { key: 'last_attempt_at', label: 'Last attempt' },
  { key: 'last_success_at', label: 'Last successful backup' },
  { key: 'retention_days', label: 'Retention (days)' },
  { key: 'storage_ref', label: 'Storage location reference', help: 'A reference only (system and path/ID). Never store credentials or backup contents here.' },
  { key: 'integrity_status', label: 'Integrity' },
  { key: 'encryption_status', label: 'Encryption' },
  { key: 'owner_id', label: 'Responsible person' },
  { key: 'failure_reason', wide: true },
];

/** Coverage KPIs that keep "backup completed" and "restore verified" strictly separate. */
export function CoverageKpis({ cov, base }: { cov?: Coverage; base: string }) {
  const a = cov?.assets;
  const pct = (n?: number) => (a && a.required ? Math.round(((n ?? 0) / a.required) * 1000) / 10 : null);
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4">
      <KpiCard index={0} icon={<DatabaseBackup />} label="Assets requiring backup" value={a?.required} definition="Active assets that are critical/high or whose category is covered by an active backup policy (assets marked not applicable are excluded)." />
      <KpiCard index={1} icon={<DatabaseBackup />} label="Backup completed" value={pct(a?.covered)} unit="%" tone={pct(a?.covered) === null ? 'neutral' : pct(a?.covered)! >= 90 ? 'good' : pct(a?.covered)! >= 70 ? 'warn' : 'bad'}
        definition="Share of assets requiring backup that have at least one backup with status “succeeded”. Unknown, missing, failed or stale backups do not count."
        footnote={a ? `${a.covered} of ${a.required} assets` : undefined} href={filterLink(base, { status: ['succeeded'] })} />
      <KpiCard index={2} icon={<ShieldCheck />} label="Restore verified" value={pct(a?.restore_verified)} unit="%" tone={pct(a?.restore_verified) === null ? 'neutral' : pct(a?.restore_verified)! >= 75 ? 'good' : 'warn'}
        definition="Share of assets requiring backup with a backup proven by a passed restore test. A completed backup is not evidence that it can be restored."
        footnote={a ? `${a.restore_verified} assets · ${a.backed_up_not_verified} backed up but unverified` : undefined} href={filterLink(base, { restore_status: ['verified'] })} />
      <KpiCard index={3} icon={<AlertTriangle />} label="Not covered" value={a?.not_covered} tone={a?.not_covered ? 'bad' : 'good'} definition="Assets requiring backup without a succeeded backup (includes unknown status and assets with no backup record)."
        footnote={a ? `${a.no_record} with no backup record` : undefined} />
      <KpiCard index={4} icon={<AlertTriangle />} label="Failed or stale" value={cov ? (cov.records.failed ?? 0) + (cov.records.stale ?? 0) : undefined} tone={cov && (cov.records.failed || cov.records.stale) ? 'bad' : 'neutral'}
        definition="Backup records whose last job failed or whose last success is older than the policy allows." href={filterLink(base, { status: ['failed', 'stale'] })}
        footnote={cov ? `${cov.records.failed} failed · ${cov.records.stale} stale · ${cov.records.unknown} unknown` : undefined} />
      <KpiCard index={5} icon={<RotateCcw />} label="Restore tests due" value={cov?.restoreDue} tone={cov?.restoreDue ? 'warn' : 'neutral'} definition="Backups whose last verified restore is older than the policy’s restore-test frequency, or never verified." href="/backups/restore-tests" />
    </div>
  );
}

export function FailuresAndGaps({ cov, loading, error, retry }: { cov?: Coverage; loading: boolean; error?: unknown; retry: () => void }) {
  const navigate = useNavigate();
  if (error) return <Panel title="Failures and coverage gaps"><ErrorState error={error} onRetry={retry} /></Panel>;
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Panel title="Failure alerts" description="Failed, missing and stale backups, most urgent first.">
        {loading ? <Skeleton className="h-40 ots-skeleton" /> : !cov?.failures.length ? <EmptyState title="No failing backups" description="No failed, missing or stale backup records in scope." className="py-6" /> : (
          <ul className="divide-y divide-border">
            {cov.failures.map((f) => (
              <li key={f.id} className="flex items-center gap-3 py-2">
                <AlertTriangle className={f.status === 'failed' ? 'size-4 text-danger' : 'size-4 text-warning'} aria-hidden />
                <div className="flex-1 min-w-0">
                  <Link to={`/backups/status/${f.id}`} className="text-sm font-medium hover:text-primary">{f.asset_name}</Link>
                  <div className="text-xs text-muted-foreground truncate">{f.failure_reason ?? (f.last_success_at ? `Last success ${fmtRelative(f.last_success_at)}` : 'Never succeeded')}{f.site_name ? ` · ${f.site_name}` : ''}</div>
                </div>
                <SeverityBadge value={f.criticality} />
                <BackupStatusBadge value={f.status} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Assets without a completed backup" description="Assets requiring backup with no succeeded backup on record (top 100).">
        {loading ? <Skeleton className="h-40 ots-skeleton" /> : (
          <RelatedList rows={cov?.uncovered} href={(r: any) => `/assets/${r.id}`} empty="Every asset requiring backup has a completed backup."
            columns={[
              { key: 'name', label: 'Asset', render: (r: any) => <span className="inline-flex items-center gap-1.5">{r.name}{r.safety_relevant && <SafetyBadge value />}</span> },
              { key: 'criticality', label: 'Criticality', render: (r: any) => <SeverityBadge value={r.criticality} /> },
              { key: 'category_name', label: 'Category' },
              { key: 'statuses', label: 'Known state', render: (r: any) => r.records ? <span className="text-xs">{String(r.statuses ?? 'unknown').split(',').join(', ')}</span> : <Pill tone="bad" icon={false}>No backup record</Pill> },
              { key: 'site_name', label: 'Site' },
            ]} />
        )}
        {cov && cov.uncovered.length > 0 && <button type="button" className="mt-2 text-xs text-primary hover:underline" onClick={() => navigate('/backups/status/new')}>Register a backup record</button>}
      </Panel>
    </div>
  );
}

export function BackupTable({ stateKey, baseFilters, title }: { stateKey: string; baseFilters?: Record<string, unknown>; title: string }) {
  const navigate = useNavigate();
  return (
    <ResourceTable resource="backup_records" stateKey={stateKey} columns={BACKUP_COLUMNS} filters={BACKUP_FILTERS} baseFilters={baseFilters} defaultSort="last_success_at"
      rowHref={(r) => `/backups/status/${r.id}`} exportTitle={title} searchPlaceholder="Search asset or backup ID…"
      rowActions={(r) => [
        { label: 'Open backup', onSelect: () => navigate(`/backups/status/${r.id}`) },
        { label: 'Schedule restore test', perm: 'backups:write', onSelect: () => navigate(`/backups/restore-tests/new?schedule=${r.id}`) },
      ]}
      emptyState={<EmptyState icon={<DatabaseBackup />} title="No backup records" description="Connect a backup platform in Integrations › Backup Systems, or register backups manually. Without records, coverage is unknown — not healthy." />} />
  );
}

/** Register / edit a backup record — full page at /backups/status/new and /backups/status/:id/edit. */
export function BackupFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const prefill = Object.fromEntries(['asset_id', 'policy_id', 'backup_type'].map((k) => [k, params.get(k)]).filter(([, v]) => v));
  return (
    <RecordFormPage resource="backup_records" id={id} fields={BACKUP_FORM}
      initial={id ? undefined : { status: 'unknown', integrity_status: 'unknown', encryption_status: 'unknown', ...prefill }}
      title={id ? 'Edit backup record' : 'Register backup'}
      description={<span className="inline-flex items-start gap-1.5"><Lock className="size-3.5 mt-0.5 shrink-0" />Restore verification cannot be set here — it is derived from a passed restore test.</span>}
      backTo={id ? `/backups/status/${id}` : '/backups/status'}
      crumbs={id ? [{ title: 'Backup', path: `/backups/status/${id}` }, { title: 'Edit' }] : [{ title: 'Register backup' }]}
      sections={[
        { title: 'Asset and policy', description: 'What is backed up and which policy governs it.', fields: ['asset_id', 'policy_id', 'backup_type', 'source', 'owner_id'] },
        { title: 'Last job result', description: 'Unknown results count as not covered.', fields: ['status', 'last_attempt_at', 'last_success_at', 'failure_reason'] },
        { title: 'Storage and protection', fields: ['retention_days', 'storage_ref', 'integrity_status', 'encryption_status'] },
      ]}
      onSaved={(r) => navigate(`/backups/status/${r?.id ?? id}`)} />
  );
}
