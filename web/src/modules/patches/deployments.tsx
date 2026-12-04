import { useEffect, useState } from 'react';
import { Ban, CheckCircle2, ClipboardCheck, Pause, Pencil, Play, Plus, RotateCcw, Rocket, Send, XCircle } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAction, useRecord, type RecordResult } from '@/hooks/use-resource';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { Page } from '@/components/app/page';
import { FieldList, Panel, RecordDetail } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, SimulatedBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { EnumSelect } from '@/components/app/pickers';
import { ActionPanel, Field, Notice } from '../vulnerabilities/kit';
import { ChangePlanReview, usePlanCheck, type DeploymentRecord } from './plan';
import { DEP_ACTIVE, updateTypeLabel } from './shared';

export const DEP_COLUMNS: ColumnSpec<DeploymentRecord>[] = [
  { key: 'ref', label: 'Deployment', kind: 'mono', width: 110 },
  { key: 'title', label: 'Title', kind: 'title', width: 300, sub: (r) => `${r.patch_ref} · ${updateTypeLabel(r.update_type)}` },
  { key: 'status', label: 'Status', width: 170, render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge value={r.status} />{r.simulated && <SimulatedBadge />}</span> },
  { key: 'progress', label: 'Targets', width: 170, render: (r) => (
    <span className="flex flex-col gap-1 min-w-28"><span className="text-xs tabular">{r.succeeded_count}/{r.target_count} done{r.failed_count ? <span className="text-danger"> · {r.failed_count} failed</span> : ''}</span>
      <Progress value={r.target_count ? (r.succeeded_count / r.target_count) * 100 : 0} className="h-1.5" aria-label={`${r.succeeded_count} of ${r.target_count} targets complete`} /></span>
  ) },
  { key: 'method', label: 'Method', kind: 'status', width: 140 },
  { key: 'approval_status', label: 'Approval', width: 120, render: (r) => <StatusBadge value={r.approval_status ?? (r.status === 'draft' ? 'not_requested' : null)} /> },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'window_title', label: 'Window', width: 220, sub: undefined, render: (r) => r.window_title ? <span className="flex flex-col"><span className="truncate">{r.window_title}</span><span className="text-[0.6875rem] text-muted-foreground">{fmtDateTime(r.window_start)}</span></span> : <span className="text-muted-foreground">—</span> },
  { key: 'started_at', label: 'Started', kind: 'datetime', width: 150 },
  { key: 'finished_at', label: 'Finished', kind: 'datetime', width: 150 },
  { key: 'change_ref', label: 'Change request', kind: 'mono', width: 130, hidden: true },
  { key: 'created_by_name', label: 'Created by', kind: 'user', width: 150, hidden: true },
];

export function DeploymentsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <Page title="Deployment Status" description="Queued, running, paused and finished deployments with per-asset results. Demo-organisation executions are simulated and labelled."
      actions={can('patches:write') && <Button onClick={() => navigate('/patches/deployments/new')}><Plus className="size-4" />Plan deployment</Button>}>
      <ResourceTable<DeploymentRecord> resource="deployments" columns={DEP_COLUMNS} defaultSort="-created_at" rowHref={(r) => `/patches/deployments/${r.id}`} refetchInterval={10_000}
        filters={[{ key: 'status' }, { key: 'method' }, { key: 'approval_status' }, { key: 'update_type' }, { key: 'site_id', label: 'Site' }, { key: 'simulated' }, { key: 'patch_id', label: 'Update', kind: 'ref', resource: 'patches' }]}
        searchPlaceholder="Search deployment, update…" exportTitle="Deployments" selectable={false}
        emptyState={<EmptyState icon={<Rocket />} title="No deployments" description="Plan a deployment from a validated update. It needs targets, a maintenance window, a rollback plan and approval." action={can('patches:write') && <Button onClick={() => navigate('/patches/deployments/new')}><Plus className="size-4" />Plan deployment</Button>} />} />
    </Page>
  );
}

function ConfirmTargetPanel({ dep, t, open, onOpenChange, className }: { dep: DeploymentRecord; t: any; open: boolean; onOpenChange: (o: boolean) => void; className?: string }) {
  const steps: string[] = dep.plan?.steps ?? [];
  const [done, setDone] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<'succeeded' | 'failed'>('succeeded');
  const [post, setPost] = useState('');
  const [notes, setNotes] = useState('');
  useEffect(() => { if (open) { setDone([]); setOutcome('succeeded'); setPost(''); setNotes(''); } }, [open]);
  const act = useAction(`/deployments/${dep.id}/targets/${t?.id}/confirm`, { invalidate: ['deployments', 'patches'], success: (r: any) => `${t?.asset_name}: ${r.target?.status === 'manual_confirmed' ? 'confirmed' : 'failure recorded'}${r.deploymentStatus && !['running'].includes(r.deploymentStatus) ? ` · deployment ${r.deploymentStatus}` : ''}`, onSuccess: () => onOpenChange(false) });
  if (!t) return null;
  return (
    <ActionPanel wide className={className} open={open} onOpenChange={onOpenChange} title={`Guided execution — ${t.asset_name}`} description="Confirm each step as you perform it on the device with the vendor tool, then record the post-check. OT Security Operations does not send commands to the device."
      onSubmit={() => act.mutate({ outcome, stepsConfirmed: done, postcheck: post, notes: notes || undefined })} pending={act.isPending}
      disabled={post.trim().length < 5 || (outcome === 'succeeded' && done.length < steps.length)} submitLabel={outcome === 'succeeded' ? 'Confirm target complete' : 'Record failure'} destructive={outcome === 'failed'}>
      {dep.simulated && <Notice tone="warn" title="Demo organisation">Confirmations are recorded against synthetic assets; nothing is changed on any real system.</Notice>}
      <fieldset className="flex flex-col gap-2">
        <legend className="text-[0.8125rem] font-medium mb-1">Execution steps ({done.length}/{steps.length} confirmed)</legend>
        {steps.map((s, i) => (
          <label key={i} className={cn('flex items-start gap-3 rounded-lg border px-3 py-2 text-sm', done.includes(s) ? 'border-success/40 bg-success-soft' : 'border-border')}>
            <Checkbox checked={done.includes(s)} onCheckedChange={(v) => setDone(v ? [...done, s] : done.filter((x) => x !== s))} aria-label={`Step ${i + 1}: ${s}`} />
            <span><span className="tabular text-muted-foreground me-1">{i + 1}.</span>{s}</span>
          </label>
        ))}
      </fieldset>
      {(dep.plan?.successCriteria?.length ?? 0) > 0 && <div className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Success criteria:</span> {dep.plan.successCriteria.join(' · ')}</div>}
      {(dep.plan?.abortCriteria?.length ?? 0) > 0 && <div className="text-xs text-muted-foreground"><span className="font-medium text-foreground">Abort if:</span> {dep.plan.abortCriteria.join(' · ')}</div>}
      <Field label="Outcome" htmlFor="ct-out"><EnumSelect id="ct-out" value={outcome} onChange={(v) => setOutcome((v as any) ?? 'succeeded')} options={[{ value: 'succeeded', label: 'Completed — success criteria met' }, { value: 'failed', label: 'Failed / aborted — rollback procedure followed' }]} /></Field>
      <Field label="Post-check result (required)" htmlFor="ct-post" help="e.g. Device reports target version; I/O healthy; operator acceptance by shift supervisor."><Textarea id="ct-post" rows={3} value={post} onChange={(e) => setPost(e.target.value)} /></Field>
      <Field label="Notes" htmlFor="ct-notes"><Textarea id="ct-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </ActionPanel>
  );
}

function TargetsPanel({ r }: { r: RecordResult<DeploymentRecord> }) {
  const { can } = useAuth();
  const d = r.data;
  const [confirm, setConfirm] = useState<any>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const manual = d.method !== 'automated';
  const targets: any[] = r.related.targets ?? [];
  return (
    <Panel title={`Per-asset results (${targets.length})`} actions={d.simulated ? <SimulatedBadge /> : null}>
      <ul className="flex flex-col divide-y divide-border -mx-5">
        {targets.map((t) => {
          const canConfirm = manual && d.status === 'running' && ['manual_pending', 'running', 'prechecks'].includes(t.status) && can('patches:execute');
          return (
            <li key={t.id} className="px-5 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5"><Link to={`/assets/${t.asset_id}`} className="font-medium hover:text-primary">{t.asset_name}</Link><SafetyBadge value={t.safety_relevant} /><SeverityBadge value={t.criticality} /></div>
                  <div className="text-xs text-muted-foreground">{t.asset_ref} · {t.zone_name ?? 'no zone'} · attempts {t.attempts}{t.started_at ? ` · started ${fmtDateTime(t.started_at)}` : ''}{t.finished_at ? ` · finished ${fmtDateTime(t.finished_at)}` : ''}{t.confirmed_by_name ? ` · confirmed by ${t.confirmed_by_name}` : ''}</div>
                </div>
                <StatusBadge value={t.status} />
                {canConfirm && confirm?.id !== t.id && <Button size="sm" onClick={() => setConfirm(t)}><ClipboardCheck className="size-3.5" />Guided checklist</Button>}
                {t.log && <Button size="sm" variant="ghost" aria-expanded={expanded === t.id} onClick={() => setExpanded(expanded === t.id ? null : t.id)}>{expanded === t.id ? 'Hide log' : 'Show log'}</Button>}
              </div>
              {t.postcheck && <p className={cn('mt-2 text-xs', t.status === 'failed' ? 'text-danger' : 'text-secondary-foreground')}><span className="font-medium">Post-check:</span> {t.postcheck}</p>}
              {confirm?.id === t.id && <ConfirmTargetPanel dep={d} t={confirm} open onOpenChange={(o) => !o && setConfirm(null)} className="mt-3" />}
              {expanded === t.id && <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-[0.71875rem] leading-relaxed whitespace-pre-wrap">{t.log}</pre>}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function DeploymentDetailPage() {
  const { id = '' } = useParams();
  const { can, isDemo } = useAuth();
  const navigate = useNavigate();
  const rec = useRecord<DeploymentRecord>('deployments', id);
  const d = rec.data?.data;
  const active = d ? DEP_ACTIVE.includes(d.status) : false;
  useEffect(() => { if (!active) return; const t = setInterval(() => rec.refetch(), 2500); return () => clearInterval(t); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useAiRecordContext(d ? { type: 'deployments', id, label: `${d.ref} ${d.title}` } : null);
  const check = usePlanCheck(id, !!d, d?.updated_at);
  const [dlg, setDlg] = useState<null | 'execute' | 'cancel' | 'retry'>(null);
  const [reason, setReason] = useState('');
  const inv = ['deployments', 'patches'];
  const submit = useAction(`/deployments/${id}/submit`, { invalidate: inv, success: 'Submitted for approval' });
  const execute = useAction<{ simulateNow?: boolean }>(`/deployments/${id}/execute`, { invalidate: inv, success: (r: any) => r.status === 'queued' ? 'Queued — simulated execution starting' : 'Guided execution started', onSuccess: () => setDlg(null) });
  const pause = useAction(`/deployments/${id}/pause`, { invalidate: inv, success: 'Paused' });
  const resume = useAction(`/deployments/${id}/resume`, { invalidate: inv, success: 'Resumed' });
  const cancel = useAction(`/deployments/${id}/cancel`, { invalidate: inv, success: 'Deployment cancelled', onSuccess: () => setDlg(null) });
  const retry = useAction<{ simulateNow?: boolean }>(`/deployments/${id}/retry`, { invalidate: inv, success: 'Retrying failed targets', onSuccess: () => setDlg(null) });
  const win = check.data?.window;
  return (
    <RecordDetail<DeploymentRecord> resource="deployments" id={id} title={(x) => x.title} crumbs={(x) => [{ title: 'Deployment Status', path: '/patches/deployments' }, { title: x.ref }]}
        eyebrow={(x) => <span className="text-xs">{x.ref} · {x.site_name} · {humanize(x.method)}</span>}
        badges={(x) => <><StatusBadge value={x.status} />{x.simulated && <SimulatedBadge />}{x.approval_status && <StatusBadge value={x.approval_status} label={`Approval ${humanize(x.approval_status)}`} />}</>}
        owner={(x) => x.created_by_name}
        actions={(r) => (
          <>
            {r.data.status === 'draft' && can('patches:write') && <>
              <Button variant="outline" onClick={() => navigate(`/patches/deployments/new?edit=${id}`)}><Pencil className="size-4" />Edit plan</Button>
              <Button onClick={() => submit.mutate({})} disabled={submit.isPending || !!check.data?.problems.length}><Send className="size-4" />Submit for approval</Button>
            </>}
            {['pending_approval', 'approved'].includes(r.data.status) && can('patches:write') && <Button variant="outline" onClick={() => navigate(`/patches/deployments/new?edit=${id}`)}><Pencil className="size-4" />Edit (invalidates approval)</Button>}
            {r.data.status === 'approved' && can('patches:execute') && <Button onClick={() => setDlg('execute')}><Play className="size-4" />Execute</Button>}
            {['queued', 'running'].includes(r.data.status) && can('patches:execute') && <Button variant="outline" onClick={() => pause.mutate({})} disabled={pause.isPending}><Pause className="size-4" />Pause</Button>}
            {r.data.status === 'paused' && can('patches:execute') && <Button onClick={() => resume.mutate({})} disabled={resume.isPending}><Play className="size-4" />Resume</Button>}
            {r.data.status === 'failed' && can('patches:execute') && <Button onClick={() => setDlg('retry')}><RotateCcw className="size-4" />Retry failed targets</Button>}
            {['draft', 'pending_approval', 'approved', 'queued', 'running', 'paused'].includes(r.data.status) && can('patches:execute') && <Button variant="outline" onClick={() => { setReason(''); setDlg('cancel'); }}><Ban className="size-4" />Cancel</Button>}
          </>
        )}
        summary={(r) => (
          <>
            {d && (
              <ActionPanel open={dlg === 'execute' || dlg === 'retry'} onOpenChange={(o) => !o && setDlg(null)} title={dlg === 'retry' ? `Retry failed targets of ${d.ref}` : `Execute ${d.ref}`}
                submitLabel={win?.open ? (dlg === 'retry' ? 'Retry' : 'Start execution') : 'Simulate now (demo)'} disabled={!win?.open && !isDemo}
                onSubmit={() => (dlg === 'retry' ? retry : execute).mutate({ simulateNow: !win?.open && isDemo })} pending={execute.isPending || retry.isPending}>
                <FieldList columns={1} items={[
                  { label: 'Method', value: humanize(d.method) }, { label: 'Window', value: `${d.window_title ?? '—'}${win ? ` · ${win.open ? 'open now' : `opens ${fmtDateTime(win.startsAt)}`}` : ''}` },
                  { label: 'Approval binding', value: check.data?.approval?.bound ? <span className="inline-flex items-center gap-1 text-success"><CheckCircle2 className="size-3.5" />Plan matches approved fingerprint</span> : <span className="inline-flex items-center gap-1 text-danger"><XCircle className="size-3.5" />Plan does not match approval</span> },
                ]} />
                {!win?.open && (isDemo
                  ? <Notice tone="warn" title="Outside the approved window">Demonstration organisations may simulate now. The run is labelled “simulated” and nothing is contacted.</Notice>
                  : <Notice tone="bad" title="Outside the approved window">Execution is only permitted inside the approved maintenance window.</Notice>)}
                {d.method === 'automated' ? (isDemo ? <Notice tone="info">Automated runs are simulated step by step in this demonstration organisation; some targets fail realistically.</Notice> : <Notice tone="bad">Automated execution needs a validated integration, and none is connected. The server will refuse; change the method to manual or vendor-assisted.</Notice>)
                  : <Notice tone="info">Guided manual execution: targets move to “manual pending” and an engineer confirms each step and post-check.</Notice>}
              </ActionPanel>
            )}
            <ActionPanel open={dlg === 'cancel'} onOpenChange={(o) => !o && setDlg(null)} title="Cancel deployment" destructive submitLabel="Cancel deployment" onSubmit={() => cancel.mutate({ reason })} pending={cancel.isPending} disabled={!reason.trim()}>
              <Field label="Reason (required)" htmlFor="dc-r"><Textarea id="dc-r" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <p className="text-xs text-muted-foreground">Pending targets are cancelled and a pending approval request is withdrawn. Completed targets are not rolled back automatically — follow the rollback plan if needed.</p>
            </ActionPanel>
            {r.data.simulated && <Notice tone="warn" title="Simulated execution (demonstration organisation)">No commands were sent to any device. Target results and logs are simulated and must not be read as real outcomes.</Notice>}
            {r.data.status === 'running' && r.data.method !== 'automated' && <Notice tone="info" title="Guided manual execution in progress">Open each target's checklist, confirm the steps as they are performed and record the post-check. The deployment completes when every target is confirmed or failed.</Notice>}
            {r.data.status === 'completed' && <Notice tone="good" title={`Completed ${fmtRelative(r.data.finished_at)}`}>Linked findings on these assets now need a retest before they can be closed as remediated.</Notice>}
            {r.data.status === 'failed' && <Notice tone="bad" title="One or more targets failed">Review the target logs and post-checks. Follow the rollback procedure where required, then retry failed targets inside the window.</Notice>}
          </>
        )}
        tabs={[
          { key: 'progress', label: 'Progress', render: (r) => (
            <div className="flex flex-col gap-5">
              <Panel title="Summary">
                <FieldList columns={3} items={[
                  { label: 'Targets', value: r.data.target_count }, { label: 'Succeeded / confirmed', value: <span className="text-success">{r.data.succeeded_count}</span> },
                  { label: 'Failed', value: <span className={r.data.failed_count ? 'text-danger' : ''}>{r.data.failed_count}</span> },
                  { label: 'Started', value: fmtDateTime(r.data.started_at) }, { label: 'Finished', value: fmtDateTime(r.data.finished_at) },
                  { label: 'Change request', value: r.related.changeRequest ? `${r.related.changeRequest.ref} · ${humanize(r.related.changeRequest.status)}` : null },
                ]} />
                <Progress className="mt-4 h-2" value={r.data.target_count ? (r.data.succeeded_count / r.data.target_count) * 100 : 0} aria-label="Deployment progress" />
              </Panel>
              <TargetsPanel r={r} />
            </div>
          ) },
          { key: 'plan', label: 'Change plan', render: (r) => <ChangePlanReview dep={r.data} related={r.related} check={check.data} /> },
        ]}
        aside={(r) => (
          <>
            {r.data.approval_id ? <ApprovalPanel approvalId={r.data.approval_id} compact /> : <Panel title="Approval"><p className="text-sm text-muted-foreground">Not yet submitted.</p></Panel>}
            {r.related.approvals?.length > 1 && (
              <Panel title="Approval history">
                <ul className="flex flex-col gap-1.5 text-sm">{r.related.approvals.map((a: any) => <li key={a.id} className="flex items-center justify-between gap-2"><span className="font-mono text-xs">{a.ref}</span><StatusBadge value={a.status} /></li>)}</ul>
              </Panel>
            )}
          </>
        )}
      />
  );
}
