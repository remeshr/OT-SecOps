import { useQueries } from '@tanstack/react-query';
import { Plug, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { DemoBadge } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { CardGrid, CATEGORY_LABEL, GuidanceCard, IntegrationCard, type Integration } from './shared';

export interface CategoryPageConfig { title: string; description: string; categories: string[]; guidance: string[] }

export const CATEGORY_PAGES: Record<string, CategoryPageConfig> = {
  siem: { title: 'SIEM / SOC', categories: ['siem'], description: 'Forward alerts, incidents and audit events to your security operations centre.',
    guidance: ['Forwarding is outbound from OT Security Operations; nothing in the SIEM can reach OT networks through this connection.', 'Use a dedicated API key or HEC token with write-only rights in the SIEM.', 'Alternatively, let the SIEM pull via the REST API with a read-only API key (API & Webhooks).'] },
  firewalls: { title: 'Firewalls & Network Tools', categories: ['firewall'], description: 'Read firewall policies to compare against observed flows and segmentation design.',
    guidance: ['Connections are read-only: no rules are pushed to firewalls in this release.', 'Use a read-only API account on the firewall manager, not on individual OT firewalls.', 'Enforcement actions require the approved-change workflow and are not available yet.'] },
  vendors: { title: 'Vendor Platforms', categories: ['vendor', 'threat_intel', 'remote_access'], description: 'Vendor advisories, lifecycle data, threat intelligence and remote access session metadata.',
    guidance: ['Advisory feeds match published ICS advisories to your inventory by vendor, product and firmware.', 'Remote-access platforms provide session metadata only; OT Security Operations does not broker or record sessions.', 'Identity provider (SSO) settings live in Administration › Authentication & SSO.'] },
  backup: { title: 'Backup Systems', categories: ['backup'], description: 'Import backup job results and restore verification so recovery readiness is based on real evidence.',
    guidance: ['Read-only: OT Security Operations never triggers backups or restores on OT systems through this connection.', 'Unmatched backup jobs are listed for owners to map to assets.', 'Missing results are reported as unknown, never as successful.'] },
  itsm: { title: 'ITSM / Ticketing', categories: ['itsm'], description: 'Create and synchronise tickets for remediation tasks and change requests.',
    guidance: ['Tickets mirror OT Security Operations tasks; approvals always happen in OT Security Operations.', 'Map priorities and assignment groups in the Data mapping step.', 'Use a service account limited to the relevant ITSM queues.'] },
};

export function CategoryPage({ cfg }: { cfg: CategoryPageConfig }) {
  const { isDemo } = useAuth();
  const queries = useQueries({ queries: cfg.categories.map((c) => ({ queryKey: ['integrations', 'list', c], queryFn: () => get<Integration[]>('/integrations', { category: c }) })) });
  const loading = queries.some((q) => q.isLoading);
  const err = queries.find((q) => q.isError);
  return (
    <Page title={cfg.title} description={cfg.description} meta={isDemo ? <DemoBadge label="Demonstration connectors are simulated" /> : null}>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-6 min-w-0">
          {err ? <Card><ErrorState error={err.error} onRetry={() => err.refetch()} /></Card> : loading ? (
            <CardGrid>{[0, 1, 2].map((i) => <Skeleton key={i} className="h-48 ots-skeleton rounded-xl" />)}</CardGrid>
          ) : cfg.categories.map((c, ci) => {
            const items = queries[ci].data ?? [];
            return (
              <section key={c} className="flex flex-col gap-3" aria-label={CATEGORY_LABEL[c]}>
                {cfg.categories.length > 1 && <h2 className="text-sm font-semibold text-mono">{CATEGORY_LABEL[c]}</h2>}
                {items.length ? <CardGrid>{items.map((i, n) => <IntegrationCard key={i.id} i={i} isDemo={isDemo} index={n} />)}</CardGrid>
                  : <Card><EmptyState icon={<Plug />} title="No connectors in this category" description="Connectors are provisioned from the platform catalogue." className="py-8" /></Card>}
              </section>
            );
          })}
        </div>
        <aside className="flex flex-col gap-4">
          <GuidanceCard title="How these connections work" icon={<ShieldCheck className="size-4 text-primary" aria-hidden />} items={cfg.guidance} />
          <GuidanceCard title="Capability labels" items={[<><strong className="font-medium text-foreground">Read Only</strong> — imports data; never changes the source.</>, <><strong className="font-medium text-foreground">Monitoring</strong> — sends or receives events.</>, <><strong className="font-medium text-foreground">Ticketing</strong> — creates and updates tickets.</>, <><strong className="font-medium text-foreground">Approved Actions</strong> — may act on systems only after an approved change.</>]} />
          <p className="text-xs text-muted-foreground px-1">Need an automation key instead? See <Link className="text-primary hover:underline" to="/integrations/api">API & Webhooks</Link>.</p>
        </aside>
      </div>
    </Page>
  );
}

export const SiemPage = () => <CategoryPage cfg={CATEGORY_PAGES.siem} />;
export const FirewallsPage = () => <CategoryPage cfg={CATEGORY_PAGES.firewalls} />;
export const VendorsPage = () => <CategoryPage cfg={CATEGORY_PAGES.vendors} />;
export const BackupPage = () => <CategoryPage cfg={CATEGORY_PAGES.backup} />;
export const ItsmPage = () => <CategoryPage cfg={CATEGORY_PAGES.itsm} />;
