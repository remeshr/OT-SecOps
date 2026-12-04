import { Clock3, Plus, ShieldHalf, Timer } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useResourceList } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page, Section } from '@/components/app/page';
import { CardSkeleton } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { KpiGrid, QuickFilters } from '@/modules/threats/common';
import { RequestsTable, type RequestRow } from './requests';
import { OtAccessNotice, useAccessOverview } from './shared';

export default function PrivilegedAccessPage() {
  const { can } = useAuth();
  const ov = useAccessOverview();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const active = useResourceList<RequestRow>('access_requests', { filters: { request_type: ['privileged'], active_now: true }, sort: 'ends_at', pageSize: 50 }, { refetchInterval: 60_000 });
  const open = (id: string) => { const p = new URLSearchParams(params); p.set('request', id); setParams(p, { replace: true }); requestAnimationFrame(() => document.getElementById('privileged-requests')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); };
  const d = ov.data;
  return (
    <Page title="Privileged Access" description="Time-limited elevation of OT privileges (administrator / engineer). Every elevation is requested, approved and expires automatically — standing privilege is the exception."
      actions={can('access:write') && <Button onClick={() => navigate('/access/requests/new?type=privileged')}><Plus className="size-4" />Request elevation</Button>}>
      <OtAccessNotice extra={<> The server rejects privileged access windows longer than 30 days.</>} />
      <KpiGrid cols={3}>
        <KpiCard index={0} label="Active elevations" value={d?.requests.active_elevations} icon={<ShieldHalf />} tone={d?.requests.active_elevations ? 'warn' : 'neutral'} definition="Approved privileged access requests whose window includes the current time." />
        <KpiCard index={1} label="Expiring within 48 h" value={d?.requests.expiring_soon} icon={<Timer />} definition="Approved access (privileged or vendor) ending in the next 48 hours." />
        <KpiCard index={2} label="Privileged accounts without MFA" value={d?.accounts.privileged_without_mfa} icon={<Clock3 />} tone={d?.accounts.privileged_without_mfa ? 'bad' : 'good'} href="/access/accounts?f=%7B%22privilege%22%3A%5B%22administrator%22%2C%22engineer%22%5D%2C%22mfa_status%22%3A%5B%22disabled%22%2C%22not_supported%22%2C%22unknown%22%5D%2C%22status%22%3A%5B%22active%22%5D%7D"
          definition="Standing administrator / engineer accounts where MFA is not enforced or enabled." />
      </KpiGrid>
      <Section title="Active elevations" description="Ordered by expiry. Remove the privilege in the target system when the window ends — expiry here records the end of authorisation.">
        {active.isLoading ? <CardSkeleton rows={2} /> : !active.data?.data.length ? (
          <Card className="px-5 py-6 text-sm text-muted-foreground">No privileged access is active right now.</Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {active.data.data.map((r) => {
              const total = new Date(r.ends_at!).getTime() - new Date(r.starts_at!).getTime();
              const used = Math.min(100, Math.max(0, ((Date.now() - new Date(r.starts_at!).getTime()) / total) * 100));
              return (
                <button key={r.id} type="button" onClick={() => open(r.id)} className={cn('text-left rounded-xl border bg-card p-4 flex flex-col gap-2 hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring', r.expiring_soon ? 'border-warning/40' : 'border-border')}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="font-medium text-mono truncate">{r.requester_name}</div><div className="text-xs text-muted-foreground truncate">{r.account_username ?? `${r.asset_count} asset(s)`} · {r.site_name ?? 'No site'}</div></div>
                    <StatusBadge value={r.privilege} tone="warn" />
                  </div>
                  <Progress value={used} className="h-1.5" aria-label="Elapsed share of the access window" />
                  <div className="text-xs text-muted-foreground">Ends {fmtDateTime(r.ends_at)} ({fmtRelative(r.ends_at)})</div>
                </button>
              );
            })}
          </div>
        )}
      </Section>
      <div id="privileged-requests" className="scroll-mt-4"><Section title="Privileged access requests">
        <QuickFilters stateKey="access_requests:privileged" items={[
          { key: 'all', label: 'All', filters: {} }, { key: 'pending', label: 'Awaiting approval', filters: { status: ['pending'] } },
          { key: 'approved', label: 'Approved', filters: { status: ['approved'] } }, { key: 'ended', label: 'Expired & revoked', filters: { status: ['expired', 'revoked'] } },
        ]} />
        <RequestsTable stateKey="access_requests:privileged" baseFilters={{ request_type: ['privileged'] }} createType="privileged" />
      </Section></div>
    </Page>
  );
}
