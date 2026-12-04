import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Pencil, Play, Send, ShieldCheck, XCircle } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { useAction } from '@/hooks/use-resource';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field } from '@/modules/threats/common';
import { newTaskHref } from './task-form';

interface Workflow { label: string; expiresHours: number; customised: boolean; stages: { key: string; name: string; permission: string; role: string | null; eligible: { id: string; name: string; role_name: string }[] }[] }

function ApproversPreview() {
  const wf = useQuery({ queryKey: ['workflow', 'change_request'], queryFn: () => get<Workflow>('/approvals-queue/workflow/change_request'), staleTime: 60_000 });
  if (!wf.data) return <p className="text-sm text-muted-foreground">{wf.isError ? 'Workflow unavailable.' : 'Loading workflow…'}</p>;
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-2">
        {wf.data.stages.map((s, i) => (
          <li key={s.key} className="rounded-lg border border-border px-3 py-2">
            <div className="text-sm font-medium">Stage {i + 1}: {s.name}</div>
            <div className="text-xs text-muted-foreground">Requires {s.permission}{s.role ? ` · role ${humanize(s.role)}` : ''}</div>
            <div className="text-xs mt-1">{s.eligible.length ? s.eligible.map((p) => p.name).join(', ') : <span className="text-danger">No eligible approver other than you — the request cannot complete.</span>}</div>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">Requests expire after {Math.round(wf.data.expiresHours / 24)} days. You cannot approve your own request, and one person cannot approve two stages.</p>
    </div>
  );
}

const TRANSITIONS: Record<string, { to: string; label: string; icon: any; note?: boolean; variant?: 'outline' | 'destructive' }[]> = {
  draft: [{ to: 'cancelled', label: 'Cancel change', icon: XCircle, note: true, variant: 'outline' }],
  submitted: [{ to: 'cancelled', label: 'Cancel change', icon: XCircle, note: true, variant: 'outline' }],
  rejected: [{ to: 'cancelled', label: 'Cancel change', icon: XCircle, note: true, variant: 'outline' }],
  approved: [{ to: 'scheduled', label: 'Mark scheduled', icon: CalendarClock, variant: 'outline' }, { to: 'implementing', label: 'Start implementation', icon: Play }, { to: 'cancelled', label: 'Cancel', icon: XCircle, note: true, variant: 'outline' }],
  scheduled: [{ to: 'implementing', label: 'Start implementation', icon: Play }, { to: 'cancelled', label: 'Cancel', icon: XCircle, note: true, variant: 'outline' }],
  implementing: [{ to: 'completed', label: 'Record completed', icon: ShieldCheck, note: true }, { to: 'failed', label: 'Record failed', icon: AlertTriangle, note: true, variant: 'destructive' }],
};

export default function ChangeDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [transition, setTransition] = useState<{ to: string; label: string } | null>(null);
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const submit = useAction(`/change-requests/${id}/submit`, { invalidate: ['change_requests', 'approvals'], success: 'Submitted for approval — approvers have been notified' });
  const move = useAction<{ to: string; note?: string }>(`/change-requests/${id}/transition`, { invalidate: ['change_requests'], success: (r: any) => `Change is now ${humanize(r.status)}`, onSuccess: () => setNote('') });

  return (
    <RecordDetail<any>
      resource="change_requests" id={id}
      title={(c) => c.title}
      eyebrow={(c) => `${humanize(c.category)} ${humanize(c.change_type)} change · requested by ${c.requested_by_name ?? 'unknown'}`}
      badges={(c) => <><span className="font-mono text-xs text-muted-foreground">{c.ref}</span><StatusBadge value={c.status} />{c.approval_status && <StatusBadge value={c.approval_status} label={`Approval ${humanize(c.approval_status).toLowerCase()}`} />}<SeverityBadge value={c.risk_level} prefix="Risk" /></>}
      owner={(c) => c.requested_by_name}
      actions={(rec) => {
        const c = rec.data;
        if (!rec.permissions.write) return null;
        return (
          <>
            {['draft', 'rejected', 'submitted', 'approved', 'scheduled'].includes(c.status) && <Button variant="outline" onClick={() => navigate(`/tasks/changes/${id}/edit`)}><Pencil className="size-4" />Edit</Button>}
            {['draft', 'rejected'].includes(c.status) && <Button onClick={() => { setMissing([]); submit.mutate({}, { onError: (e: any) => setMissing(Object.values(e?.details?.fields ?? {})) }); }} disabled={submit.isPending}><Send className="size-4" />{submit.isPending ? 'Submitting…' : 'Submit for approval'}</Button>}
            {(TRANSITIONS[c.status] ?? []).map((t) => (
              <Button key={t.to} variant={t.variant ?? 'primary'} onClick={() => (t.note ? (setNote(''), setTransition(t)) : move.mutate({ to: t.to }))} disabled={move.isPending}><t.icon className="size-4" />{t.label}</Button>
            ))}
          </>
        );
      }}
      summary={(rec) => {
        const c = rec.data;
        const invalidated = c.approval_status === 'invalidated' && ['draft', 'implementing'].includes(c.status);
        return (
          <>
            <ActionPanel open={!!transition} onOpenChange={(o) => !o && setTransition(null)} title={transition?.label ?? ''} description={`${c.ref} · ${c.title}`}
              submitLabel="Confirm" disabled={note.trim().length < 5} destructive={transition?.to === 'failed'}
              onSubmit={() => move.mutateAsync({ to: transition!.to, note })}>
              <Field label="Outcome note" htmlFor="tr-note" required help="At least 5 characters.">
                <Textarea id="tr-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened, validation results, follow-up…" />
              </Field>
            </ActionPanel>
            {invalidated && (
              <div role="alert" className="flex items-start gap-3 rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger">
                <AlertTriangle className="size-4 mt-0.5 shrink-0" />
                <div><div className="font-semibold">Approval invalidated by changes — resubmit</div>
                  <div className="text-xs opacity-90">A material field (scope, plans, window or assets) changed after the request was submitted or approved. The previous approval no longer covers this plan{c.status === 'implementing' ? '; stop and re-approve before continuing.' : '.'}</div></div>
              </div>
            )}
            {missing.length > 0 && <div role="alert" className="rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning"><div className="font-semibold">Complete the change request before submitting</div><ul className="list-disc ps-5 text-xs mt-1">{missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
            {c.status === 'submitted' && <div role="status" className="rounded-lg border border-info/25 bg-info-soft px-4 py-3 text-sm text-info">Awaiting approval. Editing scope, plans, window or assets now will invalidate the pending request.</div>}
            {c.status === 'approved' && <div role="status" className="rounded-lg border border-success/25 bg-success-soft px-4 py-3 text-sm text-success">Approved for the plan shown below. Implementation re-verifies the approval fingerprint before it can start.</div>}
          </>
        );
      }}
      tabs={[
        {
          key: 'plan', label: 'Plan', render: (rec) => {
            const c = rec.data;
            return (
              <div className="flex flex-col gap-5">
                <Panel title="Change plan">
                  <FieldList items={[
                    { label: 'Scope', value: c.scope, wide: true }, { label: 'Reason', value: c.reason, wide: true }, { label: 'Operational impact', value: c.impact, wide: true },
                    { label: 'Implementation plan', value: c.implementation_plan && <span className="whitespace-pre-wrap">{c.implementation_plan}</span>, wide: true },
                    { label: 'Validation', value: c.validation_plan && <span className="whitespace-pre-wrap">{c.validation_plan}</span>, wide: true },
                    { label: 'Recovery / back-out plan', value: c.recovery_plan && <span className="whitespace-pre-wrap">{c.recovery_plan}</span>, wide: true },
                  ]} />
                </Panel>
                <Panel title="Maintenance window">
                  {rec.related.window ? (
                    <FieldList items={[
                      { label: 'Window', value: `${rec.related.window.ref ?? ''} ${rec.related.window.title}` },
                      { label: 'Kind', value: <StatusBadge value={rec.related.window.kind} tone={rec.related.window.kind === 'blackout' ? 'bad' : undefined} /> },
                      { label: 'Starts', value: fmtDateTime(rec.related.window.starts_at, rec.related.window.site_timezone, true) },
                      { label: 'Ends', value: fmtDateTime(rec.related.window.ends_at, rec.related.window.site_timezone, true) },
                      { label: 'Production constraints', value: rec.related.window.production_constraints, wide: true },
                    ]} />
                  ) : <p className="text-sm text-warning">No maintenance window selected. A window is required before the change can be scheduled.</p>}
                </Panel>
              </div>
            );
          },
        },
        {
          key: 'assets', label: 'Assets & dependencies', count: (rec) => rec.related.assets?.length, render: (rec) => (
            <div className="flex flex-col gap-5">
              <RelatedList title="Affected assets" rows={rec.related.assets} href={(a: any) => `/assets/${a.id}`} empty="No assets selected."
                columns={[{ key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'name', label: 'Asset' }, { key: 'criticality', label: 'Criticality', render: (a: any) => <span className="inline-flex gap-1"><SeverityBadge value={a.criticality} />{a.safety_relevant && <SafetyBadge value />}</span> }, { key: 'zone_name', label: 'Zone' }, { key: 'site_name', label: 'Site' }]} />
              <RelatedList title="Dependency impact" rows={rec.related.dependencies} empty="No documented or observed dependencies for these assets. Unknown dependencies are not evidence of none."
                columns={[{ key: 'source_name', label: 'Source' }, { key: 'kind', label: 'Relationship', render: (d: any) => humanize(d.kind) }, { key: 'target_name', label: 'Target' },
                  { key: 'target_criticality', label: 'Target criticality', render: (d: any) => <span className="inline-flex gap-1"><SeverityBadge value={d.target_criticality} />{d.target_safety && <SafetyBadge value />}</span> }]} />
            </div>
          ),
        },
        {
          key: 'approval', label: 'Approval', count: (rec) => rec.related.approvals?.length, render: (rec) => {
            const latest = rec.related.approvals?.[0];
            return (
              <div className="flex flex-col gap-5">
                {latest ? <ApprovalPanel approvalId={latest.id} /> : <Panel title="Approvers preview" description="The change will go through these stages when submitted."><ApproversPreview /></Panel>}
                {latest && ['draft', 'rejected'].includes(rec.data.status) && <Panel title="Approvers preview" description="A new submission will go through these stages."><ApproversPreview /></Panel>}
                <RelatedList title="Approval history" rows={rec.related.approvals} href={(a: any) => `/tasks/approvals/${a.id}`} empty="Not submitted yet."
                  columns={[{ key: 'ref', label: 'Approval', className: 'font-mono text-xs' }, { key: 'status', label: 'Outcome', render: (a: any) => <StatusBadge value={a.status} /> }, { key: 'current_stage_name', label: 'Stage reached' }, { key: 'created_at', label: 'Submitted', render: (a: any) => fmtDateTime(a.created_at) }]} />
              </div>
            );
          },
        },
      ]}
      aside={(rec) => (
        <>
          <Panel title="Linked records">
            <p className="text-xs text-muted-foreground">Create a task for an implementation step — it is linked to this change automatically.</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => navigate(newTaskHref({ initial: { type: 'change', site_id: rec.data.site_id }, links: [{ type: 'change_request', id: rec.data.id, label: `${rec.data.ref} ${rec.data.title}` }], returnTo: `/tasks/changes/${rec.data.id}` }))}>New task</Button>
          </Panel>
        </>
      )}
    />
  );
}
