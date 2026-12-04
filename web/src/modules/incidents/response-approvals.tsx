import { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Hammer, Pencil, Send, ShieldCheck, XCircle } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { EnumSelect } from '@/components/app/pickers';
import { FieldList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SeverityBadge, SimulatedBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { InlinePanel } from '@/components/app/form-page';
import { ActionPanel, Field, fromLocalInput, KpiGrid, Notice, QuickFilters, toLocalInput } from '@/modules/threats/common';
import { useIncidentSummary } from './incidents-list';
import { ACTION_STATUS_HELP, type ActionRow } from './shared';

const COLUMNS: ColumnSpec<ActionRow>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'title', label: 'Action', kind: 'title', width: 280, sub: (r) => `${humanize(r.action_type)}${r.affects_production ? ' · affects production' : ''}` },
  { key: 'incident_ref', label: 'Incident', width: 190, render: (r) => <span className="truncate"><span className="font-mono text-xs">{r.incident_ref}</span> <span className="text-xs text-muted-foreground">{r.incident_title}</span></span> },
  { key: 'severity', label: 'Severity', width: 105 },
  { key: 'asset_names', label: 'Affected assets', width: 200, render: (r) => r.asset_count ? <span className="truncate" title={r.asset_names}>{r.asset_names}</span> : <span className="text-muted-foreground">None</span> },
  { key: 'status', label: 'Status', width: 210, render: (r) => <span className="flex flex-col gap-0.5"><StatusBadge value={r.status} /><span className="text-[0.6875rem] text-muted-foreground truncate">{r.status === 'pending_approval' && r.approval_stage ? `Stage: ${r.approval_stage}` : ACTION_STATUS_HELP[r.status]}</span></span> },
  { key: 'safety_review', label: 'Safety review', kind: 'status', width: 125 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'created_by_name', label: 'Proposed by', kind: 'user', width: 150 },
  { key: 'created_at', label: 'Proposed', kind: 'datetime', width: 150, sortable: true },
  { key: 'executed_at', label: 'Executed', kind: 'datetime', hidden: true },
  { key: 'verified_at', label: 'Verified', kind: 'datetime', hidden: true },
];
const FILTERS: FilterSpec[] = [{ key: 'status' }, { key: 'safety_review' }, { key: 'action_type' }, { key: 'affects_production' }, { key: 'incident_id', label: 'Incident' }, { key: 'severity' }];

export default function ResponseApprovalsPage() {
  const s = useIncidentSummary();
  const a = s.data?.actions;
  const [params, setParams] = useSearchParams();
  const selected = params.get('action');
  const select = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('action', id); else p.delete('action'); setParams(p, { replace: true }); };
  return (
    <Page title="Response Approvals"
      description="Scoped authorisation for response actions. Production-affecting actions need incident-commander approval and an operational safety review, then are executed manually and verified.">
      <Notice tone="info" icon={<ShieldCheck />} title="OT Security Operations never executes response actions">
        Approval authorises a specific, fingerprinted plan. The responsible engineer performs it on site or through a connected platform, then records execution and an independent verification here. Any change to scope, assets or type invalidates the approval.
      </Notice>
      <KpiGrid cols={3}>
        <KpiCard index={0} label="Awaiting authorisation" value={a?.pending_approval} icon={<Send />} tone={a?.pending_approval ? 'warn' : 'neutral'} definition="Response actions submitted and waiting for the incident commander or operational safety review." />
        <KpiCard index={1} label="Approved — execute manually" value={a?.awaiting_execution} icon={<Hammer />} tone={a?.awaiting_execution ? 'warn' : 'neutral'} definition="Approved actions whose manual execution has not yet been recorded." />
        <KpiCard index={2} label="Awaiting verification" value={a?.awaiting_verification} icon={<ClipboardCheck />} definition="Actions recorded as executed but not yet verified as effective." />
      </KpiGrid>
      <QuickFilters stateKey="response_actions" items={[
        { key: 'pending', label: 'Awaiting authorisation', filters: { status: ['pending_approval'] }, count: a?.pending_approval },
        { key: 'exec', label: 'Approved — execute manually', filters: { status: ['approved'] }, count: a?.awaiting_execution },
        { key: 'verify', label: 'Awaiting verification', filters: { status: ['executed_manually'] }, count: a?.awaiting_verification },
        { key: 'proposed', label: 'Proposed', filters: { status: ['proposed', 'rejected'] } },
        { key: 'all', label: 'All', filters: {} },
      ]} />
      <InlinePanel open={!!selected} title="Response action" description="Authorisation, execution and verification" onCancel={() => select(null)}>
        <div className="-mx-4 sm:-mx-5 -mb-4 sm:-mb-5">{selected && <ActionDrawer id={selected} />}</div>
      </InlinePanel>
      <ResourceTable<ActionRow> resource="response_actions" columns={COLUMNS} filters={FILTERS} defaultSort="-created_at" selectable={false}
        onRowClick={(r) => select(r.id)} searchPlaceholder="Search action or incident…" exportTitle="Response actions" refetchInterval={60_000}
        emptyState={<EmptyState icon={<ShieldCheck />} title="No response actions proposed" description="Response actions are proposed from an incident’s Response decisions tab." />} />
    </Page>
  );
}

export function ActionDrawer({ id }: { id: string }) {
  const { can, isDemo } = useAuth();
  const invalidate = useInvalidate();
  const rec = useRecord<ActionRow>('response_actions', id);
  const [dialog, setDialog] = useState<null | 'submit' | 'execute' | 'verify' | 'cancel'>(null);
  const navigate = useNavigate();
  if (rec.isLoading) return <p className="p-5 text-sm text-muted-foreground">Loading…</p>;
  if (!rec.data) return <ErrorState error={rec.error} onRetry={() => rec.refetch()} />;
  const r = rec.data.data;
  const write = can('incidents:write');
  return (
    <div className="p-4 sm:p-5 flex flex-col gap-5 min-w-0">
      <div className="flex flex-col gap-1">
        <div className="font-mono text-xs text-muted-foreground">{r.ref} · <Link className="hover:text-primary" to={`/incidents/${r.incident_id}?tab=actions`}>{r.incident_ref}</Link></div>
        <h3 className="text-lg font-semibold text-mono">{r.title}</h3>
        <div className="flex flex-wrap gap-1.5"><StatusBadge value={r.status} /><SeverityBadge value={r.severity} prefix="Incident" />{r.affects_production && <StatusBadge value="production" tone="bad" label="Affects production" />}</div>
        <p className="text-xs text-muted-foreground">{ACTION_STATUS_HELP[r.status]}</p>
      </div>
      {r.status === 'approved' && (
        <Notice tone="warn" title="Approved — execute manually" action={isDemo ? <SimulatedBadge /> : undefined}>
          Perform exactly the approved scope on the affected systems (or via the connected platform). OT Security Operations has not sent any command. Then record who executed it and when.
        </Notice>
      )}
      <FieldList columns={2} items={[
        { label: 'Type', value: humanize(r.action_type) }, { label: 'Safety review', value: <StatusBadge value={r.safety_review} /> },
        { label: 'Scope', value: r.scope && <span className="whitespace-pre-wrap">{r.scope}</span>, wide: true },
        { label: 'Affected assets', value: r.asset_names, wide: true },
        { label: 'Operational impact', value: r.operational_impact && <span className="whitespace-pre-wrap">{r.operational_impact}</span>, wide: true },
        { label: 'Proposed by', value: `${r.created_by_name ?? '—'} · ${fmtDateTime(r.created_at)}` }, { label: 'Site', value: r.site_name },
        r.executed_at ? { label: 'Executed', value: `${fmtDateTime(r.executed_at, undefined, true)} by ${r.executed_by_name ?? '—'}` } : null,
        r.execution_notes ? { label: 'Execution record', value: <span className="whitespace-pre-wrap">{r.execution_notes}</span>, wide: true } : null,
        r.verified_at ? { label: 'Verified', value: `${fmtDateTime(r.verified_at)} by ${r.verified_by_name ?? '—'}` } : null,
        r.verification ? { label: 'Verification', value: <span className="whitespace-pre-wrap">{r.verification}</span>, wide: true } : null,
      ]} />
      {write && (
        <div className="flex flex-wrap gap-2">
          {['proposed', 'rejected'].includes(r.status) && <Button onClick={() => setDialog('submit')}><Send className="size-4" />{r.status === 'rejected' ? 'Resubmit for authorisation' : 'Submit for authorisation'}</Button>}
          {r.status === 'approved' && <Button onClick={() => setDialog('execute')}><Hammer className="size-4" />Record manual execution</Button>}
          {r.status === 'executed_manually' && <Button onClick={() => setDialog('verify')}><CheckCircle2 className="size-4" />Record verification</Button>}
          {['proposed', 'rejected', 'approved'].includes(r.status) && <Button variant="outline" onClick={() => navigate(`/incidents/actions/${r.id}/edit`)}><Pencil className="size-4" />Edit plan</Button>}
          {['proposed', 'rejected', 'approved'].includes(r.status) && <Button variant="ghost" onClick={() => setDialog('cancel')}><XCircle className="size-4" />Cancel action</Button>}
        </div>
      )}
      <ActionPanels r={r} dialog={dialog} onClose={() => setDialog(null)} />
      {r.approval_id ? <ApprovalPanel approvalId={r.approval_id} onDecided={() => invalidate('response_actions', 'incidents')} /> : <p className="text-sm text-muted-foreground">Not yet submitted for authorisation.</p>}
    </div>
  );
}

function ActionPanels({ r, dialog, onClose }: { r: ActionRow; dialog: null | 'submit' | 'execute' | 'verify' | 'cancel'; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [text, setText] = useState('');
  const [at, setAt] = useState('');
  const [effective, setEffective] = useState<string | null>('effective');
  useEffect(() => { if (dialog) { setText(''); setAt(toLocalInput(new Date())); setEffective('effective'); } }, [dialog]);
  const done = (msg: string) => { invalidate('response_actions', 'incidents'); toast.success(msg); };
  return (
    <>
      <ActionPanel open={dialog === 'submit'} onOpenChange={(o) => !o && onClose()} title={`Submit ${r.ref} for authorisation`} submitLabel="Submit"
        description="Stage 1: incident commander. Stage 2: operational safety review. Approvers cannot approve their own request. The approval is bound to the current scope, assets and type."
        onSubmit={async () => { await post(`/response-actions/${r.id}/submit`, { summary: text || undefined }); done('Submitted for authorisation'); }}>
        {r.affects_production && !r.operational_impact && <Notice tone="warn">Describe the operational impact first (Edit plan) — it is required for the safety review.</Notice>}
        <Field label="Note for approvers (optional)" htmlFor="ra-sum"><Textarea id="ra-sum" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </ActionPanel>
      <ActionPanel open={dialog === 'execute'} onOpenChange={(o) => !o && onClose()} title={`Record manual execution of ${r.ref}`} submitLabel="Record execution" disabled={text.trim().length < 10 || !at}
        description="Record what was actually done on the plant systems. The server re-checks that the approval is still valid for this exact plan."
        onSubmit={async () => { await post(`/response-actions/${r.id}/record-execution`, { executedAt: fromLocalInput(at), notes: text.trim() }); done('Manual execution recorded'); }}>
        <Field label="Executed at" htmlFor="ra-at" required><Input id="ra-at" type="datetime-local" value={at} max={toLocalInput(new Date())} onChange={(e) => setAt(e.target.value)} /></Field>
        <Field label="What was done" htmlFor="ra-notes" required help="Who performed it, on which system or device, and any deviation from the approved scope."><Textarea id="ra-notes" rows={4} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </ActionPanel>
      <ActionPanel open={dialog === 'verify'} onOpenChange={(o) => !o && onClose()} title={`Verify ${r.ref}`} submitLabel="Record verification" disabled={text.trim().length < 10}
        description="Independently confirm the action achieved its purpose and the process is in a safe state. Ideally verified by someone other than the executor."
        onSubmit={async () => { await post(`/response-actions/${r.id}/verify`, { verification: text.trim(), effective }); done('Verification recorded'); }}>
        <Field label="Result" htmlFor="ra-eff" required><EnumSelect id="ra-eff" value={effective} onChange={setEffective} options={['effective', 'partially_effective', 'ineffective'].map((v) => ({ value: v, label: humanize(v) }))} /></Field>
        <Field label="How it was verified" htmlFor="ra-ver" required><Textarea id="ra-ver" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Confirmed on the switch and in passive monitoring: no traffic from EWS-02 for 30 minutes; operators confirm HMI functions normal." /></Field>
      </ActionPanel>
      <ActionPanel open={dialog === 'cancel'} onOpenChange={(o) => !o && onClose()} title={`Cancel ${r.ref}`} submitLabel="Cancel action" destructive disabled={text.trim().length < 5}
        onSubmit={async () => { await post(`/response-actions/${r.id}/cancel`, { reason: text.trim() }); done('Response action cancelled'); }}>
        <Field label="Reason" htmlFor="ra-cancel" required><Textarea id="ra-cancel" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </ActionPanel>
    </>
  );
}
