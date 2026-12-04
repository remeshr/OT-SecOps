import { useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Pencil, ShieldOff } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAuth } from '@/providers/auth-provider';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { AssetLink } from '@/modules/assets/shared';
import { ActionPanel, Field, Notice } from '@/modules/threats/common';
import { PrivilegeBadge, RecertifyPanel, RequestDisablePanel, type AccountRow } from './accounts';
import { OtAccessNotice } from './shared';

export default function AccountDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const rec = useRecord<AccountRow>('ot_accounts', id);
  useAiRecordContext(rec.data ? { type: 'ot_accounts', id, label: rec.data.data.username } : null);
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<null | 'recert' | 'disable' | 'confirm'>(null);
  const [notes, setNotes] = useState('');
  const a = rec.data?.data;
  const sel = useMemo(() => (a ? [{ id: a.id, username: a.username, privilege: a.privilege, system: a.system, status: a.status, dormant_candidate: a.dormant_candidate }] : null), [a]);
  const write = can('access:write');
  return (
    <RecordDetail<AccountRow> resource="ot_accounts" id={id} recordType="ot_accounts" title={(r) => r.username} titleText={(r) => r.username} crumbs={(r) => [{ title: r.username }]}
        eyebrow={(r) => `${humanize(r.account_type)} account on ${r.system ?? 'an unrecorded system'}${r.display_name ? ` · ${r.display_name}` : ''}`}
        badges={(r) => <><PrivilegeBadge value={r.privilege} /><StatusBadge value={r.status} />{r.dormant_candidate && r.status === 'active' && <StatusBadge value="dormant" label="Unused 90+ days" />}</>}
        lastObserved={(r) => r.last_used_at}
        actions={(r) => write && <>
          {r.data.status === 'pending_revocation' && <Button onClick={() => { setNotes(''); setDialog('confirm'); }}><CheckCircle2 className="size-4" />Confirm removed in target system</Button>}
          {r.data.status !== 'revoked' && <Button variant="outline" onClick={() => setDialog('recert')}><ClipboardCheck className="size-4" />Recertify</Button>}
          {!['revoked', 'pending_revocation'].includes(r.data.status) && <Button variant="outline" onClick={() => setDialog('disable')}><ShieldOff className="size-4" />Request disable</Button>}
          <Button variant="ghost" mode="icon" aria-label="Edit account" onClick={() => navigate(`/access/accounts/${id}/edit`)}><Pencil className="size-4" /></Button>
        </>}
        summary={(r) => (
          <div className="flex flex-col gap-3">
            <RecertifyPanel accounts={dialog === 'recert' ? sel : null} onClose={() => setDialog(null)} />
            <RequestDisablePanel accounts={dialog === 'disable' ? sel : null} onClose={() => setDialog(null)} />
            <ActionPanel open={dialog === 'confirm'} onOpenChange={(o) => !o && setDialog(null)} title={`Confirm ${a?.username ?? ''} was removed`} submitLabel="Confirm revoked" disabled={notes.trim().length < 10}
              description="Record that the account was disabled or deleted on the target system under the approved revocation request."
              onSubmit={async () => { await post(`/access/accounts/${id}/confirm-revoked`, { notes: notes.trim() }); invalidate('ot_accounts', 'access_requests'); toast.success('Revocation confirmed'); }}>
              <Field label="How and where it was removed" htmlFor="cr-notes" required help="e.g. “Disabled in ASH-HMI-01 user manager by E. Kowalski, 14:20; screenshot attached.”"><Textarea id="cr-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            </ActionPanel>
            <OtAccessNotice />
            {r.data.status === 'pending_revocation' && <Notice tone="warn" title="Revocation in progress">Once the revocation request is approved, remove or disable the account on {r.data.system ?? 'the target system'} and confirm here. OT Security Operations does not change the account itself.</Notice>}
            {['administrator', 'engineer'].includes(r.data.privilege) && !['enforced', 'enabled'].includes(r.data.mfa_status) && r.data.status === 'active' && (
              <Notice tone="warn" title="Privileged account without MFA">{r.data.mfa_status === 'not_supported' ? 'The system does not support MFA — document compensating controls (jump host with MFA, session recording).' : 'Enable MFA or document why it cannot be used.'}</Notice>
            )}
            <Panel>
              <FieldList columns={3} items={[
                { label: 'Privilege', value: humanize(r.data.privilege) }, { label: 'MFA', value: <StatusBadge value={r.data.mfa_status} /> }, { label: 'Owner', value: r.data.owner_name ?? <span className="text-warning">No owner</span> },
                { label: 'Last used', value: r.data.last_used_at ? `${fmtDateTime(r.data.last_used_at)} (${fmtRelative(r.data.last_used_at)})` : 'Never recorded' },
                { label: 'Password changed', value: fmtDate(r.data.password_last_changed) }, { label: 'Source', value: r.data.source },
                { label: 'Last recertified', value: r.data.last_recertified ? `${fmtDate(r.data.last_recertified)} · ${humanize(r.data.recert_outcome)}` : 'Never' },
                { label: 'Next review', value: r.data.next_recertification ? <span className={r.data.recert_overdue ? 'text-danger font-medium' : ''}>{fmtDate(r.data.next_recertification)}{r.data.recert_overdue ? ' (overdue)' : ''}</span> : 'Not scheduled' },
              ]} />
            </Panel>
          </div>
        )}
        tabs={[
          {
            key: 'assets', label: 'Linked assets', count: (r) => r.related.assets?.length, render: (r) => (
              <RelatedList rows={r.related.assets} href={(x) => `/assets/${x.id}`} empty="No assets linked to this account."
                columns={[
                  { key: 'name', label: 'Asset', render: (x) => <AssetLink id={x.id} name={x.name} refId={x.ref} /> },
                  { key: 'criticality', label: 'Criticality', render: (x) => <span className="inline-flex gap-1"><SeverityBadge value={x.criticality} /><SafetyBadge value={x.safety_relevant} /></span> },
                  { key: 'category_name', label: 'Category' }, { key: 'zone_name', label: 'Zone' }, { key: 'site_name', label: 'Site' },
                ]} />
            ),
          },
          {
            key: 'recert', label: 'Recertification history', count: (r) => r.related.recertifications?.length, render: (r) => (
              <RelatedList rows={r.related.recertifications} empty="This account has never been recertified."
                columns={[
                  { key: 'decided_at', label: 'Decided', render: (x) => fmtDateTime(x.decided_at) }, { key: 'campaign', label: 'Campaign' },
                  { key: 'decision', label: 'Decision', render: (x) => <StatusBadge value={x.decision} /> }, { key: 'reviewer_name', label: 'Reviewer' },
                  { key: 'comment', label: 'Comment', render: (x) => x.comment ?? '—' }, { key: 'request_ref', label: 'Request', render: (x) => x.request_ref ? <span className="font-mono text-xs">{x.request_ref}</span> : '—' },
                ]} />
            ),
          },
          {
            key: 'requests', label: 'Access requests', count: (r) => r.related.requests?.length, render: (r) => (
              <RelatedList rows={r.related.requests} href={(x) => `/access/requests?request=${x.id}`} empty="No access requests reference this account."
                columns={[
                  { key: 'ref', label: 'Request', render: (x) => <span className="font-mono text-xs">{x.ref}</span> }, { key: 'request_type', label: 'Type', render: (x) => humanize(x.request_type) },
                  { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
                  { key: 'window', label: 'Window', render: (x) => x.starts_at ? `${fmtDateTime(x.starts_at)} → ${fmtDateTime(x.ends_at)}` : '—' },
                ]} />
            ),
          },
        ]} />
  );
}
