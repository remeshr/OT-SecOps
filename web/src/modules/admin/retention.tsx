import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Gavel, Play, ScrollText, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtNumber, humanize } from '@/lib/format';
import { useLive } from '@/providers/live-events';
import { ConfirmStrip } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Callout, LastUpdated, NumberInput, ReadOnlyNotice, SaveBar, SettingRow, SettingsCard, SettingsSkeletonRows, ToggleRow, useHashScroll, useSettingForm } from './settings-kit';

interface Retention { auditLogDays: number; exportDays: number; aiConversationDays: number; jobHistoryDays: number; observationDays: number; emailLogDays: number; notificationDays: number; legalHold: boolean; legalHoldReason?: string; allowAuditPurge: boolean }
interface Preview { counts: Record<string, number>; lastRun: { id: string; status: string; result?: any; error?: string; created_at: string; finished_at?: string } | null }

const PERIODS: { key: keyof Retention; label: string; help: string; min: number; max: number; count: string }[] = [
  { key: 'exportDays', label: 'Export & report files', help: 'Generated PDF/Excel files and their stored objects. Download links expire sooner.', min: 1, max: 365, count: 'exportFiles' },
  { key: 'jobHistoryDays', label: 'Background job history', help: 'Finished, failed and cancelled jobs.', min: 7, max: 3650, count: 'jobs' },
  { key: 'aiConversationDays', label: 'AI conversations', help: 'Also editable in AI Configuration.', min: 1, max: 3650, count: 'aiConversations' },
  { key: 'observationDays', label: 'Raw asset observations', help: 'Per-sighting discovery records. Asset records themselves are kept.', min: 30, max: 3650, count: 'observations' },
  { key: 'emailLogDays', label: 'Email delivery log', help: 'Recipient, subject and outcome only — bodies are never stored.', min: 30, max: 3650, count: 'emailLog' },
  { key: 'notificationDays', label: 'Read notifications', help: 'Unread notifications are kept.', min: 30, max: 3650, count: 'notifications' },
];

export default function RetentionPage() {
  const qc = useQueryClient();
  const { trackJob } = useLive();
  const form = useSettingForm<Retention>('retention');
  const preview = useQuery({ queryKey: ['admin', 'retention-preview'], queryFn: () => get<Preview>('/admin/retention/preview') });
  const [confirmRun, setConfirmRun] = useState(false);
  const run = useMutation({
    mutationFn: () => post<{ job: { id: string; title: string } }>('/admin/retention/run', {}),
    onSuccess: (r) => { trackJob(r.job); toast.info('Retention job queued'); setTimeout(() => qc.invalidateQueries({ queryKey: ['admin', 'retention-preview'] }), 4000); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = form.draft;
  const ro = form.readOnly;
  useHashScroll(form.ready);
  const counts = preview.data?.counts ?? {};
  const last = preview.data?.lastRun;
  const deleted = last?.result?.deleted as Record<string, number> | undefined;

  return (
    <Page title="Data Retention & Privacy" description="How long operational data is kept. A daily retention job deletes data past these periods unless a legal hold is active." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {!form.ready ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5 max-w-5xl">
          <SettingsCard id="ret-hold" title="Legal hold" icon={<Gavel />} description="Suspends every deletion, including the scheduled job, until released.">
            <ToggleRow id="ret-hold-toggle" label="Legal hold active" checked={d.legalHold} onChange={(v) => form.set('legalHold', v)} disabled={ro} help="Use during investigations, litigation or regulatory enquiries." />
            {d.legalHold && (
              <SettingRow label="Reason" help="Recorded in the audit log." error={form.errors.legalHoldReason}>
                <Input value={d.legalHoldReason ?? ''} onChange={(e) => form.set('legalHoldReason', e.target.value)} maxLength={500} disabled={ro} placeholder="e.g. Incident INC-00012 investigation" />
              </SettingRow>
            )}
          </SettingsCard>

          <SettingsCard id="ret-periods" title="Retention periods" icon={<Archive />} description="Counts show what the next run would delete with the saved settings.">
            {PERIODS.map((p) => (
              <SettingRow key={p.key} label={p.label} help={p.help} error={form.errors[p.key]}>
                <div className="flex flex-wrap items-center gap-3">
                  <NumberInput value={d[p.key] as number} onChange={(v) => form.set(p.key, v)} min={p.min} max={p.max} suffix="days" disabled={ro} />
                  <span className="text-xs text-muted-foreground tabular">{preview.data ? `${fmtNumber(counts[p.count] ?? 0)} eligible now` : ''}</span>
                </div>
              </SettingRow>
            ))}
          </SettingsCard>

          <SettingsCard id="ret-audit" title="Audit log" icon={<ScrollText />} description="Audit events are append-only. Purging is off unless explicitly allowed, and never below 365 days.">
            <SettingRow label="Audit log retention" error={form.errors.auditLogDays}>
              <NumberInput value={d.auditLogDays} onChange={(v) => form.set('auditLogDays', v)} min={365} max={3650} suffix="days (minimum 365)" disabled={ro} />
            </SettingRow>
            <ToggleRow id="ret-audit-purge" label="Allow purging audit events older than the retention period" checked={!!d.allowAuditPurge} onChange={(v) => form.set('allowAuditPurge', v)} disabled={ro}
              help={`When off, audit events are kept indefinitely. ${preview.data && d.allowAuditPurge ? `${fmtNumber(counts.auditEvents ?? 0)} events are currently eligible.` : ''}`} />
          </SettingsCard>

          <SettingsCard id="ret-run" title="Retention job" icon={<Trash2 />} description="Runs daily after 02:00 UTC. You can also run it now with the saved settings."
            actions={!ro && <Button size="sm" variant="outline" onClick={() => setConfirmRun(true)} disabled={run.isPending || form.dirty}><Play className="size-3.5" />Run now</Button>}>
            <div className="px-5 py-4 text-sm">
              <ConfirmStrip open={confirmRun} message="Run the retention job now? Eligible data is permanently deleted." confirmLabel="Run retention job" busy={run.isPending}
                onConfirm={() => run.mutate(undefined, { onSettled: () => setConfirmRun(false) })} onCancel={() => setConfirmRun(false)} />
              {confirmRun && <div className="h-3" />}
              {d.legalHold && <Callout tone="warn" className="mb-3">A legal hold is active: the job records a skipped run and deletes nothing.</Callout>}
              {last ? (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">Last run</span><StatusBadge value={last.status} /><span className="text-xs text-muted-foreground">{fmtDateTime(last.finished_at ?? last.created_at)}</span></div>
                  {last.result?.skipped && <p className="text-xs text-warning">Skipped: {humanize(last.result.skipped)}</p>}
                  {deleted && <p className="text-xs text-muted-foreground">Deleted: {Object.entries(deleted).map(([k, v]) => `${humanize(k.replace(/([A-Z])/g, '_$1').toLowerCase())} ${fmtNumber(v)}`).join(' · ')}</p>}
                  {last.error && <p className="text-xs text-danger">{last.error}</p>}
                </div>
              ) : <p className="text-muted-foreground">The job has not run yet.</p>}
            </div>
          </SettingsCard>
        </div>
      )}
      <SaveBar form={form} />
    </Page>
  );
}
