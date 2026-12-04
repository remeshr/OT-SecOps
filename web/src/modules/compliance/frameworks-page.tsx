import { ClipboardCheck, FileWarning, Plus, ShieldQuestion } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { useResourceList } from '@/hooks/use-resource';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useCreateRedirect } from '@/modules/threats/common';
import { AssessmentBar, CoverageSplit, NotCertificationNote, useComplianceSummary } from './shared';

export default function FrameworksPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/compliance/frameworks/new');
  const list = useResourceList<any>('frameworks', { sort: 'name', pageSize: 100 });
  const sum = useComplianceSummary();
  const c = sum.data?.controls;
  return (
    <Page title="Frameworks & Controls" description="Configurable framework mappings with control ownership, applicability, implementation and assessment status. Assessed and unassessed controls are always shown separately."
      actions={can('compliance:write') && <Button onClick={() => navigate('/compliance/frameworks/new')}><Plus className="size-4" />New framework</Button>}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard index={0} icon={<ClipboardCheck />} label="Applicable controls assessed" value={c ? c.assessed : undefined} footnote={c ? `of ${c.applicable} applicable · ${c.unassessed} not assessed` : undefined}
          definition="Applicable controls with an assessment result (effective, partially effective or ineffective). Not-assessed controls are not counted as compliant or non-compliant." />
        <KpiCard index={1} icon={<ShieldQuestion />} label="Ineffective controls" value={c?.ineffective} tone={c?.ineffective ? 'bad' : 'neutral'} definition="Applicable controls assessed as ineffective." />
        <KpiCard index={2} icon={<FileWarning />} label="Controls without current evidence" value={c?.no_evidence} tone={c?.no_evidence ? 'warn' : 'neutral'} definition="Applicable controls with no linked evidence in “current” status." />
        <KpiCard index={3} label="Applicability undetermined" value={c?.undetermined} tone={c?.undetermined ? 'warn' : 'neutral'} definition="Controls whose applicability is still “to be determined”." footnote={c ? `${c.not_applicable} not applicable (with rationale)` : undefined} />
      </div>
      {c && <Card className="p-4"><div className="text-sm font-medium mb-2">All applicable controls</div><AssessmentBar effective={c.effective} partial={c.assessed - c.effective - c.ineffective} ineffective={c.ineffective} unassessed={c.unassessed} label="All frameworks" /></Card>}
      <NotCertificationNote />
      {list.isError ? <Card><ErrorState error={list.error} onRetry={() => list.refetch()} /></Card> : list.isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"><CardSkeleton /><CardSkeleton /><CardSkeleton /></div> : !list.data?.data.length ? (
        <Card><EmptyState icon={<ClipboardCheck />} title="No frameworks configured" description="Add the frameworks you assess against — your own control set, or licensed/authorised content (e.g. IEC 62443, NIST SP 800-82)."
          guidance={['Create the framework with its version and scope.', 'Add controls with an owner and applicability.', 'Run an audit assessment to record results per control.']}
          action={can('compliance:write') && <Button onClick={() => navigate('/compliance/frameworks/new')}><Plus className="size-4" />New framework</Button>} /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.data.data.map((f, i) => (
            <Link key={f.id} to={`/compliance/frameworks/${f.id}`} className="ots-reveal rounded-xl border border-border bg-card p-4 hover:border-primary/40 transition-colors flex flex-col gap-3" style={{ ['--i' as any]: i }}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><div className="font-medium text-mono truncate">{f.name}</div><div className="text-xs text-muted-foreground">Version {f.version} · {f.control_count} controls</div></div>
                <StatusBadge value={f.status} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {f.content_source === 'licensed' && <Pill tone="info" icon={false}>Licensed content</Pill>}
                {f.content_source === 'summary_only' && <Pill tone="neutral" icon={false}>Summary only</Pill>}
                {f.content_source === 'organisation' && <Pill tone="brand" icon={false}>Organisation-defined</Pill>}
              </div>
              <CoverageSplit assessed={f.assessed_count} applicable={f.applicable_count} implemented={f.implemented_count} />
            </Link>
          ))}
        </div>
      )}
    </Page>
  );
}
