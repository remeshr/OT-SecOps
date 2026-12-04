import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileClock, Link2, Pencil, Unlink } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage, post } from '@/lib/api';
import { fmtDate, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAction, useInvalidate } from '@/hooks/use-resource';
import { RefSelect, UserSelect } from '@/components/app/pickers';
import { EvidencePanel, FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { isoDay } from '@/modules/tasks/lib';
import { ActionPanel } from '@/modules/threats/common';

export function validity(e: { status?: string; valid_until?: string | null }) {
  if (e.status === 'requested') return { label: 'Requested', tone: 'info' as const };
  if (e.status === 'rejected') return { label: 'Rejected', tone: 'bad' as const };
  if (!e.valid_until) return { label: 'No expiry set', tone: 'neutral' as const };
  const d = String(e.valid_until).slice(0, 10);
  const today = isoDay(new Date());
  const in30 = isoDay(new Date(Date.now() + 30 * 86_400_000));
  if (d < today) return { label: `Expired ${fmtDate(d)}`, tone: 'bad' as const };
  if (d <= in30) return { label: `Expires ${fmtDate(d)}`, tone: 'warn' as const };
  return { label: `Valid until ${fmtDate(d)}`, tone: 'good' as const };
}

/** Inline evidence request (due date, note and — when the control has no owner — a recipient). */
function RequestPanel({ control, open, onOpenChange }: { control: any; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [due, setDue] = useState(isoDay(new Date(Date.now() + 14 * 86_400_000)));
  const [note, setNote] = useState('');
  const [owner, setOwner] = useState<string | null>(null);
  const act = useAction(`/compliance/controls/${control.id}/evidence-request`, { invalidate: ['tasks', 'controls'], success: (t: any) => `Evidence request ${t.ref} sent` });
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title="Request evidence" submitLabel="Send request"
      description={<>Creates an evidence-request task for {control.owner_name ?? 'the selected person'} linked to {control.control_id}.</>}
      disabled={!due || (!control.owner_name && !owner)}
      onSubmit={() => act.mutateAsync({ due_date: due, note: note || undefined, owner_id: owner ?? undefined })}>
      <div className="grid gap-3 sm:grid-cols-2">
        {!control.owner_name && <div className="flex flex-col gap-1.5"><Label htmlFor="er-owner">Recipient (control has no owner)</Label><UserSelect id="er-owner" value={owner} onChange={setOwner} /></div>}
        <div className="flex flex-col gap-1.5"><Label htmlFor="er-due">Due date</Label><Input id="er-due" type="date" min={isoDay(new Date())} value={due} onChange={(e) => setDue(e.target.value)} /></div>
      </div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="er-note">What is needed</Label><Textarea id="er-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Export of firewall rule review for Q3, signed by the zone owner." /></div>
    </ActionPanel>
  );
}

export default function ControlDetailPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const [request, setRequest] = useState(false);
  const [linkId, setLinkId] = useState<string | null>(null);
  const link = async (evidenceId: string, quiet = false) => {
    try { await post(`/compliance/controls/${id}/evidence`, { evidenceId }); if (!quiet) toast.success('Evidence linked'); invalidate('controls', 'frameworks'); setLinkId(null); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const unlink = async (evidenceId: string) => {
    try { await del(`/compliance/controls/${id}/evidence/${evidenceId}`); toast.success('Evidence unlinked'); invalidate('controls', 'frameworks'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  return (
    <RecordDetail<any>
      resource="controls" id={id}
      title={(c) => `${c.control_id} ${c.title}`}
      titleText={(c) => `${c.control_id} — ${c.title}`}
      eyebrow={(c) => <Link className="hover:text-primary" to={`/compliance/frameworks/${c.framework_id}`}>{c.framework_name}</Link>}
      crumbs={(c) => [{ title: c.framework_name, path: `/compliance/frameworks/${c.framework_id}` }, { title: c.control_id }]}
      badges={(c) => <><StatusBadge value={c.applicability} /><StatusBadge value={c.implementation_status} />{c.assessment_status === 'not_assessed' ? <StatusBadge value="unknown" label="Not assessed" /> : <StatusBadge value={c.assessment_status} />}</>}
      hideBuiltins={['evidence']}
      actions={(rec) => rec.permissions.write && (
        <>
          <Button variant="outline" onClick={() => navigate(`/compliance/controls/${id}/edit`)}><Pencil className="size-4" />Edit</Button>
          <Button onClick={() => setRequest(true)} aria-expanded={request}><FileClock className="size-4" />Request evidence</Button>
        </>
      )}
      summary={(rec) => {
        const c = rec.data;
        return (
          <>
          <RequestPanel control={c} open={request} onOpenChange={setRequest} />
          <Panel>
            <FieldList columns={3} items={[
              { label: 'Control owner', value: c.owner_name ?? <span className="text-warning">No owner</span> },
              { label: 'Applicability', value: <StatusBadge value={c.applicability} /> },
              { label: 'Implementation', value: <StatusBadge value={c.implementation_status} /> },
              { label: 'Assessment', value: c.assessment_status === 'not_assessed' ? 'Not assessed — status unknown' : humanize(c.assessment_status) },
              { label: 'Last assessed', value: c.last_assessed ? fmtDate(String(c.last_assessed).slice(0, 10)) : 'Never' },
              { label: 'Next review', value: c.next_review ? <span className={cn(String(c.next_review).slice(0, 10) < isoDay(new Date()) && 'text-danger font-medium')}>{fmtDate(String(c.next_review).slice(0, 10))}</span> : null },
              c.applicability !== 'applicable' ? { label: 'Applicability rationale', value: c.applicability_reason, wide: true } : null,
            ]} />
          </Panel>
          </>
        );
      }}
      tabs={[
        {
          key: 'overview', label: 'Description', render: (rec) => (
            <div className="flex flex-col gap-4">
              <Panel title="Control description"><p className="text-sm whitespace-pre-wrap">{rec.data.description || <span className="text-muted-foreground">No description recorded.</span>}</p></Panel>
              <p className="text-xs text-muted-foreground">Descriptions should be your own wording or authorised framework content. Results are updated from audit worksheets.</p>
            </div>
          ),
        },
        {
          key: 'evidence', label: 'Evidence', count: (rec) => rec.related.evidence?.length, render: (rec) => (
            <div className="flex flex-col gap-5">
              <RelatedList title="Linked evidence" rows={rec.related.evidence} empty="No evidence linked — the control cannot be demonstrated."
                actions={rec.permissions.write && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-80"><RefSelect resource="evidence" value={linkId} onChange={setLinkId} placeholder="Link existing evidence…" />
                    <Button size="sm" disabled={!linkId} onClick={() => linkId && link(linkId)}><Link2 className="size-3.5" />Link</Button></div>
                )}
                columns={[
                  { key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'title', label: 'Evidence' }, { key: 'kind', label: 'Type', render: (e: any) => humanize(e.kind) },
                  { key: 'valid_until', label: 'Validity', render: (e: any) => { const v = validity(e); return <StatusBadge value={v.label} label={v.label} tone={v.tone} />; } },
                  { key: 'review_date', label: 'Review', render: (e: any) => (e.review_date ? fmtDate(String(e.review_date).slice(0, 10)) : '—') },
                  ...(rec.permissions.write ? [{ key: 'actions', label: '', render: (e: any) => <Button variant="ghost" mode="icon" size="sm" aria-label={`Unlink ${e.title}`} onClick={(ev) => { ev.stopPropagation(); unlink(e.id); }}><Unlink className="size-3.5" /></Button> }] : []),
                ]} />
              <EvidencePanel type="controls" id={id} canUpload={rec.permissions.write} onUploaded={(ev) => { link(ev.id, true); qc.invalidateQueries({ queryKey: ['evidence', 'controls', id] }); }}
                warning="Files uploaded here are linked to this control automatically. Set validity and review dates on the Evidence page." />
            </div>
          ),
        },
        {
          key: 'findings', label: 'Findings', count: (rec) => rec.related.findings?.length, render: (rec) => (
            <RelatedList title="Audit findings" rows={rec.related.findings} href={(f: any) => `/compliance/findings/${f.id}`} empty="No findings raised against this control."
              columns={[{ key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'title', label: 'Finding' }, { key: 'severity', label: 'Severity', render: (f: any) => <SeverityBadge value={f.severity} /> }, { key: 'status', label: 'Status', render: (f: any) => <StatusBadge value={f.status} /> }]} />
          ),
        },
        {
          key: 'policies', label: 'Policies', count: (rec) => rec.related.policies?.length, render: (rec) => (
            <RelatedList title="Mapped policies & procedures" rows={rec.related.policies} href={(p: any) => `/compliance/policies/${p.id}`} empty="No policies mapped to this control."
              columns={[{ key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'title', label: 'Policy' }, { key: 'version', label: 'Version' }, { key: 'status', label: 'Status', render: (p: any) => <StatusBadge value={p.status} /> }]} />
          ),
        },
      ]}
    />
  );
}
