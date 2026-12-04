import { useEffect, useState } from 'react';
import { ClipboardCheck, Clock3, KeyRound, Plus, ShieldOff, UserRoundCog, UsersRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { fmtDate, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useInvalidate } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { Chart } from '@/components/app/charts';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { EnumSelect } from '@/components/app/pickers';
import { Panel } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, KpiGrid, Notice, QuickFilters, useCreateRedirect } from '@/modules/threats/common';
import { OtAccessNotice, useAccessOverview } from './shared';

export interface AccountRow {
  id: string; ref: string; username: string; display_name?: string; account_type: string; privilege: string; system?: string; site_name?: string; asset_ids: string[];
  asset_count: number; owner_id?: string; owner_name?: string; mfa_status: string; last_used_at?: string; password_last_changed?: string; status: string;
  dormant_candidate: boolean; last_recertified?: string; next_recertification?: string; recert_outcome?: string; recert_overdue: boolean; source?: string;
}

const PRIV_TONE: Record<string, 'bad' | 'warn' | 'neutral' | 'info'> = { administrator: 'bad', engineer: 'warn', service: 'info', operator: 'neutral', viewer: 'neutral' };
export const PrivilegeBadge = ({ value }: { value: string }) => <StatusBadge value={value} tone={PRIV_TONE[value] ?? 'neutral'} />;

export const ACCOUNT_COLUMNS: ColumnSpec<AccountRow>[] = [
  { key: 'username', label: 'Account', kind: 'title', width: 230, sub: (r) => [r.display_name, r.system].filter(Boolean).join(' · ') || humanize(r.account_type) },
  { key: 'account_type', label: 'Type', kind: 'status', width: 105 },
  { key: 'privilege', label: 'Privilege', width: 140, render: (r) => <PrivilegeBadge value={r.privilege} /> },
  { key: 'owner_name', label: 'Owner', width: 150, render: (r) => r.owner_name ?? <span className="text-warning">No owner</span> },
  { key: 'asset_count', label: 'Linked assets', kind: 'number', width: 110 },
  { key: 'mfa_status', label: 'MFA', width: 120, render: (r) => <StatusBadge value={r.mfa_status} tone={r.mfa_status === 'not_supported' ? 'warn' : undefined} label={r.mfa_status === 'not_supported' ? 'Not supported' : undefined} /> },
  { key: 'last_used_at', label: 'Last used', width: 135, render: (r) => r.last_used_at ? <span className={cn('tabular', r.dormant_candidate && 'text-warning font-medium')} title={r.dormant_candidate ? 'Not used for 90+ days' : undefined}>{fmtRelative(r.last_used_at)}</span> : <span className="text-warning">Never recorded</span> },
  { key: 'status', label: 'Status', kind: 'status', width: 140 },
  { key: 'next_recertification', label: 'Next review', width: 125, render: (r) => r.next_recertification ? <span className={cn('tabular', r.recert_overdue && 'text-danger font-medium')}>{fmtDate(r.next_recertification)}{r.recert_overdue ? ' · overdue' : ''}</span> : <span className="text-muted-foreground">Not scheduled</span> },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'ref', label: 'ID', kind: 'mono', hidden: true },
  { key: 'last_recertified', label: 'Last recertified', kind: 'date', hidden: true },
  { key: 'recert_outcome', label: 'Last outcome', kind: 'status', hidden: true },
  { key: 'password_last_changed', label: 'Password changed', kind: 'date', hidden: true },
  { key: 'source', label: 'Source', hidden: true },
];
const FILTERS: FilterSpec[] = [
  { key: 'privilege' }, { key: 'account_type' }, { key: 'status' }, { key: 'mfa_status' }, { key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Owner' },
  { key: 'system', kind: 'enum', facet: true }, { key: 'dormant_candidate', label: 'Dormant (90d+)', kind: 'bool' }, { key: 'recert_overdue', label: 'Review overdue', kind: 'bool' }, { key: 'last_used_at', label: 'Last used', kind: 'daterange' },
];

type Sel = Pick<AccountRow, 'id' | 'username' | 'privilege' | 'system' | 'status' | 'dormant_candidate'>;

export default function AccountsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const ov = useAccessOverview();
  const d = ov.data?.accounts;
  useCreateRedirect('/access/accounts/new');
  const [recert, setRecert] = useState<Sel[] | null>(null);
  const [disable, setDisable] = useState<Sel[] | null>(null);
  const invalidate = useInvalidate();
  const markDormant = async (ids: string[]) => {
    const res = await post<{ updated: number; failed: { error: string }[] }>('/access/accounts/mark-dormant', { ids });
    invalidate('ot_accounts', 'access_requests');
    if (res.failed.length) toast.warning(`${res.updated} marked dormant, ${res.failed.length} skipped`, { description: res.failed[0].error });
    else toast.success(`${res.updated} account${res.updated === 1 ? '' : 's'} marked dormant`);
  };
  return (
    <Page title="OT Accounts" description="Inventory of accounts on OT systems with ownership, privilege, linked assets, MFA and periodic recertification."
      actions={can('access:write') && <Button onClick={() => navigate('/access/accounts/new')}><Plus className="size-4" />Add account</Button>}>
      <OtAccessNotice />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <KpiGrid cols={4}>
          <KpiCard index={0} label="Dormant (90+ days)" value={d?.dormant} icon={<Clock3 />} tone={d?.dormant ? 'warn' : 'good'} definition="Active or dormant accounts with no recorded use in 90 days (or never). Review and disable if no longer needed." />
          <KpiCard index={1} label="Privileged without MFA" value={d?.privileged_without_mfa} icon={<ShieldOff />} tone={d?.privileged_without_mfa ? 'bad' : 'good'} definition="Active administrator or engineer accounts where MFA is not enforced or enabled (including systems that cannot support MFA)." />
          <KpiCard index={2} label="Recertification overdue" value={d?.recert_overdue} icon={<ClipboardCheck />} tone={d?.recert_overdue ? 'warn' : 'good'} definition="Accounts whose next access review date has passed." />
          <KpiCard index={3} label="Shared or default accounts" value={d?.shared_default} icon={<UsersRound />} tone={d?.shared_default ? 'warn' : 'good'} definition="Active shared or vendor-default accounts. These reduce accountability — prefer individual accounts where the system allows." footnote={`${d?.unowned ?? 0} without an owner`} />
        </KpiGrid>
        <Panel title="MFA & access policy status" className="xl:row-span-1">
          {ov.data?.mfa.length ? (
            <Chart type="donut" height={190} ariaLabel="Accounts by MFA status" series={ov.data.mfa.map((m) => m.value)}
              options={{ labels: ov.data.mfa.map((m) => humanize(m.label)), legend: { position: 'right' } }} />
          ) : <p className="text-sm text-muted-foreground">No accounts recorded.</p>}
        </Panel>
      </div>
      <QuickFilters stateKey="ot_accounts" items={[
        { key: 'all', label: 'All accounts', filters: {} },
        { key: 'dormant', label: 'Dormant review', filters: { dormant_candidate: true, status: ['active', 'dormant'] }, count: d?.dormant },
        { key: 'mfa', label: 'Privileged without MFA', filters: { privilege: ['administrator', 'engineer'], mfa_status: ['disabled', 'not_supported', 'unknown'], status: ['active'] }, count: d?.privileged_without_mfa },
        { key: 'recert', label: 'Review overdue', filters: { recert_overdue: true, status: ['active', 'dormant'] }, count: d?.recert_overdue },
        { key: 'shared', label: 'Shared & default', filters: { account_type: ['shared', 'default'], status: ['active'] }, count: d?.shared_default },
        { key: 'revocation', label: 'Pending revocation', filters: { status: ['pending_revocation'] }, count: d?.pending_revocation },
      ]} />
      <RecertifyPanel accounts={recert} onClose={() => setRecert(null)} />
      <RequestDisablePanel accounts={disable} onClose={() => setDisable(null)} />
      <ResourceTable<AccountRow>
        resource="ot_accounts" columns={ACCOUNT_COLUMNS} filters={FILTERS} defaultSort="username" rowHref={(r) => `/access/accounts/${r.id}`}
        searchPlaceholder="Search account, display name or system…" exportTitle="OT account inventory"
        bulkActions={[
          { label: 'Recertify…', icon: ClipboardCheck, perm: 'access:write', run: (_ids, rows) => { setDisable(null); setRecert(rows); } },
          { label: 'Mark dormant', icon: Clock3, perm: 'access:write', confirm: 'Mark {n} account(s) as dormant? Only accounts unused for 90+ days are changed.', run: (ids) => markDormant(ids) },
          { label: 'Request disable…', icon: ShieldOff, perm: 'access:write', destructive: true, run: (_ids, rows) => { setRecert(null); setDisable(rows); } },
          { label: 'Assign owner', icon: UserRoundCog, perm: 'access:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } },
        ]}
        rowActions={(r) => [
          { label: 'Open account', icon: KeyRound, onSelect: () => navigate(`/access/accounts/${r.id}`) },
          { label: 'Recertify…', icon: ClipboardCheck, perm: 'access:write', hidden: (x) => x.status === 'revoked', onSelect: (x) => { setDisable(null); setRecert([x]); } },
          { label: 'Request disable…', icon: ShieldOff, perm: 'access:write', destructive: true, hidden: (x) => ['revoked', 'pending_revocation'].includes(x.status), onSelect: (x) => { setRecert(null); setDisable([x]); } },
        ]}
        emptyState={<EmptyState icon={<KeyRound />} title="No OT accounts recorded" description="Import accounts from AD exports, HMI/PLC user lists or a PAM platform, or add them manually."
          action={can('access:write') && <Button onClick={() => navigate('/access/accounts/new')}><Plus className="size-4" />Add account</Button>} />}
      />
    </Page>
  );
}

/** Inline recertification panel (one decision per account). */
export function RecertifyPanel({ accounts, onClose }: { accounts: Sel[] | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [campaign, setCampaign] = useState('');
  const [days, setDays] = useState<string | null>('180');
  const [decisions, setDecisions] = useState<Record<string, { decision: string; comment: string }>>({});
  useEffect(() => {
    if (!accounts) return;
    const now = new Date();
    setCampaign(`Q${Math.floor(now.getMonth() / 3) + 1} ${now.getFullYear()} OT access review`);
    setDecisions(Object.fromEntries(accounts.map((a) => [a.id, { decision: 'retain', comment: '' }])));
  }, [accounts]);
  const list = accounts ?? [];
  const missing = list.filter((a) => decisions[a.id]?.decision !== 'retain' && (decisions[a.id]?.comment ?? '').trim().length < 5);
  return (
    <ActionPanel wide open={!!accounts} onOpenChange={(o) => !o && onClose()} title={`Recertify ${list.length} account${list.length === 1 ? '' : 's'}`} submitLabel="Record decisions"
      disabled={campaign.trim().length < 3 || !!missing.length}
      description="Each decision is recorded with you as reviewer. “Revoke” creates a revocation request for approval; “Modify” creates a draft role-change request. Nothing is changed on the OT system."
      onSubmit={async () => {
        const res = await post<{ recorded: any[]; failed: { error: string }[] }>('/access/recertification', {
          campaign: campaign.trim(), nextReviewDays: Number(days), decisions: list.map((a) => ({ accountId: a.id, decision: decisions[a.id].decision, comment: decisions[a.id].comment || undefined })),
        });
        invalidate('ot_accounts', 'access_requests');
        if (res.failed.length) toast.warning(`${res.recorded.length} recorded, ${res.failed.length} failed`, { description: res.failed[0].error });
        else toast.success(`${res.recorded.length} decision${res.recorded.length === 1 ? '' : 's'} recorded`, { description: res.recorded.filter((r) => r.requestRef).map((r) => `${r.username}: ${r.requestRef}`).join(', ') || undefined });
      }}>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Field label="Campaign" htmlFor="rc-campaign" required><Input id="rc-campaign" value={campaign} onChange={(e) => setCampaign(e.target.value)} maxLength={200} /></Field>
        <Field label="Next review in" htmlFor="rc-days"><EnumSelect id="rc-days" value={days} onChange={setDays} options={[['90', '90 days'], ['180', '6 months'], ['365', '12 months']].map(([value, label]) => ({ value, label }))} /></Field>
      </div>
      <div className="rounded-lg border border-border divide-y divide-border max-h-[60vh] overflow-y-auto">
        {list.map((a) => {
          const d = decisions[a.id] ?? { decision: 'retain', comment: '' };
          return (
            <div key={a.id} className="grid gap-2 p-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.6fr)] items-start">
              <div className="min-w-0">
                <div className="font-medium text-sm truncate">{a.username}</div>
                <div className="text-xs text-muted-foreground truncate">{humanize(a.privilege)} · {a.system ?? 'Unknown system'}{a.dormant_candidate ? ' · unused 90+ days' : ''}</div>
              </div>
              <div role="radiogroup" aria-label={`Decision for ${a.username}`} className="flex gap-1">
                {(['retain', 'modify', 'revoke'] as const).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={d.decision === k} onClick={() => setDecisions({ ...decisions, [a.id]: { ...d, decision: k } })}
                    className={cn('rounded-md border px-2 h-7 text-xs font-medium', d.decision === k ? (k === 'revoke' ? 'border-danger/40 bg-danger-soft text-danger' : k === 'modify' ? 'border-warning/40 bg-warning-soft text-warning' : 'border-success/40 bg-success-soft text-success') : 'border-border hover:bg-accent')}>
                    {humanize(k)}
                  </button>
                ))}
              </div>
              <Textarea aria-label={`Comment for ${a.username}`} rows={1} value={d.comment} onChange={(e) => setDecisions({ ...decisions, [a.id]: { ...d, comment: e.target.value } })}
                placeholder={d.decision === 'retain' ? 'Comment (optional)' : 'Reason (required)'} className={cn(d.decision !== 'retain' && d.comment.trim().length < 5 && 'border-warning')} />
            </div>
          );
        })}
      </div>
      {missing.length > 0 && <Notice tone="warn">Give a reason for each Modify or Revoke decision ({missing.length} missing).</Notice>}
    </ActionPanel>
  );
}

/** Inline panel creating revocation requests for the selected accounts. */
export function RequestDisablePanel({ accounts, onClose }: { accounts: Sel[] | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [justification, setJustification] = useState('');
  useEffect(() => { if (accounts) setJustification(accounts.every((a) => a.dormant_candidate) ? 'Dormant account review: no recorded use for 90+ days.' : ''); }, [accounts]);
  const list = accounts ?? [];
  return (
    <ActionPanel open={!!accounts} onOpenChange={(o) => !o && onClose()} destructive title={`Request disable for ${list.length} account${list.length === 1 ? '' : 's'}`} submitLabel="Submit revocation requests"
      disabled={justification.trim().length < 10}
      description="Creates one revocation request per account, submitted to the access approval workflow. After approval, remove the account in the target system and confirm it here."
      onSubmit={async () => {
        const res = await post<{ created: { ref: string }[]; failed: { error: string }[] }>('/access/accounts/request-disable', { ids: list.map((a) => a.id), justification: justification.trim() });
        invalidate('ot_accounts', 'access_requests');
        if (res.failed.length) toast.warning(`${res.created.length} requested, ${res.failed.length} skipped`, { description: res.failed[0].error });
        else toast.success(`${res.created.length} revocation request${res.created.length === 1 ? '' : 's'} submitted for approval`);
      }}>
      <ul className="text-xs text-muted-foreground flex flex-wrap gap-1.5">{list.map((a) => <li key={a.id} className="rounded border border-border px-1.5 leading-5">{a.username}</li>)}</ul>
      <Field label="Justification" htmlFor="rd-just" required><Textarea id="rd-just" rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} /></Field>
    </ActionPanel>
  );
}
