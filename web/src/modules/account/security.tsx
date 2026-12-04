import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { ClipboardCopy, Download, KeyRound, LogOut, Monitor, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { InlinePanel } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { Label } from '@/components/ui/label';
import { Callout, SettingsCard, useCopy } from '../admin/settings-kit';
import { describeAgent } from '../admin/user-detail';

interface Session { id: string; ip?: string; user_agent?: string; created_at: string; last_seen_at: string; expires_at: string; current: boolean }
interface Login { outcome: string; ip?: string; user_agent?: string; at: string }

const OUTCOMES: Record<string, [string, 'good' | 'bad' | 'warn' | 'neutral']> = {
  success: ['Signed in', 'good'], mfa_success: ['MFA verified', 'good'], password_ok_mfa_pending: ['Password accepted, MFA pending', 'neutral'], bad_password: ['Wrong password', 'bad'],
  mfa_failure: ['MFA code rejected', 'bad'], locked: ['Blocked — account locked', 'bad'], inactive: ['Blocked — account inactive', 'bad'], local_auth_disabled: ['Blocked — local sign-in disabled', 'warn'],
};

export function PasswordStrength({ value }: { value: string }) {
  const checks = [[value.length >= 12, 'At least 12 characters'], [/[A-Za-z]/.test(value) && /\d/.test(value), 'Letters and numbers'], [/[^A-Za-z0-9]/.test(value) || value.length >= 16, 'A symbol, or 16+ characters']] as const;
  const score = checks.filter(([ok]) => ok).length;
  return (
    <div className="flex flex-col gap-1.5" aria-live="polite">
      <div className="flex gap-1" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className={`h-1 flex-1 rounded-full ${i < score ? (score === 3 ? 'bg-success' : score === 2 ? 'bg-warning' : 'bg-danger') : 'bg-accent'}`} />)}</div>
      <ul className="flex flex-wrap gap-x-3 text-xs">{checks.map(([ok, l]) => <li key={l} className={ok ? 'text-success' : 'text-muted-foreground'}>{ok ? '✓' : '○'} {l}</li>)}</ul>
    </div>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const m = useMutation({
    mutationFn: () => post('/auth/password', { current, next }),
    onSuccess: () => { toast.success('Password changed. Your other sessions were signed out.'); setCurrent(''); setNext(''); setConfirm(''); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const ok = next.length >= 12 && /[A-Za-z]/.test(next) && /\d/.test(next) && next === confirm && !!current;
  return (
    <form className="grid gap-3 w-full max-w-md" onSubmit={(e) => { e.preventDefault(); if (ok) m.mutate(); }}>
      <div className="flex flex-col gap-1.5"><Label htmlFor="pw-cur">Current password</Label><Input id="pw-cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="pw-new">New password</Label><Input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /><PasswordStrength value={next} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="pw-con">Confirm new password</Label><Input id="pw-con" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={confirm && confirm !== next ? true : undefined} />
        {confirm && confirm !== next && <p className="text-xs text-danger">Passwords do not match</p>}</div>
      <div><Button type="submit" disabled={!ok || m.isPending}>{m.isPending ? 'Changing…' : 'Change password'}</Button></div>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const copy = useCopy();
  const [ack, setAck] = useState(false);
  const download = () => {
    const blob = new Blob([`OT Security Operations recovery codes\nGenerated ${new Date().toISOString()}\nEach code works once.\n\n${codes.join('\n')}\n`], { type: 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ot-sentinel-recovery-codes.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="flex flex-col gap-4">
      <Callout tone="warn" title="Save your recovery codes now">Each code can be used once if you lose your authenticator. They will not be shown again.</Callout>
      <ul className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2 rounded-lg border border-border bg-muted p-4 font-mono text-sm" aria-label="Recovery codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => copy(codes.join('\n'), 'Recovery codes copied')}><ClipboardCopy className="size-3.5" />Copy</Button><Button variant="outline" size="sm" onClick={download}><Download className="size-3.5" />Download</Button></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="size-4 accent-[var(--primary)]" />I have stored these codes somewhere safe</label>
      <div><Button onClick={onDone} disabled={!ack}>Finish</Button></div>
    </div>
  );
}

export function MfaEnrol({ onDone, autoStart }: { onDone: () => void; autoStart: boolean }) {
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; qr?: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const copy = useCopy();
  const start = useMutation({
    mutationFn: () => post<{ secret: string; otpauthUrl: string }>('/auth/mfa/setup', {}),
    onSuccess: async (r) => {
      let qr: string | undefined;
      try { qr = await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200, errorCorrectionLevel: 'M' }); } catch { /* fall back to manual entry */ }
      setSetup({ ...r, qr });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const verify = useMutation({
    mutationFn: () => post<{ recoveryCodes: string[] }>('/auth/mfa/enable', { code }),
    onSuccess: (r) => setCodes(r.recoveryCodes),
    onError: (e) => { toast.error(errorMessage(e)); setCode(''); },
  });
  const started = useRef(false);
  useEffect(() => { if (autoStart && !started.current) { started.current = true; start.mutate(); } }, [autoStart]); // eslint-disable-line react-hooks/exhaustive-deps
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  if (!setup) return <Button onClick={() => start.mutate()} disabled={start.isPending}><Smartphone className="size-4" />{start.isPending ? 'Preparing…' : 'Set up authenticator app'}</Button>;
  return (
    <div className="grid gap-5 md:grid-cols-[220px_minmax(0,1fr)] min-w-0">
      <div className="flex flex-col items-center gap-2">
        {setup.qr ? <img src={setup.qr} alt="QR code to add OT Security Operations to your authenticator app" className="size-[200px] rounded-lg border border-border bg-white p-1" /> : <div className="size-[200px] rounded-lg border border-dashed border-border flex items-center justify-center text-xs text-muted-foreground p-4 text-center">QR code unavailable — use manual entry</div>}
      </div>
      <div className="flex flex-col gap-3 min-w-0">
        <ol className="list-decimal pl-5 text-sm space-y-1">
          <li>Open your authenticator app (Microsoft Authenticator, Google Authenticator, 1Password, etc.).</li>
          <li>Scan the QR code, or enter the key manually (time-based, 6 digits, 30 seconds).</li>
          <li>Enter the 6-digit code it shows to confirm.</li>
        </ol>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">Manual entry key</span>
          <div className="flex items-center gap-2"><code className="rounded bg-muted px-2 py-1 text-xs tracking-wider break-all">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
            <Button variant="ghost" mode="icon" size="sm" aria-label="Copy key" onClick={() => copy(setup.secret, 'Key copied')}><ClipboardCopy className="size-4" /></Button></div>
        </div>
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) verify.mutate(); }}>
          <Label htmlFor="mfa-code">Verification code</Label>
          <InputOTP id="mfa-code" maxLength={6} value={code} onChange={(v) => setCode(v.replace(/\D/g, ''))} autoFocus>
            <InputOTPGroup>{[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}</InputOTPGroup>
          </InputOTP>
          <div><Button type="submit" disabled={code.length !== 6 || verify.isPending}>{verify.isPending ? 'Verifying…' : 'Verify & enable'}</Button></div>
        </form>
      </div>
    </div>
  );
}

export default function AccountSecurityPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user, refresh, me } = useAuth();
  const [params] = useSearchParams();
  const enrolParam = params.get('enrol') === '1';
  // Legacy deep link (?enrol=1, e.g. from the MFA-required prompt) opens the dedicated enrolment page.
  useEffect(() => { if (enrolParam) navigate('/account/security/mfa', { replace: true }); }, [enrolParam, navigate]);
  const [disableOpen, setDisableOpen] = useState(false);
  const [pw, setPw] = useState('');
  const sessions = useQuery({ queryKey: ['me', 'sessions'], queryFn: () => get<Session[]>('/auth/sessions') });
  const logins = useQuery({ queryKey: ['me', 'logins'], queryFn: () => get<Login[]>('/auth/login-history') });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/auth/sessions/${id}`), onSuccess: () => { toast.success('Session signed out'); sessions.refetch(); }, onError: (e) => toast.error(errorMessage(e)) });
  const revokeOthers = useMutation({ mutationFn: () => post('/auth/sessions/revoke-others', {}), onSuccess: () => { toast.success('All other sessions signed out'); sessions.refetch(); }, onError: (e) => toast.error(errorMessage(e)) });
  const disable = useMutation({
    mutationFn: () => post('/auth/mfa/disable', { password: pw }),
    onSuccess: () => { toast.success('Two-step verification disabled'); setDisableOpen(false); setPw(''); refresh(); qc.invalidateQueries({ queryKey: ['me'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Page title="Account Security" description="Your password, two-step verification, signed-in devices and recent sign-in activity.">
      {me?.mfaSetupRequired && <Callout tone="warn" title="Your organisation requires two-step verification">Set up an authenticator app below to continue using OT Security Operations.</Callout>}
      <div className="grid gap-5 max-w-5xl">
        <div>
          <SettingsCard id="mfa" title="Two-step verification (MFA)" icon={<ShieldCheck />} description="A time-based code from an authenticator app is required at each sign-in, in addition to your password."
            actions={user?.mfa_enabled ? <Pill tone="good">Enabled</Pill> : <Pill tone="warn">Not enabled</Pill>}>
            <div className="p-5">
              {user?.mfa_enabled ? (
                <div className="flex flex-col gap-3">
                  <p className="text-sm">Your account is protected with an authenticator app. Keep your recovery codes somewhere safe.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" asChild><Link to="/account/security/mfa"><Smartphone className="size-4" />Move to a new device</Link></Button>
                    {!disableOpen && <Button variant="ghost" className="text-danger" onClick={() => setDisableOpen(true)}><ShieldOff className="size-4" />Disable</Button>}
                  </div>
                  <p className="text-xs text-muted-foreground">Moving to a new device issues a new key and new recovery codes; the old ones stop working.</p>
                  <InlinePanel open={disableOpen} tone="danger" title="Disable two-step verification?" description="Your account will be protected by your password only. Confirm with your password."
                    onCancel={() => { setDisableOpen(false); setPw(''); }} onSubmit={() => disable.mutate()} submitLabel="Disable" busy={disable.isPending} disabled={!pw}>
                    <div className="flex flex-col gap-1.5 max-w-sm">
                      <Label htmlFor="dis-pw">Password</Label>
                      <Input id="dis-pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && pw) disable.mutate(); }} autoFocus />
                    </div>
                  </InlinePanel>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <p className="text-sm flex-1">Add an authenticator app such as Microsoft Authenticator, Google Authenticator or 1Password. It takes about a minute.</p>
                  <Button asChild className="self-start sm:self-auto"><Link to="/account/security/mfa"><Smartphone className="size-4" />Set up authenticator app</Link></Button>
                </div>
              )}
            </div>
          </SettingsCard>
        </div>

        <SettingsCard id="password" title="Password" icon={<KeyRound />} description={user?.password_changed_at ? `Last changed ${fmtRelative(user.password_changed_at)}.` : undefined}>
          <div className="p-5"><ChangePassword /></div>
        </SettingsCard>

        <SettingsCard id="sessions" title="Active sessions" icon={<Monitor />} description="Devices currently signed in to your account."
          actions={(sessions.data?.length ?? 0) > 1 && <Button size="sm" variant="outline" onClick={() => revokeOthers.mutate()} disabled={revokeOthers.isPending}><LogOut className="size-3.5" />Sign out other sessions</Button>}>
          <ul className="divide-y divide-border">
            {(sessions.data ?? []).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 sm:px-5 py-3 text-sm">
                <Monitor className="size-4 text-muted-foreground" aria-hidden />
                <span className="font-medium">{describeAgent(s.user_agent)}</span>
                {s.current && <Pill tone="brand" icon={false}>This device</Pill>}
                <span className="font-mono text-xs text-muted-foreground">{s.ip ?? '—'}</span>
                <span className="text-xs text-muted-foreground ms-auto">Signed in {fmtRelative(s.created_at)} · active {fmtRelative(s.last_seen_at)}</span>
                {!s.current && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
              </li>
            ))}
            {sessions.data && !sessions.data.length && <li className="px-5 py-4 text-sm text-muted-foreground">No active sessions.</li>}
          </ul>
        </SettingsCard>

        <SettingsCard id="history" title="Sign-in history" icon={<ShieldCheck />} description="The last 50 sign-in attempts on your account. Report anything you do not recognise via Help & Support.">
          <ul className="divide-y divide-border">
            {(logins.data ?? []).map((l, i) => {
              const [label, tone] = OUTCOMES[l.outcome] ?? [humanize(l.outcome), 'neutral' as const];
              return (
                <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
                  <Pill tone={tone}>{label}</Pill>
                  <span className="text-xs text-muted-foreground">{describeAgent(l.user_agent)} · <span className="font-mono">{l.ip ?? '—'}</span></span>
                  <span className="text-xs text-muted-foreground ms-auto" title={fmtDateTime(l.at, undefined, true)}>{fmtRelative(l.at)}</span>
                </li>
              );
            })}
            {logins.data && !logins.data.length && <li className="px-5 py-4 text-sm text-muted-foreground">No sign-in attempts recorded.</li>}
          </ul>
        </SettingsCard>
      </div>
    </Page>
  );
}
