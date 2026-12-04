import { useState } from 'react';
import {
  ArrowRight, BookOpenCheck, CheckCircle2, ChevronDown, Download, ListPlus, Link2, Microscope, Pencil, Plus, ShieldCheck, Undo2, UsersRound,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, post } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useInvalidate, useRecord, type RecordResult } from '@/hooks/use-resource';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAuth } from '@/providers/auth-provider';
import { useLive } from '@/providers/live-events';
import { FieldList, Panel, RecordDetail, RelatedList, Timeline } from '@/components/app/record-detail';
import { EmptyState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { AssetLink } from '@/modules/assets/shared';
import { ActionPanel, Field, Notice } from '@/modules/threats/common';
import { Textarea } from '@/components/ui/textarea';
import { LinkRecordsPanel, MilestonePanel, nextStages, PlaybookPanel, TimelinePanel, TransitionPanel, UnlinkButton } from './incident-dialogs';
import { ACTION_STATUS_HELP, ImpactBadge, isBackward, StageStepper, type IncidentRow, type Milestone } from './shared';

type DialogKey = 'timeline' | 'playbook' | 'milestone';

export default function IncidentDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const rec = useRecord<IncidentRow>('incidents', id);
  useAiRecordContext(rec.data ? { type: 'incidents', id, label: `${rec.data.data.ref} ${rec.data.data.title}` } : null);
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<DialogKey | null>(null);
  const [transition, setTransition] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const write = can('incidents:write');
  const inc = rec.data?.data;
  const editable = write && inc?.status !== 'closed';
  const close = () => setDialog(null);
  return (
    <>
      <RecordDetail<IncidentRow>
        resource="incidents" id={id} recordType="incidents"
        title={(r) => r.title} titleText={(r) => `${r.ref} · ${r.title}`} crumbs={(r) => [{ title: r.ref }]}
        eyebrow={(r) => `Detected ${fmtDateTime(r.detected_at)} (${fmtRelative(r.detected_at)})${r.category ? ` · ${r.category}` : ''}`}
        badges={(r) => <><SeverityBadge value={r.severity} /><StatusBadge value={r.status} />{r.safety_impact !== 'none' && r.safety_impact !== 'unknown' && <SafetyBadge value />}</>}
        owner={(r) => r.owner_name ?? <span className="text-warning">No owner assigned</span>}
        actions={(r) => <IncidentActions rec={r} write={write} onTransition={setTransition} />}
        summary={(r) => <><TransitionPanel incident={r.data} to={transition} onClose={() => setTransition(null)} /><IncidentSummary rec={r} /></>}
        tabs={[
          { key: 'timeline', label: 'Evidence timeline', count: (r) => r.related.timeline?.length, render: (r) => <TimelineTab rec={r} canAdd={editable} onAdd={() => setDialog('timeline')} panel={<TimelinePanel incidentId={id} open={dialog === 'timeline'} onClose={close} />} /> },
          {
            key: 'links', label: 'Linked records', count: (r) => (r.related.assets?.length ?? 0) + (r.related.alerts?.length ?? 0) + (r.related.vulnerabilities?.length ?? 0) + (r.related.risks?.length ?? 0),
            render: (r) => <LinksTab rec={r} canEdit={editable} onLink={setLink} panel={<LinkRecordsPanel incidentId={id} type={link} onClose={() => setLink(null)} />} />,
          },
          { key: 'tasks', label: 'Tasks', count: (r) => r.related.tasks?.length, render: (r) => <TasksTab rec={r} canEdit={editable && can('tasks:write')} onAdd={() => navigate(`/incidents/${id}/tasks/new`)} onPlaybook={() => setDialog('playbook')} panel={<PlaybookPanel incident={r.data} open={dialog === 'playbook'} onClose={close} />} /> },
          { key: 'actions', label: 'Response decisions', count: (r) => r.related.actions?.length, render: (r) => <ActionsTab rec={r} canEdit={editable} onPropose={() => navigate(`/incidents/${id}/actions/new`)} /> },
          { key: 'recovery', label: 'Recovery', count: (r) => r.data.recovery_milestones?.length, render: (r) => <RecoveryTab rec={r} canEdit={editable} onAdd={() => setDialog('milestone')} panel={<MilestonePanel incidentId={id} open={dialog === 'milestone'} onClose={close} />} /> },
          { key: 'contacts', label: 'Escalation contacts', count: (r) => r.data.escalation_contacts?.length, render: (r) => <ContactsTab rec={r} canEdit={editable} onEdit={() => navigate(`/incidents/${id}/contacts`)} /> },
          { key: 'closure', label: 'Closure review', render: (r) => <ClosureTab rec={r} canClose={write && r.data.status === 'recovery'} onClose={() => setTransition('closed')} /> },
        ]}
        aside={(r) => <IncidentAside rec={r} />}
      />
    </>
  );
}

function IncidentActions({ rec, write, onTransition }: { rec: RecordResult<IncidentRow>; write: boolean; onTransition: (s: string) => void }) {
  const r = rec.data;
  const { can } = useAuth();
  const { trackJob } = useLive();
  const next = nextStages(r.status);
  const forward = next.filter((s) => !isBackward(r.status, s));
  const back = next.filter((s) => isBackward(r.status, s));
  const report = async (formats: string[]) => {
    try { const res = await post<{ job: { id: string; title: string } }>(`/incidents/${r.id}/report`, { formats }); trackJob(res.job); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  return (
    <>
      <Button variant="outline" asChild><Link to={`/incidents/workspace/${r.id}`}><Microscope className="size-4" />Workspace</Link></Button>
      {can('incidents:export') && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline"><Download className="size-4" />Report<ChevronDown className="size-3.5" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Generated in the background</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => report(['pdf'])}>Incident report (PDF)</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => report(['xlsx'])}>Incident report (Excel)</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => report(['pdf', 'xlsx'])}>Both formats</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {write && r.status !== 'closed' && <Button variant="ghost" mode="icon" aria-label="Edit incident details" asChild><Link to={`/incidents/${r.id}/edit`}><Pencil className="size-4" /></Link></Button>}
      {write && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>{r.status === 'closed' ? <><Undo2 className="size-4" />Re-open</> : <>Advance<ArrowRight className="size-4" /></>}<ChevronDown className="size-3.5" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {forward.map((s) => <DropdownMenuItem key={s} onSelect={() => onTransition(s)}><ArrowRight className="size-4" />{s === 'closed' ? 'Close incident (closure review)…' : `Move to ${humanize(s)}`}</DropdownMenuItem>)}
            {forward.length > 0 && back.length > 0 && <DropdownMenuSeparator />}
            {back.map((s) => <DropdownMenuItem key={s} onSelect={() => onTransition(s)}><Undo2 className="size-4" />Return to {humanize(s)}…</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

function IncidentSummary({ rec }: { rec: RecordResult<IncidentRow> }) {
  const r = rec.data;
  const pendingApproval = (rec.related.actions ?? []).filter((a: any) => a.status === 'pending_approval').length;
  const awaitingExec = (rec.related.actions ?? []).filter((a: any) => a.status === 'approved').length;
  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <div className="flex flex-col gap-4">
          <StageStepper status={r.status} />
          {r.summary && <p className="text-sm text-secondary-foreground whitespace-pre-wrap">{r.summary}</p>}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-border px-3 py-2.5 flex flex-col gap-1.5"><span className="text-xs text-muted-foreground">Operational impact</span><ImpactBadge kind="operational" value={r.operational_impact} /></div>
            <div className="rounded-lg border border-border px-3 py-2.5 flex flex-col gap-1.5"><span className="text-xs text-muted-foreground">Safety impact</span><ImpactBadge kind="safety" value={r.safety_impact} /></div>
            <div className="rounded-lg border border-border px-3 py-2.5 flex flex-col gap-1"><span className="text-xs text-muted-foreground">Affected sites</span><span className="text-sm">{r.site_name ?? 'Not recorded'}{r.site_ids?.length > 1 ? ` + ${r.site_ids.length - 1} more` : ''}</span></div>
          </div>
          {r.impact_notes && <p className="text-sm"><span className="text-muted-foreground">Impact notes: </span>{r.impact_notes}</p>}
        </div>
      </Panel>
      {pendingApproval > 0 && <Notice tone="warn" title={`${pendingApproval} response action${pendingApproval === 1 ? '' : 's'} awaiting authorisation`} action={<Button size="sm" variant="outline" asChild><Link to="/incidents/approvals">Review</Link></Button>}>Nothing is performed on plant systems until the incident commander and operational safety review approve.</Notice>}
      {awaitingExec > 0 && <Notice tone="info" title={`${awaitingExec} approved action${awaitingExec === 1 ? '' : 's'} awaiting manual execution`}>Perform the action on site (or via the connected platform), then record execution and verification on the Response decisions tab.</Notice>}
    </div>
  );
}

const TL_TONE: Record<string, 'neutral' | 'bad' | 'good' | 'warn' | 'info'> = { detection: 'bad', decision: 'warn', action: 'info', status_change: 'neutral', milestone: 'good', evidence: 'info', communication: 'neutral', observation: 'neutral' };
function TimelineTab({ rec, canAdd, onAdd, panel }: { rec: RecordResult<IncidentRow>; canAdd: boolean; onAdd: () => void; panel?: React.ReactNode }) {
  const items = rec.related.timeline ?? [];
  return (
    <div className="flex flex-col gap-4 min-w-0">
    {panel}
    <Panel title="Evidence timeline" description="Chronological record of detections, observations, decisions and actions. Included in the incident report."
      actions={canAdd && <Button size="sm" onClick={onAdd}><Plus className="size-3.5" />Add entry</Button>}>
      {!items.length ? <EmptyState title="No timeline entries yet" description="Add observations, decisions and communications as the incident progresses." className="py-8" /> : (
        <Timeline items={items.map((t: any) => ({ id: t.id, at: t.at, title: t.title, detail: t.detail, actor: t.actor_name ?? 'System', tone: TL_TONE[t.kind] ?? 'neutral', badge: humanize(t.kind) }))} />
      )}
    </Panel>
    </div>
  );
}

function LinksTab({ rec, canEdit, onLink, panel }: { rec: RecordResult<IncidentRow>; canEdit: boolean; onLink: (t: string) => void; panel?: React.ReactNode }) {
  const r = rec.related;
  const id = rec.data.id;
  const unlink = (type: string, row: any, label: string) => canEdit ? <UnlinkButton incidentId={id} recordType={type} recordId={row.id} label={label} /> : null;
  const add = (type: string) => canEdit && <Button size="sm" variant="outline" onClick={() => onLink(type)}><Link2 className="size-3.5" />Link</Button>;
  return (
    <div className="flex flex-col gap-5 min-w-0">
      {panel}
      <RelatedList title="Affected assets" rows={r.assets} href={(a) => `/assets/${a.id}`} actions={add('asset')} empty="No assets linked."
        columns={[
          { key: 'name', label: 'Asset', render: (a) => <AssetLink id={a.id} name={a.name} refId={a.ref} /> },
          { key: 'criticality', label: 'Criticality', render: (a) => <span className="inline-flex gap-1"><SeverityBadge value={a.criticality} /><SafetyBadge value={a.safety_relevant} /></span> },
          { key: 'zone_name', label: 'Zone' }, { key: 'site_name', label: 'Site' },
          { key: 'x', label: '', render: (a) => unlink('asset', a, a.name) },
        ]} />
      <RelatedList title="Alerts" rows={r.alerts} href={(a) => `/threats/alerts/${a.id}`} actions={add('alert')} empty="No alerts linked."
        columns={[
          { key: 'ref', label: 'Alert', render: (a) => <span className="font-mono text-xs">{a.ref}</span> }, { key: 'title', label: 'Title' },
          { key: 'severity', label: 'Severity', render: (a) => <SeverityBadge value={a.severity} /> }, { key: 'status', label: 'Status', render: (a) => <StatusBadge value={a.status} /> },
          { key: 'last_seen', label: 'Last seen', render: (a) => fmtRelative(a.last_seen) }, { key: 'x', label: '', render: (a) => unlink('alert', a, a.ref) },
        ]} />
      <RelatedList title="Vulnerabilities" rows={r.vulnerabilities} href={(v) => `/vulnerabilities/${v.id}`} actions={add('vulnerability')} empty="No vulnerabilities linked."
        columns={[
          { key: 'ref', label: 'Finding', render: (v) => <span className="font-mono text-xs">{v.ref}</span> }, { key: 'title', label: 'Title' }, { key: 'cve', label: 'CVE' },
          { key: 'severity', label: 'Severity', render: (v) => <SeverityBadge value={v.severity} /> }, { key: 'status', label: 'Status', render: (v) => <StatusBadge value={v.status} /> },
          { key: 'x', label: '', render: (v) => unlink('vulnerability', v, v.ref) },
        ]} />
      <RelatedList title="Risks" rows={r.risks} href={(k) => `/risks/${k.id}`} actions={add('risk')} empty="No risks linked."
        columns={[
          { key: 'ref', label: 'Risk', render: (k) => <span className="font-mono text-xs">{k.ref}</span> }, { key: 'title', label: 'Title' },
          { key: 'rating', label: 'Rating', render: (k) => <SeverityBadge value={k.rating} /> }, { key: 'status', label: 'Status', render: (k) => <StatusBadge value={k.status} /> },
          { key: 'x', label: '', render: (k) => unlink('risk', k, k.ref) },
        ]} />
    </div>
  );
}

function TasksTab({ rec, canEdit, onAdd, onPlaybook, panel }: { rec: RecordResult<IncidentRow>; canEdit: boolean; onAdd: () => void; onPlaybook: () => void; panel?: React.ReactNode }) {
  const tasks = rec.related.tasks ?? [];
  const done = tasks.filter((t: any) => t.status === 'done').length;
  return (
    <div className="flex flex-col gap-4 min-w-0">
      {panel}
      {rec.related.playbook && (
        <Notice tone="neutral" icon={<BookOpenCheck />} title={`Playbook: ${rec.related.playbook.name} v${rec.related.playbook.version}`}
          action={<Button size="sm" variant="ghost" asChild><Link to={`/incidents/playbooks/${rec.related.playbook.id}`}>View playbook</Link></Button>}>
          Tasks marked “Approval required” or “Affects production” must be authorised before they are carried out.
        </Notice>
      )}
      <RelatedList title={tasks.length ? `Incident tasks — ${done} of ${tasks.length} done` : 'Incident tasks'} rows={tasks} href={(t) => `/tasks/${t.id}`}
        empty="No tasks yet. Apply a playbook to create tasks for each step, or add tasks individually."
        actions={canEdit && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={onPlaybook}><BookOpenCheck className="size-3.5" />Apply playbook</Button><Button size="sm" onClick={onAdd}><ListPlus className="size-3.5" />Add task</Button></div>}
        columns={[
          { key: 'ref', label: 'Task', render: (t) => <span className="font-mono text-xs">{t.ref}</span> }, { key: 'title', label: 'Title' },
          { key: 'priority', label: 'Priority', render: (t) => <SeverityBadge value={t.priority} /> }, { key: 'status', label: 'Status', render: (t) => <StatusBadge value={t.status} /> },
          { key: 'owner_name', label: 'Owner', render: (t) => t.owner_name ?? <span className="text-muted-foreground">Unassigned</span> },
          { key: 'due_date', label: 'Due', render: (t) => fmtDate(t.due_date) },
        ]} />
    </div>
  );
}

function ActionsTab({ rec, canEdit, onPropose }: { rec: RecordResult<IncidentRow>; canEdit: boolean; onPropose: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info" icon={<ShieldCheck />} title="Response decisions are authorised, not automated">
        Any action that could affect production needs scoped authorisation from the incident commander and an operational safety review. After approval the action is performed manually (or by a connected platform) and its execution and verification are recorded here.
      </Notice>
      <RelatedList title="Response actions" rows={rec.related.actions} href={(a) => `/incidents/approvals?action=${a.id}`} empty="No response actions proposed."
        actions={canEdit && <Button size="sm" onClick={onPropose}><Plus className="size-3.5" />Propose action</Button>}
        columns={[
          { key: 'ref', label: 'ID', render: (a) => <span className="font-mono text-xs">{a.ref}</span> },
          { key: 'title', label: 'Action', render: (a) => <span>{a.title}<span className="block text-xs text-muted-foreground">{humanize(a.action_type)}{a.affects_production ? ' · affects production' : ''}</span></span> },
          { key: 'status', label: 'Status', render: (a) => <span className="flex flex-col gap-0.5"><StatusBadge value={a.status} /><span className="text-[0.6875rem] text-muted-foreground">{ACTION_STATUS_HELP[a.status]}</span></span> },
          { key: 'safety_review', label: 'Safety review', render: (a) => <StatusBadge value={a.safety_review} /> },
          { key: 'executed_at', label: 'Executed', render: (a) => a.executed_at ? `${fmtDateTime(a.executed_at)} · ${a.executed_by_name ?? ''}` : '—' },
        ]} />
    </div>
  );
}

function RecoveryTab({ rec, canEdit, onAdd, panel }: { rec: RecordResult<IncidentRow>; canEdit: boolean; onAdd: () => void; panel?: React.ReactNode }) {
  const invalidate = useInvalidate();
  const [cancelling, setCancelling] = useState<Milestone | null>(null);
  const [reason, setReason] = useState('');
  const ms: Milestone[] = (rec.data.recovery_milestones ?? []).filter((m) => m.status !== 'cancelled');
  const done = ms.filter((m) => m.status === 'done').length;
  const today = new Date().toISOString().slice(0, 10);
  const setStatus = async (m: Milestone, status: string) => {
    try { await post(`/incidents/${rec.data.id}/milestones/${m.id}`, { status }); invalidate('incidents'); toast.success('Milestone updated'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  return (
    <div className="flex flex-col gap-4 min-w-0">
    {panel}
    <ActionPanel open={!!cancelling} onOpenChange={(o) => { if (!o) { setCancelling(null); setReason(''); } }} destructive title={`Cancel milestone: ${cancelling?.title ?? ''}`}
      submitLabel="Cancel milestone" disabled={!reason.trim()} description="Cancelled milestones are kept in the incident record with the reason."
      onSubmit={async () => { await post(`/incidents/${rec.data.id}/milestones/${cancelling!.id}`, { status: 'cancelled', note: reason.trim() }); invalidate('incidents'); toast.success('Milestone updated'); setReason(''); }}>
      <Field label="Reason for cancelling this milestone" htmlFor="ms-cancel" required><Textarea id="ms-cancel" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </ActionPanel>
    <Panel title="Recovery milestones" description="Return to normal, safe operation. All milestones must be complete before the incident can be closed."
      actions={canEdit && <Button size="sm" onClick={onAdd}><Plus className="size-3.5" />Add milestone</Button>}>
      {!ms.length ? <EmptyState title="No recovery milestones planned" description="Plan milestones such as “Restore PLC program from verified backup” or “Return line to automatic control”." className="py-8" /> : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3"><Progress value={(done / ms.length) * 100} className="h-2" aria-label="Recovery progress" /><span className="text-sm tabular whitespace-nowrap">{done} / {ms.length}</span></div>
          <ul className="divide-y divide-border">
            {ms.map((m) => {
              const overdue = m.status !== 'done' && !!m.due && m.due < today;
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <CheckCircle2 className={cn('size-4 shrink-0', m.status === 'done' ? 'text-success' : 'text-muted-foreground/40')} aria-hidden />
                  <div className="flex-1 min-w-48">
                    <div className={cn('text-sm font-medium', m.status === 'done' && 'text-muted-foreground')}>{m.title}</div>
                    <div className="text-xs text-muted-foreground">{m.ownerName ?? 'No owner'} · {m.due ? <span className={cn(overdue && 'text-danger font-medium')}>due {fmtDate(m.due)}{overdue ? ' (overdue)' : ''}</span> : 'no target date'}{m.completedAt ? ` · completed ${fmtDateTime(m.completedAt)}` : ''}</div>
                  </div>
                  <StatusBadge value={overdue ? 'overdue' : m.status} />
                  {canEdit && m.status !== 'done' && (
                    <div className="flex flex-wrap gap-1">
                      {m.status === 'pending' && <Button size="sm" variant="outline" onClick={() => setStatus(m, 'in_progress')}>Start</Button>}
                      <Button size="sm" variant="outline" onClick={() => setStatus(m, 'done')}>Mark done</Button>
                      <Button size="sm" variant="ghost" onClick={() => { setReason(''); setCancelling(m); }}>Cancel</Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
    </div>
  );
}

function ContactsTab({ rec, canEdit, onEdit }: { rec: RecordResult<IncidentRow>; canEdit: boolean; onEdit: () => void }) {
  const rows = (rec.data.escalation_contacts ?? []).map((c, i) => ({ ...c, id: String(i) }));
  return (
    <RelatedList title={<span className="inline-flex items-center gap-2"><UsersRound className="size-4" />Escalation contacts</span>} rows={rows}
      empty="No escalation contacts recorded. Add plant management, safety, vendor support and any regulatory contacts."
      actions={canEdit && <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="size-3.5" />Edit contacts</Button>}
      columns={[
        { key: 'name', label: 'Name', render: (c) => <span className="font-medium">{c.name}</span> }, { key: 'role', label: 'Role' }, { key: 'organisation', label: 'Organisation' },
        { key: 'phone', label: 'Phone', render: (c) => c.phone ? <a className="hover:text-primary" href={`tel:${c.phone}`}>{c.phone}</a> : '—' },
        { key: 'email', label: 'Email', render: (c) => c.email ? <a className="hover:text-primary" href={`mailto:${c.email}`}>{c.email}</a> : '—' },
        { key: 'notifiedAt', label: 'Notified', render: (c) => c.notifiedAt ? fmtDateTime(c.notifiedAt) : <span className="text-warning">Not yet</span> },
      ]} />
  );
}

function ClosureTab({ rec, canClose, onClose }: { rec: RecordResult<IncidentRow>; canClose: boolean; onClose: () => void }) {
  const r = rec.data;
  const actions = rec.related.actions ?? [];
  const tasks = rec.related.tasks ?? [];
  const ms = (r.recovery_milestones ?? []).filter((m) => m.status !== 'cancelled');
  const checks = [
    { ok: !actions.some((a: any) => ['proposed', 'pending_approval', 'approved', 'executed_manually'].includes(a.status)), label: 'Every response action is verified, rejected or cancelled' },
    { ok: !tasks.some((t: any) => !['done', 'cancelled'].includes(t.status)), label: 'All incident tasks are complete' },
    { ok: ms.every((m) => m.status === 'done'), label: 'All recovery milestones are complete' },
    { ok: r.operational_impact !== 'unknown' && r.safety_impact !== 'unknown', label: 'Operational and safety impact are assessed' },
    { ok: (r.lessons_learned ?? '').trim().length >= 20, label: 'Lessons learned documented' },
    { ok: (r.closure_review ?? '').trim().length >= 20, label: 'Closure review completed' },
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Closure readiness" description="The server enforces these checks when the incident is closed. Lessons learned and the closure review are entered when closing the incident."
        actions={canClose && <Button size="sm" onClick={onClose}>Close incident…</Button>}>
        <ul className="flex flex-col gap-2">
          {checks.map((c) => (
            <li key={c.label} className="flex items-center gap-2 text-sm">
              <CheckCircle2 className={cn('size-4 shrink-0', c.ok ? 'text-success' : 'text-muted-foreground/40')} aria-hidden />
              <span className={cn(!c.ok && 'text-muted-foreground')}>{c.label}</span><span className="sr-only">{c.ok ? '(done)' : '(outstanding)'}</span>
            </li>
          ))}
        </ul>
        {r.status !== 'recovery' && r.status !== 'closed' && <p className="mt-3 text-xs text-muted-foreground">Incidents can be closed from the Recovery stage.</p>}
      </Panel>
      <Panel title="Lessons learned & closure review">
        <FieldList columns={1} items={[
          { label: 'Lessons learned', value: r.lessons_learned && <span className="whitespace-pre-wrap">{r.lessons_learned}</span> },
          { label: 'Closure review', value: r.closure_review && <span className="whitespace-pre-wrap">{r.closure_review}</span> },
          { label: 'Closed', value: r.closed_at ? fmtDateTime(r.closed_at) : null },
        ]} />
      </Panel>
    </div>
  );
}

function IncidentAside({ rec }: { rec: RecordResult<IncidentRow> }) {
  const r = rec.data;
  const dur = (a?: string, b?: string) => (a && b ? `${Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 3600_000))} h` : null);
  return (
    <Panel title="Key times">
      <FieldList columns={1} items={[
        { label: 'Detected', value: fmtDateTime(r.detected_at, undefined, true) },
        { label: 'Contained', value: r.contained_at ? `${fmtDateTime(r.contained_at)} (${dur(r.detected_at, r.contained_at)} after detection)` : 'Not yet contained' },
        { label: 'Closed', value: r.closed_at ? fmtDateTime(r.closed_at) : 'Open' },
        { label: 'Playbook', value: r.playbook_name ? <Link className="hover:text-primary" to={`/incidents/playbooks/${r.playbook_id}`}>{r.playbook_name}</Link> : 'None applied' },
      ]} />
    </Panel>
  );
}
