import { useState } from 'react';
import { Ban, Building2, Pencil, Plus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { fmtDate, fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { InlinePanel } from '@/components/app/form-page';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { FieldList, RelatedList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { BoolBadge, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { AssetLink } from '@/modules/assets/shared';
import { ActionPanel, Field, KpiGrid, Notice, QuickFilters, useCreateRedirect } from '@/modules/threats/common';
import { OtAccessNotice, useAccessOverview } from './shared';

interface VendorRow {
  id: string; ref: string; vendor: string; name: string; email?: string; sponsor_name?: string; approved_scope?: string; asset_count: number; site_name?: string;
  mfa_status: string; access_method?: string; nda_on_file: boolean; access_expires: string; expired: boolean; expiring_soon: boolean; sessions_30d: number; status: string;
  revoked_at?: string; revocation_reason?: string;
}

const COLUMNS: ColumnSpec<VendorRow>[] = [
  { key: 'name', label: 'Vendor identity', kind: 'title', width: 230, sub: (r) => r.vendor },
  { key: 'sponsor_name', label: 'Sponsor', kind: 'user', width: 150 },
  { key: 'approved_scope', label: 'Approved scope', width: 260, render: (r) => r.approved_scope ? <span className="line-clamp-2 text-xs">{r.approved_scope}</span> : <span className="text-warning text-xs">Scope not documented</span> },
  { key: 'asset_count', label: 'Assets', kind: 'number', width: 80 },
  { key: 'mfa_status', label: 'MFA', kind: 'status', width: 110 },
  { key: 'access_expires', label: 'Access expires', width: 145, render: (r) => <span className={cn('tabular', r.expired && 'text-danger font-medium', r.expiring_soon && 'text-warning font-medium')}>{fmtDate(r.access_expires)}{r.expired ? ' · expired' : r.expiring_soon ? ' · soon' : ''}</span> },
  { key: 'sessions_30d', label: 'Sessions (30d)', kind: 'number', width: 115 },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'nda_on_file', label: 'NDA', kind: 'bool', hidden: true },
  { key: 'access_method', label: 'Access method', hidden: true },
];
const FILTERS: FilterSpec[] = [{ key: 'status' }, { key: 'vendor', kind: 'enum', facet: true }, { key: 'mfa_status' }, { key: 'site_id', label: 'Site' }, { key: 'expiring_soon', label: 'Expiring within 14 days', kind: 'bool' }, { key: 'expired', kind: 'bool' }];

export default function VendorsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const ov = useAccessOverview();
  const v = ov.data?.vendors;
  const [params, setParams] = useSearchParams();
  useCreateRedirect('/access/vendors/new');
  const selected = params.get('vendor');
  const select = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('vendor', id); else p.delete('vendor'); setParams(p, { replace: true }); };
  const create = () => navigate('/access/vendors/new');
  return (
    <Page title="Vendor Remote Access" description="Third-party identities with an internal sponsor, documented remote-access scope and expiry. Remote sessions themselves are brokered by your remote-access platform."
      actions={can('access:write') && <Button onClick={create}><Plus className="size-4" />Add vendor identity</Button>}>
      <OtAccessNotice />
      <KpiGrid cols={4}>
        <KpiCard index={0} label="Active vendor identities" value={v?.active} icon={<Building2 />} definition="Vendor identities in status Active." />
        <KpiCard index={1} label="Expiring within 14 days" value={v?.expiring} tone={v?.expiring ? 'warn' : 'neutral'} definition="Active vendor identities whose approved access expires in the next 14 days — sponsors should re-approve or let it lapse." />
        <KpiCard index={2} label="Expired but still active" value={v?.expired_still_active} tone={v?.expired_still_active ? 'bad' : 'good'} definition="Identities past their expiry date that are still marked active. Revoke them and remove access in the remote-access platform." />
        <KpiCard index={3} label="Without MFA" value={v?.no_mfa} tone={v?.no_mfa ? 'bad' : 'good'} definition="Active vendor identities where MFA is not enforced or enabled." />
      </KpiGrid>
      <QuickFilters stateKey="vendor_identities" items={[
        { key: 'active', label: 'Active', filters: { status: ['active'] } }, { key: 'soon', label: 'Expiring soon', filters: { status: ['active'], expiring_soon: true }, count: v?.expiring },
        { key: 'expired', label: 'Expired', filters: { expired: true, status: ['active', 'expired'] } }, { key: 'revoked', label: 'Revoked', filters: { status: ['revoked'] } }, { key: 'all', label: 'All', filters: {} },
      ]} />
      {selected && <VendorPanel id={selected} onClose={() => select(null)} />}
      <ResourceTable<VendorRow> resource="vendor_identities" columns={COLUMNS} filters={FILTERS} defaultSort="access_expires" selectable={false} onRowClick={(r) => select(r.id)}
        searchPlaceholder="Search vendor or person…" exportTitle="Vendor remote access"
        emptyState={<EmptyState icon={<Building2 />} title="No vendor identities" description="Record each vendor engineer who needs remote access, with a sponsor, approved scope and expiry."
          action={can('access:write') && <Button onClick={create}><Plus className="size-4" />Add vendor identity</Button>} />} />
    </Page>
  );
}

/** Inline vendor identity details (replaces the former side sheet). */
function VendorPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const rec = useRecord<VendorRow>('vendor_identities', id);
  const [revoking, setRevoking] = useState(false);
  const [reason, setReason] = useState('');
  const r = rec.data?.data;
  return (
    <InlinePanel open title={r ? `${r.name} · ${r.vendor}` : 'Vendor identity'} description="Vendor identity details" onCancel={onClose}>
      <div className="flex flex-col gap-5 min-w-0">
        {rec.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !r ? <ErrorState error={rec.error} /> : (
          <>
            <div className="flex flex-wrap gap-1.5"><StatusBadge value={r.status} />{r.expired && r.status === 'active' && <StatusBadge value="expired" label="Past expiry" />}<StatusBadge value={r.mfa_status} label={`MFA: ${humanize(r.mfa_status)}`} /></div>
            {r.status === 'revoked' && <Notice tone="neutral" title={`Revoked ${fmtDateTime(r.revoked_at)}`}>{r.revocation_reason}</Notice>}
            {r.expired && r.status === 'active' && <Notice tone="bad" title="Approved access has expired">Revoke the identity, or have the sponsor re-approve it with a new expiry.</Notice>}
            <FieldList columns={2} items={[
              { label: 'Sponsor', value: r.sponsor_name }, { label: 'Email', value: r.email }, { label: 'Access method', value: r.access_method },
              { label: 'Access expires', value: fmtDate(r.access_expires) }, { label: 'NDA / contract', value: <BoolBadge value={r.nda_on_file} yes="On file" no="Not on file" /> }, { label: 'Site', value: r.site_name },
              { label: 'Approved scope', value: r.approved_scope && <span className="whitespace-pre-wrap">{r.approved_scope}</span>, wide: true },
            ]} />
            {can('access:write') && r.status !== 'revoked' && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" asChild><Link to={`/access/requests/new?type=vendor_remote&vendor_identity_id=${id}`}>Request remote-access window</Link></Button>
                <Button variant="outline" onClick={() => navigate(`/access/vendors/${id}/edit`)}><Pencil className="size-4" />Edit</Button>
                <Button variant="destructive" onClick={() => { setReason(''); setRevoking(true); }}><Ban className="size-4" />Revoke access</Button>
              </div>
            )}
            <ActionPanel open={revoking} onOpenChange={setRevoking} destructive title={`Revoke ${r.name} (${r.vendor})`} submitLabel="Revoke vendor access" disabled={reason.trim().length < 5}
              description="Marks the identity revoked, revokes its approved access requests, cancels pending ones and notifies the sponsor. Disable the account in the remote-access platform as well."
              onSubmit={async () => {
                const res = await post<{ revokedRequests: number }>(`/access/vendors/${id}/revoke`, { reason: reason.trim() });
                invalidate('vendor_identities', 'access_requests');
                toast.success(`Vendor access revoked${res.revokedRequests ? ` (${res.revokedRequests} active request${res.revokedRequests === 1 ? '' : 's'} revoked)` : ''}`);
              }}>
              <Field label="Reason" htmlFor="vr-reason" required><Textarea id="vr-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            </ActionPanel>
            <div className="grid gap-4 xl:grid-cols-2 min-w-0">
              <RelatedList title="Assets in approved scope" rows={rec.data!.related.assets} href={(a) => `/assets/${a.id}`} empty="No assets listed in scope."
                columns={[{ key: 'name', label: 'Asset', render: (a) => <AssetLink id={a.id} name={a.name} refId={a.ref} /> }, { key: 'criticality', label: 'Criticality', render: (a) => <span className="inline-flex gap-1"><SeverityBadge value={a.criticality} /><SafetyBadge value={a.safety_relevant} /></span> }, { key: 'zone_name', label: 'Zone' }]} />
              <RelatedList title="Access requests" rows={rec.data!.related.requests} href={(x) => `/access/requests?request=${x.id}`} empty="No access requests for this vendor."
                columns={[{ key: 'ref', label: 'Request', render: (x) => <span className="font-mono text-xs">{x.ref}</span> }, { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> }, { key: 'window', label: 'Window', render: (x) => x.starts_at ? `${fmtDateTime(x.starts_at)} → ${fmtDateTime(x.ends_at)}` : '—' }]} />
            </div>
            <RelatedList title="Recent sessions (from connected platform)" rows={rec.data!.related.sessions} href={() => '/access/sessions'} empty="No sessions reported by a connected remote-access platform."
              columns={[{ key: 'started_at', label: 'Started', render: (x) => fmtDateTime(x.started_at) }, { key: 'protocol', label: 'Protocol' }, { key: 'source_platform', label: 'Source platform' }, { key: 'outcome', label: 'Outcome', render: (x) => <StatusBadge value={x.outcome} /> }]} />
          </>
        )}
      </div>
    </InlinePanel>
  );
}
