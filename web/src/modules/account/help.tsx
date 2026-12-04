import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BookOpen, CheckCircle2, ChevronRight, CircleDashed, ClipboardCopy, LifeBuoy, Search, Send, Stethoscope } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useLive } from '@/providers/live-events';
import { Page } from '@/components/app/page';
import { Pill } from '@/components/app/status';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { SettingsCard, useCopy, useHashScroll } from '../admin/settings-kit';

const TOPICS: { q: string; a: React.ReactNode; tags: string }[] = [
  { q: 'Why does OT Security Operations never change anything on my control systems by itself?', tags: 'safety approval change',
    a: <>Discovery is passive by default. Active assessments, patch deployments, configuration restores and production-affecting response actions all require an approved request with the stages defined in Approval Workflows. The approval is bound to the exact plan — if the plan changes, it must be approved again.</> },
  { q: 'What does “Simulated” or “Demo data” mean?', tags: 'demo simulated',
    a: <>The demonstration organisation contains synthetic data. Actions there are simulated and labelled — no email is sent and no system is contacted. Live organisations only report success when the target system confirms it.</> },
  { q: 'Why can’t I see a site, module or record?', tags: 'access permissions site scope forbidden',
    a: <>Your role and site scope limit what you can see. The header site selector narrows it further. Use the support form below to request access; administrators manage it in Users & Roles.</> },
  { q: 'How do I export a list to Excel or PDF?', tags: 'export excel pdf report',
    a: <>Every list has an Export menu. Exports include all filtered records (not just the visible page), the applied filters and a summary sheet. Large exports run in the background — track them in <Link to="/jobs" className="text-primary hover:underline">Background Jobs</Link>.</> },
  { q: 'How do I set up two-step verification?', tags: 'mfa authenticator 2fa',
    a: <>Go to <Link to="/account/security/mfa" className="text-primary hover:underline">Account Security</Link>, scan the QR code with an authenticator app and store your recovery codes.</> },
  { q: 'How do saved views and shareable links work?', tags: 'views filters share url',
    a: <>Filters, sort and columns live in the page address, so you can share a link — recipients only see records they are authorised for. Save a view from the Views menu; manage them in <Link to="/saved-views" className="text-primary hover:underline">Saved Views</Link>.</> },
  { q: 'What does the AI assistant have access to?', tags: 'ai assistant claude data',
    a: <>Only records you are authorised to see, within the data categories your administrator permits. It proposes actions; it never executes changes. Proposals go through the AI-proposed action approval workflow.</> },
  { q: 'How do plant collectors connect?', tags: 'collector sensor network outbound',
    a: <>Collectors observe a SPAN/TAP copy of OT traffic and connect outbound over HTTPS to the platform. No inbound port into the plant is required. See <Link to="/integrations" className="text-primary hover:underline">OT Sensors & Collectors</Link>.</> },
];

interface Onboarding { steps: { key: string; state: string; detected: boolean }[] }
const ONBOARDING_LABEL: Record<string, [string, string]> = {
  organisation: ['Organisation details', '/admin/organisation'], sites: ['Sites & plants', '/admin/sites'], users: ['Invite your team', '/admin/users?invite=1'],
  collectors: ['Register a collector', '/integrations/collectors/register'], integrations: ['Connect an integration', '/integrations/siem'], smtp: ['Configure email', '/admin/smtp'],
  ai: ['Configure the AI assistant', '/admin/ai'], assets: ['Import assets', '/assets/discovery?import=1'],
};

function Diagnostics() {
  const { status } = useLive();
  const copy = useCopy();
  const d = useQuery({ queryKey: ['platform', 'diagnostics'], queryFn: () => get<Record<string, any>>('/platform/diagnostics') });
  const info = useMemo(() => ({
    'Product version': d.data?.version ?? '—', 'Organisation ID': d.data?.orgId ?? '—', Organisation: d.data?.orgName ?? '—', Role: d.data?.role ?? '—',
    'Demonstration organisation': d.data ? (d.data.isDemo ? 'Yes' : 'No') : '—', 'Live connection': status === 'live' ? 'Connected' : status === 'connecting' ? 'Connecting' : 'Disconnected',
    'Server time': d.data?.serverTime ? fmtDateTime(d.data.serverTime, undefined, true) : '—', 'Browser time': fmtDateTime(new Date(), undefined, true),
    Browser: navigator.userAgent, 'Screen': `${window.screen.width}×${window.screen.height} @${window.devicePixelRatio}x`, Language: navigator.language,
  }), [d.data, status]);
  const text = Object.entries(info).map(([k, v]) => `${k}: ${v}`).join('\n');
  return (
    <SettingsCard id="diagnostics" title="Diagnostic information" icon={<Stethoscope />} description="Share this with support. It contains no passwords, keys or record data."
      actions={<Button size="sm" variant="outline" onClick={() => copy(text, 'Diagnostic information copied')}><ClipboardCopy className="size-3.5" />Copy</Button>}>
      <dl className="grid gap-x-6 gap-y-2 p-5 sm:grid-cols-2 text-sm">
        {Object.entries(info).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-words">{k === 'Live connection' ? <Pill tone={status === 'live' ? 'good' : status === 'connecting' ? 'info' : 'bad'}>{v}</Pill> : v}</dd></div>)}
      </dl>
    </SettingsCard>
  );
}

function SupportForm({ diagnostics }: { diagnostics: () => Record<string, string> }) {
  const { pathname } = useLocation();
  const [category, setCategory] = useState('question');
  const [urgency, setUrgency] = useState('normal');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [include, setInclude] = useState(true);
  const [sent, setSent] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: () => post<{ message: string }>('/help/support', { category, urgency, subject, message, page: pathname, diagnostics: include ? diagnostics() : undefined }),
    onSuccess: (r) => { setSent(r.message); setSubject(''); setMessage(''); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <SettingsCard id="support" title="Contact your administrators" icon={<LifeBuoy />} description="Requests go to your organisation’s administrators as a notification and are recorded in the audit log.">
      {sent ? (
        <div className="p-5 flex flex-col gap-3" role="status"><div className="flex items-center gap-2 text-success"><CheckCircle2 className="size-5" aria-hidden /><span className="font-medium">Request sent</span></div><p className="text-sm text-muted-foreground">{sent}</p><Button variant="outline" className="self-start" onClick={() => setSent(null)}>Send another</Button></div>
      ) : (
        <form className="p-5 grid gap-4" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5"><Label htmlFor="s-cat">Category</Label>
              <Select value={category} onValueChange={setCategory}><SelectTrigger id="s-cat"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="access">Access request</SelectItem><SelectItem value="bug">Something is not working</SelectItem><SelectItem value="data">Data looks wrong</SelectItem><SelectItem value="integration">Integration or collector</SelectItem><SelectItem value="question">Question</SelectItem><SelectItem value="other">Other</SelectItem></SelectContent></Select></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="s-urg">Urgency</Label>
              <Select value={urgency} onValueChange={setUrgency}><SelectTrigger id="s-urg"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="low">Low</SelectItem><SelectItem value="normal">Normal</SelectItem><SelectItem value="high">High — blocking my work</SelectItem></SelectContent></Select></div>
          </div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="s-subj">Subject</Label><Input id="s-subj" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="s-msg">Details</Label><Textarea id="s-msg" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={5000} placeholder="What were you trying to do, what happened, and which record or page was involved?" /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} className="size-4 accent-[var(--primary)]" />Include diagnostic information</label>
          <p className="text-xs text-warning">For an active OT security incident, follow your incident response plan and phone your escalation contact — do not rely on this form.</p>
          <div><Button type="submit" disabled={subject.trim().length < 4 || message.trim().length < 10 || send.isPending}><Send className="size-4" />{send.isPending ? 'Sending…' : 'Send request'}</Button></div>
        </form>
      )}
    </SettingsCard>
  );
}

export default function HelpPage() {
  const { can, org } = useAuth();
  const { status } = useLive();
  const [q, setQ] = useState('');
  useHashScroll(true);
  const onboarding = useQuery({ queryKey: ['admin', 'onboarding'], queryFn: () => get<Onboarding>('/admin/onboarding'), enabled: can('admin:read') });
  const diag = useQuery({ queryKey: ['platform', 'diagnostics'], queryFn: () => get<Record<string, any>>('/platform/diagnostics') });
  const topics = TOPICS.filter((t) => !q || `${t.q} ${t.tags}`.toLowerCase().includes(q.toLowerCase()));
  const diagnostics = () => ({ version: String(diag.data?.version ?? ''), orgId: String(diag.data?.orgId ?? ''), live: status, browser: navigator.userAgent.slice(0, 300), time: new Date().toISOString() });
  return (
    <Page title="Help & Support" description={`Answers to common questions, your setup checklist and a direct line to the administrators of ${org?.name ?? 'your organisation'}.`}
      meta={diag.data ? <Pill tone="neutral" icon={false}>Version {diag.data.version}</Pill> : null}>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5 min-w-0">
          <SettingsCard title="Help topics" icon={<BookOpen />}>
            <div className="p-5 flex flex-col gap-3">
              <div className="relative"><Search className="absolute start-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" aria-hidden /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search help…" className="ps-9" aria-label="Search help topics" /></div>
              {topics.length ? (
                <Accordion type="single" collapsible className="w-full">
                  {topics.map((t) => <AccordionItem key={t.q} value={t.q}><AccordionTrigger className="text-sm text-left">{t.q}</AccordionTrigger><AccordionContent className="text-sm text-muted-foreground">{t.a}</AccordionContent></AccordionItem>)}
                </Accordion>
              ) : <p className="text-sm text-muted-foreground">No topics match. Ask your administrators below.</p>}
            </div>
          </SettingsCard>
          <SupportForm diagnostics={diagnostics} />
        </div>
        <aside className="flex flex-col gap-5">
          {can('admin:read') && onboarding.data && (
            <Card className="p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between"><h2 className="text-sm font-semibold text-mono">Setup checklist</h2><Link to="/setup/onboarding" className="text-xs text-primary hover:underline">Open</Link></div>
              <ul className="flex flex-col gap-1.5">
                {onboarding.data.steps.map((s) => {
                  const done = s.state === 'done' || s.detected;
                  const [label, href] = ONBOARDING_LABEL[s.key] ?? [s.key, '/admin'];
                  return (
                    <li key={s.key}><Link to={href} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent">
                      {done ? <CheckCircle2 className="size-4 text-success" aria-label="Done" /> : <CircleDashed className="size-4 text-muted-foreground" aria-label={s.state === 'skipped' ? 'Skipped' : 'To do'} />}
                      <span className={done ? 'text-muted-foreground' : ''}>{label}</span>{s.state === 'skipped' && !done && <span className="text-xs text-muted-foreground">skipped</span>}
                      <ChevronRight className="size-3.5 ms-auto text-muted-foreground" aria-hidden /></Link></li>
                  );
                })}
              </ul>
            </Card>
          )}
          <Diagnostics />
        </aside>
      </div>
    </Page>
  );
}
