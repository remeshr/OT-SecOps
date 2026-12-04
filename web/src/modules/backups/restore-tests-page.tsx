import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ClipboardCheck, LayoutList, Plus, RotateCcw } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RecordFormPage } from '@/components/app/form-page';
import { ActionPanel } from '@/modules/threats/common';
import { get } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useAction, useRecord } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { EnumSelect } from '@/components/app/pickers';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { MonthCalendar, monthRange } from '@/modules/tasks/month-calendar';
import { isoDay } from '@/modules/tasks/lib';

const SCHEDULE_FORM: FormField[] = [
  { key: 'asset_id', label: 'Asset', required: true },
  { key: 'backup_record_id', label: 'Backup to restore', help: 'Restore verification is recorded on this backup when the test passes.' },
  { key: 'scheduled_for', label: 'Scheduled date', required: true },
  { key: 'tester_id', label: 'Tester' },
  { key: 'environment', placeholder: 'e.g. Test bench, spare controller, isolated VM' },
];

const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'Test', kind: 'mono', width: 100 },
  { key: 'asset_name', label: 'Asset', kind: 'title', width: 220, sub: (r) => [r.asset_ref, r.backup_ref ? `backup ${r.backup_ref}` : 'no backup linked'].join(' · ') },
  { key: 'scheduled_for', label: 'Scheduled', width: 130, sortable: true, render: (r) => {
    const overdue = r.result === 'scheduled' && String(r.scheduled_for).slice(0, 10) < isoDay(new Date());
    return <span className={cn('tabular', overdue && 'text-danger font-medium')}>{fmtDate(String(r.scheduled_for).slice(0, 10))}{overdue ? ' · overdue' : ''}</span>;
  } },
  { key: 'result', label: 'Result', kind: 'status', width: 150 },
  { key: 'performed_at', label: 'Performed', kind: 'datetime', width: 150 },
  { key: 'actual_restore_minutes', label: 'Restore time', width: 110, render: (r) => r.actual_restore_minutes != null ? <span className="tabular">{r.actual_restore_minutes} min</span> : <span className="text-muted-foreground">—</span> },
  { key: 'tester_name', label: 'Tester', kind: 'user', width: 150 },
  { key: 'environment', label: 'Environment', width: 160 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'findings', label: 'Findings / evidence', hidden: true },
];

/** Inline panel to record the result of a scheduled restore test (shown above the list, no pop-up). */
function ResultPanel({ test, onClose }: { test: any | null; onClose: () => void }) {
  const [result, setResult] = useState<string | null>('passed');
  const [findings, setFindings] = useState('');
  const [minutes, setMinutes] = useState('');
  const [env, setEnv] = useState('');
  const [performed, setPerformed] = useState('');
  const act = useAction(`/restore-tests/${test?.id}/result`, { invalidate: ['restore_tests', 'backup_records'], success: 'Restore test result recorded' });
  useEffect(() => {
    if (test) { setResult('passed'); setFindings(''); setMinutes(''); setEnv(test.environment ?? ''); const d = new Date(); d.setSeconds(0, 0); setPerformed(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)); }
  }, [test]);
  return (
    <ActionPanel open={!!test} onOpenChange={(o) => !o && onClose()} wide title="Record restore test result"
      description={<>{test?.ref} · {test?.asset_name}{test?.backup_ref ? ` · backup ${test.backup_ref}` : ''}</>}
      submitLabel="Record result" disabled={result !== 'cancelled' && findings.trim().length < 10}
      onSubmit={() => act.mutateAsync({ result, findings: findings || undefined, actual_restore_minutes: minutes === '' ? null : Number(minutes), environment: env || undefined, performed_at: result !== 'cancelled' && performed ? new Date(performed).toISOString() : undefined })}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-1.5"><Label htmlFor="rt-result">Result</Label>
          <EnumSelect id="rt-result" value={result} onChange={setResult} options={[{ value: 'passed', label: 'Passed' }, { value: 'passed_with_issues', label: 'Passed with issues' }, { value: 'failed', label: 'Failed' }, { value: 'cancelled', label: 'Cancelled (not performed)' }]} /></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="rt-min">Actual restore time (minutes)</Label><Input id="rt-min" type="number" min={0} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="rt-when">Performed at</Label><Input id="rt-when" type="datetime-local" value={performed} onChange={(e) => setPerformed(e.target.value)} disabled={result === 'cancelled'} /></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="rt-env">Environment</Label><Input id="rt-env" value={env} onChange={(e) => setEnv(e.target.value)} /></div>
      </div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="rt-find">Findings and evidence {result !== 'cancelled' && '(required)'}</Label>
        <Textarea id="rt-find" rows={4} value={findings} onChange={(e) => setFindings(e.target.value)} placeholder="What was restored, how it was validated (checksum, logic compare, HMI check), issues found. Attach logs on the backup’s Evidence tab." /></div>
      {test && !test.backup_record_id && <p className="text-xs text-warning">No backup is linked to this test, so no backup will be marked “restore verified”.</p>}
      <p className="text-xs text-muted-foreground">A passed result marks the linked backup “restore verified”; a failed result marks it “restore failed” and notifies the responsible person.</p>
    </ActionPanel>
  );
}

function CalendarTab() {
  const navigate = useNavigate();
  const [month, setMonth] = useState(new Date());
  const { fromIso, toIso } = monthRange(month);
  const q = useQuery({ queryKey: ['r', 'restore_tests', 'calendar', fromIso], queryFn: () => get<any[]>('/restore-tests/calendar', { from: fromIso, to: toIso }) });
  const items = useMemo(() => (q.data ?? []).map((t) => {
    const day = String(t.scheduled_for).slice(0, 10);
    const overdue = t.result === 'scheduled' && day < isoDay(new Date());
    return { id: t.id, day, label: t.asset_name, title: `${t.ref} · ${t.asset_name} · ${t.result}`, tone: (overdue ? 'bad' : t.result === 'scheduled' ? 'info' : t.result === 'failed' ? 'bad' : t.result === 'cancelled' ? 'neutral' : 'good') as any, onSelect: () => navigate(`/backups/restore-tests?q=${encodeURIComponent(t.ref)}`) };
  }), [q.data, navigate]);
  return <Card className="p-4">{q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <MonthCalendar month={month} onMonthChange={setMonth} items={items} loading={q.isFetching} />}</Card>;
}

export default function RestoreTestsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = params.get('layout') === 'calendar' ? 'calendar' : 'table';
  const [recordFor, setRecordFor] = useState<any | null>(null);
  // Legacy deep links (?create=1 / ?schedule=<backup id>) now open the schedule page.
  const legacy = params.get('create') === '1' || !!params.get('schedule');
  useEffect(() => {
    if (!legacy) return;
    const q = new URLSearchParams();
    for (const k of ['schedule', 'asset_id']) { const v = params.get(k); if (v) q.set(k, v); }
    const qs = q.toString();
    navigate(`/backups/restore-tests/new${qs ? `?${qs}` : ''}`, { replace: true });
  }, [legacy]); // eslint-disable-line react-hooks/exhaustive-deps
  const setLayout = (v: string | null) => { const p = new URLSearchParams(params); if (v) p.set('layout', v); else p.delete('layout'); setParams(p, { replace: true }); };
  return (
    <Page title="Restore Testing" description="Scheduled restore tests and their results. A passed test is the only way a backup becomes “restore verified”."
      actions={can('backups:write') && <Button onClick={() => navigate('/backups/restore-tests/new')}><Plus className="size-4" />Schedule restore test</Button>}>
      <ResultPanel test={recordFor} onClose={() => setRecordFor(null)} />
      <div className="inline-flex self-start rounded-md border border-input overflow-hidden text-sm" role="group" aria-label="View">
        {([['table', 'List', LayoutList], ['calendar', 'Calendar', CalendarDays]] as const).map(([k, l, Icon], i) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setLayout(k === 'table' ? null : k)} className={cn('h-8 px-3 inline-flex items-center gap-1.5 hover:bg-accent', i && 'border-s border-input', view === k && 'bg-accent text-primary font-medium')}><Icon className="size-4" />{l}</button>
        ))}
      </div>
      {view === 'calendar' ? <CalendarTab /> : (
        <ResourceTable resource="restore_tests" columns={COLUMNS} defaultSort="-scheduled_for" exportTitle="Restore tests" searchPlaceholder="Search test ID or asset…"
          filters={[{ key: 'result' }, { key: 'site_id', label: 'Site' }, { key: 'tester_id', label: 'Tester' }, { key: 'scheduled_for', kind: 'daterange' }]}
          onRowClick={(r) => (r.result === 'scheduled' && can('backups:write') ? setRecordFor(r) : r.backup_record_id ? navigate(`/backups/status/${r.backup_record_id}?tab=tests`) : undefined)}
          rowActions={(r) => [
            { label: 'Record result…', icon: ClipboardCheck, perm: 'backups:write', hidden: (x) => x.result !== 'scheduled', onSelect: () => setRecordFor(r) },
            { label: 'Open backup', icon: RotateCcw, hidden: (x) => !x.backup_record_id, onSelect: () => navigate(`/backups/status/${r.backup_record_id}`) },
          ]}
          emptyState={<EmptyState icon={<RotateCcw />} title="No restore tests yet" description="Without restore tests, no backup is proven recoverable. Schedule tests for critical and safety-relevant assets first."
            action={can('backups:write') && <Button onClick={() => navigate('/backups/restore-tests/new')}><Plus className="size-4" />Schedule restore test</Button>} />} />
      )}
    </Page>
  );
}

const defaultDate = () => { const d = new Date(); d.setDate(d.getDate() + 14); return isoDay(d); };

/** Schedule a restore test — /backups/restore-tests/new (?schedule=<backup id> prefills asset and backup). */
export function RestoreTestSchedulePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const scheduleFor = params.get('schedule');
  const backup = useRecord<any>('backup_records', scheduleFor ?? undefined);
  if (scheduleFor && backup.isLoading) return <PageSkeleton />;
  const prefill = scheduleFor && backup.data ? { asset_id: backup.data.data.asset_id, backup_record_id: scheduleFor } : params.get('asset_id') ? { asset_id: params.get('asset_id') } : {};
  return (
    <RecordFormPage resource="restore_tests" fields={SCHEDULE_FORM} title="Schedule restore test" submitLabel="Schedule test"
      description="The test is recorded as scheduled; record its result from Restore Testing once performed."
      backTo="/backups/restore-tests" crumbs={[{ title: 'Schedule test' }]}
      initial={{ scheduled_for: defaultDate(), tester_id: user?.id, result: 'scheduled', ...prefill }}
      sections={[
        { title: 'What to restore', fields: ['asset_id', 'backup_record_id'] },
        { title: 'When and where', fields: ['scheduled_for', 'tester_id', 'environment'] },
      ]}
      onSaved={() => navigate('/backups/restore-tests')} />
  );
}
