import { useEffect, useState } from 'react';
import { CalendarClock, Pause, Pencil, Play, Plus, Send, Trash2 } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, patch, post } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useDeleteRecord, useInvalidate } from '@/hooks/use-resource';
import { useLive } from '@/providers/live-events';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { ConfirmStrip } from '@/components/app/form-page';
import { CUSTOM_TYPE, describeFrequency } from './schedule-form-page';
import type { ScheduleRow } from './types';
import { useCatalog } from './use-reports';

function LastStatus({ r }: { r: ScheduleRow }) {
  if (!r.last_status) return <span className="text-muted-foreground text-xs">Not run yet</span>;
  const failed = /^failed|run failed|no longer/i.test(r.last_status);
  const simulated = /simulated/i.test(r.last_status);
  return (
    <span className="flex flex-col gap-0.5 min-w-0">
      <Pill tone={failed ? 'bad' : simulated ? 'warn' : 'good'} className="self-start">{failed ? 'Failed' : simulated ? 'Simulated delivery' : 'Delivered'}</Pill>
      <span className="text-[0.6875rem] text-muted-foreground truncate" title={r.last_status}>{r.last_status}</span>
    </span>
  );
}

export default function ScheduledPage() {
  const { can, user } = useAuth();
  const { trackJob } = useLive();
  const cat = useCatalog();
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Legacy deep links (?create=1&type=…) now open the schedule page.
  useEffect(() => {
    if (params.get('create') !== '1') return;
    const p = new URLSearchParams(params); p.delete('create');
    navigate(`/reports/scheduled/new?${p.toString()}`, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [confirm, setConfirm] = useState<ScheduleRow | null>(null);
  const del = useDeleteRecord('report_schedules', () => setConfirm(null));
  const typeName = (k: string) => (k === CUSTOM_TYPE ? 'Custom report' : cat.data?.find((t) => t.key === k)?.name ?? k);
  const edit = (r: ScheduleRow) => navigate(`/reports/scheduled/${r.id}/edit`);
  const canManage = (r: ScheduleRow) => can('reports:write') && (r.owner_id === user?.id || can('reports:admin'));

  const runNow = async (r: ScheduleRow) => {
    try { const res = await post<{ job: { id: string; title: string } }>(`/reports/schedules/${r.id}/run`); trackJob(res.job); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const setStatus = async (r: ScheduleRow, status: 'active' | 'paused') => {
    try { await patch(`/r/report_schedules/${r.id}`, { status }); toast.success(status === 'paused' ? 'Schedule paused' : 'Schedule resumed — next run recalculated'); invalidate('report_schedules'); }
    catch (e) { toast.error(errorMessage(e)); }
  };

  const columns: ColumnSpec<ScheduleRow>[] = [
    { key: 'name', label: 'Schedule', kind: 'title', width: 260, sub: (r) => typeName(r.report_type) },
    { key: 'frequency', label: 'Runs', width: 260, render: (r) => <span className="text-xs">{describeFrequency(r)}</span> },
    { key: 'next_run_at', label: 'Next run', kind: 'datetime', width: 160, render: (r) => (r.status === 'paused' ? <span className="text-xs text-muted-foreground">Paused</span> : r.next_run_at ? <span className="text-xs" title={r.next_run_at}>{new Date(r.next_run_at).toLocaleString(undefined, { timeZone: r.timezone, dateStyle: 'medium', timeStyle: 'short' })} <span className="text-muted-foreground">{r.timezone}</span></span> : <span className="text-xs text-muted-foreground">Calculating…</span>) },
    { key: 'last_status', label: 'Last run', width: 240, render: (r) => <span className="flex flex-col gap-0.5"><LastStatus r={r} />{r.last_run_at && <span className="text-[0.6875rem] text-muted-foreground">{fmtRelative(r.last_run_at)}</span>}</span> },
    { key: 'status', label: 'Status', kind: 'status', width: 110 },
    { key: 'formats', label: 'Formats', width: 110, render: (r) => <span className="text-xs">{r.formats.map((f) => ({ xlsx: 'Excel', docx: 'Word' } as Record<string, string>)[f] ?? f.toUpperCase()).join(' + ')}</span> },
    { key: 'recipients', label: 'Recipients', kind: 'tags', width: 220 },
    { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
    { key: 'template_name', label: 'Template', hidden: true },
    { key: 'link_expiry_days', label: 'Link expiry (days)', kind: 'number', hidden: true },
  ];

  return (
    <Page title="Scheduled Reports" description="Reports generated automatically and emailed to recipients. Each run uses the owner’s current permissions; demo organisations simulate email delivery and say so."
      actions={can('reports:write') && <Button asChild><Link to="/reports/scheduled/new"><Plus className="size-4" />Schedule report</Link></Button>}>
      <ConfirmStrip open={!!confirm} message={<>Delete the schedule “{confirm?.name}”? Previously generated files are kept until they expire.</>} confirmLabel="Delete schedule"
        busy={del.isPending} onCancel={() => setConfirm(null)} onConfirm={() => confirm && del.mutate(confirm.id)} />
      <ResourceTable<ScheduleRow>
        resource="report_schedules"
        columns={columns}
        filters={[{ key: 'status' }, { key: 'frequency' }, { key: 'report_type', label: 'Report type', kind: 'enum', options: [{ value: CUSTOM_TYPE, label: 'Custom report' }, ...(cat.data ?? []).filter((t) => !t.hidden).map((t) => ({ value: t.key, label: t.name }))] }]}
        defaultSort="next_run_at"
        searchPlaceholder="Search schedules…"
        exportTitle="Scheduled reports"
        selectable={false}
        onRowClick={(r) => canManage(r) && edit(r)}
        rowActions={(r) => [
          { label: 'Run now', icon: Send, onSelect: () => runNow(r), hidden: () => !canManage(r) },
          { label: 'Edit', icon: Pencil, onSelect: () => edit(r), hidden: () => !canManage(r) },
          { label: 'Pause', icon: Pause, onSelect: () => setStatus(r, 'paused'), hidden: () => !canManage(r) || r.status === 'paused' },
          { label: 'Resume', icon: Play, onSelect: () => setStatus(r, 'active'), hidden: () => !canManage(r) || r.status !== 'paused' },
          { label: 'Delete', icon: Trash2, destructive: true, onSelect: () => { setConfirm(r); window.scrollTo({ top: 0, behavior: 'smooth' }); }, hidden: () => !canManage(r) },
        ]}
        emptyState={
          <EmptyState icon={<CalendarClock />} title="No scheduled reports"
            description="Schedule recurring reports for executives, site managers or auditors."
            guidance={['Choose a report type or one of your templates.', 'Set frequency, time and timezone — runs are calculated in that timezone.', 'Recipients receive an expiring link; downloads re-check permissions.']}
            action={can('reports:write') && <Button asChild><Link to="/reports/scheduled/new"><Plus className="size-4" />Schedule report</Link></Button>} />
        }
      />
      {!can('reports:write') && <p className="text-xs text-muted-foreground">Creating and changing schedules requires the Reports “Create & edit” permission.</p>}
    </Page>
  );
}
