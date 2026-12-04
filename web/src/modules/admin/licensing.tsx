import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, CalendarClock, Cpu, MapPin, ReceiptText, Users } from 'lucide-react';
import { get } from '@/lib/api';
import { fmtDate, fmtNumber, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { DemoBadge, Pill } from '@/components/app/status';
import { Card } from '@/components/ui/card';

interface Lic {
  license: { plan: string; seats: number; asset_limit: number; site_limit: number; features: string[]; starts_at: string; expires_at: string } | null;
  usage: { users: number; assets: number; sites: number; collectors: number; pending_invites: number }; daysRemaining: number | null; isDemo: boolean;
}

function Meter({ icon, label, used, limit, extra }: { icon: React.ReactNode; label: string; used: number; limit: number; extra?: string }) {
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const tone = pct >= 100 ? 'bg-danger' : pct >= 85 ? 'bg-warning' : 'bg-success';
  return (
    <Card className="p-4 flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="[&_svg]:size-3.5" aria-hidden>{icon}</span>{label}</div>
      <div className="text-xl font-semibold tabular text-mono">{fmtNumber(used)} <span className="text-sm font-normal text-muted-foreground">of {fmtNumber(limit)}</span></div>
      <div className="h-2 rounded-full bg-accent overflow-hidden" role="meter" aria-label={`${label} used`} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit}><div className={cn('h-full rounded-full', tone)} style={{ width: `${pct}%` }} /></div>
      <div className="text-xs text-muted-foreground">{pct >= 100 ? 'Limit reached' : `${fmtNumber(limit - used)} remaining`}{extra ? ` · ${extra}` : ''}</div>
    </Card>
  );
}

export default function LicensingPage() {
  const q = useQuery({ queryKey: ['admin', 'licensing'], queryFn: () => get<Lic>('/admin/licensing') });
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <Page title="Subscription & Licensing"><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></Page>;
  const { license: l, usage: u, daysRemaining: days } = q.data;
  return (
    <Page title="Subscription & Licensing" description="Your plan, entitlements and current usage. Billing is handled outside the platform; contact your account manager to change the subscription."
      meta={q.data.isDemo ? <DemoBadge label="Demonstration licence" /> : null}>
      {!l ? <Card><EmptyState icon={<ReceiptText />} title="No licence on record" description="Contact your platform operator to register the subscription." /></Card> : (
        <>
          <Card className="p-5 flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden><BadgeCheck className="size-5" /></span>
              <div><div className="text-xs text-muted-foreground">Plan</div><div className="text-lg font-semibold text-mono">{l.plan}</div></div></div>
            <div><div className="text-xs text-muted-foreground">Term</div><div className="text-sm">{fmtDate(l.starts_at)} – {fmtDate(l.expires_at)}</div></div>
            <div className="flex items-center gap-2"><CalendarClock className="size-4 text-muted-foreground" aria-hidden />
              {days !== null && <Pill tone={days < 0 ? 'bad' : days <= 30 ? 'warn' : 'good'}>{days < 0 ? `Expired ${-days} days ago` : `${days} days remaining`}</Pill>}</div>
          </Card>
          <div className="grid gap-3 md:grid-cols-3">
            <Meter icon={<Users />} label="User seats" used={u.users} limit={l.seats} extra={u.pending_invites ? `${u.pending_invites} pending invitation(s)` : undefined} />
            <Meter icon={<Cpu />} label="Managed assets" used={u.assets} limit={l.asset_limit} extra="retired assets are not counted" />
            <Meter icon={<MapPin />} label="Sites" used={u.sites} limit={l.site_limit} extra="plants and areas are not counted" />
          </div>
          <Panel title="Entitlements">
            <ul className="flex flex-wrap gap-2">{l.features.map((f) => <li key={f}><Pill tone="brand">{humanize(f)}</Pill></li>)}</ul>
            <p className="mt-3 text-xs text-muted-foreground">{u.collectors} collector(s) registered. Collectors are not limited by this plan.</p>
          </Panel>
        </>
      )}
    </Page>
  );
}
