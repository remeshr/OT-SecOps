import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Fingerprint, KeyRound, LifeBuoy, Network, ShieldCheck, Siren, Timer } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { Page } from '@/components/app/page';
import { BoolBadge, Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useRoles } from './roles';
import {
  Callout, LastUpdated, NumberInput, ReadOnlyNotice, SaveBar, SecretField, SettingRow, SettingsCard, SettingsSkeletonRows, TestResult, ToggleRow, useHashScroll, useSettingForm, type TestOutcome,
} from './settings-kit';

interface AuthSettings {
  localAuth: boolean; mfaRequired: boolean; sessionHours: number; idleMinutes: number; lockoutThreshold: number; emergencyAccessEnabled: boolean;
  recovery?: { selfServiceReset: boolean; resetLinkMinutes: number; adminMfaResetRequiresReason: boolean };
  sso: { enabled: boolean; protocol?: 'oidc'; issuer?: string; clientId?: string; scopes?: string; defaultRoleKey?: string; lastTest?: { ok: boolean; at: string; message: string } };
}
interface EmergencyUser { id: string; name: string; email: string; mfa_enabled: boolean; last_login_at?: string; status: string; user_status: string; role_name: string }

export default function AuthSettingsPage() {
  const form = useSettingForm<AuthSettings>('auth');
  const d = form.draft;
  const ro = form.readOnly;
  const roles = useRoles();
  const emergency = useQuery({ queryKey: ['admin', 'emergency'], queryFn: () => get<EmergencyUser[]>('/admin/auth/emergency') });
  const [test, setTest] = useState<TestOutcome | null>(null);
  const ssoTest = useMutation({
    mutationFn: () => post<TestOutcome & { details?: Record<string, unknown> }>('/admin/auth/sso/test', {}),
    onSuccess: (r) => { setTest(r); form.query.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  useHashScroll(form.ready);
  const recovery = d.recovery ?? { selfServiceReset: true, resetLinkMinutes: 30, adminMfaResetRequiresReason: true };
  const activeEmergency = (emergency.data ?? []).filter((u) => u.status === 'active' && u.user_status === 'active');
  const savedIssuer = form.query.data?.value?.sso?.issuer;

  return (
    <Page title="Authentication & SSO" description="How members prove who they are, how long sessions last and how access is recovered." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {!form.ready ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5 max-w-5xl">
          <SettingsCard title="Sign-in policy" icon={<ShieldCheck />} description="Applies to every member of this organisation.">
            <ToggleRow id="auth-local" label="Local sign-in (email & password)" checked={d.localAuth} onChange={(v) => form.set('localAuth', v)} disabled={ro}
              help={d.localAuth ? 'Members sign in with email, password and (where enrolled) an authenticator code.' : 'Only emergency access accounts can sign in with a password. Other members cannot sign in until SSO sign-in is available.'}
              locked={!d.localAuth || activeEmergency.length ? undefined : 'Cannot be disabled: no active emergency access account exists and SSO sign-in is not available in this release.'} />
            {form.errors.localAuth && <p className="px-5 pb-3 text-xs text-danger">{form.errors.localAuth}</p>}
            <ToggleRow id="auth-mfa" label="Require multi-factor authentication" checked={d.mfaRequired} onChange={(v) => form.set('mfaRequired', v)} disabled={ro}
              help="Members without an authenticator are sent to Account Security to enrol right after signing in, and cannot disable MFA." />
            <SettingRow id="auth-session" label="Session expiry" help="Maximum session length, regardless of activity. Applies to new sign-ins." error={form.errors.sessionHours}>
              <NumberInput value={d.sessionHours} onChange={(v) => form.set('sessionHours', v)} min={1} max={168} suffix="hours (1–168)" disabled={ro} />
            </SettingRow>
            <SettingRow id="auth-idle" label="Idle timeout" help="Sessions without any request for this long are rejected by the server and the member must sign in again." error={form.errors.idleMinutes}>
              <NumberInput value={d.idleMinutes} onChange={(v) => form.set('idleMinutes', v)} min={5} max={1440} suffix="minutes (5–1440)" disabled={ro} />
            </SettingRow>
            <SettingRow id="auth-lockout" label="Lockout threshold" help="Consecutive failed passwords before the account is locked. An administrator unlocks it, or the member resets their password." error={form.errors.lockoutThreshold}>
              <NumberInput value={d.lockoutThreshold} onChange={(v) => form.set('lockoutThreshold', v)} min={3} max={20} suffix="failed attempts" disabled={ro} />
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="auth-sso" title="Identity provider (single sign-on)" icon={<Network />}
            description={<>Configure your OpenID Connect provider now so it is ready. <strong className="font-medium text-foreground">SSO sign-in itself is not available in this release</strong> — members continue to sign in with local accounts.</>}
            actions={<Pill tone="warn" icon={false}>Sign-in not available yet</Pill>}>
            <ToggleRow id="auth-sso-enabled" label="Mark SSO configuration as active" checked={!!d.sso?.enabled} onChange={(v) => form.set('sso.enabled', v)} disabled={ro}
              help="Records the intent to use SSO. It does not change how members sign in in this release." />
            <SettingRow label="Protocol" htmlFor="sso-proto"><Input id="sso-proto" value="OpenID Connect (OIDC)" readOnly disabled /></SettingRow>
            <SettingRow label="Issuer URL" htmlFor="sso-issuer" help="The OIDC issuer, e.g. https://login.microsoftonline.com/<tenant>/v2.0. Must be HTTPS." error={form.errors['sso.issuer']}>
              <Input id="sso-issuer" value={d.sso?.issuer ?? ''} onChange={(e) => form.set('sso.issuer', e.target.value.trim())} placeholder="https://idp.example.com" disabled={ro} />
            </SettingRow>
            <SettingRow label="Client ID" htmlFor="sso-client"><Input id="sso-client" value={d.sso?.clientId ?? ''} onChange={(e) => form.set('sso.clientId', e.target.value)} disabled={ro} /></SettingRow>
            <SettingRow label="Client secret" help="Stored encrypted; only the last four characters are shown.">
              <SecretField name="sso_client_secret" label="Client secret" info={form.query.data?.secrets?.sso_client_secret} readOnly={ro} onChanged={() => form.query.refetch()} />
            </SettingRow>
            <SettingRow label="Scopes" htmlFor="sso-scopes"><Input id="sso-scopes" value={d.sso?.scopes ?? ''} onChange={(e) => form.set('sso.scopes', e.target.value)} placeholder="openid profile email" disabled={ro} /></SettingRow>
            <SettingRow label="Default role for new SSO users" htmlFor="sso-role" help="Applied when just-in-time provisioning becomes available.">
              <Select value={d.sso?.defaultRoleKey ?? '__none'} onValueChange={(v) => form.set('sso.defaultRoleKey', v === '__none' ? undefined : v)} disabled={ro}>
                <SelectTrigger id="sso-role"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="__none">No automatic role</SelectItem>{(roles.data ?? []).map((r) => <SelectItem key={r.key} value={r.key}>{r.name}</SelectItem>)}</SelectContent>
              </Select>
            </SettingRow>
            <SettingRow label="Test configuration" help="Fetches the issuer’s /.well-known/openid-configuration from the server and checks it. Nothing is contacted until you click Test.">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => ssoTest.mutate()} disabled={ro || ssoTest.isPending || !savedIssuer || form.dirty}>{ssoTest.isPending ? 'Testing…' : 'Test configuration'}</Button>
                  {form.dirty && <span className="text-xs text-muted-foreground">Save changes before testing.</span>}
                  {!savedIssuer && !form.dirty && <span className="text-xs text-muted-foreground">Save an issuer URL first.</span>}
                </div>
                <TestResult result={test ?? (d.sso?.lastTest ? { ...d.sso.lastTest } : null)} />
              </div>
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="auth-recovery" title="Account recovery" icon={<LifeBuoy />} description="How members regain access to their accounts.">
            <ToggleRow id="auth-recovery-self" label="Self-service password reset" checked={recovery.selfServiceReset} onChange={(v) => form.set('recovery', { ...recovery, selfServiceReset: v })} disabled={ro}
              help="Members can request a single-use reset link by email. When off, an administrator must help. The response never reveals whether an account exists." />
            <SettingRow label="Reset link lifetime" help="Reset links expire after this time and work once.">
              <NumberInput value={recovery.resetLinkMinutes} onChange={(v) => form.set('recovery', { ...recovery, resetLinkMinutes: v })} min={10} max={120} suffix="minutes" disabled={ro} />
            </SettingRow>
            <ToggleRow id="auth-recovery-reason" label="Require a reason for administrator MFA resets" checked={recovery.adminMfaResetRequiresReason} onChange={(v) => form.set('recovery', { ...recovery, adminMfaResetRequiresReason: v })} disabled={ro}
              help="The reason is stored in the audit log with the reset." />
            <SettingRow label="Recovery codes" help="Each member receives eight single-use recovery codes when enrolling MFA, shown once.">
              <span className="text-sm text-muted-foreground">Always enabled</span>
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="auth-emergency" title="Emergency access accounts" icon={<Siren />} description="Break-glass accounts that can sign in with a password even when local sign-in is disabled. Grant from a user’s page; MFA is required."
            actions={<Button size="sm" variant="outline" asChild><Link to="/admin/users">Manage users</Link></Button>}>
            <ToggleRow id="auth-emergency-enabled" label="Allow emergency access" checked={d.emergencyAccessEnabled} onChange={(v) => form.set('emergencyAccessEnabled', v)} disabled={ro}
              help="Required before local sign-in can be disabled." />
            {emergency.data?.length ? (
              <ul className="divide-y divide-border border-t border-border">
                {emergency.data.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                    <Link to={`/admin/users/${u.id}`} className="font-medium hover:text-primary">{u.name}</Link>
                    <span className="text-xs text-muted-foreground">{u.email} · {u.role_name}</span>
                    <span className="ms-auto flex items-center gap-2">
                      <BoolBadge value={u.mfa_enabled} yes="MFA" no="No MFA" />
                      <StatusBadge value={u.user_status === 'active' ? u.status : u.user_status} />
                      <span className="text-xs text-muted-foreground">{u.last_login_at ? `Last sign-in ${fmtRelative(u.last_login_at)}` : 'Never signed in'}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="border-t border-border px-5 py-4"><Callout tone="warn" icon={<KeyRound />} title="No emergency access accounts">Designate at least one MFA-protected administrator so the organisation cannot be locked out.</Callout></div>
            )}
          </SettingsCard>

          <SettingsCard title="Session protection" icon={<Timer />} description="Platform safeguards that are always on.">
            <SettingRow label="Cookies" help="Sessions use HttpOnly, SameSite=Strict cookies; mutations require an anti-forgery header."><span className="text-sm text-muted-foreground">Always enabled</span></SettingRow>
            <SettingRow label="Password changes" help="Changing or resetting a password signs out the member’s other sessions."><span className="text-sm text-muted-foreground">Always enabled</span></SettingRow>
            <SettingRow label="Password strength" help="At least 12 characters with letters and numbers."><span className="text-sm text-muted-foreground">Enforced on the server</span></SettingRow>
          </SettingsCard>
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Fingerprint className="size-3.5" aria-hidden />Members manage their own MFA and sessions in <Link to="/account/security" className="text-primary hover:underline">Account Security</Link>.</p>
        </div>
      )}
      <SaveBar form={form} />
    </Page>
  );
}
