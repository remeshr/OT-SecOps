import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { humanize } from '@/lib/format';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { FormPage, FormSection, RecordFormPage } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { EnumSelect, UserSelect } from '@/components/app/pickers';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { describeError, Field, fromLocalInput, Notice, toLocalInput } from '@/modules/threats/common';
import { ACTION_FORM, INCIDENT_FORM, type ActionRow, type Contact, type IncidentRow } from './shared';

const INCIDENT_SECTIONS = [
  { title: 'Incident', description: 'What happened and how serious it is.', fields: ['title', 'severity', 'category', 'detected_at', 'summary'] },
  { title: 'Ownership & scope', description: 'Who leads the response and which sites are affected.', fields: ['owner_id', 'site_id', 'site_ids'] },
  { title: 'Impact', description: 'Unknown impact is shown as unknown — never as “none”. It can be refined later.', fields: ['operational_impact', 'safety_impact', 'impact_notes'] },
];

const ACTION_SECTIONS = [
  { title: 'Action', fields: ['title', 'action_type', 'affects_production'] },
  { title: 'Scope & impact', description: 'Approval is bound to this exact plan.', fields: ['asset_ids', 'scope', 'operational_impact'] },
];

/** /incidents/new — declare an incident. */
export function IncidentNewPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  return (
    <RecordFormPage resource="incidents" fields={INCIDENT_FORM} sections={INCIDENT_SECTIONS} title="Declare incident"
      description="Record what is known now; impact can be refined later. Unknown impact is shown as unknown — never as “none”."
      initial={{ severity: 'high', detected_at: new Date().toISOString(), operational_impact: 'unknown', safety_impact: 'unknown', owner_id: user?.id }}
      backTo="/incidents" crumbs={[{ title: 'Declare incident' }]} submitLabel="Declare incident"
      onSaved={(row) => navigate(`/incidents/${row.id}`)} />
  );
}

/** /incidents/:id/edit — edit incident details (status changes use the workflow). */
export function IncidentEditPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="incidents" id={id} fields={INCIDENT_FORM} sections={INCIDENT_SECTIONS}
      description="Status changes use the workflow buttons on the incident so guard rails and the timeline are applied."
      backTo={`/incidents/${id}`} crumbs={[{ title: 'Edit' }]} onSaved={() => navigate(`/incidents/${id}`)} />
  );
}

/** /incidents/:id/actions/new — propose a response action for an incident. */
export function ActionNewPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const inc = useRecord<IncidentRow>('incidents', id);
  const back = `/incidents/${id}?tab=actions`;
  return (
    <RecordFormPage resource="response_actions" fields={ACTION_FORM} sections={ACTION_SECTIONS} title="Propose response action"
      description="Proposing records the plan only. It must be submitted for authorisation (incident commander, then operational safety review) and is always executed manually or by a connected platform — never by OT Security Operations."
      initial={{ incident_id: id, affects_production: true, action_type: 'isolate' }} transform={(v) => ({ ...v, incident_id: id })}
      backTo={back} crumbs={[{ title: inc.data?.data.ref ?? 'Incident', path: `/incidents/${id}` }, { title: 'Propose action' }]} submitLabel="Propose action"
      onSaved={() => navigate(back)} />
  );
}

/** /incidents/actions/:id/edit — edit a response action plan. */
export function ActionEditPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<ActionRow>('response_actions', id);
  const back = `/incidents/approvals?action=${id}`;
  const approved = rec.data?.data.status === 'approved';
  return (
    <RecordFormPage resource="response_actions" id={id} fields={ACTION_FORM} sections={ACTION_SECTIONS}
      title={rec.data ? `Edit ${rec.data.data.ref}` : undefined}
      description={approved ? 'Changing the scope, assets or type of an approved action invalidates its approval; it must be re-authorised.' : 'Approval is bound to this plan.'}
      backTo={back} crumbs={[{ title: rec.data?.data.ref ?? 'Response action', path: back }, { title: 'Edit plan' }]} onSaved={() => navigate(back)} />
  );
}

function useIncident(id: string) {
  const rec = useRecord<IncidentRow>('incidents', id);
  const fallback = rec.isLoading ? <PageSkeleton />
    : !rec.data ? <Page title="Incident unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page> : null;
  return { inc: rec.data?.data, fallback };
}

/** /incidents/:id/tasks/new — add an incident task. */
export function IncidentTaskNewPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const { inc, fallback } = useIncident(id);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [owner, setOwner] = useState<string | null>(null);
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState<string | null>('medium');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (inc) setPriority(inc.severity === 'critical' ? 'high' : 'medium'); }, [inc?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (fallback || !inc) return fallback;
  const back = `/incidents/${id}?tab=tasks`;
  const submit = async () => {
    if (title.trim().length < 3) { setError('Enter a task title (at least 3 characters).'); return; }
    setBusy(true); setError(null);
    try {
      await post(`/incidents/${id}/tasks`, { title: title.trim(), description: description || undefined, ownerId: owner, dueDate: due || null, priority });
      invalidate('incidents', 'tasks', 'alerts', 'response_actions'); toast.success('Task created'); navigate(back);
    } catch (e) { setError(describeError(e)); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    finally { setBusy(false); }
  };
  return (
    <FormPage title="Add incident task" description={`${inc.ref} · ${inc.title}`} backTo={back}
      crumbs={[{ title: inc.ref, path: `/incidents/${id}` }, { title: 'Add task' }]} onSubmit={submit} busy={busy} error={error} submitLabel="Create task">
      <FormSection title="Task" description="The task is linked to this incident and appears on its Tasks tab.">
        <div className="flex flex-col gap-4">
          <Field label="Task" htmlFor="tk-title" required><Input id="tk-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} /></Field>
          <Field label="Details" htmlFor="tk-desc"><Textarea id="tk-desc" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        </div>
      </FormSection>
      <FormSection title="Assignment & timing">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Owner" htmlFor="tk-owner"><UserSelect id="tk-owner" value={owner} onChange={(v) => setOwner(v)} /></Field>
          <Field label="Due" htmlFor="tk-due"><Input id="tk-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <Field label="Priority" htmlFor="tk-pri"><EnumSelect id="tk-pri" value={priority} onChange={setPriority} options={['critical', 'high', 'medium', 'low'].map((v) => ({ value: v, label: humanize(v) }))} /></Field>
        </div>
      </FormSection>
    </FormPage>
  );
}

/** /incidents/:id/contacts — edit escalation contacts. */
export function IncidentContactsPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const { inc, fallback } = useIncident(id);
  const [rows, setRows] = useState<Contact[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (inc && rows === null) setRows(inc.escalation_contacts?.length ? inc.escalation_contacts.map((c) => ({ ...c })) : [{ name: '', role: '' }]);
  }, [inc, rows]);
  if (fallback || !inc) return fallback;
  const list = rows ?? [];
  const back = `/incidents/${id}?tab=contacts`;
  const set = (i: number, k: keyof Contact, v: string | null) => setRows(list.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const submit = async () => {
    if (!list.every((r) => r.name.trim().length >= 2)) { setError('Every contact needs a name (at least 2 characters).'); return; }
    setBusy(true); setError(null);
    try {
      await post(`/incidents/${id}/contacts`, { contacts: list.map((r) => ({ ...r, name: r.name.trim(), email: r.email?.trim() || null, notifiedAt: r.notifiedAt || null })) });
      invalidate('incidents'); toast.success('Escalation contacts saved'); navigate(back);
    } catch (e) { setError(describeError(e)); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    finally { setBusy(false); }
  };
  return (
    <FormPage title="Escalation contacts" description={`${inc.ref} · ${inc.title}`} backTo={back}
      crumbs={[{ title: inc.ref, path: `/incidents/${id}` }, { title: 'Escalation contacts' }]} onSubmit={submit} busy={busy} error={error} submitLabel="Save contacts">
      <Notice tone="neutral">People and organisations to escalate to (plant manager, safety lead, vendor support, authorities). Record when each was notified. OT Security Operations does not contact them automatically.</Notice>
      {list.map((r, i) => (
        <FormSection key={i} title={r.name.trim() || `Contact ${i + 1}`} description={r.role || undefined}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Name" htmlFor={`ct-n-${i}`} required><Input id={`ct-n-${i}`} value={r.name} onChange={(e) => set(i, 'name', e.target.value)} /></Field>
            <Field label="Role" htmlFor={`ct-r-${i}`}><Input id={`ct-r-${i}`} value={r.role ?? ''} onChange={(e) => set(i, 'role', e.target.value)} placeholder="e.g. Shift supervisor" /></Field>
            <Field label="Organisation" htmlFor={`ct-o-${i}`}><Input id={`ct-o-${i}`} value={r.organisation ?? ''} onChange={(e) => set(i, 'organisation', e.target.value)} /></Field>
            <Field label="Phone" htmlFor={`ct-p-${i}`}><Input id={`ct-p-${i}`} type="tel" value={r.phone ?? ''} onChange={(e) => set(i, 'phone', e.target.value)} /></Field>
            <Field label="Email" htmlFor={`ct-e-${i}`}><Input id={`ct-e-${i}`} type="email" value={r.email ?? ''} onChange={(e) => set(i, 'email', e.target.value)} /></Field>
            <Field label="Notified at" htmlFor={`ct-t-${i}`}><Input id={`ct-t-${i}`} type="datetime-local" value={toLocalInput(r.notifiedAt)} onChange={(e) => set(i, 'notifiedAt', e.target.value ? fromLocalInput(e.target.value) : null)} /></Field>
          </div>
          <div className="mt-4 flex justify-end">
            <Button type="button" variant="ghost" size="sm" onClick={() => setRows(list.filter((_, j) => j !== i))}><Trash2 className="size-3.5" />Remove contact</Button>
          </div>
        </FormSection>
      ))}
      <Button type="button" variant="outline" className="self-start" onClick={() => setRows([...list, { name: '', role: '' }])}><Plus className="size-4" />Add contact</Button>
    </FormPage>
  );
}
