import { useEffect, useState } from 'react';
import { Ban, FileKey2, Pencil, Plus, Send, XCircle } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import type { Filters } from '@/lib/list-state';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { InlinePanel } from '@/components/app/form-page';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, KpiGrid, Notice, QuickFilters, useCreateRedirect } from '@/modules/threats/common';
import { OtAccessNotice, useAccessOverview } from './shared';

export interface RequestRow {
  id: string; ref: string; request_type: string; requester_name: string; requested_by_name?: string; vendor?: string; vendor_name?: string; vendor_identity_id?: string;
  ot_account_id?: string; account_username?: string; site_name?: string; asset_count: number; justification: string; privilege?: string; starts_at?: string; ends_at?: string;
  approval_id?: string; approval_ref?: string; approval_status?: string; status: string; active_now: boolean; expiring_soon: boolean; revoked_at?: string; revocation_reason?: string; created_at: string;
}

export const REQUEST_COLUMNS: ColumnSpec<RequestRow>[] = [
  { key: 'ref', label: 'Request', kind: 'mono', width: 105 },
  { key: 'requester_name', label: 'Person', kind: 'title', width: 210, sub: (r) => humanize(r.request_type) + (r.vendor ? ` · ${r.vendor}` : '') },
  { key: 'privilege', label: 'Privilege', kind: 'status', width: 120 },
  { key: 'account_username', label: 'OT account', width: 160 },
  { key: 'asset_count', label: 'Assets', kind: 'number', width: 80 },
  { key: 'window', label: 'Access window', width: 230, render: (r) => r.starts_at ? <span className="text-xs tabular">{fmtDateTime(r.starts_at)} → {fmtDateTime(r.ends_at)}</span> : <span className="text-muted-foreground">Not time-bound</span> },
  { key: 'status', label: 'Status', width: 150, render: (r) => <span className="inline-flex flex-wrap items-center gap-1">{r.active_now ? <StatusBadge value="active" label="Active now" /> : <StatusBadge value={r.status} />}{r.expiring_soon && <StatusBadge value="expiring" label="Expires < 48h" />}</span> },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'requested_by_name', label: 'Submitted by', kind: 'user', width: 150 },
  { key: 'created_at', label: 'Created', kind: 'datetime', width: 150, sortable: true },
  { key: 'approval_status', label: 'Approval', kind: 'status', hidden: true },
  { key: 'ends_at', label: 'Ends', kind: 'datetime', hidden: true },
];
export const REQUEST_FILTERS: FilterSpec[] = [{ key: 'status' }, { key: 'request_type' }, { key: 'privilege' }, { key: 'site_id', label: 'Site' }, { key: 'vendor', kind: 'enum', facet: true }, { key: 'active_now', label: 'Active now', kind: 'bool' }, { key: 'ends_at', label: 'Ends', kind: 'daterange' }];

/** Requests table + URL-driven inline detail panel (used by Access Requests and Privileged Access). Creating a request opens the request page. */
export function RequestsTable({ stateKey, baseFilters, createType }: { stateKey: string; baseFilters?: Filters; createType?: string }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const selected = params.get('request');
  const select = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('request', id); else p.delete('request'); setParams(p, { replace: true }); };
  const createHref = createType ? `/access/requests/new?type=${createType}` : '/access/requests/new';
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <InlinePanel open={!!selected} title="Access request" description="Request details and approval" onCancel={() => select(null)}>
        {selected && <RequestDrawer id={selected} />}
      </InlinePanel>
      <ResourceTable<RequestRow> resource="access_requests" stateKey={stateKey} columns={REQUEST_COLUMNS} filters={baseFilters?.request_type ? REQUEST_FILTERS.filter((f) => f.key !== 'request_type') : REQUEST_FILTERS}
        baseFilters={baseFilters} defaultSort="-created_at" selectable={false} onRowClick={(r) => select(r.id)} searchPlaceholder="Search request or person…" exportTitle="OT access requests" refetchInterval={60_000}
        emptyState={<EmptyState icon={<FileKey2 />} title="No access requests" description="Requests for privileged, vendor or new OT access are submitted here and approved by the sponsor or asset owner."
          action={can('access:write') && <Button onClick={() => navigate(createHref)}><Plus className="size-4" />New request</Button>} />} />
    </div>
  );
}

export default function RequestsPage() {
  const { can } = useAuth();
  const ov = useAccessOverview();
  const d = ov.data?.requests;
  const navigate = useNavigate();
  useCreateRedirect('/access/requests/new', ['type', 'vendor_identity_id', 'ot_account_id']);
  return (
    <Page title="Access Requests" description="Requests for OT system access, approved through the access workflow, with expiry and revocation."
      actions={can('access:write') && <Button onClick={() => navigate('/access/requests/new')}><Plus className="size-4" />New request</Button>}>
      <OtAccessNotice />
      <KpiGrid cols={3}>
        <KpiCard index={0} label="Awaiting approval" value={d?.pending} tone={d?.pending ? 'warn' : 'neutral'} definition="Requests submitted to the access approval workflow and not yet decided." />
        <KpiCard index={1} label="Active now" value={(d?.active_elevations ?? 0) + (d?.active_vendor ?? 0)} definition="Approved privileged or vendor access whose time window includes now." footnote={`${d?.active_vendor ?? 0} vendor · ${d?.active_elevations ?? 0} privileged`} />
        <KpiCard index={2} label="Expiring within 48 h" value={d?.expiring_soon} tone={d?.expiring_soon ? 'warn' : 'neutral'} definition="Approved access ending in the next 48 hours. Expired access is marked automatically; remove it in the target system." />
      </KpiGrid>
      <QuickFilters stateKey="access_requests" items={[
        { key: 'all', label: 'All', filters: {} },
        { key: 'draft', label: 'Drafts', filters: { status: ['draft'] } },
        { key: 'pending', label: 'Awaiting approval', filters: { status: ['pending'] }, count: d?.pending },
        { key: 'active', label: 'Active now', filters: { active_now: true } },
        { key: 'ended', label: 'Expired & revoked', filters: { status: ['expired', 'revoked'] } },
      ]} />
      <RequestsTable stateKey="access_requests" />
    </Page>
  );
}

export function RequestDrawer({ id }: { id: string }) {
  const { can, user } = useAuth();
  const invalidate = useInvalidate();
  const rec = useRecord<RequestRow & { requested_by?: string }>('access_requests', id);
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<null | 'revoke' | 'cancel'>(null);
  const [reason, setReason] = useState('');
  useEffect(() => { if (dialog) setReason(''); }, [dialog]);
  if (rec.isLoading) return <p className="py-2 text-sm text-muted-foreground">Loading…</p>;
  if (!rec.data) return <ErrorState error={rec.error} onRetry={() => rec.refetch()} />;
  const r = rec.data.data;
  const write = can('access:write');
  const submit = async () => {
    try { await post(`/access/requests/${id}/submit`); invalidate('access_requests'); toast.success('Submitted for approval'); }
    catch (e: any) { toast.error(e?.message ?? 'Could not submit'); }
  };
  return (
    <div className="flex flex-col gap-5 min-w-0">
      <div className="flex flex-col gap-1">
        <div className="font-mono text-xs text-muted-foreground">{r.ref} · {humanize(r.request_type)}</div>
        <h3 className="text-lg font-semibold text-mono">{r.requester_name}</h3>
        <div className="flex flex-wrap gap-1.5">{r.active_now ? <StatusBadge value="active" label="Active now" /> : <StatusBadge value={r.status} />}{r.privilege && <StatusBadge value={r.privilege} tone="neutral" />}{r.expiring_soon && <StatusBadge value="expiring" label="Expires within 48h" />}</div>
      </div>
      {r.status === 'approved' && <Notice tone="info">Approved. Grant the access in the target system or PAM platform for the approved window only — OT Security Operations does not provision it. Access is marked expired automatically at the end of the window.</Notice>}
      {r.status === 'revoked' && <Notice tone="neutral" title={`Revoked ${fmtRelative(r.revoked_at)}`}>{r.revocation_reason}</Notice>}
      <FieldList columns={2} items={[
        { label: 'Access window', value: r.starts_at ? `${fmtDateTime(r.starts_at, undefined, true)} → ${fmtDateTime(r.ends_at, undefined, true)}` : 'Not time-bound', wide: true },
        { label: 'OT account', value: r.account_username }, { label: 'Vendor', value: r.vendor_name ? `${r.vendor_name} (${r.vendor})` : null },
        { label: 'Site', value: r.site_name }, { label: 'Assets in scope', value: r.asset_count },
        { label: 'Justification', value: <span className="whitespace-pre-wrap">{r.justification}</span>, wide: true },
        { label: 'Submitted by', value: `${r.requested_by_name ?? '—'} · ${fmtDateTime(r.created_at)}` },
      ]} />
      {write && (
        <div className="flex flex-wrap gap-2">
          {['draft', 'rejected'].includes(r.status) && <Button onClick={submit}><Send className="size-4" />Submit for approval</Button>}
          {['draft', 'rejected', 'pending'].includes(r.status) && <Button variant="outline" onClick={() => navigate(`/access/requests/${id}/edit`)}><Pencil className="size-4" />Edit request</Button>}
          {['approved', 'active'].includes(r.status) && <Button variant="destructive" onClick={() => setDialog('revoke')}><Ban className="size-4" />Revoke access</Button>}
          {['draft', 'pending', 'rejected'].includes(r.status) && (r.status !== 'pending' || r.requested_by === user?.id) && <Button variant="ghost" onClick={() => setDialog('cancel')}><XCircle className="size-4" />Cancel request</Button>}
        </div>
      )}
      <ActionPanel open={dialog === 'revoke'} onOpenChange={(o) => !o && setDialog(null)} destructive title={`Revoke ${r.ref}`} submitLabel="Revoke access" disabled={reason.trim().length < 5}
        description="Records the revocation and notifies the requester. Remove the access in the target system or PAM platform as well — OT Security Operations does not do this."
        onSubmit={async () => { await post(`/access/requests/${id}/revoke`, { reason: reason.trim() }); invalidate('access_requests'); toast.success('Access revoked'); }}>
        <Field label="Reason" htmlFor="rq-reason" required><Textarea id="rq-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </ActionPanel>
      <ActionPanel open={dialog === 'cancel'} onOpenChange={(o) => !o && setDialog(null)} title={`Cancel ${r.ref}`} submitLabel="Cancel request"
        description={r.status === 'pending' ? 'The pending approval request is withdrawn.' : 'The request is kept for history but can no longer be submitted.'}
        onSubmit={async () => { await post(`/access/requests/${id}/cancel`); invalidate('access_requests', 'ot_accounts'); toast.success('Request cancelled'); }}>
        <p className="text-sm text-muted-foreground">Cancel this request?</p>
      </ActionPanel>
      {r.approval_id ? <ApprovalPanel approvalId={r.approval_id} onDecided={() => invalidate('access_requests', 'ot_accounts')} /> : <p className="text-sm text-muted-foreground">Not yet submitted for approval.</p>}
    </div>
  );
}
