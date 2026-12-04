import { useQuery } from '@tanstack/react-query';
import { BellRing, CircleUser, Radar, ShieldAlert, Siren } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { filterLink } from '@/lib/list-state';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { Button } from '@/components/ui/button';
import { AlertsTable } from './alerts-table';
import { KpiGrid, Notice, QuickFilters } from './common';

export interface AlertSummary {
  open: number; new: number; new_critical: number; open_high: number; unassigned: number; escalated: number; suppressed: number;
  active_24h: number; closed_7d: number; latest?: string; bySeverity: { label: string; value: number }[];
}

export function useAlertSummary(category?: string) {
  return useQuery({
    queryKey: ['r', 'alerts', 'summary', category ?? 'all'],
    queryFn: () => get<AlertSummary>('/alerts/summary', { category }),
    refetchInterval: 30_000,
  });
}

export default function AlertsListPage() {
  const { user } = useAuth();
  const s = useAlertSummary();
  const d = s.data;
  return (
    <Page
      title="Live Alerts"
      description="Triage detections from passive collectors, detection rules and connected platforms. Critical alerts are listed first; the list refreshes every 30 seconds."
      actions={<Button variant="outline" asChild><Link to="/threats/rules"><Radar className="size-4" />Detection rules</Link></Button>}
    >
      {/* Critical new alerts are surfaced immediately and statically (no entrance animation). */}
      {!!d?.new_critical && (
        <Notice tone="bad" title={`${d.new_critical} new critical alert${d.new_critical === 1 ? '' : 's'} awaiting triage`}
          action={<Button size="sm" variant="destructive" asChild><Link to={filterLink('/threats/alerts', { status: ['new'], severity: ['critical'] })}>Review now</Link></Button>}>
          Acknowledge to take ownership, then investigate or escalate to an incident. No response action is taken automatically.
        </Notice>
      )}
      <KpiGrid cols={4}>
        <KpiCard index={0} label="Awaiting triage" value={d?.new} icon={<BellRing />} tone={d?.new ? 'warn' : 'neutral'} href={filterLink('/threats/alerts', { status: ['new'] })}
          definition="Alerts in status New (not yet acknowledged) within your site scope." footnote={d?.latest ? `Latest activity ${fmtRelative(d.latest)}` : 'No alerts received'} />
        <KpiCard index={1} label="Open critical & high" value={d?.open_high} icon={<ShieldAlert />} tone={d?.open_high ? 'bad' : 'good'} href={filterLink('/threats/alerts', { severity: ['critical', 'high'], status: ['new', 'acknowledged', 'investigating', 'escalated'] })}
          definition="Critical or high severity alerts that are not closed or suppressed." footnote={`${d?.open ?? 0} open in total`} />
        <KpiCard index={2} label="Unassigned open" value={d?.unassigned} icon={<CircleUser />} tone={d?.unassigned ? 'warn' : 'good'}
          href={filterLink('/threats/alerts', { owner_id: ['__null__'], status: ['new', 'acknowledged', 'investigating', 'escalated'] })}
          definition="Open alerts without an owner. Every alert being worked should have an accountable owner." footnote={`${d?.suppressed ?? 0} suppressed (time-limited)`} />
        <KpiCard index={3} label="Escalated to incidents" value={d?.escalated} icon={<Siren />} tone="neutral" href={filterLink('/threats/alerts', { status: ['escalated'] })}
          definition="Alerts linked to an incident and handled in Incident Management." footnote={`${d?.closed_7d ?? 0} closed in the last 7 days`} />
      </KpiGrid>
      <QuickFilters stateKey="alerts" items={[
        { key: 'triage', label: 'Needs triage', filters: { status: ['new'] }, count: d?.new },
        { key: 'open', label: 'All open', filters: { status: ['new', 'acknowledged', 'investigating', 'escalated'] }, count: d?.open },
        { key: 'crit', label: 'Critical & high', filters: { severity: ['critical', 'high'], status: ['new', 'acknowledged', 'investigating', 'escalated'] }, count: d?.open_high },
        { key: 'unassigned', label: 'Unassigned', filters: { owner_id: ['__null__'], status: ['new', 'acknowledged', 'investigating', 'escalated'] }, count: d?.unassigned },
        ...(user ? [{ key: 'mine', label: 'Assigned to me', filters: { owner_id: [user.id], status: ['new', 'acknowledged', 'investigating', 'escalated'] } }] : []),
        { key: 'suppressed', label: 'Suppressed', filters: { status: ['suppressed'] }, count: d?.suppressed },
        { key: 'all', label: 'All alerts', filters: {} },
      ]} />
      <AlertsTable stateKey="alerts" />
    </Page>
  );
}
