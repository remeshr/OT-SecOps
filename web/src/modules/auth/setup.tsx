import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, ShieldCheck, UserRound } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, get, post } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Stepper, StepperIndicator, StepperItem, StepperNav, StepperSeparator, StepperTitle, StepperTrigger } from '@/components/ui/stepper';
import { TimezoneSelect } from '../admin/organisation';
import { AuthLayout, FormError } from './auth-layout';
import { PasswordFields, passwordOk } from './password-pages';

const STEPS = [{ t: 'Organisation', icon: Building2 }, { t: 'Administrator', icon: UserRound }, { t: 'Review', icon: ShieldCheck }];

/** First-time platform setup: creates the organisation and its first administrator, then hands over to guided onboarding. */
export default function SetupPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['setup-status'], queryFn: () => get<{ needsSetup: boolean }>('/setup/status'), retry: false });
  const [step, setStep] = useState(1);
  const [orgName, setOrgName] = useState('');
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const step1 = orgName.trim().length >= 2 && !!timezone;
  const step2 = adminName.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) && passwordOk(password) && password === confirm;

  const create = async () => {
    setBusy(true); setError(null);
    try {
      await post('/setup/initialize', { orgName: orgName.trim(), timezone, adminName: adminName.trim(), adminEmail: adminEmail.trim(), password });
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate('/setup/onboarding', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? (err.details?.[0]?.message ?? err.message) : 'Setup failed. Check the server logs.');
    } finally { setBusy(false); }
  };

  if (status.isLoading) return <AuthLayout title="Set up OT Security Operations"><Skeleton className="h-64 ots-skeleton" /></AuthLayout>;
  if (status.data && !status.data.needsSetup) {
    return (
      <AuthLayout title="Already set up" subtitle="This platform has an organisation and administrator." footer={<Link to="/auth/signin" className="text-primary hover:underline">Go to sign in</Link>}>
        <p className="text-sm text-muted-foreground">Additional people join by invitation from Administration › Users & Roles.</p>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Set up OT Security Operations" subtitle="Create your organisation and its first administrator. You can configure everything else afterwards."
      footer={<>Already set up? <Link to="/auth/signin" className="text-primary hover:underline">Sign in</Link></>}>
      <Stepper value={step} onValueChange={(s) => { if (s < step || (s === 2 && step1) || (s === 3 && step1 && step2)) setStep(s); }} className="mb-8">
        <StepperNav>
          {STEPS.map((s, i) => (
            <StepperItem key={s.t} step={i + 1} completed={step > i + 1}>
              <StepperTrigger className="flex flex-col items-center gap-1.5">
                <StepperIndicator>{step > i + 1 ? <Check className="size-3.5" /> : i + 1}</StepperIndicator>
                <StepperTitle className="text-xs">{s.t}</StepperTitle>
              </StepperTrigger>
              {i < STEPS.length - 1 && <StepperSeparator className="mx-2 mb-5" />}
            </StepperItem>
          ))}
        </StepperNav>
      </Stepper>
      {error && <div className="mb-4"><FormError>{error}</FormError></div>}
      {step === 1 && (
        <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); if (step1) setStep(2); }}>
          <div className="flex flex-col gap-1.5"><Label htmlFor="org">Organisation name</Label><Input id="org" value={orgName} onChange={(e) => setOrgName(e.target.value)} autoFocus maxLength={120} placeholder="e.g. Northern Water Utilities" /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="tz">Timezone</Label><TimezoneSelect id="tz" value={timezone} onChange={(v) => v && setTimezone(v)} /><p className="text-xs text-muted-foreground">Used for schedules, maintenance windows and reports. Sites can have their own timezone.</p></div>
          <Button type="submit" size="lg" disabled={!step1}>Continue</Button>
        </form>
      )}
      {step === 2 && (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (step2) setStep(3); }}>
          <div className="flex flex-col gap-1.5"><Label htmlFor="an">Your full name</Label><Input id="an" autoComplete="name" value={adminName} onChange={(e) => setAdminName(e.target.value)} autoFocus /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="ae">Work email</Label><Input id="ae" type="email" autoComplete="username" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} /></div>
          <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} />
          <div className="flex gap-2"><Button type="button" variant="outline" size="lg" onClick={() => setStep(1)}>Back</Button><Button type="submit" size="lg" className="flex-1" disabled={!step2}>Continue</Button></div>
        </form>
      )}
      {step === 3 && (
        <div className="flex flex-col gap-5">
          <dl className="grid grid-cols-[120px_1fr] gap-y-2 text-sm rounded-lg border border-border p-4">
            <dt className="text-muted-foreground">Organisation</dt><dd className="font-medium">{orgName}</dd>
            <dt className="text-muted-foreground">Timezone</dt><dd>{timezone}</dd>
            <dt className="text-muted-foreground">Administrator</dt><dd>{adminName}</dd>
            <dt className="text-muted-foreground">Email</dt><dd>{adminEmail}</dd>
          </dl>
          <p className="text-xs text-muted-foreground">You will be the Organisation Administrator. Next, a guided checklist helps you add sites, invite your team, register collectors and configure email and AI — each step can be skipped. We strongly recommend enabling two-step verification right away.</p>
          <div className="flex gap-2"><Button variant="outline" size="lg" onClick={() => setStep(2)} disabled={busy}>Back</Button><Button size="lg" className="flex-1" onClick={create} disabled={busy}>{busy ? 'Creating organisation…' : 'Create organisation'}</Button></div>
        </div>
      )}
    </AuthLayout>
  );
}
