import { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';

import { KpiCard } from '@/components/app/kpi-card';
import { dayOf, useRiskSummary, type RiskRow } from './api';
import { ScorePill } from './components';
import { isoDay } from '@/modules/tasks/lib';

const daysUntil = (d?: string) => (d ? Math.round((new Date(dayOf(d)).getTime() - new Date(isoDay(new Date())).getTime()) / 86_400_000) : null);

const ACCEPTED: ColumnSpec<RiskRow>[] = [
  { key: 'ref', label: 'Risk ID', kind: 'mono', width: 110 },
  { key: 'title', label: 'Risk', kind: 'title', width: 300, sub: (r) => r.site_name ?? r.category },
  { key: 'residual_score', label: 'Residual', width: 120, render: (r) => <ScorePill score={r.residual_score ?? null} /> },
  { key: 'acceptance_expiry', label: 'Expires', width: 190, sortable: true, render: (r) => {
    const d = daysUntil(r.acceptance_expiry);
    return d === null ? <span className="text-danger">No expiry recorded</span>
      : <span className={cn('tabular', d < 0 ? 'text-danger font-medium' : d <= 30 ? 'text-warning font-medium' : '')}>{dayOf(r.acceptance_expiry)} · {d < 0 ? `expired ${-d}d ago` : `${d}d left`}</span>;
  } },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
  { key: 'review_date', label: 'Review date', kind: 'date', width: 120 },
];
const APPROVALS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'Approval', kind: 'mono', width: 110 },
  { key: 'title', label: 'Request', kind: 'title', width: 340, sub: (r) => r.summary },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'current_stage_name', label: 'Current stage', width: 180, render: (r) => r.status === 'pending' ? `${(r.current_stage ?? 0) + 1}/${r.stage_count}: ${r.current_stage_name}` : '—' },
  { key: 'requested_by_name', label: 'Requested by', kind: 'user', width: 150 },
  { key: 'created_at', label: 'Requested', kind: 'datetime', width: 150 },
  { key: 'expires_at', label: 'Request expires', kind: 'relative', width: 130 },
];

export default function AcceptancePage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const s = useRiskSummary().data;
  const [tab, setTab] = useState<'active' | 'expiring' | 'expired' | 'pending' | 'history'>('active');
  const today = isoDay(new Date());
  const in30 = useMemo(() => { const d = new Date(); d.setDate(d.getDate() + 30); return isoDay(d); }, []);
  const tabs = [
    { k: 'active', label: 'Active', n: s?.counts.accepted }, { k: 'expiring', label: 'Expiring ≤ 30 days', n: s?.counts.acceptance_expiring },
    { k: 'expired', label: 'Expired', n: s?.counts.acceptance_expired }, { k: 'pending', label: 'Pending approval', n: s?.counts.acceptance_pending }, { k: 'history', label: 'All requests' },
  ] as const;
  return (
    <Page title="Risk Acceptance" description="Formal, time-limited acceptance of residual OT risk. Each acceptance passes the risk owner and executive approval stages and expires after at most 12 months.">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard index={0} icon={<ShieldCheck />} label="Accepted risks" value={s?.counts.accepted} definition="Risks currently in the accepted state." />
        <KpiCard index={1} label="Expiring within 30 days" value={s?.counts.acceptance_expiring} tone={s?.counts.acceptance_expiring ? 'warn' : 'neutral'} definition="Accepted risks whose acceptance expires within 30 days — re-assess or renew." />
        <KpiCard index={2} label="Expired acceptances" value={s?.counts.acceptance_expired} tone={s?.counts.acceptance_expired ? 'bad' : 'neutral'} definition="Accepted risks whose expiry date has passed. The acceptance no longer covers the risk." />
        <KpiCard index={3} label="Pending approval" value={s?.counts.acceptance_pending} definition="Acceptance requests awaiting the owner or executive stage." />
      </div>
      <div role="tablist" aria-label="Acceptance views" className="flex flex-wrap gap-1 border-b border-border">
        {tabs.map((t) => (
          <button key={t.k} role="tab" type="button" aria-selected={tab === t.k} onClick={() => setTab(t.k)}
            className={cn('px-3 py-2 text-sm -mb-px border-b-2', tab === t.k ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {t.label}{'n' in t && t.n !== undefined ? <span className="ms-1.5 rounded-full bg-accent px-1.5 text-[0.6875rem]">{t.n}</span> : null}
          </button>
        ))}
      </div>
      {(tab === 'active' || tab === 'expiring' || tab === 'expired') && (
        <ResourceTable<RiskRow> key={tab} resource="risks" stateKey={`risks-acceptance-${tab}`} columns={ACCEPTED} defaultSort="acceptance_expiry"
          baseFilters={{ status: ['accepted'], ...(tab === 'expiring' ? { acceptance_expiry: { gte: today, lte: in30 } } : tab === 'expired' ? { acceptance_expiry: { lt: today } } : {}) }}
          filters={[{ key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Owner' }]} rowHref={(r) => `/risks/${r.id}?tab=acceptance`} exportTitle="Accepted risks"
          rowActions={(r) => [{ label: 'Renew acceptance', perm: 'risks:write', onSelect: () => navigate(`/risks/${r.id}?tab=acceptance`) }]}
          emptyState={<EmptyState icon={<ShieldCheck />} title="No accepted risks" description="Accepted risks appear here after both approval stages are completed." />} />
      )}
      {(tab === 'pending' || tab === 'history') && (can('tasks:read') ? (
        <ResourceTable key={tab} resource="approvals" stateKey={`risks-acceptance-approvals-${tab}`} columns={APPROVALS} defaultSort="-created_at"
          baseFilters={{ subject_type: ['risk_acceptance'], ...(tab === 'pending' ? { status: ['pending'] } : {}) }}
          filters={[{ key: 'status' }]} rowHref={(r) => `/tasks/approvals/${r.id}`} exportTitle="Risk acceptance requests" selectable={false}
          emptyState={<EmptyState icon={<ShieldCheck />} title="No acceptance requests" description="Request acceptance from a risk page once its residual risk is scored and any safety review is complete." />} />
      ) : <EmptyState title="Approval records need Tasks & Approvals access" description="Your role does not include tasks:read, which is required to view approval requests." />)}
    </Page>
  );
}
