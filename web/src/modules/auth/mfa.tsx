import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, post } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthLayout, FormError } from './auth-layout';

export default function MfaPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rawNext = params.get('next') ?? '/';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/auth/mfa/verify', { code });
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Two-step verification" subtitle={recovery ? 'Enter one of your single-use recovery codes.' : 'Enter the 6-digit code from your authenticator app.'}
      footer={<Link to="/auth/signin" className="text-primary hover:underline">Back to sign in</Link>}>
      <form onSubmit={submit} className="flex flex-col gap-5">
        {error && <FormError>{error}</FormError>}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="code">{recovery ? 'Recovery code' : 'Verification code'}</Label>
          <Input id="code" inputMode={recovery ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={recovery ? 20 : 6} value={code}
            onChange={(e) => setCode(recovery ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, ''))} autoFocus
            className="text-center text-lg tracking-[0.4em] font-mono h-12" />
        </div>
        <Button type="submit" size="lg" disabled={busy || code.length < 6}>{busy ? 'Verifying…' : 'Verify'}</Button>
        <Button type="button" variant="ghost" onClick={() => { setRecovery(!recovery); setCode(''); setError(null); }}>
          <KeyRound className="size-4" />{recovery ? 'Use authenticator code' : 'Use a recovery code'}
        </Button>
      </form>
    </AuthLayout>
  );
}
