import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Eye, EyeOff, MailCheck } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, get, post } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { AuthLayout, FormError } from './auth-layout';

export const passwordOk = (p: string) => p.length >= 12 && /[A-Za-z]/.test(p) && /\d/.test(p);

export function PasswordFields({ password, setPassword, confirm, setConfirm, autoFocus }: { password: string; setPassword: (v: string) => void; confirm: string; setConfirm: (v: string) => void; autoFocus?: boolean }) {
  const [show, setShow] = useState(false);
  const checks: [boolean, string][] = [[password.length >= 12, '12+ characters'], [/[A-Za-z]/.test(password) && /\d/.test(password), 'letters and numbers'], [!!confirm && confirm === password, 'passwords match']];
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pw">New password</Label>
        <div className="relative">
          <Input id="pw" type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="pe-10" autoFocus={autoFocus} />
          <button type="button" onClick={() => setShow(!show)} className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>
        </div>
      </div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="pw2">Confirm password</Label><Input id="pw2" type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-live="polite">{checks.map(([ok, l]) => <li key={l} className={ok ? 'text-success' : 'text-muted-foreground'}>{ok ? '✓' : '○'} {l}</li>)}</ul>
    </>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await post('/auth/forgot', { email }); setSent(true); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'Unable to send the reset link'); }
    finally { setBusy(false); }
  };
  return (
    <AuthLayout title={sent ? 'Check your email' : 'Reset your password'} subtitle={sent ? undefined : 'Enter your work email and we will send a single-use reset link.'}
      footer={<Link to="/auth/signin" className="text-primary hover:underline">Back to sign in</Link>}>
      {sent ? (
        <div className="flex flex-col gap-4" role="status">
          <MailCheck className="size-8 text-primary" aria-hidden />
          <p className="text-sm">If <strong>{email}</strong> belongs to an active account and self-service reset is enabled for your organisation, a link is on its way. It expires shortly and works once.</p>
          <p className="text-xs text-muted-foreground">No email? Check spam, or ask your administrator — they can unlock your account or help you recover access.</p>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          {error && <FormError>{error}</FormError>}
          <div className="flex flex-col gap-1.5"><Label htmlFor="email">Work email</Label><Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></div>
          <Button type="submit" size="lg" disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)}>{busy ? 'Sending…' : 'Send reset link'}</Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const valid = useQuery({ queryKey: ['reset-validate', token], queryFn: () => get<{ valid: boolean; expiresAt: string | null }>('/auth/reset/validate', { token }), enabled: token.length >= 10, retry: false });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await post('/auth/reset', { token, password }); setDone(true); }
    catch (err) { setError(err instanceof ApiError ? (err.details?.[0]?.message ?? err.message) : 'Unable to reset the password'); }
    finally { setBusy(false); }
  };
  const invalid = token.length < 10 || (valid.data && !valid.data.valid) || valid.isError;
  return (
    <AuthLayout title={done ? 'Password updated' : 'Choose a new password'} footer={<Link to="/auth/signin" className="text-primary hover:underline">Back to sign in</Link>}>
      {done ? (
        <div className="flex flex-col gap-4" role="status"><CheckCircle2 className="size-8 text-success" aria-hidden /><p className="text-sm">Your password has been changed and all existing sessions were signed out.</p><Button asChild size="lg"><Link to="/auth/signin">Sign in</Link></Button></div>
      ) : invalid ? (
        <div className="flex flex-col gap-4"><FormError>This reset link is invalid, has already been used or has expired.</FormError><Button asChild variant="outline"><Link to="/auth/forgot-password">Request a new link</Link></Button></div>
      ) : valid.isLoading ? <Skeleton className="h-40 ots-skeleton" /> : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {error && <FormError>{error}</FormError>}
          {valid.data?.expiresAt && <p className="text-xs text-muted-foreground">This link expires {fmtRelative(valid.data.expiresAt)}.</p>}
          <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} autoFocus />
          <Button type="submit" size="lg" disabled={busy || !passwordOk(password) || password !== confirm}>{busy ? 'Saving…' : 'Set new password'}</Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const token = params.get('token') ?? '';
  const inv = useQuery({ queryKey: ['invitation', token], queryFn: () => get<{ email: string; orgName: string; roleName: string; existingAccount: boolean }>(`/auth/invitation/${encodeURIComponent(token)}`), enabled: !!token, retry: false });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const r = await post<{ mfaRequired?: boolean }>('/auth/invitation/accept', inv.data?.existingAccount ? { token, currentPassword } : { token, name, password });
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate(r.mfaRequired ? '/auth/mfa?next=%2F' : inv.data?.existingAccount ? '/' : '/account/security/mfa', { replace: true });
    } catch (err) { setError(err instanceof ApiError ? (err.details?.[0]?.message ?? err.message) : 'Unable to accept the invitation'); }
    finally { setBusy(false); }
  };
  if (!token || inv.isError) {
    return (
      <AuthLayout title="Invitation unavailable" footer={<Link to="/auth/signin" className="text-primary hover:underline">Go to sign in</Link>}>
        <FormError>This invitation link is invalid, was already used or has expired. Ask your administrator to send a new one.</FormError>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Join your organisation" subtitle={inv.data ? <>You have been invited to <strong>{inv.data.orgName}</strong> as <strong>{inv.data.roleName}</strong>.</> : 'Checking your invitation…'}
      footer={<>Already have an account? <Link to="/auth/signin" className="text-primary hover:underline">Sign in</Link></>}>
      {!inv.data ? <Skeleton className="h-48 ots-skeleton" /> : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {error && <FormError>{error}</FormError>}
          <div className="flex flex-col gap-1.5"><Label htmlFor="inv-email">Email</Label><Input id="inv-email" value={inv.data.email} readOnly disabled /></div>
          {inv.data.existingAccount ? (
            <>
              <p className="text-sm text-muted-foreground">You already have an account with this email. Confirm your current password to add this organisation to it.</p>
              <div className="flex flex-col gap-1.5"><Label htmlFor="inv-cur">Current password</Label><Input id="inv-cur" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoFocus /></div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1.5"><Label htmlFor="inv-name">Full name</Label><Input id="inv-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
              <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} />
            </>
          )}
          <Button type="submit" size="lg" disabled={busy || (inv.data.existingAccount ? !currentPassword : (name.trim().length < 2 || !passwordOk(password) || password !== confirm))}>{busy ? 'Joining…' : 'Accept invitation'}</Button>
          {!inv.data.existingAccount && <p className="text-xs text-muted-foreground">Next you will be asked to set up two-step verification.</p>}
        </form>
      )}
    </AuthLayout>
  );
}
