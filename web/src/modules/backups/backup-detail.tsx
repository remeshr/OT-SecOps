import { CalendarPlus, Pencil } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { fmtBytes, fmtDate, fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { BACKUP_EVIDENCE_WARNING, BackupStatusBadge, RestoreBadge } from './shared';

export default function BackupDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return (
    <RecordDetail<any>
      resource="backup_records" id={id}
      title={(b) => `${b.asset_name} — ${humanize(b.backup_type)} backup`}
      eyebrow={(b) => `${b.asset_ref} · ${b.category_name ?? 'Uncategorised'} · source: ${b.source}`}
      badges={(b) => <><span className="font-mono text-xs text-muted-foreground">{b.ref}</span><BackupStatusBadge value={b.status} /><RestoreBadge value={b.restore_status} /><SeverityBadge value={b.criticality} /></>}
      status={(b) => <BackupStatusBadge value={b.status} />}
      evidence={{ defaultRestricted: true, warning: BACKUP_EVIDENCE_WARNING }}
      lastObserved={(b) => b.last_attempt_at}
      actions={(rec) => (
        <>
          {rec.permissions.write && <Button variant="outline" onClick={() => navigate(`/backups/status/${rec.data.id}/edit`)}><Pencil className="size-4" />Edit</Button>}
          {rec.permissions.write && <Button onClick={() => navigate(`/backups/restore-tests/new?schedule=${rec.data.id}`)}><CalendarPlus className="size-4" />Schedule restore test</Button>}
        </>
      )}
      summary={(rec) => {
        const b = rec.data;
        return (
          <div className="grid gap-4 md:grid-cols-2">
            <Panel title="Backup completed" actions={<BackupStatusBadge value={b.status} />}>
              <FieldList columns={1} items={[
                { label: 'Last successful backup', value: b.last_success_at ? `${fmtDateTime(b.last_success_at)} (${fmtRelative(b.last_success_at)})` : 'Never confirmed' },
                { label: 'Last attempt', value: b.last_attempt_at ? fmtDateTime(b.last_attempt_at) : null },
                b.failure_reason ? { label: 'Failure reason', value: <span className="text-danger">{b.failure_reason}</span> } : null,
              ]} />
            </Panel>
            <Panel title="Restore verified" actions={<RestoreBadge value={b.restore_status} />}>
              <FieldList columns={1} items={[
                { label: 'Verified at', value: b.restore_verified_at ? `${fmtDateTime(b.restore_verified_at)} (${fmtRelative(b.restore_verified_at)})` : 'Not verified by a restore test' },
                { label: 'How it is set', value: <span className="text-xs text-muted-foreground">Only by recording a passed restore test. A completed backup alone does not prove recoverability.</span> },
              ]} />
            </Panel>
          </div>
        );
      }}
      tabs={[
        {
          key: 'details', label: 'Details', render: (rec) => {
            const b = rec.data;
            return (
              <Panel title="Backup details">
                <FieldList items={[
                  { label: 'Asset', value: b.asset_name }, { label: 'Backup type', value: humanize(b.backup_type) }, { label: 'Source', value: b.source },
                  { label: 'Policy', value: b.policy_name ?? 'No policy assigned' }, { label: 'Retention', value: b.retention_days ? `${b.retention_days} days` : null },
                  { label: 'Storage location reference', value: b.storage_ref },
                  { label: 'Integrity', value: <StatusBadge value={b.integrity_status} /> }, { label: 'Encryption', value: <StatusBadge value={b.encryption_status} /> },
                  { label: 'Size', value: b.size_bytes ? fmtBytes(b.size_bytes) : null }, { label: 'Responsible', value: b.owner_name },
                  { label: 'Days since last success', value: b.days_since_success ?? null },
                ]} />
              </Panel>
            );
          },
        },
        {
          key: 'tests', label: 'Restore tests', count: (rec) => rec.related.tests?.length, render: (rec) => (
            <RelatedList title="Restore tests for this asset" rows={rec.related.tests} empty="No restore test recorded — recoverability is unproven."
              href={(t: any) => `/backups/restore-tests?q=${encodeURIComponent(t.ref)}`}
              columns={[
                { key: 'ref', label: 'Test', className: 'font-mono text-xs' },
                { key: 'scheduled_for', label: 'Scheduled', render: (t: any) => fmtDate(String(t.scheduled_for).slice(0, 10)) },
                { key: 'result', label: 'Result', render: (t: any) => <StatusBadge value={t.result} /> },
                { key: 'performed_at', label: 'Performed', render: (t: any) => (t.performed_at ? fmtDateTime(t.performed_at) : '—') },
                { key: 'actual_restore_minutes', label: 'Restore time', render: (t: any) => (t.actual_restore_minutes != null ? `${t.actual_restore_minutes} min` : '—') },
                { key: 'tester_name', label: 'Tester' },
              ]} />
          ),
        },
      ]}
    />
  );
}
