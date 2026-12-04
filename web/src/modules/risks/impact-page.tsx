import { useQuery } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { get } from '@/lib/api';
import { filterLink } from '@/lib/list-state';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { Panel, RelatedList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { ErrorState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge } from '@/components/app/status';
import { Skeleton } from '@/components/ui/skeleton';
import { IMPACT_DIMS, useRiskSummary, type RiskRow } from './api';
import { ImpactLevel, SafetyDisclaimer, SafetyReviewBadge, ScorePill } from './components';

const COLUMNS: ColumnSpec<RiskRow>[] = [
  { key: 'ref', label: 'Risk ID', kind: 'mono', width: 110 },
  { key: 'title', label: 'Risk', kind: 'title', width: 280, sub: (r) => r.site_name ?? r.category },
  { key: 'safety_impact', label: 'Safety', width: 120, sortable: true, render: (r) => <ImpactLevel value={r.safety_impact} label="Safety" /> },
  { key: 'production_impact', label: 'Production', width: 120, sortable: true, render: (r) => <ImpactLevel value={r.production_impact} label="Production" /> },
  { key: 'environmental_impact', label: 'Environmental', width: 130, sortable: true, render: (r) => <ImpactLevel value={r.environmental_impact} label="Environmental" /> },
  { key: 'business_impact', label: 'Business', width: 120, sortable: true, render: (r) => <ImpactLevel value={r.business_impact} label="Business" /> },
  { key: 'safety_review_status', label: 'Safety review', width: 170, render: (r) => <SafetyReviewBadge value={r.safety_review_status} /> },
  { key: 'residual_score', label: 'Residual', width: 110, sortable: true, render: (r) => <ScorePill score={r.residual_score ?? null} /> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'safety_reviewer_name', label: 'Safety reviewer', hidden: true },
];

export default function ImpactPage() {
  const navigate = useNavigate();
  const summary = useRiskSummary();
  const assets = useQuery({ queryKey: ['r', 'risks', 'impact-assets'], queryFn: () => get<any[]>('/risks/impact-assets') });
  const imp = summary.data?.impacts ?? [];
  const count = (dim: string, min: number) => imp.filter((x) => x.dim === dim && x.level !== null && x.level >= min).reduce((s, x) => s + x.n, 0);
  const unassessed = (dim: string) => imp.filter((x) => x.dim === dim && x.level === null).reduce((s, x) => s + x.n, 0);
  const thr = summary.data?.model.safetyReviewThreshold ?? 3;
  return (
    <Page title="Safety & Operational Impact" description="Open risks and affected assets ranked by safety, production, environmental and business impact, with the status of qualified safety reviews.">
      <SafetyDisclaimer />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard index={0} icon={<ShieldAlert />} tone={summary.data?.counts.safety_pending ? 'warn' : 'neutral'} label="Safety reviews pending" value={summary.data?.counts.safety_pending}
          definition="Open risks with safety-relevant impact that still need a qualified engineering safety review." href={filterLink('/risks/impact', { safety_review_status: ['pending'] })} />
        {IMPACT_DIMS.map((d, i) => (
          <KpiCard key={d.key} index={i + 1} label={`${d.label} impact ≥ ${thr}`} value={summary.data ? count(d.key.replace('_impact', ''), thr) : undefined}
            definition={`Open risks rated ${thr} or higher (0–5 scale) for ${d.label.toLowerCase()} impact.`}
            footnote={summary.data ? `${unassessed(d.key.replace('_impact', ''))} not assessed` : undefined} />
        ))}
      </div>
      <ResourceTable<RiskRow> resource="risks" stateKey="risks-impact" columns={COLUMNS} defaultSort="-safety_impact" baseFilters={{ status: { nin: ['closed'] } }}
        filters={[{ key: 'safety_review_status' }, { key: 'rating' }, { key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Owner' }, { key: 'category' }]}
        rowHref={(r) => `/risks/${r.id}`} exportTitle="Safety and operational impact" searchPlaceholder="Search risks…" />
      <Panel title="Assets ranked by impact" description="Worst impact across each asset’s open risks (top 100).">
        {assets.isError ? <ErrorState error={assets.error} onRetry={() => assets.refetch()} /> : assets.isLoading ? <Skeleton className="h-40 ots-skeleton" /> : (
          <RelatedList rows={assets.data} href={(a: any) => `/assets/${a.id}`} empty="No assets are linked to open risks yet. Link affected assets on each risk."
            columns={[
              { key: 'ref', label: 'ID', className: 'font-mono text-xs' },
              { key: 'name', label: 'Asset', render: (a: any) => <span className="inline-flex items-center gap-1.5">{a.name}{a.safety_relevant && <SafetyBadge value />}</span> },
              { key: 'criticality', label: 'Criticality', render: (a: any) => <SeverityBadge value={a.criticality} /> },
              { key: 'safety', label: 'Safety', render: (a: any) => <ImpactLevel value={a.safety} /> },
              { key: 'production', label: 'Production', render: (a: any) => <ImpactLevel value={a.production} /> },
              { key: 'environmental', label: 'Environmental', render: (a: any) => <ImpactLevel value={a.environmental} /> },
              { key: 'risk_count', label: 'Risks', render: (a: any) => <button type="button" className="text-primary hover:underline tabular" onClick={(e) => { e.stopPropagation(); navigate(`/assets/${a.id}?tab=risks`); }}>{a.risk_count}</button> },
              { key: 'safety_pending', label: 'Review', render: (a: any) => a.safety_pending ? <SafetyReviewBadge value="pending" /> : <span className="text-xs text-muted-foreground">No pending review</span> },
            ]} />
        )}
      </Panel>
    </Page>
  );
}
