import { useState } from 'react';
import { FileText, GitBranch, Pencil, Plus, Send } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fmtDate, fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useAction } from '@/hooks/use-resource';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { Page } from '@/components/app/page';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import { ActionPanel, useCreateRedirect } from '@/modules/threats/common';

export const POLICY_FORM: FormField[] = [
  { key: 'title', required: true, wide: true },
  { key: 'doc_type', label: 'Type', required: true },
  { key: 'version', required: true, placeholder: 'e.g. 2.1' },
  { key: 'owner_id', label: 'Owner' },
  { key: 'effective_date', label: 'Effective date' },
  { key: 'review_date', label: 'Next review' },
  { key: 'control_ids', label: 'Mapped controls', resource: 'controls', kind: 'multiref', wide: true },
  { key: 'summary', wide: true },
  { key: 'content', wide: true, help: 'Changing the content or version of an approved or in-review policy invalidates its approval and archives the approved version.' },
];
const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'title', label: 'Title', kind: 'title', width: 300, sub: (r) => `${humanize(r.doc_type)} · v${r.version}` },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'approver_name', label: 'Approved by', kind: 'user', width: 150 },
  { key: 'approved_at', label: 'Approved', kind: 'date', width: 120 },
  { key: 'effective_date', label: 'Effective', kind: 'date', width: 120 },
  { key: 'review_date', label: 'Next review', width: 140, sortable: true, render: (r) => <span className={cn('tabular', r.review_overdue && 'text-danger font-medium')}>{r.review_date ? fmtDate(String(r.review_date).slice(0, 10)) : '—'}{r.review_overdue ? ' · overdue' : ''}</span> },
  { key: 'doc_type', label: 'Type', kind: 'status', hidden: true },
];

export function PoliciesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/compliance/policies/new');
  return (
    <Page title="Policies & Procedures" description="Versioned OT security policies, standards and procedures with approval workflow, effective dates and periodic review."
      actions={can('compliance:write') && <Button onClick={() => navigate('/compliance/policies/new')}><Plus className="size-4" />New document</Button>}>
      <ResourceTable resource="policies" columns={COLUMNS} filters={[{ key: 'status' }, { key: 'doc_type', label: 'Type' }, { key: 'owner_id', label: 'Owner' }, { key: 'review_overdue' }, { key: 'review_date', kind: 'daterange' }]}
        rowHref={(r) => `/compliance/policies/${r.id}`} exportTitle="Policies and procedures"
        emptyState={<EmptyState icon={<FileText />} title="No policies yet" description="Register OT security policies and procedures so their approval, versions and reviews are tracked."
          action={can('compliance:write') && <Button onClick={() => navigate('/compliance/policies/new')}><Plus className="size-4" />New document</Button>} />} />
    </Page>
  );
}

export function PolicyDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [submitOpen, setSubmitOpen] = useState(false);
  const [note, setNote] = useState('');
  const submit = useAction(`/policies/${id}/submit`, { invalidate: ['policies', 'approvals'], success: 'Submitted for approval' });
  return (
    <RecordDetail<any>
      resource="policies" id={id}
      title={(p) => p.title}
      eyebrow={(p) => `${humanize(p.doc_type)} · version ${p.version}`}
      badges={(p) => <><span className="font-mono text-xs text-muted-foreground">{p.ref}</span><StatusBadge value={p.status} />{p.review_overdue && <StatusBadge value="overdue" label="Review overdue" />}</>}
      actions={(rec) => rec.permissions.write && (
        <>
          <Button variant="outline" onClick={() => navigate(`/compliance/policies/${id}/edit`)}><Pencil className="size-4" />{rec.data.status === 'approved' ? 'New version' : 'Edit'}</Button>
          {rec.data.status === 'draft' && <Button onClick={() => { setNote(''); setSubmitOpen(true); }} aria-expanded={submitOpen}><Send className="size-4" />Submit for approval</Button>}
        </>
      )}
      summary={(rec) => {
        const p = rec.data;
        return (
          <>
            <ActionPanel open={submitOpen} onOpenChange={setSubmitOpen} title="Submit for approval" submitLabel="Submit"
              description={<>{p.ref} v{p.version} goes to a holder of compliance:approve. You cannot approve your own submission.</>}
              onSubmit={() => submit.mutateAsync({ note: note || undefined })}>
              <div className="flex flex-col gap-1.5"><Label htmlFor="pol-note">Note to approver (optional)</Label><Textarea id="pol-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></div>
            </ActionPanel>
            {p.status === 'in_review' && <div role="status" className="rounded-lg border border-info/25 bg-info-soft px-4 py-3 text-sm text-info">In review. Editing the content or version now invalidates the pending approval and returns the policy to draft.</div>}
            <Panel>
              <FieldList columns={3} items={[
                { label: 'Owner', value: p.owner_name }, { label: 'Approved by', value: p.approver_name }, { label: 'Approved', value: p.approved_at ? fmtDateTime(p.approved_at) : 'Not approved' },
                { label: 'Effective', value: p.effective_date ? fmtDate(String(p.effective_date).slice(0, 10)) : null },
                { label: 'Next review', value: p.review_date ? <span className={cn(p.review_overdue && 'text-danger font-medium')}>{fmtDate(String(p.review_date).slice(0, 10))}</span> : null },
                { label: 'Mapped controls', value: String(p.control_ids?.length ?? 0) },
              ]} />
            </Panel>
          </>
        );
      }}
      tabs={[
        { key: 'content', label: 'Content', render: (rec) => (
          <Panel title={`Version ${rec.data.version}`} description={rec.data.summary}>
            {rec.data.content ? <div className="text-sm whitespace-pre-wrap leading-relaxed max-w-prose">{rec.data.content}</div> : <p className="text-sm text-muted-foreground">No content yet. Content is required before submitting for approval.</p>}
          </Panel>
        ) },
        { key: 'versions', label: 'Version history', count: (rec) => rec.data.versions?.length, render: (rec) => (
          <RelatedList title="Archived approved versions" rows={[...(rec.data.versions ?? [])].reverse().map((v: any, i: number) => ({ id: String(i), ...v }))} empty="No earlier approved versions."
            columns={[{ key: 'version', label: 'Version', render: (v: any) => <span className="inline-flex items-center gap-1"><GitBranch className="size-3.5" />{v.version}</span> }, { key: 'approvedAt', label: 'Approved', render: (v: any) => fmtDateTime(v.approvedAt) }, { key: 'archivedAt', label: 'Superseded', render: (v: any) => fmtDateTime(v.archivedAt) }, { key: 'by', label: 'Changed by' }]} />
        ) },
        { key: 'approval', label: 'Approval', render: (rec) => <PolicyApprovals policyId={id} policyRef={rec.data.ref} /> },
      ]}
    />
  );
}

function PolicyApprovals({ policyId, policyRef }: { policyId: string; policyRef: string }) {
  const { can } = useAuth();
  const list = useQuery({ queryKey: ['r', 'approvals', 'list', 'policy', policyId], queryFn: () => get<any>('/r/approvals', { filters: { subject_type: ['policy'] }, q: policyRef, pageSize: 100, sort: '-created_at' }), enabled: can('tasks:read') });
  if (!can('tasks:read')) return <p className="text-sm text-muted-foreground">Viewing approval records requires Tasks & Approvals access.</p>;
  const rows = (list.data?.data ?? []).filter((a: any) => a.subject_id === policyId);
  return (
    <div className="flex flex-col gap-5">
      {rows[0] && <ApprovalPanel approvalId={rows[0].id} />}
      <RelatedList title="Approval history" rows={rows} href={(a: any) => `/tasks/approvals/${a.id}`} empty={list.isLoading ? 'Loading…' : 'Never submitted for approval.'}
        columns={[{ key: 'ref', label: 'Approval', className: 'font-mono text-xs' }, { key: 'title', label: 'Request' }, { key: 'status', label: 'Outcome', render: (a: any) => <StatusBadge value={a.status} /> }, { key: 'created_at', label: 'Submitted', render: (a: any) => fmtDateTime(a.created_at) }]} />
      <p className="text-xs text-muted-foreground">See also <Link className="text-primary hover:underline" to="/tasks/approvals?scope=all">all approvals</Link>.</p>
    </div>
  );
}
