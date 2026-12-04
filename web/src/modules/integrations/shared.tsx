import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertOctagon, ChevronRight, FlaskConical, Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CapabilityBadge, Pill, StatusBadge, UnsupportedBadge } from '@/components/app/status';
import { Card } from '@/components/ui/card';

export interface Integration {
  id: string; category: string; provider: string; name: string; description?: string; capabilities: string[]; support_level: 'supported' | 'beta' | 'demo' | 'unsupported';
  status: 'not_configured' | 'connected' | 'degraded' | 'error' | 'disabled'; config: Record<string, any>; scope: Record<string, any>; data_mapping: Record<string, any>;
  sync_frequency_minutes: number | null; last_sync_at?: string; last_success_at?: string; credential_rotated_at?: string; error_count: number;
  credentials: { configured: boolean; hint?: string; updatedAt?: string }; errors_7d?: number; last_test?: { level: string; kind: string; message: string; at: string } | null; updated_at: string;
}

export const CATEGORY_LABEL: Record<string, string> = {
  ot_sensor: 'OT sensors & collectors', siem: 'SIEM / SOC', firewall: 'Firewalls & network tools', vendor: 'Vendor platforms', backup: 'Backup systems',
  itsm: 'ITSM / ticketing', webhook: 'Webhooks', threat_intel: 'Threat intelligence', identity: 'Identity provider', remote_access: 'Remote access / PAM',
};

export const useIntegrations = (category?: string) =>
  useQuery({ queryKey: ['integrations', 'list', category ?? 'all'], queryFn: () => get<Integration[]>('/integrations', category ? { category } : undefined) });

export function SupportBadge({ level }: { level: Integration['support_level'] }) {
  if (level === 'supported') return <Pill tone="good" icon={false}>Supported</Pill>;
  if (level === 'beta') return <Pill tone="info" icon={<Info aria-hidden />} title="Beta: functional but may change; validate in a test environment first">Beta</Pill>;
  if (level === 'demo') return <Pill tone="warn" icon={<FlaskConical aria-hidden />} title="Demonstration connector: no live system is contacted">Demonstration — not live</Pill>;
  return <UnsupportedBadge label="Not available" reason="Not available in this release" />;
}

export function IntegrationStatus({ i, isDemo }: { i: Pick<Integration, 'status' | 'support_level'>; isDemo?: boolean }) {
  const label = i.status === 'not_configured' ? 'Not configured' : undefined;
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusBadge value={i.status} label={label} tone={i.status === 'not_configured' ? 'neutral' : undefined} />
      {i.status === 'connected' && (isDemo || i.support_level === 'demo') && <Pill tone="warn" icon={<FlaskConical aria-hidden />}>Simulated</Pill>}
    </span>
  );
}

export function IntegrationCard({ i, isDemo, index = 0 }: { i: Integration; isDemo?: boolean; index?: number }) {
  const unsupported = i.support_level === 'unsupported';
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[0.6875rem] uppercase tracking-wide text-muted-foreground">{i.provider}</div>
          <div className="font-medium text-mono text-sm">{i.name}</div>
        </div>
        <SupportBadge level={i.support_level} />
      </div>
      <p className="text-xs text-muted-foreground line-clamp-3">{i.description}</p>
      <div className="flex flex-wrap gap-1">{i.capabilities.map((c) => <CapabilityBadge key={c} value={c} />)}</div>
      <div className="mt-auto flex items-center justify-between gap-2 pt-1 border-t border-border">
        {unsupported ? <span className="text-xs text-muted-foreground py-1.5">Not available in this release</span> : (
          <>
            <IntegrationStatus i={i} isDemo={isDemo} />
            <span className="text-xs text-muted-foreground">{i.last_success_at ? `Last success ${fmtRelative(i.last_success_at)}` : i.last_test ? `Tested ${fmtRelative(i.last_test.at)}` : 'Never tested'}</span>
          </>
        )}
      </div>
      {!!i.errors_7d && <div className="text-xs text-danger">{i.errors_7d} error{i.errors_7d === 1 ? '' : 's'} in the last 7 days</div>}
    </>
  );
  const cls = 'ots-reveal flex h-full flex-col gap-3 rounded-xl border border-border bg-card p-4';
  if (unsupported) return <div className={cn(cls, 'opacity-70')} style={{ '--i': index } as React.CSSProperties} aria-disabled="true">{body}</div>;
  return <Link to={`/integrations/${i.id}`} className={cn(cls, 'transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring')} style={{ '--i': index } as React.CSSProperties}>{body}</Link>;
}

export function CardGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

export function GuidanceCard({ title, items, icon }: { title: string; items: ReactNode[]; icon?: ReactNode }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-sm font-medium text-mono">{icon ?? <AlertOctagon className="size-4 text-primary" aria-hidden />}{title}</div>
      <ul className="mt-2 flex flex-col gap-1.5 text-xs text-muted-foreground">{items.map((t, i) => <li key={i} className="flex gap-1.5"><ChevronRight className="size-3 mt-0.5 shrink-0" aria-hidden />{t}</li>)}</ul>
    </Card>
  );
}
