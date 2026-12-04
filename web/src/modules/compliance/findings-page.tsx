import { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardX, ListPlus, Pencil, Plus, Send, Stamp, Undo2 } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useAction, useInvalidate, useRecord, useSaveRecord } from '@/hooks/use-resource';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { CommentsPanel, EvidencePanel, FieldList } from '@/components/app/record-detail';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { newTaskHref } from '@/modules/tasks/task-form';
import { useCreateRedirect } from '@/modules/threats/common';
import { useComplianceSummary } from './shared';

export const FINDING_FORM: FormField[] = [
  { key: 'title', required: true, wide: true }, { key: 'severity', required: true }, { key: 'status', options: ['open', 'action_planned', 'in_progress', 'risk_accepted'] },
  { key: 'audit_id', label: 'Audit' }, { key: 'control_id', label: 'Control' }, { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
  { key: 'owner_id', label: 'Owner' }, { key: 'due_date', label: 'Due date' },
  { key: 'description', wide: true }, { key: 'corrective_action', label: 'Corrective action', wide: true },
];
const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'title', label: 'Finding', kind: 'title', width: 300, sub: (r) => [r.audit_name, r.control_code].filter(Boolean).join(' · ') || 'Not linked to an audit' },
  { key: 'severity', label: 'Severity', kind: 'severity', width: 120 },
  { key: 'status', label: 'Status', kind: 'status', width: 170 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'due_date', label: 'Due', width: 130, sortable: true, render: (r) => <span className={cn('tabular', r.overdue && 'text-danger font-medium')}>{r.due_date ? fmtDate(String(r.due_date).slice(0, 10)) : '—'}{r.overdue ? ' · overdue' : ''}</span> },
  { key: 'reviewer_name', label: 'Reviewer', kind: 'user', width: 150 },
  { key: 'reviewer_signoff_at', label: 'Signed off', kind: 'datetime', width: 150 },
  { key: 'site_name', label: 'Site', width: 150, hidden: true },
];

function FindingPanel({ id }: { id: string }) {
  const { can, user } = useAuth();
  const invalidate = useInvalidate();
  const rec = useRecord<any>('audit_findings', id);
  const [evidence, setEvidence] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const navigate = useNavigate();
  const save = useSaveRecord('audit_findings');
  const sign = useAction<{ decision: string; comment?: string }>(`/findings/${id}/sign-off`, { invalidate: ['audit_findings', 'audits'], success: (r: any) => (r.status === 'closed' ? 'Finding closed with reviewer sign-off' : 'Returned to owner') });
  if (rec.isError) return <ErrorState error={rec.error} onRetry={() => rec.refetch()} />;
  if (!rec.data) return <div className="p-5"><Skeleton className="h-64 ots-skeleton" /></div>;
  const f = rec.data.data;
  const write = rec.data.permissions.write;
  const isOwner = f.owner_id === user?.id;
  const ev = evidence ?? f.closure_evidence ?? '';
  return (
    <div className="p-4 sm:p-5 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-1.5"><span className="font-mono text-xs text-muted-foreground">{f.ref}</span><SeverityBadge value={f.severity} /><StatusBadge value={f.status} />{f.overdue && <StatusBadge value="overdue" />}</div>
      <FieldList columns={1} items={[
        { label: 'Audit', value: f.audit_id ? <Link className="text-primary hover:underline" to={`/compliance/audits/${f.audit_id}`}>{f.audit_ref} {f.audit_name}</Link> : null },
        { label: 'Control', value: f.control_id ? <Link className="text-primary hover:underline" to={`/compliance/controls/${f.control_id}`}>{f.control_code}</Link> : null },
        { label: 'Owner', value: f.owner_name }, { label: 'Due', value: f.due_date ? fmtDate(String(f.due_date).slice(0, 10)) : null },
        { label: 'Description', value: f.description }, { label: 'Corrective action', value: f.corrective_action },
        f.reviewer_signoff_at ? { label: 'Reviewer sign-off', value: `${f.reviewer_name} · ${fmtDateTime(f.reviewer_signoff_at)}` } : null,
      ]} />
      <div className="flex flex-wrap gap-2">
        {write && f.status !== 'closed' && <Button size="sm" variant="outline" onClick={() => navigate(`/compliance/findings/${id}/edit`)}><Pencil className="size-3.5" />Edit</Button>}
        {can('tasks:write') && f.status !== 'closed' && <Button size="sm" variant="outline" onClick={() => navigate(newTaskHref({ title: 'Corrective action task', returnTo: `/compliance/findings/${id}`, links: [{ type: 'audit_finding', id, label: `${f.ref} ${f.title}` }],
          initial: { type: 'corrective_action', owner_id: f.owner_id, due_date: f.due_date ? String(f.due_date).slice(0, 10) : undefined, site_id: f.site_id, priority: ['critical', 'high'].includes(f.severity) ? 'high' : 'medium' } }))}><ListPlus className="size-3.5" />Corrective action task</Button>}
      </div>
      {f.status !== 'closed' && f.status !== 'risk_accepted' && (
        <section className="rounded-lg border border-border p-3 flex flex-col gap-2" aria-label="Closure">
          <Label htmlFor="closure">Closure evidence</Label>
          <Textarea id="closure" rows={3} value={ev} disabled={!write || f.status === 'pending_verification'} onChange={(e) => setEvidence(e.target.value)} placeholder="What was done and how it was verified; reference attached files." />
          {write && f.status !== 'pending_verification' && (
            <Button size="sm" className="self-start" disabled={ev.trim().length < 10 || save.isPending}
              onClick={() => save.mutate({ id, values: { closure_evidence: ev, status: 'pending_verification' } }, { onSuccess: () => { setEvidence(null); invalidate('audits'); } })}>
              <Send className="size-3.5" />Request verification
            </Button>
          )}
          {f.status === 'pending_verification' && (
            can('compliance:approve') ? (
              isOwner ? <p className="text-xs text-muted-foreground">You own this finding; separation of duties prevents you from signing off its closure.</p> : (
                <div className="flex flex-col gap-2 border-t border-border pt-2">
                  <Label htmlFor="so-comment">Reviewer comment</Label>
                  <Textarea id="so-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Required when returning the finding" />
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Button size="sm" disabled={sign.isPending} onClick={() => sign.mutate({ decision: 'accept', comment: comment || undefined })}><Stamp className="size-3.5" />Sign off & close</Button>
                    <Button size="sm" variant="outline" disabled={sign.isPending || !comment.trim()} onClick={() => sign.mutate({ decision: 'return', comment })}><Undo2 className="size-3.5" />Return to owner</Button>
                  </div>
                </div>
              )
            ) : <p className="text-xs text-muted-foreground">Awaiting sign-off by a reviewer holding compliance:approve.</p>
          )}
        </section>
      )}
      {f.status === 'closed' && <p className="flex items-center gap-1.5 text-sm text-success"><CheckCircle2 className="size-4" />Closed with reviewer sign-off. Closure evidence: {f.closure_evidence}</p>}
      <EvidencePanel type="audit_findings" id={id} canUpload={write} />
      <CommentsPanel type="audit_findings" id={id} />
    </div>
  );
}

export default function FindingsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const legacy = params.get('finding');
  useCreateRedirect('/compliance/findings/new', ['audit_id', 'control_id', 'site_id']);
  // Old deep links (?finding=<id>) open the finding page.
  useEffect(() => { if (legacy) navigate(`/compliance/findings/${legacy}`, { replace: true }); }, [legacy]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = useComplianceSummary().data?.findings;
  return (
    <Page title="Findings & Corrective Actions" description="Audit findings with corrective actions, closure evidence and independent reviewer sign-off."
      actions={can('compliance:write') && <Button onClick={() => navigate('/compliance/findings/new')}><Plus className="size-4" />New finding</Button>}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard index={0} icon={<ClipboardX />} label="Open findings" value={s?.open} definition="Findings not closed or risk-accepted." />
        <KpiCard index={1} label="High & critical open" value={s?.high_open} tone={s?.high_open ? 'bad' : 'neutral'} definition="Open findings rated high or critical." />
        <KpiCard index={2} label="Overdue" value={s?.overdue} tone={s?.overdue ? 'warn' : 'neutral'} definition="Open findings past their due date." />
        <KpiCard index={3} label="Awaiting sign-off" value={s?.pending_verification} definition="Findings with closure evidence awaiting reviewer verification." />
      </div>
      <ResourceTable resource="audit_findings" columns={COLUMNS} defaultSort="due_date" rowHref={(r) => `/compliance/findings/${r.id}`}
        filters={[{ key: 'status' }, { key: 'severity' }, { key: 'overdue' }, { key: 'audit_id', label: 'Audit' }, { key: 'control_id', label: 'Control' }, { key: 'owner_id', label: 'Owner' }, { key: 'site_id', label: 'Site' }, { key: 'due_date', kind: 'daterange' }]}
        exportTitle="Audit findings and corrective actions" searchPlaceholder="Search findings…"
        bulkActions={[{ label: 'Assign owner', perm: 'compliance:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } }, { label: 'Set due date', perm: 'compliance:write', prompt: { field: 'due_date', label: 'Due date', kind: 'date' } }]}
        emptyState={<EmptyState icon={<ClipboardX />} title="No findings" description="Findings are raised from audit worksheets or recorded manually." />} />
    </Page>
  );
}

/** /compliance/findings/:id — finding details, closure evidence and reviewer sign-off (formerly a side sheet). */
export function FindingDetailPage() {
  const { id = '' } = useParams();
  const rec = useRecord<any>('audit_findings', id);
  const f = rec.data?.data;
  return (
    <Page title={f ? f.title : 'Finding'} description={f ? [f.audit_name, f.control_code].filter(Boolean).join(' · ') || 'Not linked to an audit' : undefined}
      crumbs={[{ title: f?.ref ?? 'Finding' }]}
      actions={<Button variant="ghost" asChild><Link to="/compliance/findings">All findings</Link></Button>}>
      <Card className="max-w-4xl w-full"><FindingPanel id={id} /></Card>
    </Page>
  );
}
