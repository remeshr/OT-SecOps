import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { humanize } from '@/lib/format';
import { useInvalidate, useResourceList } from '@/hooks/use-resource';
import { EnumSelect, RefSelect, UserSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, fromLocalInput, Notice, toLocalInput } from '@/modules/threats/common';
import { INCIDENT_FLOW, isBackward, type IncidentRow } from './shared';

const INV = ['incidents', 'tasks', 'alerts', 'response_actions'];

export function TransitionPanel({ incident, to, onClose }: { incident: IncidentRow; to: string | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [note, setNote] = useState('');
  const [lessons, setLessons] = useState('');
  const [review, setReview] = useState('');
  useEffect(() => { if (to) { setNote(''); setLessons(incident.lessons_learned ?? ''); setReview(incident.closure_review ?? ''); } }, [to]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = to ? isBackward(incident.status, to) : false;
  const closing = to === 'closed';
  return (
    <ActionPanel open={!!to} onOpenChange={(o) => !o && onClose()} wide={closing}
      title={closing ? `Close ${incident.ref}` : `${back ? 'Return' : 'Advance'} ${incident.ref} to ${humanize(to)}`}
      submitLabel={closing ? 'Complete closure review & close' : back ? 'Move back' : `Move to ${humanize(to)}`}
      disabled={(back && note.trim().length < 5) || (closing && (lessons.trim().length < 20 || review.trim().length < 20))}
      description={closing
        ? 'The server checks that every response action is executed and verified (or rejected/cancelled), all incident tasks and recovery milestones are complete, and impacts are assessed.'
        : back ? 'Moving back a stage requires a reason, recorded on the incident timeline.' : 'The change is recorded on the incident timeline and the owner is notified.'}
      onSubmit={async () => {
        await post(`/incidents/${incident.id}/transition`, { to, note: note || undefined, ...(closing ? { lessonsLearned: lessons, closureReview: review } : {}) });
        invalidate(...INV); toast.success(closing ? `${incident.ref} closed` : `${incident.ref} moved to ${humanize(to)}`);
      }}>
      {to === 'containment' && <Notice tone="info">Containment actions that affect production must be proposed as response actions and approved (incident commander + operational safety review) before anyone performs them.</Notice>}
      {closing && (
        <>
          <Field label="Lessons learned" htmlFor="close-lessons" required help="What went well, what didn’t, and what will change (at least a few sentences)."><Textarea id="close-lessons" rows={5} value={lessons} onChange={(e) => setLessons(e.target.value)} /></Field>
          <Field label="Closure review" htmlFor="close-review" required help="Confirm root cause, scope of compromise, residual risk and that systems were returned to a known-good state."><Textarea id="close-review" rows={5} value={review} onChange={(e) => setReview(e.target.value)} /></Field>
        </>
      )}
      <Field label={back ? 'Reason' : 'Note (optional)'} htmlFor="tr-note" required={back}><Textarea id="tr-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </ActionPanel>
  );
}

export const nextStages = (status: string) => INCIDENT_FLOW[status] ?? [];

export function TimelinePanel({ incidentId, open, onClose }: { incidentId: string; open: boolean; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [kind, setKind] = useState<string | null>('observation');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [at, setAt] = useState('');
  useEffect(() => { if (open) { setKind('observation'); setTitle(''); setDetail(''); setAt(''); } }, [open]);
  return (
    <ActionPanel open={open} onOpenChange={(o) => !o && onClose()} title="Add timeline entry" submitLabel="Add entry" disabled={title.trim().length < 3}
      description="Timeline entries are part of the incident record and the exported report. Use the time the event happened, not when you record it."
      onSubmit={async () => { await post(`/incidents/${incidentId}/timeline`, { kind, title: title.trim(), detail: detail || undefined, at: at ? fromLocalInput(at) : undefined }); invalidate('incidents'); toast.success('Timeline entry added'); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor="tl-kind" required><EnumSelect id="tl-kind" value={kind} onChange={setKind} options={['observation', 'detection', 'action', 'decision', 'communication', 'evidence', 'milestone'].map((v) => ({ value: v, label: humanize(v) }))} /></Field>
        <Field label="When it happened" htmlFor="tl-at" help="Leave empty for now."><Input id="tl-at" type="datetime-local" value={at} max={toLocalInput(new Date())} onChange={(e) => setAt(e.target.value)} /></Field>
      </div>
      <Field label="Summary" htmlFor="tl-title" required><Input id="tl-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} /></Field>
      <Field label="Details" htmlFor="tl-detail"><Textarea id="tl-detail" rows={4} value={detail} onChange={(e) => setDetail(e.target.value)} /></Field>
    </ActionPanel>
  );
}

const LINK_TYPES = [
  { value: 'asset', label: 'Assets', resource: 'assets' }, { value: 'alert', label: 'Alerts', resource: 'alerts' },
  { value: 'vulnerability', label: 'Vulnerabilities', resource: 'vulnerabilities' }, { value: 'risk', label: 'Risks', resource: 'risks' },
];
export function LinkRecordsPanel({ incidentId, type, onClose }: { incidentId: string; type: string | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [t, setT] = useState<string | null>(type);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => { if (type) { setT(type); setIds([]); } }, [type]);
  const res = LINK_TYPES.find((x) => x.value === t);
  return (
    <ActionPanel open={!!type} onOpenChange={(o) => !o && onClose()} title="Link records" submitLabel="Link" disabled={!ids.length}
      description="Linked alerts are marked escalated to this incident. Links are recorded on the timeline."
      onSubmit={async () => { await post(`/incidents/${incidentId}/links`, { recordType: t, recordIds: ids }); invalidate(...INV); toast.success(`${ids.length} record${ids.length === 1 ? '' : 's'} linked`); }}>
      <Field label="Record type" htmlFor="lk-type"><EnumSelect id="lk-type" value={t} onChange={(v) => { setT(v); setIds([]); }} options={LINK_TYPES} /></Field>
      {res && <Field label={res.label} htmlFor="lk-ids" required><RefSelect key={res.resource} id="lk-ids" resource={res.resource} multiple value={ids} onChange={setIds} /></Field>}
    </ActionPanel>
  );
}

export function PlaybookPanel({ incident, open, onClose }: { incident: IncidentRow; open: boolean; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [pb, setPb] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const list = useResourceList<any>('playbooks', { filters: { status: ['active'] }, sort: 'name', pageSize: 100 }, { enabled: open });
  useEffect(() => { if (open) { setPb(incident.playbook_id ?? null); setOwner(incident.owner_id ?? null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = list.data?.data.find((p) => p.id === pb);
  return (
    <ActionPanel wide open={open} onOpenChange={(o) => !o && onClose()} title={`Apply a response playbook to ${incident.ref}`} submitLabel="Create tasks from playbook" disabled={!pb}
      description="Creates one task per playbook step, linked to this incident. Decision points and approval steps are flagged on the task; production-affecting steps must still be proposed as response actions."
      onSubmit={async () => { const r = await post<{ tasks: any[] }>(`/incidents/${incident.id}/apply-playbook`, { playbookId: pb, defaultOwnerId: owner || undefined }); invalidate(...INV); toast.success(`${r.tasks.length} tasks created`); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Playbook" htmlFor="pb-id" required><EnumSelect id="pb-id" value={pb} onChange={setPb} options={(list.data?.data ?? []).map((p) => ({ value: p.id, label: `${p.name} (v${p.version}, ${p.step_count} steps)` }))} placeholder={list.isLoading ? 'Loading…' : 'Choose an active playbook'} /></Field>
        <Field label="Default task owner" htmlFor="pb-owner" help="Defaults to the incident owner."><UserSelect id="pb-owner" value={owner} onChange={(v) => setOwner(v)} /></Field>
      </div>
      {chosen && (
        <ol className="flex flex-col gap-1.5 rounded-lg border border-border p-3 max-h-64 overflow-y-auto text-sm">
          {(chosen.steps ?? []).map((s: any, i: number) => (
            <li key={s.id ?? i} className="flex flex-wrap items-center gap-2">
              <span className="tabular text-xs text-muted-foreground w-5">{i + 1}.</span><span className="flex-1 min-w-0">{s.title}</span>
              {s.role && <span className="text-xs text-muted-foreground">{s.role}</span>}
              {s.kind === 'decision' && <span className="text-[0.6875rem] rounded bg-info-soft text-info px-1.5">Decision</span>}
              {(s.kind === 'approval' || s.approvalRequired) && <span className="text-[0.6875rem] rounded bg-warning-soft text-warning px-1.5">Approval</span>}
              {s.productionImpact && <span className="text-[0.6875rem] rounded bg-danger-soft text-danger px-1.5">Production impact</span>}
            </li>
          ))}
        </ol>
      )}
    </ActionPanel>
  );
}

export function MilestonePanel({ incidentId, open, onClose }: { incidentId: string; open: boolean; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [title, setTitle] = useState('');
  const [owner, setOwner] = useState<string | null>(null);
  const [due, setDue] = useState('');
  useEffect(() => { if (open) { setTitle(''); setOwner(null); setDue(''); } }, [open]);
  return (
    <ActionPanel open={open} onOpenChange={(o) => !o && onClose()} title="Plan recovery milestone" submitLabel="Add milestone" disabled={title.trim().length < 3}
      description="Recovery milestones track the return to normal operation (e.g. “Line 2 back in automatic control”). All must be complete before closure."
      onSubmit={async () => { await post(`/incidents/${incidentId}/milestones`, { title: title.trim(), ownerId: owner, due: due || null }); invalidate('incidents'); toast.success('Milestone added'); }}>
      <Field label="Milestone" htmlFor="ms-title" required><Input id="ms-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Owner" htmlFor="ms-owner"><UserSelect id="ms-owner" value={owner} onChange={(v) => setOwner(v)} /></Field>
        <Field label="Target date" htmlFor="ms-due"><Input id="ms-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
    </ActionPanel>
  );
}

/** Unlink control with an inline two-step confirmation (no browser confirm pop-up). */
export function UnlinkButton({ incidentId, recordType, recordId, label }: { incidentId: string; recordType: string; recordId: string; label: string }) {
  const invalidate = useInvalidate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirming) {
    return <Button size="sm" variant="ghost" mode="icon" aria-label={`Unlink ${label}`} onClick={(e) => { e.stopPropagation(); setConfirming(true); }}><Trash2 className="size-3.5" /></Button>;
  }
  return (
    <span role="group" aria-label={`Confirm unlinking ${label}`} className="inline-flex items-center gap-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
      <span className="sr-only">Unlink {label} from this incident? The change is recorded on the timeline.</span>
      <Button size="sm" variant="destructive" disabled={busy} onClick={async () => {
        setBusy(true);
        try { await post(`/incidents/${incidentId}/unlink`, { recordType, recordId }); invalidate(...INV); toast.success('Unlinked'); }
        catch (err: any) { toast.error(err?.message ?? 'Could not unlink'); }
        finally { setBusy(false); setConfirming(false); }
      }}>{busy ? 'Unlinking…' : 'Unlink'}</Button>
      <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep</Button>
    </span>
  );
}
