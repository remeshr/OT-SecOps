import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, ChevronRight, Compass, Search, Sparkles } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate, fmtNumber, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ErrorState } from '@/components/app/states';
import { DemoBadge, Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { ADMIN_GROUPS, searchSettings, type AdminArea } from './catalog';

interface Overview {
  counts: Record<string, number>;
  auth: { mfaRequired: boolean; localAuth: boolean; ssoEnabled: boolean; sessionHours: number };
  smtp: { enabled: boolean; host: string | null; passwordSet: boolean };
  ai: { enabled: boolean; model: string; keyConfigured: boolean; lastTest: { ok: boolean; at: string } | null };
  retention: { legalHold: boolean };
  onboarding: { dismissed: boolean; completedAt: string | null };
  license: { plan: string; seats: number; expires_at: string } | null;
  updated: Record<string, { at: string; by: string | null }>;
  isDemo: boolean;
}

/** One-line live status per area (real values from /admin/overview). */
function areaStatus(key: string, o?: Overview): { text: string; tone?: 'good' | 'warn' | 'bad' | 'neutral' } | null {
  if (!o) return null;
  const c = o.counts;
  switch (key) {
    case 'users': return { text: `${fmtNumber(c.users_active)} active · ${fmtNumber(c.invitations_pending)} invited${c.reviews_due ? ` · ${c.reviews_due} reviews due` : ''}`, tone: c.reviews_due ? 'warn' : 'good' };
    case 'auth': return { text: `${o.auth.mfaRequired ? 'MFA required' : 'MFA optional'} · ${fmtNumber(c.users_mfa)}/${fmtNumber(c.users_active)} enrolled`, tone: o.auth.mfaRequired ? 'good' : 'warn' };
    case 'sites': return { text: `${fmtNumber(c.sites)} sites · ${fmtNumber(c.plants)} plants`, tone: c.sites ? 'good' : 'warn' };
    case 'smtp': return o.smtp.enabled && o.smtp.host ? { text: `${o.smtp.host}${c.email_failed_7d ? ` · ${c.email_failed_7d} failed (7d)` : ''}`, tone: c.email_failed_7d ? 'warn' : 'good' } : { text: 'Not configured — emails are not sent', tone: 'warn' };
    case 'ai': return !o.ai.enabled ? { text: 'Assistant disabled', tone: 'neutral' } : o.ai.keyConfigured ? { text: `${o.ai.model}${o.ai.lastTest ? ` · last test ${o.ai.lastTest.ok ? 'passed' : 'failed'}` : ' · not tested'}`, tone: o.ai.lastTest?.ok ? 'good' : 'warn' } : { text: 'No API key configured', tone: 'warn' };
    case 'api-keys': return { text: `${fmtNumber(c.api_keys_active)} active${c.api_keys_expiring ? ` · ${c.api_keys_expiring} expiring soon` : ''}`, tone: c.api_keys_expiring ? 'warn' : 'neutral' };
    case 'retention': return o.retention.legalHold ? { text: 'Legal hold active — deletion suspended', tone: 'warn' } : { text: 'Retention job runs daily', tone: 'good' };
    case 'audit-logs': return { text: `${fmtNumber(c.audit_24h)} events (24h)${c.denied_7d ? ` · ${c.denied_7d} denied (7d)` : ''}`, tone: c.denied_7d ? 'warn' : 'neutral' };
    case 'health': return { text: `${c.jobs_failed_7d ? `${c.jobs_failed_7d} failed jobs (7d)` : 'No failed jobs (7d)'} · ${c.collectors_attention ? `${c.collectors_attention} collectors need attention` : `${c.collectors_online} collectors online`}`, tone: c.jobs_failed_7d || c.collectors_attention || c.integrations_failing ? 'warn' : 'good' };
    case 'collector-client': return { text: `Windows installer · ${fmtNumber(c.collectors_online)} collectors online${c.collectors_attention ? ` · ${c.collectors_attention} need attention` : ''}`, tone: c.collectors_attention ? 'warn' : 'neutral' };
    case 'licensing': return o.license ? { text: `${o.license.plan} · ${fmtNumber(c.users_active)}/${o.license.seats} seats · expires ${fmtDate(o.license.expires_at)}`, tone: 'neutral' } : { text: 'No licence on record', tone: 'warn' };
    default: {
      const u = o.updated[key === 'branding' ? 'report_branding' : key === 'custom-fields' ? 'custom_fields' : key === 'workflows' ? 'approval_workflows' : key];
      return u ? { text: `Updated ${fmtRelative(u.at)}${u.by ? ` by ${u.by}` : ''}`, tone: 'neutral' } : { text: 'Using recommended defaults', tone: 'neutral' };
    }
  }
}

function AreaCard({ area, o, index }: { area: AdminArea; o?: Overview; index: number }) {
  const s = areaStatus(area.key, o);
  return (
    <Link to={area.path} className="group ots-reveal flex h-full flex-col gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring" style={{ '--i': index } as React.CSSProperties}>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden><area.icon className="size-4.5" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 font-medium text-mono text-sm">{area.title}<ChevronRight className="size-3.5 opacity-0 -translate-x-1 transition-all group-hover:opacity-60 group-hover:translate-x-0" aria-hidden /></div>
          <p className="text-xs text-muted-foreground mt-0.5">{area.description}</p>
        </div>
      </div>
      {s && (
        <div className="mt-auto flex items-center gap-1.5 text-xs">
          <span aria-hidden className={cn('size-1.5 rounded-full', s.tone === 'good' ? 'bg-success' : s.tone === 'warn' ? 'bg-warning' : s.tone === 'bad' ? 'bg-danger' : 'bg-neutral')} />
          <span className="text-muted-foreground truncate">{s.text}</span>
        </div>
      )}
    </Link>
  );
}

function attentionItems(o?: Overview) {
  if (!o) return [];
  const c = o.counts;
  const items: { text: string; href: string; tone: 'warn' | 'bad' }[] = [];
  if (!o.auth.mfaRequired) items.push({ text: 'Multi-factor authentication is optional for this organisation.', href: '/admin/auth#auth-mfa', tone: 'warn' });
  if (c.users_locked) items.push({ text: `${c.users_locked} account${c.users_locked === 1 ? ' is' : 's are'} locked after failed sign-ins.`, href: '/admin/users', tone: 'bad' });
  if (c.reviews_due) items.push({ text: `${c.reviews_due} members have not had an access review in 90 days.`, href: '/admin/users?tab=review', tone: 'warn' });
  if (!(o.smtp.enabled && o.smtp.host)) items.push({ text: 'SMTP is not configured: invitations, resets and alerts are not emailed.', href: '/admin/smtp', tone: 'warn' });
  if (o.ai.enabled && !o.ai.keyConfigured) items.push({ text: 'The AI assistant is enabled but no API key is configured.', href: '/admin/ai#ai-key', tone: 'warn' });
  if (c.integrations_failing) items.push({ text: `${c.integrations_failing} integration${c.integrations_failing === 1 ? ' is' : 's are'} failing.`, href: '/admin/health', tone: 'bad' });
  if (c.collectors_attention) items.push({ text: `${c.collectors_attention} collector${c.collectors_attention === 1 ? ' is' : 's are'} offline or degraded.`, href: '/integrations', tone: 'bad' });
  if (c.api_keys_expiring) items.push({ text: `${c.api_keys_expiring} API key${c.api_keys_expiring === 1 ? ' expires' : 's expire'} within 30 days.`, href: '/admin/api-keys', tone: 'warn' });
  if (o.license) {
    const days = Math.ceil((new Date(o.license.expires_at).getTime() - Date.now()) / 86_400_000);
    if (days <= 60) items.push({ text: `The subscription expires in ${days} days.`, href: '/admin/licensing', tone: days <= 14 ? 'bad' : 'warn' });
  }
  return items;
}

export default function AdminOverviewPage() {
  const { can, org } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const ov = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => get<Overview>('/admin/overview') });
  const hits = useMemo(() => searchSettings(q), [q]);
  const groups = ADMIN_GROUPS.map((g) => ({ ...g, areas: g.areas.filter((a) => !a.perm || can(a.perm)) }));
  const attention = attentionItems(ov.data);

  useEffect(() => {
    const t = setTimeout(() => { const p = new URLSearchParams(params); if (q) p.set('q', q); else p.delete('q'); setParams(p, { replace: true }); }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') { e.preventDefault(); inputRef.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setActive(0), [q]);
  const hrefFor = (h: (typeof hits)[number]) => `${h.area.path}${h.setting?.anchor ? `#${h.setting.anchor}` : ''}`;

  return (
    <Page title="Administration" description={`Organisation, security and platform settings for ${org?.name ?? 'your organisation'}. Changes are validated on the server and recorded in the audit log.`}
      meta={ov.data?.isDemo ? <DemoBadge label="Demonstration organisation" /> : null}>
      <div className="relative">
        <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" aria-hidden />
        <Input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search settings — e.g. MFA, SMTP, collector…" aria-label="Search settings"
          className="h-11 ps-10 pe-16 text-sm" role="combobox" aria-expanded={!!q} aria-controls="settings-results" aria-activedescendant={hits[active] ? `hit-${active}` : undefined}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(hits.length - 1, i + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            if (e.key === 'Enter' && hits[active]) navigate(hrefFor(hits[active]));
            if (e.key === 'Escape') setQ('');
          }} />
        <Kbd className="absolute end-3 top-1/2 -translate-y-1/2 hidden sm:inline-flex">/</Kbd>
      </div>

      {q ? (
        <Card className="overflow-hidden">
          {hits.length ? (
            <ul id="settings-results" role="listbox" aria-label="Matching settings" className="divide-y divide-border">
              {hits.map((h, i) => (
                <li key={`${h.area.key}-${h.setting?.title ?? ''}`} id={`hit-${i}`} role="option" aria-selected={i === active}>
                  <Link to={hrefFor(h)} className={cn('flex items-center gap-3 px-3 sm:px-4 py-3 hover:bg-accent', i === active && 'bg-accent')} onMouseEnter={() => setActive(i)}>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden><h.area.icon className="size-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-mono truncate">{h.setting?.title ?? h.area.title}</span>
                      <span className="block text-xs text-muted-foreground truncate">{h.area.group} › {h.area.title}{!h.setting ? ` — ${h.area.description}` : ''}</span>
                    </span>
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-2 py-12 text-center" role="status">
              <Compass className="size-6 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">No settings match “{q}”</p>
              <p className="text-xs text-muted-foreground">Try a broader word such as “email”, “password” or “approval”.</p>
            </div>
          )}
        </Card>
      ) : (
        <>
          {ov.isError && <Card><ErrorState error={ov.error} onRetry={() => ov.refetch()} /></Card>}
          {ov.data && !ov.data.isDemo && !ov.data.onboarding.completedAt && !ov.data.onboarding.dismissed && can('admin:admin') && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
              <Sparkles className="size-4 text-primary" aria-hidden />
              <div className="flex-1 min-w-52">
                <div className="text-sm font-medium">Finish setting up {org?.name}</div>
                <div className="text-xs text-muted-foreground">The guided checklist covers sites, users, collectors, integrations, email and AI. Every step can be skipped.</div>
              </div>
              <Button size="sm" asChild><Link to="/setup/onboarding">Open setup checklist</Link></Button>
            </div>
          )}
          {attention.length > 0 && (
            <Card className="p-0">
              <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
                <AlertTriangle className="size-4 text-warning" aria-hidden />
                <h2 className="text-sm font-semibold text-mono">Needs attention</h2>
                <Pill tone="warn" icon={false}>{attention.length}</Pill>
              </div>
              <ul className="divide-y divide-border">
                {attention.map((a) => (
                  <li key={a.text}>
                    <Link to={a.href} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-accent">
                      <span aria-hidden className={cn('size-1.5 rounded-full', a.tone === 'bad' ? 'bg-danger' : 'bg-warning')} />
                      <span className="flex-1">{a.text}</span>
                      <span className="text-xs text-primary">Review</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {groups.filter((g) => g.areas.length).map((g, gi) => (
            <section key={g.title} aria-labelledby={`grp-${gi}`} className="flex flex-col gap-3">
              <div>
                <h2 id={`grp-${gi}`} className="text-sm font-semibold text-mono">{g.title}</h2>
                <p className="text-xs text-muted-foreground">{g.description}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {g.areas.map((a, i) => <AreaCard key={a.key} area={a} o={ov.data} index={gi * 3 + i} />)}
              </div>
            </section>
          ))}
        </>
      )}
    </Page>
  );
}
