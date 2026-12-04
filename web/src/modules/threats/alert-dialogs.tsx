import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { useInvalidate } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { EnumSelect, RefSelect, UserSelect } from '@/components/app/pickers';
import { SeverityBadge } from '@/components/app/status';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, enumOpts, fromLocalInput, Notice, toLocalInput } from './common';

export const ALERT_OUTCOMES = ['true_positive', 'benign', 'false_positive', 'duplicate', 'inconclusive'] as const;
export const EVIDENCE_KINDS = ['observation', 'network', 'host', 'log', 'analyst_note', 'threat_intel', 'external'] as const;

export interface AlertRow {
  id: string; ref: string; title: string; description?: string; category: string; severity: string; confidence: string; source: string;
  rule_id?: string; rule_name?: string; site_id?: string; site_name?: string; asset_names?: string; asset_count: number; first_seen: string; last_seen: string;
  occurrence_count: number; owner_id?: string; owner_name?: string; status: string; suppression_reason?: string; suppressed_until?: string;
  outcome?: string; outcome_notes?: string; incident_id?: string; incident_ref?: string; evidence: any[]; baseline_deviation?: string;
  collection_limitations?: string; recommended_steps: string[]; related_alert_ids: string[]; updated_at: string; created_at: string;
}

export type AlertDialogKind = 'assign' | 'evidence' | 'link' | 'suppress' | 'close' | 'escalate' | 'reopen' | 'acknowledge';
export interface AlertDialogState { kind: AlertDialogKind; ids: string[]; alerts?: Pick<AlertRow, 'id' | 'ref' | 'title' | 'severity' | 'status'>[] }

const RESOURCES = ['alerts', 'incidents'];

/** All alert triage actions as inline panels (no pop-ups), driven by a single state object (single alert or bulk selection). Render near the triggering controls. */
export function AlertDialogs({ state, onClose }: { state: AlertDialogState | null; onClose: () => void }) {
  const kind = state?.kind;
  const props = { ids: state?.ids ?? [], alerts: state?.alerts ?? [], onClose };
  return (
    <>
      <AcknowledgeDialog open={kind === 'acknowledge'} {...props} />
      <AssignDialog open={kind === 'assign'} {...props} />
      <EvidenceDialog open={kind === 'evidence'} {...props} />
      <LinkDialog open={kind === 'link'} {...props} />
      <SuppressDialog open={kind === 'suppress'} {...props} />
      <CloseDialog open={kind === 'close'} {...props} />
      <EscalateDialog open={kind === 'escalate'} {...props} />
      <ReopenDialog open={kind === 'reopen'} {...props} />
    </>
  );
}

interface P { open: boolean; ids: string[]; alerts: AlertDialogState['alerts'] & {}; onClose: () => void }
const label = (p: P) => (p.ids.length === 1 ? p.alerts[0]?.ref ?? 'alert' : `${p.ids.length} alerts`);

function reportBulk(res: { updated: number; failed: { id: string; error: string }[] }, verb: string) {
  if (res.failed.length) toast.warning(`${res.updated} ${verb}, ${res.failed.length} skipped`, { description: res.failed[0]?.error });
  else toast.success(`${res.updated} alert${res.updated === 1 ? '' : 's'} ${verb}`);
}

function AcknowledgeDialog(p: P) {
  const invalidate = useInvalidate();
  const [note, setNote] = useState('');
  useEffect(() => { if (p.open) setNote(''); }, [p.open]);
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Acknowledge ${label(p)}`} submitLabel="Acknowledge"
      description="Acknowledging records that someone is looking at the alert. Unassigned alerts are assigned to you."
      onSubmit={async () => {
        if (p.ids.length === 1) { await post(`/alerts/${p.ids[0]}/acknowledge`, { note: note || undefined }); toast.success(`${label(p)} acknowledged`); }
        else reportBulk(await post('/alerts/bulk', { ids: p.ids, action: 'acknowledge' }), 'acknowledged');
        invalidate(...RESOURCES);
      }}>
      {p.ids.length === 1 && (
        <Field label="Triage note (optional)" htmlFor="ack-note" help="Added to the alert’s comments.">
          <Textarea id="ack-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
        </Field>
      )}
    </ActionPanel>
  );
}

function AssignDialog(p: P) {
  const invalidate = useInvalidate();
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => { if (p.open) setOwner(null); }, [p.open]);
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Assign ${label(p)}`} submitLabel="Assign" disabled={!owner}
      description="The new owner is notified. Only people who can work on threat alerts are listed."
      onSubmit={async () => {
        if (p.ids.length === 1) { await post(`/alerts/${p.ids[0]}/assign`, { ownerId: owner }); toast.success(`${label(p)} assigned`); }
        else reportBulk(await post('/alerts/bulk', { ids: p.ids, action: 'assign', ownerId: owner }), 'assigned');
        invalidate(...RESOURCES);
      }}>
      <Field label="Owner" htmlFor="assign-owner" required><UserSelect id="assign-owner" value={owner} onChange={(v) => setOwner(v)} permission="threats:write" /></Field>
    </ActionPanel>
  );
}

function EvidenceDialog(p: P) {
  const invalidate = useInvalidate();
  const [kind, setKind] = useState<string | null>('observation');
  const [detail, setDetail] = useState('');
  const [source, setSource] = useState('');
  const [at, setAt] = useState('');
  useEffect(() => { if (p.open) { setKind('observation'); setDetail(''); setSource(''); setAt(''); } }, [p.open]);
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Add evidence to ${label(p)}`} submitLabel="Add evidence" disabled={detail.trim().length < 3 || !kind}
      description="Structured evidence is appended to the alert’s observed-evidence record (it cannot be edited afterwards). Attach files on the Attachments tab."
      onSubmit={async () => {
        await post(`/alerts/${p.ids[0]}/evidence`, { kind, detail: detail.trim(), source: source.trim() || undefined, observedAt: at ? fromLocalInput(at) : undefined });
        invalidate('alerts'); toast.success('Evidence added');
      }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Evidence type" htmlFor="ev-kind" required><EnumSelect id="ev-kind" value={kind} onChange={setKind} options={enumOpts(EVIDENCE_KINDS)} /></Field>
        <Field label="Observed at" htmlFor="ev-at" help="Leave empty for now."><Input id="ev-at" type="datetime-local" value={at} max={toLocalInput(new Date())} onChange={(e) => setAt(e.target.value)} /></Field>
      </div>
      <Field label="What was observed" htmlFor="ev-detail" required help="Facts only — e.g. “PCAP shows 14 Modbus FC16 writes from 10.10.4.21 between 02:10 and 02:14”.">
        <Textarea id="ev-detail" rows={5} value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={4000} />
      </Field>
      <Field label="Source" htmlFor="ev-source" help="Collector, tool, log or person the evidence came from."><Input id="ev-source" value={source} onChange={(e) => setSource(e.target.value)} maxLength={200} placeholder="e.g. Historian event log" /></Field>
    </ActionPanel>
  );
}

function LinkDialog(p: P) {
  const invalidate = useInvalidate();
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => { if (p.open) setIds([]); }, [p.open]);
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Link related alerts to ${label(p)}`} submitLabel="Link alerts" disabled={!ids.length}
      description="Links are two-way, so each alert shows the other under Related activity."
      onSubmit={async () => { await post(`/alerts/${p.ids[0]}/link`, { alertIds: ids }); invalidate('alerts'); toast.success(`${ids.length} alert${ids.length === 1 ? '' : 's'} linked`); }}>
      <Field label="Related alerts" htmlFor="link-alerts" required><RefSelect id="link-alerts" resource="alerts" multiple value={ids} onChange={setIds} placeholder="Search alerts by ID or title…" /></Field>
    </ActionPanel>
  );
}

function SuppressDialog(p: P) {
  const invalidate = useInvalidate();
  const [reason, setReason] = useState('');
  const [days, setDays] = useState<string | null>('7');
  useEffect(() => { if (p.open) { setReason(''); setDays('7'); } }, [p.open]);
  const until = new Date(Date.now() + Number(days ?? 7) * 86400_000);
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Suppress ${label(p)}`} submitLabel="Suppress" disabled={reason.trim().length < 10}
      description="Suppression hides repeat notifications for a bounded period (maximum 30 days). The alert automatically returns to acknowledged when it expires."
      onSubmit={async () => {
        await post(`/alerts/${p.ids[0]}/suppress`, { reason: reason.trim(), until: until.toISOString() });
        invalidate('alerts'); toast.success(`${label(p)} suppressed until ${fmtDateTime(until)}`);
      }}>
      <Field label="Reason" htmlFor="sup-reason" required help="At least 10 characters, e.g. “Expected during approved PLC firmware work (CR-00031)”.">
        <Textarea id="sup-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} />
      </Field>
      <Field label="Suppress for" htmlFor="sup-days" required help={`Expires ${fmtDateTime(until, undefined, true)}`}>
        <EnumSelect id="sup-days" value={days} onChange={setDays} options={[['1', '24 hours'], ['3', '3 days'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days (maximum)']].map(([value, l]) => ({ value, label: l }))} />
      </Field>
      <Notice tone="neutral">For a permanent change in expected behaviour, tune the detection rule instead of suppressing alerts.</Notice>
    </ActionPanel>
  );
}

function CloseDialog(p: P) {
  const invalidate = useInvalidate();
  const [outcome, setOutcome] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  useEffect(() => { if (p.open) { setOutcome(null); setNotes(''); } }, [p.open]);
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Close ${label(p)}`} submitLabel="Close with outcome" disabled={!outcome || notes.trim().length < 5}
      description="Closing requires a documented outcome. False-positive and benign outcomes feed the detection rule’s observed false-positive rate."
      onSubmit={async () => {
        if (p.ids.length === 1) { await post(`/alerts/${p.ids[0]}/close`, { outcome, notes: notes.trim() }); toast.success(`${label(p)} closed`); }
        else reportBulk(await post('/alerts/bulk', { ids: p.ids, action: 'close', outcome, notes: notes.trim() }), 'closed');
        invalidate(...RESOURCES);
      }}>
      <Field label="Outcome" htmlFor="close-outcome" required><EnumSelect id="close-outcome" value={outcome} onChange={setOutcome} options={enumOpts(ALERT_OUTCOMES)} /></Field>
      <Field label="Outcome notes" htmlFor="close-notes" required help="What was found and why this outcome was chosen.">
        <Textarea id="close-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
      </Field>
    </ActionPanel>
  );
}

function ReopenDialog(p: P) {
  const invalidate = useInvalidate();
  const [reason, setReason] = useState('');
  useEffect(() => { if (p.open) setReason(''); }, [p.open]);
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Re-open ${label(p)}`} submitLabel="Re-open" disabled={reason.trim().length < 5}
      onSubmit={async () => { await post(`/alerts/${p.ids[0]}/reopen`, { reason: reason.trim() }); invalidate('alerts'); toast.success(`${label(p)} re-opened for investigation`); }}>
      <Field label="Reason" htmlFor="reopen-reason" required><Textarea id="reopen-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </ActionPanel>
  );
}

function EscalateDialog(p: P) {
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const [mode, setMode] = useState<string | null>('new');
  const [incident, setIncident] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<string | null>(null);
  const [summary, setSummary] = useState('');
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => {
    if (!p.open) return;
    setMode('new'); setIncident(null); setSummary(''); setOwner(user?.id ?? null);
    setTitle(p.alerts.length === 1 ? p.alerts[0].title : p.alerts.length ? `${p.alerts[0].title} (+${p.alerts.length - 1} related alerts)` : '');
    setSeverity(null);
  }, [p.open]); // eslint-disable-line react-hooks/exhaustive-deps
  const allowed = can('incidents:write');
  return (
    <ActionPanel open={p.open} onOpenChange={(o) => !o && p.onClose()} title={`Escalate ${label(p)} to an incident`} submitLabel={mode === 'new' ? 'Create incident' : 'Add to incident'}
      disabled={!allowed || (mode === 'new' ? title.trim().length < 3 : !incident)}
      description="Alerts are marked escalated and linked to the incident together with their affected assets; each alert is added to the incident’s evidence timeline."
      onSubmit={async () => {
        const res = await post<{ incident: { id: string; ref: string } }>('/alerts/escalate', mode === 'new'
          ? { alertIds: p.ids, title: title.trim(), severity: severity || undefined, summary: summary || undefined, ownerId: owner || undefined }
          : { alertIds: p.ids, incidentId: incident });
        invalidate(...RESOURCES);
        toast.success(`${mode === 'new' ? 'Incident created' : 'Alerts added to'} ${res.incident.ref}`, { action: { label: 'Open', onClick: () => navigate(`/incidents/${res.incident.id}`) } });
      }}>
      {!allowed && <Notice tone="warn">Your role cannot create or update incidents (incidents:write). Ask an incident handler to escalate.</Notice>}
      {p.alerts.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg border border-border p-2 max-h-36 overflow-y-auto">
          {p.alerts.map((a) => <li key={a.id} className="flex items-center gap-2 text-xs"><SeverityBadge value={a.severity} /><span className="font-mono text-muted-foreground">{a.ref}</span><span className="truncate">{a.title}</span></li>)}
        </ul>
      )}
      <Field label="Escalate to" htmlFor="esc-mode"><EnumSelect id="esc-mode" value={mode} onChange={setMode} options={[{ value: 'new', label: 'A new incident' }, { value: 'existing', label: 'An existing open incident' }]} /></Field>
      {mode === 'existing' ? (
        <Field label="Incident" htmlFor="esc-inc" required><RefSelect id="esc-inc" resource="incidents" value={incident} onChange={setIncident} filters={{ status: { neq: 'closed' } }} placeholder="Search open incidents…" /></Field>
      ) : (
        <>
          <Field label="Incident title" htmlFor="esc-title" required><Input id="esc-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Severity" htmlFor="esc-sev" help="Defaults to the highest alert severity."><EnumSelect id="esc-sev" value={severity} onChange={setSeverity} allowEmpty options={enumOpts(['critical', 'high', 'medium', 'low'])} placeholder="Derive from alerts" /></Field>
            <Field label="Incident owner" htmlFor="esc-owner"><UserSelect id="esc-owner" value={owner} onChange={(v) => setOwner(v)} permission="incidents:write" /></Field>
          </div>
          <Field label="Summary" htmlFor="esc-summary"><Textarea id="esc-summary" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
        </>
      )}
    </ActionPanel>
  );
}

export const humanCategory = (c?: string) => humanize(c);
