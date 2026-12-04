import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCheck, KeyRound, LogOut, ShieldAlert, ShieldPlus, Siren, UserCheck, UserRoundCog, UserX } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize, initials } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { InlinePanel } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { FieldList, Panel, Timeline } from '@/components/app/record-detail';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { BoolBadge, Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { PermissionMatrix, usePermCatalog } from './roles';
import { AccessPanel, SuspendPanel, useUserActions } from './users';

interface Detail {
  user: { id: string; email: string; name: string; job_title?: string; department?: string; phone?: string; avatar_url?: string; timezone?: string; status: string; mfa_enabled: boolean; is_emergency: boolean;
    failed_logins: number; last_login_at?: string; password_changed_at?: string; created_at: string; has_password: boolean };
  membership: { status: string; role_id: string; role_key: string; role_name: string; permissions: string[]; site_ids: string[] | null; last_reviewed_at?: string; created_at: string };
  sites: { id: string; name: string; kind: string; code: string }[];
  sessions: { id: string; ip?: string; user_agent?: string; created_at: string; last_seen_at: string; expires_at: string }[];
  logins: { outcome: string; ip?: string; user_agent?: string; at: string }[];
  activity: { id: string; action: string; target_type?: string; target_label?: string; outcome: string; source: string; at: string }[];
  apiKeys: { id: string; name: string; prefix: string; expires_at?: string; revoked_at?: string; last_used_at?: string }[];
  isSelf: boolean; isLastAdmin: boolean;
}

export function describeAgent(ua?: string | null) {
  if (!ua) return 'Unknown device';
  const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /curl|node|python/i.test(ua) ? 'Script / API client' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${b} on ${os}` : b;
}

const OUTCOME: Record<string, { label: string; tone: 'good' | 'bad' | 'warn' | 'neutral' }> = {
  success: { label: 'Signed in', tone: 'good' }, mfa_success: { label: 'MFA verified', tone: 'good' }, password_ok_mfa_pending: { label: 'Password accepted, awaiting MFA', tone: 'neutral' },
  bad_password: { label: 'Wrong password', tone: 'bad' }, mfa_failure: { label: 'MFA code rejected', tone: 'bad' }, locked: { label: 'Blocked: account locked', tone: 'bad' },
  inactive: { label: 'Blocked: account inactive', tone: 'bad' }, unknown_user: { label: 'Unknown account', tone: 'bad' }, local_auth_disabled: { label: 'Blocked: local sign-in disabled', tone: 'warn' },
};

export default function UserDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const admin = can('admin:admin');
  const q = useQuery({ queryKey: ['admin', 'user', id], queryFn: () => get<Detail>(`/admin/users/${id}`), enabled: !!id });
  const catalog = usePermCatalog();
  const act = useUserActions();
  const [params] = useSearchParams();
  const [panel, setPanel] = useState<null | 'access' | 'suspend' | 'mfa'>(params.get('edit') === 'access' ? 'access' : null);
  const open = (p: 'access' | 'suspend' | 'mfa') => { setPanel(p); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const [reason, setReason] = useState('');
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <Page title="User"><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></Page>;
  const { user, membership: m } = q.data;
  const refetch = () => setTimeout(() => q.refetch(), 50);
  const locked = user.status === 'locked';
  return (
    <Page title={user.name} crumbs={[{ title: user.name }]}
      description={<>{user.email}{user.job_title ? ` · ${user.job_title}` : ''}{user.department ? ` · ${user.department}` : ''}</>}
      meta={<div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge value={locked ? 'locked' : m.status} tone={locked ? 'bad' : undefined} />
        {user.is_emergency && <Pill tone="warn" icon={<Siren aria-hidden />}>Emergency access</Pill>}
        {q.data.isSelf && <Pill tone="brand" icon={false}>You</Pill>}
      </div>}
      actions={admin && <>
        <Button variant="outline" onClick={() => open('access')}><UserRoundCog className="size-4" />Change access</Button>
        <Button variant="outline" onClick={() => act.review.mutate([user.id], { onSuccess: refetch })}><CheckCheck className="size-4" />Mark reviewed</Button>
        {locked && <Button variant="outline" onClick={() => act.unlock.mutate(user.id, { onSuccess: refetch })}><ShieldPlus className="size-4" />Unlock</Button>}
        {m.status === 'suspended'
          ? <Button onClick={() => act.setStatus.mutate({ id: user.id, status: 'active' }, { onSuccess: refetch })}><UserCheck className="size-4" />Activate</Button>
          : !q.data.isSelf && <Button variant="destructive" disabled={q.data.isLastAdmin} title={q.data.isLastAdmin ? 'This is the last active administrator' : undefined}
            onClick={() => open('suspend')}><UserX className="size-4" />Suspend</Button>}
      </>}>
      <AccessPanel user={panel === 'access' ? { id: user.id, name: user.name, role_id: m.role_id, site_ids: m.site_ids } : null} onClose={() => setPanel(null)} onSaved={refetch} />
      <SuspendPanel user={panel === 'suspend' ? user : null} onClose={() => setPanel(null)} onDone={refetch} />
      <InlinePanel open={panel === 'mfa'} tone="danger" title={`Reset MFA for ${user.name}`} onCancel={() => { setPanel(null); setReason(''); }}
        description="Removes their authenticator and recovery codes and signs them out everywhere. They must enrol again at next sign-in. Verify their identity out of band first."
        submitLabel="Reset MFA" busy={act.resetMfa.isPending} disabled={reason.trim().length < 5}
        onSubmit={() => act.resetMfa.mutate({ id: user.id, reason }, { onSuccess: () => { setPanel(null); setReason(''); refetch(); } })}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mfa-reason">Reason (recorded in the audit log)</Label>
          <Textarea id="mfa-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Lost phone — identity verified by video call with line manager" />
        </div>
      </InlinePanel>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-5 min-w-0">
          <Tabs defaultValue="access">
            <div className="overflow-x-auto -mx-1 px-1"><TabsList variant="line" className="min-w-max">
              <TabsTrigger value="access">Access</TabsTrigger>
              <TabsTrigger value="sessions">Sessions ({q.data.sessions.length})</TabsTrigger>
              <TabsTrigger value="logins">Sign-in history</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
            </TabsList></div>
            <TabsContent value="access" className="mt-4 flex flex-col gap-5">
              <Panel title="Role & site scope">
                <FieldList items={[
                  { label: 'Role', value: m.role_name },
                  { label: 'Site scope', value: m.site_ids?.length ? <span className="flex flex-wrap gap-1">{q.data.sites.map((s) => <Pill key={s.id} tone="neutral" icon={false}>{s.name} · {humanize(s.kind)}</Pill>)}</span> : 'All sites' },
                  { label: 'Member since', value: fmtDateTime(m.created_at) },
                  { label: 'Last access review', value: m.last_reviewed_at ? `${fmtDateTime(m.last_reviewed_at)} (${fmtRelative(m.last_reviewed_at)})` : <span className="text-warning">Never reviewed</span> },
                ]} />
              </Panel>
              <Panel title="Effective permissions" description="Granted by the role. Enforced by the server on every request.">
                {catalog.data ? <PermissionMatrix value={m.permissions} readOnly catalog={catalog.data} /> : <div className="h-48 rounded bg-accent ots-skeleton" />}
              </Panel>
            </TabsContent>
            <TabsContent value="sessions" className="mt-4">
              <Panel title="Active sessions" actions={admin && !q.data.isSelf && q.data.sessions.length > 0 && <Button size="sm" variant="outline" onClick={() => act.revokeSessions.mutate(user.id, { onSuccess: refetch })}><LogOut className="size-3.5" />Revoke all</Button>}>
                {q.data.sessions.length ? (
                  <ul className="divide-y divide-border -my-2">
                    {q.data.sessions.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
                        <span className="font-medium">{describeAgent(s.user_agent)}</span>
                        <span className="font-mono text-xs text-muted-foreground">{s.ip ?? 'unknown IP'}</span>
                        <span className="text-xs text-muted-foreground ms-auto">Active {fmtRelative(s.last_seen_at)} · expires {fmtRelative(s.expires_at)}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">No active sessions.</p>}
              </Panel>
            </TabsContent>
            <TabsContent value="logins" className="mt-4">
              <Panel title="Recent sign-in attempts">
                {q.data.logins.length ? (
                  <ul className="divide-y divide-border -my-2">
                    {q.data.logins.map((l, i) => {
                      const o = OUTCOME[l.outcome] ?? { label: humanize(l.outcome), tone: 'neutral' as const };
                      return (
                        <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
                          <Pill tone={o.tone}>{o.label}</Pill>
                          <span className="text-muted-foreground text-xs">{describeAgent(l.user_agent)} · <span className="font-mono">{l.ip ?? '—'}</span></span>
                          <span className="text-xs text-muted-foreground ms-auto tabular" title={fmtDateTime(l.at, undefined, true)}>{fmtRelative(l.at)}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">No sign-in attempts recorded.</p>}
              </Panel>
            </TabsContent>
            <TabsContent value="activity" className="mt-4">
              <Panel title="Recent activity" actions={can('audit:read') && <Button size="sm" variant="ghost" asChild><Link to={`/admin/audit-logs?f=${encodeURIComponent(JSON.stringify({ actor_id: [user.id] }))}`}>Open in audit log</Link></Button>}>
                {q.data.activity.length ? <Timeline items={q.data.activity.map((a) => ({ id: a.id, at: a.at, title: humanize(a.action.replace(/\./g, ' ')), detail: a.target_label ?? a.target_type, tone: a.outcome === 'success' ? 'neutral' : 'bad', badge: a.source }))} />
                  : <p className="text-sm text-muted-foreground">No recorded activity.</p>}
              </Panel>
            </TabsContent>
          </Tabs>
        </div>
        <aside className="flex flex-col gap-5">
          <Panel title="Account">
            <div className="flex items-center gap-3 mb-4">
              {user.avatar_url ? <img src={user.avatar_url} alt="" className="size-12 rounded-full object-cover" /> : <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold" aria-hidden>{initials(user.name)}</span>}
              <div className="min-w-0"><div className="font-medium truncate">{user.name}</div><div className="text-xs text-muted-foreground truncate">{user.email}</div></div>
            </div>
            <FieldList columns={1} items={[
              { label: 'Account status', value: <StatusBadge value={user.status} /> },
              { label: 'Multi-factor authentication', value: <BoolBadge value={user.mfa_enabled} yes="Enrolled" no="Not enrolled" /> },
              { label: 'Last sign-in', value: user.last_login_at ? fmtDateTime(user.last_login_at) : 'Never' },
              { label: 'Password changed', value: user.password_changed_at ? fmtRelative(user.password_changed_at) : user.has_password ? 'Unknown' : 'No password set' },
              { label: 'Failed sign-ins since last success', value: String(user.failed_logins) },
              user.phone ? { label: 'Phone', value: user.phone } : null,
              user.timezone ? { label: 'Timezone', value: user.timezone } : null,
            ]} />
          </Panel>
          {admin && !q.data.isSelf && (
            <Panel title="Security actions">
              <div className="flex flex-col gap-2">
                <Button variant="outline" className="justify-start" disabled={!user.mfa_enabled} onClick={() => open('mfa')}><KeyRound className="size-4" />Reset MFA</Button>
                <Button variant="outline" className="justify-start" disabled={!user.is_emergency && !user.mfa_enabled} title={!user.is_emergency && !user.mfa_enabled ? 'Emergency access requires MFA' : undefined}
                  onClick={() => act.emergency.mutate({ id: user.id, enabled: !user.is_emergency }, { onSuccess: refetch })}>
                  <ShieldAlert className="size-4" />{user.is_emergency ? 'Remove emergency access' : 'Grant emergency access'}
                </Button>
                <p className="text-xs text-muted-foreground">Emergency access accounts can still sign in with a password when local sign-in is disabled. Keep them few, MFA-protected and reviewed.</p>
              </div>
            </Panel>
          )}
          {q.data.apiKeys.length > 0 && (
            <Panel title="API keys created" actions={<Button size="sm" variant="ghost" asChild><Link to="/admin/api-keys">Manage</Link></Button>}>
              <ul className="flex flex-col gap-2 text-sm">{q.data.apiKeys.map((k) => <li key={k.id} className="flex justify-between gap-2"><span className="truncate">{k.name}</span><StatusBadge value={k.revoked_at ? 'revoked' : k.expires_at && new Date(k.expires_at) < new Date() ? 'expired' : 'active'} /></li>)}</ul>
            </Panel>
          )}
        </aside>
      </div>
    </Page>
  );
}
