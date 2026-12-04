import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, Plus, Send, ShieldQuestion } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useAction } from '@/hooks/use-resource';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, Notice, Segmented } from './kit';

interface ExcRow {
  id: string; ref: string; vulnerability_id: string; vuln_ref: string; vuln_title: string; severity: string; reason: string; compensating_controls: string; owner_id: string; owner_name?: string;
  approver_name?: string; status: string; expires_at: string; review_frequency_days: number; next_review?: string; approval_id?: string; created_at: string; updated_at: string;
}
const today = () => new Date().toISOString().slice(0, 10);
const reviewDue = (r: ExcRow) => r.status === 'approved' && r.next_review && String(r.next_review).slice(0, 10) <= today();
const expiringSoon = (r: ExcRow) => r.status === 'approved' && new Date(r.expires_at).getTime() - Date.now() < 30 * 86400_000;

const COLUMNS: ColumnSpec<ExcRow>[] = [
  { key: 'ref', label: 'Exception', kind: 'mono', width: 110 },
  { key: 'vuln_title', label: 'Vulnerability', kind: 'title', width: 280, sub: (r) => r.vuln_ref, href: (r) => `/vulnerabilities/${r.vulnerability_id}` },
  { key: 'severity', label: 'Severity', kind: 'severity', width: 110 },
  { key: 'reason', label: 'Reason', width: 260, render: (r) => <span className="line-clamp-2 text-xs">{r.reason}</span> },
  { key: 'compensating_controls', label: 'Compensating controls', width: 260, render: (r) => <span className="line-clamp-2 text-xs">{r.compensating_controls}</span> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'approver_name', label: 'Approver', kind: 'user', width: 150 },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'expires_at', label: 'Expires', width: 130, sortable: true, render: (r) => <span className={cn('tabular', expiringSoon(r) && 'text-warning font-medium')}>{fmtDate(String(r.expires_at).slice(0, 10))}{expiringSoon(r) ? ' · soon' : ''}</span> },
  { key: 'next_review', label: 'Next review', width: 140, sortable: true, render: (r) => r.next_review ? <span className={cn('tabular', reviewDue(r) && 'text-danger font-medium')}>{fmtDate(String(r.next_review).slice(0, 10))}{reviewDue(r) ? ' · due' : ''}</span> : <span className="text-muted-foreground">—</span> },
  { key: 'review_frequency_days', label: 'Review every', width: 110, render: (r) => `${r.review_frequency_days} days` },
];

function ExceptionDrawer({ r, close }: { r: ExcRow; close: () => void }) {
  const { can } = useAuth();
  const [dlg, setDlg] = useState<null | 'continue' | 'revoke'>(null);
  const [notes, setNotes] = useState('');
  const history = useQuery({ queryKey: ['r', 'vuln_exceptions', 'approvals', r.id], queryFn: () => get<any[]>(`/vuln-exceptions/${r.id}/approvals`) });
  const review = useAction(`/vuln-exceptions/${r.id}/review`, { invalidate: ['vuln_exceptions', 'vulnerabilities'], success: 'Review recorded', onSuccess: () => { setDlg(null); close(); } });
  const resubmit = useAction(`/vuln-exceptions/${r.id}/submit`, { invalidate: ['vuln_exceptions'], success: 'Resubmitted for approval' });
  const pendingApproval = history.data?.some((a) => a.status === 'pending');
  const latest = history.data?.[0];
  return (
    <div className="p-4 sm:p-5 flex flex-col gap-5 min-w-0">
      <div className="flex flex-wrap gap-1.5"><StatusBadge value={r.status} /><SeverityBadge value={r.severity} /></div>
      <FieldList columns={1} items={[
        { label: 'Vulnerability', value: <Link to={`/vulnerabilities/${r.vulnerability_id}`} className="hover:text-primary">{r.vuln_ref} — {r.vuln_title}</Link> },
        { label: 'Reason', value: <p className="whitespace-pre-wrap">{r.reason}</p> }, { label: 'Compensating controls', value: <p className="whitespace-pre-wrap">{r.compensating_controls}</p> },
        { label: 'Owner', value: r.owner_name }, { label: 'Approver', value: r.approver_name }, { label: 'Expires', value: fmtDate(String(r.expires_at).slice(0, 10)) },
        { label: 'Periodic review', value: `Every ${r.review_frequency_days} days${r.next_review ? ` · next ${fmtDate(String(r.next_review).slice(0, 10))}` : ''}` },
      ]} />
      {r.status === 'approved' && can('vulns:write') && (
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
          <Button size="sm" onClick={() => { setNotes(''); setDlg('continue'); }}><CalendarCheck className="size-3.5" />Record periodic review</Button>
          {can('vulns:approve') && <Button size="sm" variant="outline" onClick={() => { setNotes(''); setDlg('revoke'); }}>Revoke exception</Button>}
        </div>
      )}
      <ActionPanel open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} title={dlg === 'revoke' ? `Revoke ${r.ref}` : `Periodic review of ${r.ref}`} destructive={dlg === 'revoke'}
        description={dlg === 'revoke' ? 'The finding returns to triaged and must be remediated or re-excepted.' : 'Confirm the compensating controls are still in place. The next review is scheduled automatically (never beyond expiry).'}
        submitLabel={dlg === 'revoke' ? 'Revoke' : 'Record review'} onSubmit={() => review.mutate({ outcome: dlg === 'revoke' ? 'revoke' : 'continue', notes })} pending={review.isPending} disabled={notes.trim().length < 5}>
        <Field label="Review notes (required)" htmlFor="rv-n"><Textarea id="rv-n" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </ActionPanel>
      {r.status === 'pending' && !pendingApproval && history.isSuccess && can('vulns:write') && (
        <Notice tone="warn" title={`Not currently awaiting approval${latest ? ` (last request ${latest.status})` : ''}`}>
          <div className="mt-2"><Button size="sm" onClick={() => resubmit.mutate({})} disabled={resubmit.isPending}><Send className="size-3.5" />Resubmit for approval</Button></div>
        </Notice>
      )}
      {(latest?.id ?? r.approval_id) && <ApprovalPanel approvalId={latest?.id ?? r.approval_id!} />}
    </div>
  );
}

export default function ExceptionsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [view, setView] = useState('');
  const base = view === 'active' ? { status: ['approved'] } : view === 'pending' ? { status: ['pending'] } : view === 'review' ? { status: ['approved'], next_review: { lte: today() } } : view === 'closed' ? { status: ['rejected', 'expired', 'revoked'] } : undefined;
  return (
    <Page title="Exceptions" description="Time-bound risk acceptance for findings that cannot be remediated now: reason, owner, compensating controls, approver, expiry and periodic review."
      actions={can('vulns:write') && <Button onClick={() => navigate('/vulnerabilities/exceptions/new')}><Plus className="size-4" />Request exception</Button>}>
      <ResourceTable<ExcRow> resource="vuln_exceptions" stateKey={`vuln_exceptions:${view}`} columns={COLUMNS} defaultSort="expires_at" baseFilters={base} exportTitle="Vulnerability exceptions"
        filters={[{ key: 'status' }, { key: 'severity' }, { key: 'owner_id', label: 'Owner' }, { key: 'expires_at', kind: 'daterange' }, { key: 'next_review', kind: 'daterange' }]}
        toolbar={<Segmented label="Exception view" value={view} onChange={setView} options={[{ value: '', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'pending', label: 'Pending' }, { value: 'review', label: 'Review due' }, { value: 'closed', label: 'Closed' }]} />}
        drawer={(r, close) => <ExceptionDrawer r={r} close={close} />} drawerTitle={(r) => `${r.ref} · ${r.vuln_ref}`} selectable={false}
        emptyState={<EmptyState icon={<ShieldQuestion />} title="No exceptions" description="Request an exception from a finding when remediation is not possible or proportionate. It must have compensating controls and an expiry." />} />
    </Page>
  );
}
