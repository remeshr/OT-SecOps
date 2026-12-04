import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, FlaskConical } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, post } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthLayout, FormError } from './auth-layout';

export default function SignInPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rawNext = params.get('next') ?? '/';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ mfaRequired: boolean; mfaSetupRequired: boolean }>('/auth/login', { email, password });
      await qc.invalidateQueries({ queryKey: ['me'] });
      if (res.mfaRequired) navigate(`/auth/mfa?next=${encodeURIComponent(next)}`);
      else navigate(res.mfaSetupRequired ? '/account/security/mfa' : next, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Sign in" subtitle="Use your organisation account to access OT Security Operations."
      footer={<>First deployment? <Link to="/setup" className="text-primary hover:underline">Set up your organisation</Link>. Otherwise ask your administrator for an invitation.</>}>
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        {error && <FormError>{error}</FormError>}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Work email</Label>
          <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/auth/forgot-password" className="text-xs text-primary hover:underline">Forgot password?</Link>
          </div>
          <div className="relative">
            <Input id="password" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="pe-10" />
            <button type="button" onClick={() => setShow(!show)} className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label={show ? 'Hide password' : 'Show password'}>
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>
        <Button type="submit" size="lg" disabled={busy || !email || !password}>{busy ? 'Signing in…' : 'Sign in'}</Button>
        <Button type="button" variant="outline" size="lg"
          onClick={() => setError('Single sign-on is not configured for this organisation. An administrator can enable it in Administration › Authentication & SSO.')}>
          Sign in with SSO
        </Button>
      </form>
      {import.meta.env.DEV && (
        <div className="mt-8 rounded-lg border border-warning/25 bg-warning-soft p-3 text-xs text-warning">
          <div className="flex items-center gap-1.5 font-semibold"><FlaskConical className="size-3.5" />Development demo accounts</div>
          <p className="mt-1">Demo users are listed in docs/DEMO.md. They exist only in the clearly labelled demonstration organisation.</p>
        </div>
      )}
    </AuthLayout>
  );
}
