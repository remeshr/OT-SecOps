import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Cpu } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { humanize } from '@/lib/format';
import { filterLink } from '@/lib/list-state';
import { cn } from '@/lib/utils';
import { useInvalidate } from '@/hooks/use-resource';
import { Chart, severityColor } from '@/components/app/charts';
import { InlinePanel } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { EnumSelect } from '@/components/app/pickers';
import { Panel } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { ErrorState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge } from '@/components/app/status';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';

interface CritData {
  matrix: { criticality: string; safety_relevant: boolean; n: number }[];
  byCategory: { category: string; criticality: string; n: number }[];
  counts: Record<string, { dependsOn: number; dependents: number; risks: number }>;
}
const LEVELS = ['critical', 'high', 'medium', 'low', 'unknown'];

function useCriticality() { return useQuery({ queryKey: ['r', 'assets', 'criticality'], queryFn: () => get<CritData>('/risks/criticality') }); }

function Deps({ id }: { id: string }) {
  const { data } = useCriticality();
  const c = data?.counts[id];
  if (!c) return <span className="text-muted-foreground text-xs">—</span>;
  return <span className="text-xs tabular" title={`Depends on ${c.dependsOn} asset(s); ${c.dependents} asset(s) depend on it`}>{c.dependsOn} → · ← {c.dependents}</span>;
}
function RiskCount({ id }: { id: string }) {
  const { data } = useCriticality();
  const n = data?.counts[id]?.risks;
  return n === undefined ? <span className="text-muted-foreground text-xs">—</span> : <span className={cn('tabular text-xs', n > 0 && 'font-medium')}>{n}</span>;
}

const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'Asset ID', kind: 'mono', width: 110 },
  { key: 'name', label: 'Asset', kind: 'title', width: 240, sub: (r) => [r.category_name, r.operational_role].filter(Boolean).join(' · ') || '—' },
  { key: 'criticality', label: 'Criticality', width: 120, render: (r) => <SeverityBadge value={r.criticality} /> },
  { key: 'safety_relevant', label: 'Safety relevance', width: 140, render: (r) => r.safety_relevant ? <SafetyBadge value /> : <span className="text-xs text-muted-foreground">Not safety-relevant</span> },
  { key: 'deps', label: 'Dependencies', width: 130, render: (r) => <Deps id={r.id} /> },
  { key: 'risks', label: 'Open risks', width: 100, render: (r) => <RiskCount id={r.id} /> },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'zone_name', label: 'Zone', width: 150 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'category_name', label: 'Category', hidden: true },
];

export default function CriticalityPage() {
  const navigate = useNavigate();
  const crit = useCriticality();
  const invalidate = useInvalidate();
  const [assess, setAssess] = useState<string[] | null>(null);
  const [level, setLevel] = useState<string | null>(null);
  const [safety, setSafety] = useState<string | null>(null);
  const [rationale, setRationale] = useState('');
  const [saving, setSaving] = useState(false);
  const d = crit.data;
  const cell = (c: string, s: boolean) => d?.matrix.find((m) => m.criticality === c && m.safety_relevant === s)?.n ?? 0;
  const cats = [...new Set((d?.byCategory ?? []).map((x) => x.category))];

  const submit = async () => {
    if (!assess) return;
    setSaving(true);
    try {
      const res = await post<{ updated: number; failed: { error: string }[] }>('/risks/criticality/assess', {
        ids: assess, rationale, ...(level ? { criticality: level } : {}), ...(safety ? { safety_relevant: safety === 'yes' } : {}),
      });
      if (res.failed.length) toast.warning(`${res.updated} assessed, ${res.failed.length} failed`, { description: res.failed[0]?.error });
      else toast.success(`${res.updated} asset${res.updated === 1 ? '' : 's'} assessed`);
      invalidate('assets'); setAssess(null);
    } catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
  };

  return (
    <Page title="Asset Criticality" description="Criticality and safety relevance of OT assets, with dependency counts. Assessments record a rationale on every affected asset.">
      {crit.isError ? <Panel title="Criticality matrix"><ErrorState error={crit.error} onRetry={() => crit.refetch()} /></Panel> : (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <Panel title="Criticality matrix" description="Active assets by criticality and safety relevance. Select a cell to filter the list.">
            {!d ? <Skeleton className="h-56 ots-skeleton" /> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[22rem] text-sm">
                <caption className="sr-only">Asset count by criticality and safety relevance</caption>
                <thead><tr className="text-xs text-muted-foreground"><th scope="col" className="text-left font-normal py-1.5">Criticality</th><th scope="col" className="font-normal">Safety-relevant</th><th scope="col" className="font-normal">Not safety-relevant</th><th scope="col" className="font-normal">Total</th></tr></thead>
                <tbody>
                  {LEVELS.map((c) => (
                    <tr key={c} className="border-t border-border">
                      <th scope="row" className="py-2 text-left font-normal"><SeverityBadge value={c} /></th>
                      {[true, false].map((s) => (
                        <td key={String(s)} className="text-center">
                          <button type="button" disabled={!cell(c, s)} className={cn('min-w-12 rounded-md px-2 py-1 tabular hover:bg-accent disabled:opacity-40', s && cell(c, s) && (c === 'critical' || c === 'high') && 'text-danger font-semibold')}
                            onClick={() => navigate(filterLink('/risks/criticality', { criticality: [c], safety_relevant: s }))}
                            aria-label={`${cell(c, s)} ${humanize(c)} assets that are ${s ? '' : 'not '}safety-relevant`}>{cell(c, s)}</button>
                        </td>
                      ))}
                      <td className="text-center tabular text-muted-foreground">{cell(c, true) + cell(c, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
            {d && cell('unknown', false) + cell('unknown', true) > 0 && <p className="mt-3 text-xs text-warning">{cell('unknown', false) + cell('unknown', true)} asset(s) have unknown criticality — they are not treated as low.</p>}
          </Panel>
          <Panel title="Criticality by category">
            {!d ? <Skeleton className="h-56 ots-skeleton" /> : (
              <Chart type="bar" height={Math.max(220, cats.length * 26)} ariaLabel="Assets by category and criticality"
                series={LEVELS.map((l) => ({ name: humanize(l), data: cats.map((c) => d.byCategory.find((x) => x.category === c && x.criticality === l)?.n ?? 0) }))}
                options={{ chart: { stacked: true }, plotOptions: { bar: { horizontal: true } }, xaxis: { categories: cats }, colors: LEVELS.map((l) => (l === 'unknown' ? severityColor('info') : severityColor(l))), legend: { position: 'top' } }} />
            )}
          </Panel>
        </div>
      )}
      <InlinePanel open={!!assess} onCancel={() => setAssess(null)} title="Criticality assessment"
        description={`Applies to ${assess?.length ?? 0} asset(s). The rationale is added as a note on each asset and recorded in the audit log. Changing criticality invalidates pending approvals bound to these assets.`}
        submitLabel="Apply assessment" busy={saving} disabled={rationale.trim().length < 10 || (!level && !safety)} onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5"><Label htmlFor="ca-level">Criticality</Label><EnumSelect id="ca-level" value={level} onChange={setLevel} options={LEVELS} allowEmpty placeholder="Leave unchanged" /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="ca-safety">Safety relevance</Label>
            <EnumSelect id="ca-safety" value={safety} onChange={setSafety} allowEmpty placeholder="Leave unchanged" options={[{ value: 'yes', label: 'Safety-relevant (SIS or safety function)' }, { value: 'no', label: 'Not safety-relevant' }]} /></div>
          <div className="flex flex-col gap-1.5 sm:col-span-2"><Label htmlFor="ca-rationale">Rationale (required)</Label><Textarea id="ca-rationale" rows={3} value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="e.g. Controls reactor feed; loss causes unsafe state within minutes (BIA 2026)." /></div>
        </div>
      </InlinePanel>
      <ResourceTable resource="assets" stateKey="risks-criticality" columns={COLUMNS} defaultSort="-criticality" rowHref={(r) => `/assets/${r.id}`}
        filters={[{ key: 'criticality' }, { key: 'safety_relevant' }, { key: 'site_id', label: 'Site' }, { key: 'category_id', label: 'Category' }, { key: 'zone_id', label: 'Zone' }, { key: 'owner_id', label: 'Owner' }]}
        exportTitle="Asset criticality assessment"
        bulkActions={[{ label: 'Assess criticality…', icon: ClipboardCheck, perm: 'assets:write', run: (ids) => { setAssess(ids); setLevel(null); setSafety(null); setRationale(''); } }]}
        rowActions={(r) => [
          { label: 'Open asset', icon: Cpu, onSelect: () => navigate(`/assets/${r.id}`) },
          { label: 'Assess criticality…', icon: ClipboardCheck, perm: 'assets:write', onSelect: () => { setAssess([r.id]); setLevel(r.criticality); setSafety(r.safety_relevant ? 'yes' : 'no'); setRationale(''); } },
        ]} />
    </Page>
  );
}
