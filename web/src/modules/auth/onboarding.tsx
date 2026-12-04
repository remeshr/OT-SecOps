import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Building2, CheckCircle2, Circle, CircleDashed, Cpu, Mail, MapPin, Plug, Radio, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, put } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';

interface Onboarding { steps: { key: string; state: 'pending' | 'done' | 'skipped'; detected: boolean }[]; counts: Record<string, number>; dismissed: boolean; completedAt: string | null; setupCompleted: boolean }

const STEP_INFO: Record<string, { title: string; icon: React.ReactNode; body: string; action: string; href?: string; detectedText: (c: Record<string, number>) => string }> = {
  organisation: { title: 'Confirm organisation details', icon: <Building2 />, body: 'Logo, product name, colours, locale and escalation contacts.', action: 'Open organisation settings', href: '/admin/organisation', detectedText: () => 'Name and timezone set' },
  sites: { title: 'Add sites and plants', icon: <MapPin />, body: 'Build the site → plant → production-area hierarchy used for scoping access, assets and reports.', action: 'Add a site', href: '/admin/sites?create=1', detectedText: (c) => `${fmtNumber(c.sites)} location(s)` },
  users: { title: 'Invite your team', icon: <Users />, body: 'Invite analysts, plant engineers and approvers with least-privilege roles and site scope.', action: 'Invite a user', href: '/admin/users/invite?return=/setup/onboarding', detectedText: (c) => `${fmtNumber(c.users)} member(s), ${fmtNumber(c.invites)} invited` },
  collectors: { title: 'Register a plant collector', icon: <Radio />, body: 'Passive sensors connect outbound over TLS — no inbound exposure of OT networks.', action: 'Register collector', href: '/integrations/collectors/register', detectedText: (c) => `${fmtNumber(c.collectors)} collector(s)` },
  integrations: { title: 'Connect integrations', icon: <Plug />, body: 'Forward alerts to your SIEM, import vendor advisories and backup results, or sync tickets.', action: 'Browse integrations', href: '/integrations/siem', detectedText: (c) => `${fmtNumber(c.integrations)} connected` },
  smtp: { title: 'Configure email', icon: <Mail />, body: 'Needed for invitations, password resets, approvals and alerts. Until then emails are only simulated.', action: 'Configure SMTP', href: '/admin/smtp', detectedText: () => 'SMTP enabled' },
  ai: { title: 'Configure the AI assistant', icon: <Bot />, body: 'Add the provider API key, choose the model and decide which data the assistant may use.', action: 'Configure AI', href: '/admin/ai', detectedText: () => 'API key configured' },
  assets: { title: 'Import your asset inventory', icon: <Cpu />, body: 'Upload an existing asset register (Excel/CSV) with a validation preview before anything is saved.', action: 'Import assets', href: '/assets/discovery?import=1', detectedText: (c) => `${fmtNumber(c.assets)} asset(s)` },
};

export default function OnboardingPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can, org, user } = useAuth();
  const q = useQuery({ queryKey: ['admin', 'onboarding'], queryFn: () => get<Onboarding>('/admin/onboarding'), enabled: can('admin:read') });
  const save = useMutation({
    mutationFn: (value: Record<string, unknown>) => put('/admin/settings/onboarding', value),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['admin'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!can('admin:read')) return <Page title="Getting started"><Card className="p-6 text-sm text-muted-foreground">Your administrator is completing the organisation setup. <Link to="/" className="text-primary hover:underline">Go to the dashboard</Link>.</Card></Page>;
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <Page title="Getting started"><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></Page>;
  const steps = q.data.steps;
  const stepMap = Object.fromEntries(steps.map((s) => [s.key, s.state]));
  const isDone = (s: Onboarding['steps'][number]) => s.state === 'done' || s.detected;
  const doneCount = steps.filter(isDone).length;
  const handled = steps.filter((s) => isDone(s) || s.state === 'skipped').length;
  const setStep = (key: string, state: 'done' | 'skipped' | 'pending') => save.mutate({ steps: { ...stepMap, [key]: state } });
  const admin = can('admin:admin');
  const finish = () => save.mutate({ steps: stepMap, completedAt: new Date().toISOString(), dismissed: true }, { onSuccess: () => { toast.success('Setup complete'); navigate('/'); } });

  return (
    <Page title={`Welcome, ${user?.name?.split(' ')[0] ?? ''}`.trim()} description={`Let’s get ${org?.name ?? 'your organisation'} ready. Each step opens the relevant settings; skip anything you want to do later — progress is saved.`}
      actions={admin && <>
        {!q.data.completedAt && <Button variant="ghost" onClick={() => save.mutate({ steps: stepMap, dismissed: true }, { onSuccess: () => navigate('/') })}>Remind me later</Button>}
        <Button onClick={finish} disabled={save.isPending}>{q.data.completedAt ? 'Back to dashboard' : 'Finish setup'}</Button>
      </>}>
      <Card className="p-5 flex flex-wrap items-center gap-5">
        <Sparkles className="size-6 text-primary" aria-hidden />
        <div className="flex-1 min-w-60">
          <div className="flex justify-between text-sm mb-2"><span className="font-medium">{doneCount} of {steps.length} steps complete</span><span className="text-muted-foreground">{handled - doneCount} skipped</span></div>
          <Progress value={(doneCount / steps.length) * 100} className="h-2" aria-label="Setup progress" />
        </div>
        {!user?.mfa_enabled && <Button variant="outline" asChild><Link to="/account/security/mfa"><ShieldCheck className="size-4" />Secure your account with MFA</Link></Button>}
      </Card>
      <ol className="grid gap-3 lg:grid-cols-2">
        {steps.map((s, i) => {
          const info = STEP_INFO[s.key];
          if (!info) return null;
          const done = isDone(s);
          return (
            <li key={s.key} className={cn('ots-reveal rounded-xl border bg-card p-4 flex flex-col gap-3', done ? 'border-success/30' : 'border-border')} style={{ '--i': i } as React.CSSProperties}>
              <div className="flex items-start gap-3">
                <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4', done ? 'bg-success-soft text-success' : 'bg-primary/10 text-primary')} aria-hidden>{info.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground tabular">Step {i + 1}</span>
                    <h2 className="font-medium text-sm text-mono">{info.title}</h2>
                    {done ? <Pill tone="good" icon={<CheckCircle2 aria-hidden />}>{s.detected ? 'Detected' : 'Done'}</Pill> : s.state === 'skipped' ? <Pill tone="neutral" icon={<CircleDashed aria-hidden />}>Skipped</Pill> : <Pill tone="neutral" icon={<Circle aria-hidden />}>To do</Pill>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{info.body}</p>
                  {s.detected && <p className="text-xs text-success mt-1">{info.detectedText(q.data!.counts)}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 mt-auto">
                {s.key === 'users' && !admin ? <Button size="sm" variant={done ? 'outline' : 'primary'} disabled>{info.action}</Button>
                  : <Button size="sm" variant={done ? 'outline' : 'primary'} asChild><Link to={info.href!}>{info.action}</Link></Button>}
                {admin && !done && s.state !== 'skipped' && <Button size="sm" variant="ghost" onClick={() => setStep(s.key, 'skipped')}>Skip for now</Button>}
                {admin && !s.detected && s.state !== 'done' && <Button size="sm" variant="ghost" onClick={() => setStep(s.key, 'done')}>Mark done</Button>}
                {admin && (s.state === 'skipped' || (s.state === 'done' && !s.detected)) && <Button size="sm" variant="ghost" onClick={() => setStep(s.key, 'pending')}>Undo</Button>}
              </div>
            </li>
          );
        })}
      </ol>
    </Page>
  );
}
