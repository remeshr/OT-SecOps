import { useQuery } from '@tanstack/react-query';
import { Radar, ShieldCheck, Upload } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Freshness, Page } from '@/components/app/page';
import { DemoBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AssessmentTab } from './assessment-tab';
import { CollectorsTab } from './collectors-tab';
import { DuplicatesTab } from './duplicates-tab';
import { ImportTab } from './import-tab';
import { JobsTab } from './jobs-tab';
import { ScopeTab } from './scope-tab';
import { UnknownAssetsQueue } from './unknown-queue';

export interface DiscoveryOverview {
  policy: { defaultMode: string; activeAssessmentRequiresApproval: boolean; excludedCategories: string[]; excludedRanges: string[]; respectBlackouts: boolean; staleAfterHours: number };
  collectors: { total: number; online: number; degraded: number; offline: number; pending: number; disabled: number; demo: number; updates: number; last_heartbeat: string | null };
  assets: { unidentified: number; unmanaged: number; never_observed: number; not_seen_7d: number; active: number };
  flows: { unreviewed: number; unknown_endpoints: number };
  jobs: any[];
  activeAssessments: { pending: number; approved: number } | null;
  sensorIntegration: { name: string; support_level: string; status: string } | null;
  isDemo: boolean;
  refreshedAt: string;
}

export function useDiscoveryOverview() {
  return useQuery({ queryKey: ['discovery-overview'], queryFn: () => get<DiscoveryOverview>('/discovery/overview'), refetchInterval: 60_000 });
}

const TABS = ['sources', 'scope', 'import', 'duplicates', 'unknown', 'jobs', 'assessments'] as const;

export default function DiscoveryPage() {
  const { can, isDemo } = useAuth();
  const [params, setParams] = useSearchParams();
  const ov = useDiscoveryOverview();
  const requested = params.get('import') === '1' ? 'import' : params.get('tab');
  const tab = (TABS as readonly string[]).includes(requested ?? '') ? requested! : 'sources';
  const setTab = (t: string) => { const p = new URLSearchParams(params); p.set('tab', t); p.delete('import'); setParams(p, { replace: true }); };
  const d = ov.data;
  const unknown = d ? d.assets.unidentified + d.assets.unmanaged : null;
  return (
    <Page title="Asset Discovery"
      description="Build and reconcile the inventory from passive network observation, spreadsheet imports and connectors. Active probing is never the default."
      meta={isDemo ? <DemoBadge /> : undefined}
      actions={<>
        <Freshness at={d?.refreshedAt} onRefresh={() => ov.refetch()} refreshing={ov.isFetching} />
        {can('assets:write') && <Button variant="outline" onClick={() => setTab('import')}><Upload className="size-4" />Import from Excel/CSV</Button>}
      </>}>
      <div role="note" className="flex items-start gap-3 rounded-lg border border-info/25 bg-info-soft px-4 py-3 text-sm text-info">
        <ShieldCheck className="size-4 mt-0.5 shrink-0" aria-hidden />
        <div>
          <span className="font-medium">Passive discovery is the default.</span>{' '}
          <span className="opacity-90">Collectors only listen to mirrored traffic and never send packets to OT devices. Active assessment is a separately controlled request that needs multi-stage approval and a maintenance window
            {d?.policy?.excludedCategories?.length ? `; categories excluded by policy: ${d.policy.excludedCategories.join(', ')}` : ''}.</span>
        </div>
      </div>
      <div className="grid gap-3 sm:gap-4 grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4">
        <KpiCard index={0} label="Collectors online" value={d ? d.collectors.online : null} unit={d ? ` / ${d.collectors.total}` : undefined}
          definition={`Collectors with status online and a heartbeat within the last ${d?.policy?.staleAfterHours ?? 24} hours. A collector without a recent heartbeat is counted as offline, never as healthy.`}
          tone={!d ? 'neutral' : d.collectors.total === 0 ? 'warn' : d.collectors.offline ? 'bad' : 'good'} icon={<Radar />} footnote={d?.collectors.total === 0 ? 'No collectors registered' : d?.collectors.offline ? `${d.collectors.offline} offline or stale` : undefined} />
        <KpiCard index={1} label="Unknown assets to review" value={unknown} definition="Assets with management status unidentified or unmanaged that are not retired." tone={unknown ? 'warn' : 'neutral'} href="/assets/discovery?tab=unknown" />
        <KpiCard index={2} label="Unreviewed connections" value={d?.flows.unreviewed ?? null} definition="Observed communication flows that nobody has approved or rejected yet." tone={d?.flows.unreviewed ? 'warn' : 'neutral'} href="/network/unknown" />
        <KpiCard index={3} label="Active assessment requests" value={d?.activeAssessments ? d.activeAssessments.pending : null}
          definition="Active assessment requests in draft or awaiting approval. Active scanning only runs after multi-stage approval." href="/assets/discovery?tab=assessments"
          footnote={d && !d.activeAssessments ? 'Requires Vulnerability Management access' : undefined} />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto -mx-1 px-1">
          <TabsList variant="line" className="min-w-max">
            <TabsTrigger value="sources">Passive sources & collectors</TabsTrigger>
            <TabsTrigger value="scope">Discovery scope</TabsTrigger>
            <TabsTrigger value="import">Import from Excel/CSV</TabsTrigger>
            <TabsTrigger value="duplicates">Duplicates & reconciliation</TabsTrigger>
            <TabsTrigger value="unknown">Unknown asset review{unknown ? <span className="ms-1.5 rounded-full bg-warning-soft px-1.5 text-[0.6875rem] text-warning">{unknown}</span> : null}</TabsTrigger>
            <TabsTrigger value="jobs">Discovery job history</TabsTrigger>
            <TabsTrigger value="assessments">Active assessment requests</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="sources" className="mt-4"><CollectorsTab overview={d} /></TabsContent>
        <TabsContent value="scope" className="mt-4"><ScopeTab overview={d} /></TabsContent>
        <TabsContent value="import" className="mt-4"><ImportTab /></TabsContent>
        <TabsContent value="duplicates" className="mt-4"><DuplicatesTab focusAsset={params.get('asset')} /></TabsContent>
        <TabsContent value="unknown" className="mt-4"><UnknownAssetsQueue /></TabsContent>
        <TabsContent value="jobs" className="mt-4"><JobsTab /></TabsContent>
        <TabsContent value="assessments" className="mt-4"><AssessmentTab overview={d} /></TabsContent>
      </Tabs>
    </Page>
  );
}
