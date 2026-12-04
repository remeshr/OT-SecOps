import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, ClipboardCopy, LogOut, MailPlus, RotateCcw, ShieldOff, ShieldPlus, UserCheck, UserRoundCog, UserX } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { ConfirmStrip, InlinePanel } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { RefSelect } from '@/components/app/pickers';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { BoolBadge, Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { RolesPanel, useRoles } from './roles';
import { Callout, useCopy } from './settings-kit';

export interface UserRow {
  id: string; name: string; email: string; job_title?: string; department?: string; role_id: string; role_name: string; role_key: string; site_ids: string[] | null;
  status: string; user_status: string; mfa_enabled: boolean; is_emergency: boolean; last_login_at?: string; last_reviewed_at?: string;
}

const COLUMNS: ColumnSpec<UserRow>[] = [
  { key: 'name', label: 'Name', kind: 'title', width: 240, sub: (r) => r.email },
  { key: 'role_name', label: 'Role', width: 200 },
  { key: 'site_ids', label: 'Site scope', width: 140, render: (r) => r.site_ids?.length ? <span>{r.site_ids.length} site{r.site_ids.length === 1 ? '' : 's'}</span> : <span className="text-muted-foreground">All sites</span> },
  { key: 'status', label: 'Membership', width: 130, render: (r) => <StatusBadge value={r.user_status === 'locked' ? 'locked' : r.status} tone={r.user_status === 'locked' ? 'bad' : undefined} /> },
  { key: 'mfa_enabled', label: 'MFA', width: 100, render: (r) => <BoolBadge value={r.mfa_enabled} yes="Enrolled" no="Not enrolled" /> },
  { key: 'last_login_at', label: 'Last sign-in', kind: 'relative', width: 130 },
  { key: 'last_reviewed_at', label: 'Access reviewed', width: 150, render: (r) => r.last_reviewed_at ? <span className={Date.now() - new Date(r.last_reviewed_at).getTime() > 90 * 864e5 ? 'text-warning' : ''}>{fmtRelative(r.last_reviewed_at)}</span> : <span className="text-warning">Never</span> },
  { key: 'is_emergency', label: 'Emergency', width: 110, render: (r) => r.is_emergency ? <Pill tone="warn" icon={false}>Emergency</Pill> : null, hidden: true },
  { key: 'job_title', label: 'Job title', hidden: true },
  { key: 'department', label: 'Department', hidden: true },
];

export interface InviteResult { delivery: 'sent' | 'simulated' | 'failed' | 'suppressed'; error: string | null; link: string | null }

export function InviteResultView({ email, r, actions }: { email: string; r: InviteResult; actions?: ReactNode }) {
  const copy = useCopy();
  return (
    <div className="flex flex-col gap-4">
      {r.delivery === 'sent' && <Callout tone="good" title="Invitation sent">An email with a single-use link was sent to {email}. It expires in 7 days.</Callout>}
      {r.delivery === 'simulated' && <Callout tone="warn" title="Email simulated — not sent">This organisation is in demonstration mode or SMTP is not configured, so no email left the platform. Share the link below with {email} through a trusted channel.</Callout>}
      {(r.delivery === 'failed' || r.delivery === 'suppressed') && <Callout tone="bad" title={r.delivery === 'failed' ? 'Email delivery failed' : 'Recipient outside allowed domains'}>{r.error ?? 'The message was not delivered.'} Share the link below securely instead.</Callout>}
      {r.link && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="inv-link">Invitation link (single use, expires in 7 days)</Label>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input id="inv-link" readOnly value={r.link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button variant="outline" onClick={() => copy(r.link!, 'Invitation link copied')}><ClipboardCopy className="size-4" />Copy</Button>
          </div>
          <p className="text-xs text-muted-foreground">Anyone with this link can create the account. It is not shown again.</p>
        </div>
      )}
      {actions && <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">{actions}</div>}
    </div>
  );
}

interface Invitation { id: string; email: string; role_name: string; invited_by_name?: string; status: 'pending' | 'accepted' | 'expired'; expires_at: string; created_at: string; site_ids: string[] | null }

function InvitationsPanel() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [shown, setShown] = useState<{ email: string; r: InviteResult } | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const inv = useQuery({ queryKey: ['admin', 'invitations'], queryFn: () => get<Invitation[]>('/admin/invitations') });
  const resend = useMutation({
    mutationFn: (i: Invitation) => post<InviteResult>(`/admin/invitations/${i.id}/resend`, {}),
    onSuccess: (r, i) => { setShown({ email: i.email, r }); setRevoking(null); qc.invalidateQueries({ queryKey: ['admin', 'invitations'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (i: Invitation) => del(`/admin/invitations/${i.id}`),
    onSuccess: () => { toast.success('Invitation revoked'); setRevoking(null); qc.invalidateQueries({ queryKey: ['admin', 'invitations'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (inv.isError) return <Card><ErrorState error={inv.error} onRetry={() => inv.refetch()} /></Card>;
  const rows = inv.data ?? [];
  const admin = can('admin:admin');
  const actions = (i: Invitation, mobile?: boolean) => admin && i.status !== 'accepted' && (
    <>
      <Button size="sm" variant={mobile ? 'outline' : 'ghost'} onClick={() => resend.mutate(i)} disabled={resend.isPending}><RotateCcw className="size-3.5" />{i.status === 'expired' ? 'Re-invite' : 'Resend'}</Button>
      {i.status === 'pending' && <Button size="sm" variant="ghost" className="text-danger" onClick={() => { setShown(null); setRevoking(i); }}>Revoke</Button>}
    </>
  );
  return (
    <div className="flex flex-col gap-3">
      <InlinePanel open={!!shown} title="Invitation re-issued" description="The previous link no longer works." onCancel={() => setShown(null)}>
        {shown && <InviteResultView email={shown.email} r={shown.r} actions={<Button onClick={() => setShown(null)}>Done</Button>} />}
      </InlinePanel>
      <ConfirmStrip open={!!revoking} message={<>Revoke the invitation for <strong>{revoking?.email}</strong>? The link stops working immediately.</>} confirmLabel="Revoke invitation"
        onConfirm={() => revoking && revoke.mutate(revoking)} onCancel={() => setRevoking(null)} busy={revoke.isPending} />
      <Card className="overflow-hidden">
        {!rows.length && !inv.isLoading ? <EmptyState icon={<MailPlus />} title="No invitations yet" description="Invited people appear here until they accept. Links expire after 7 days." /> : (
          <>
            <ul className="md:hidden divide-y divide-border">
              {rows.map((i) => (
                <li key={i.id} className="p-4 flex flex-col gap-2 text-sm">
                  <div className="flex items-start justify-between gap-2"><span className="font-medium break-all">{i.email}</span><StatusBadge value={i.status} /></div>
                  <div className="text-xs text-muted-foreground">{i.role_name}{i.site_ids?.length ? ` · ${i.site_ids.length} site(s)` : ''} · invited {fmtRelative(i.created_at)}{i.invited_by_name ? ` by ${i.invited_by_name}` : ''}{i.status === 'pending' ? ` · expires ${fmtDate(i.expires_at)}` : ''}</div>
                  {admin && i.status !== 'accepted' && <div className="flex flex-wrap gap-2">{actions(i, true)}</div>}
                </li>
              ))}
            </ul>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
                  <th scope="col" className="text-left font-medium px-4 py-2">Email</th><th scope="col" className="text-left font-medium px-4 py-2">Role</th>
                  <th scope="col" className="text-left font-medium px-4 py-2">Status</th><th scope="col" className="text-left font-medium px-4 py-2">Invited</th>
                  <th scope="col" className="text-left font-medium px-4 py-2">Expires</th><th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id} className="border-t border-border">
                      <td className="px-4 py-2.5 font-medium">{i.email}</td>
                      <td className="px-4 py-2.5">{i.role_name}{i.site_ids?.length ? <span className="text-xs text-muted-foreground"> · {i.site_ids.length} site(s)</span> : null}</td>
                      <td className="px-4 py-2.5"><StatusBadge value={i.status} /></td>
                      <td className="px-4 py-2.5 text-muted-foreground">{fmtRelative(i.created_at)}{i.invited_by_name ? ` by ${i.invited_by_name}` : ''}</td>
                      <td className="px-4 py-2.5 tabular">{i.status === 'pending' ? fmtDate(i.expires_at) : '—'}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">{actions(i)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

/** Inline (non-modal) role & site-scope editor — two fields, so it stays on the page. */
export function AccessPanel({ user, onClose, onSaved }: { user: Pick<UserRow, 'id' | 'name' | 'role_id' | 'site_ids'> | null; onClose: () => void; onSaved?: () => void }) {
  const roles = useRoles();
  const invalidate = useInvalidate();
  const qc = useQueryClient();
  const [roleId, setRoleId] = useState('');
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [init, setInit] = useState<string | null>(null);
  if (user && init !== user.id) { setInit(user.id); setRoleId(user.role_id); setSiteIds(user.site_ids ?? []); }
  if (!user && init) setInit(null);
  const save = useMutation({
    mutationFn: () => patch(`/admin/users/${user!.id}/access`, { roleId, siteIds: siteIds.length ? siteIds : null }),
    onSuccess: () => { toast.success('Access updated. It applies to the next request the user makes.'); invalidate('users'); qc.invalidateQueries({ queryKey: ['admin'] }); onSaved?.(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <InlinePanel open={!!user} title={`Change access — ${user?.name ?? ''}`} description="Role and site scope are enforced on the server immediately."
      onCancel={onClose} onSubmit={() => save.mutate()} submitLabel="Save access" busy={save.isPending} disabled={!roleId}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor="ca-role">Role</Label>
          <Select value={roleId} onValueChange={setRoleId}>
            <SelectTrigger id="ca-role"><SelectValue /></SelectTrigger>
            <SelectContent>{(roles.data ?? []).map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
          </Select>
          {roleId && <p className="text-xs text-muted-foreground">{roles.data?.find((r) => r.id === roleId)?.description}</p>}
        </div>
        <div className="flex flex-col gap-1.5 min-w-0">
          <Label htmlFor="ca-sites">Site scope</Label>
          <RefSelect id="ca-sites" resource="sites" multiple value={siteIds} onChange={setSiteIds} placeholder="All sites (no restriction)" />
          <p className="text-xs text-muted-foreground">Leave empty for organisation-wide access.</p>
        </div>
      </div>
    </InlinePanel>
  );
}

/** Inline suspend action with an optional audit reason (replaces the confirm pop-up). */
export function SuspendPanel({ user, onClose, onDone }: { user: Pick<UserRow, 'id' | 'name'> | null; onClose: () => void; onDone?: () => void }) {
  const act = useUserActions();
  const [reason, setReason] = useState('');
  const close = () => { setReason(''); onClose(); };
  return (
    <InlinePanel open={!!user} tone="danger" title={`Suspend ${user?.name ?? ''}`} description="Their sessions end immediately and they cannot sign in until re-activated."
      onCancel={close} submitLabel="Suspend user" busy={act.setStatus.isPending}
      onSubmit={() => user && act.setStatus.mutate({ id: user.id, status: 'suspended', reason: reason.trim() || undefined }, { onSuccess: () => { onDone?.(); close(); } })}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="susp-reason">Reason (optional, recorded in the audit log)</Label>
        <Textarea id="susp-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Left the company — HR ticket 4821" />
      </div>
    </InlinePanel>
  );
}

export function useUserActions() {
  const invalidate = useInvalidate();
  const qc = useQueryClient();
  const done = (msg: string) => { toast.success(msg); invalidate('users'); qc.invalidateQueries({ queryKey: ['admin'] }); };
  const fail = (e: unknown) => toast.error(errorMessage(e));
  return {
    setStatus: useMutation({ mutationFn: ({ id, status, reason }: { id: string; status: 'active' | 'suspended'; reason?: string }) => post(`/admin/users/${id}/status`, { status, reason }), onSuccess: (_r, v) => done(v.status === 'suspended' ? 'User suspended and signed out' : 'User activated'), onError: fail }),
    unlock: useMutation({ mutationFn: (id: string) => post(`/admin/users/${id}/unlock`, {}), onSuccess: () => done('Account unlocked'), onError: fail }),
    review: useMutation({ mutationFn: (ids: string[]) => post<{ reviewed: number }>('/admin/users/review', { ids }), onSuccess: (r) => done(`${r.reviewed} access review${r.reviewed === 1 ? '' : 's'} recorded`), onError: fail }),
    revokeSessions: useMutation({ mutationFn: (id: string) => post<{ revoked: number }>(`/admin/users/${id}/revoke-sessions`, {}), onSuccess: (r) => done(`${r.revoked} session${r.revoked === 1 ? '' : 's'} revoked`), onError: fail }),
    emergency: useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => post(`/admin/users/${id}/emergency`, { enabled }), onSuccess: (_r, v) => done(v.enabled ? 'Emergency access granted' : 'Emergency access removed'), onError: fail }),
    resetMfa: useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => post(`/admin/users/${id}/reset-mfa`, { reason }), onSuccess: () => done('MFA reset — the user must enrol again'), onError: fail }),
  };
}

export default function UsersPage() {
  const { can, user: me } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'members';
  const [access, setAccess] = useState<UserRow | null>(null);
  const [suspend, setSuspend] = useState<UserRow | null>(null);
  const act = useUserActions();
  const admin = can('admin:admin');
  const setTab = (t: string) => { const p = new URLSearchParams(); p.set('tab', t); setParams(p, { replace: true }); };
  // Legacy deep links (header "Create" menu: ?create=1 / ?invite=1) now open the invitation page.
  useEffect(() => { if (params.get('create') === '1' || params.get('invite') === '1') navigate('/admin/users/invite', { replace: true }); }, [params, navigate]);
  const openPanel = (fn: () => void) => { setAccess(null); setSuspend(null); fn(); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  const rowActions = (r: UserRow) => [
    { label: 'Open user', onSelect: () => navigate(`/admin/users/${r.id}`) },
    { label: 'Change role & sites', icon: UserRoundCog, perm: 'admin:admin', onSelect: () => openPanel(() => setAccess(r)) },
    { label: 'Mark access reviewed', icon: CheckCheck, perm: 'admin:admin', onSelect: () => act.review.mutate([r.id]) },
    { label: 'Revoke sessions', icon: LogOut, perm: 'admin:admin', hidden: () => r.id === me?.id, onSelect: () => act.revokeSessions.mutate(r.id) },
    { label: 'Unlock account', icon: ShieldPlus, perm: 'admin:admin', hidden: () => r.user_status !== 'locked', onSelect: () => act.unlock.mutate(r.id) },
    { label: 'Activate', icon: UserCheck, perm: 'admin:admin', hidden: () => r.status !== 'suspended', onSelect: () => act.setStatus.mutate({ id: r.id, status: 'active' }) },
    { label: 'Suspend', icon: UserX, perm: 'admin:admin', destructive: true, hidden: () => r.status === 'suspended' || r.id === me?.id, onSelect: () => openPanel(() => setSuspend(r)) },
  ];

  return (
    <Page title="Users & Roles" description="Application users, their roles and site scope, pending invitations and periodic access reviews."
      actions={admin && <Button asChild><Link to="/admin/users/invite"><MailPlus className="size-4" />Invite user</Link></Button>}>
      <AccessPanel user={access} onClose={() => setAccess(null)} />
      <SuspendPanel user={suspend} onClose={() => setSuspend(null)} />
      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto -mx-1 px-1">
          <TabsList variant="line" className="min-w-max">
            <TabsTrigger value="members">Members</TabsTrigger>
            <TabsTrigger value="review">Access review</TabsTrigger>
            <TabsTrigger value="invitations">Invitations</TabsTrigger>
            <TabsTrigger value="roles">Roles & permissions</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="members" className="mt-4">
          <ResourceTable<UserRow> resource="users" stateKey="admin-users" columns={COLUMNS} defaultSort="name" searchPlaceholder="Search name or email…"
            filters={[{ key: 'role_id', label: 'Role' }, { key: 'status' }, { key: 'user_status', label: 'Account' }, { key: 'mfa_enabled', label: 'MFA' }, { key: 'is_emergency', label: 'Emergency access' }, { key: 'review_due', label: 'Access review due' }, { key: 'department', kind: 'enum', facet: true }]}
            rowHref={(r) => `/admin/users/${r.id}`} rowActions={rowActions}
            bulkActions={[
              { label: 'Mark access reviewed', icon: CheckCheck, perm: 'admin:admin', run: (ids) => act.review.mutateAsync(ids) },
              { label: 'Suspend', icon: ShieldOff, perm: 'admin:admin', destructive: true, confirm: 'Suspend {n} users? Their sessions end immediately.',
                run: async (ids) => { for (const id of ids.filter((i) => i !== me?.id)) await act.setStatus.mutateAsync({ id, status: 'suspended' }).catch(() => {}); } },
            ]} />
        </TabsContent>
        <TabsContent value="review" className="mt-4 flex flex-col gap-3">
          <Callout tone="info" title="Periodic access review">Members whose access has not been reviewed in the last 90 days. Confirm each person still needs their role and site scope, change it where needed, then mark them reviewed. Reviews are recorded in the audit log.</Callout>
          <ResourceTable<UserRow> resource="users" stateKey="admin-users-review" columns={COLUMNS} defaultSort="last_reviewed_at" searchPlaceholder="Search name or email…"
            baseFilters={{ review_due: true }}
            rowHref={(r) => `/admin/users/${r.id}`} rowActions={rowActions}
            bulkActions={[{ label: 'Mark reviewed', icon: CheckCheck, perm: 'admin:admin', run: (ids) => act.review.mutateAsync(ids) }]}
            emptyState={<EmptyState icon={<CheckCheck />} title="All access reviews are current" description="Every active member was reviewed in the last 90 days." />} />
        </TabsContent>
        <TabsContent value="invitations" className="mt-4"><InvitationsPanel /></TabsContent>
        <TabsContent value="roles" className="mt-4"><RolesPanel /></TabsContent>
      </Tabs>
    </Page>
  );
}
