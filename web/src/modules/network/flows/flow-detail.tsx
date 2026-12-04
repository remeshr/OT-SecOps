import { useState } from 'react';
import { Ban, CheckCircle2, ListPlus, Map as MapIcon, Siren } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fmtBytes, fmtDate, fmtDateTime, fmtNumber, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useRecord, type RecordResult } from '@/hooks/use-resource';
import { Chart, cssVar } from '@/components/app/charts';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { EmptyState } from '@/components/app/states';
import { Pill, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { AssetLink, OriginBadge } from '@/modules/assets/shared';
import { EscalatePanel, type FlowRow } from './flow-actions';
import { useFlowActions } from './flows-page';

interface Stat { day: string; bytes: number; sessions: number; baseline_bytes: number | null }

function compare(stats: Stat[]) {
  if (!stats.length) return null;
  const last7 = stats.slice(-7);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const recent = avg(last7.map((s) => Number(s.bytes)));
  const baseVals = stats.map((s) => s.baseline_bytes).filter((x): x is number => x !== null && x !== undefined).map(Number);
  const baseline = avg(baseVals.slice(-7));
  const sessions = avg(last7.map((s) => Number(s.sessions)));
  const dev = recent !== null && baseline ? ((recent - baseline) / baseline) * 100 : null;
  const peak = stats.reduce((m, s) => (Number(s.bytes) > Number(m.bytes) ? s : m), stats[0]);
  const daysAbove = baseVals.length ? stats.filter((s) => s.baseline_bytes && Number(s.bytes) > Number(s.baseline_bytes) * 1.5).length : null;
  return { recent, baseline, sessions, dev, peak, daysAbove, hasBaseline: baseVals.length > 0 };
}

function TrendTab({ r }: { r: RecordResult<FlowRow> }) {
  const stats: Stat[] = r.related.stats ?? [];
  const c = compare(stats);
  if (!stats.length) {
    return <EmptyState title="No traffic statistics" description={r.data.origin === 'documented' ? 'This flow is documented but has not been observed, so there is no traffic history.' : 'The collector has not reported daily statistics for this flow yet.'} />;
  }
  const cats = stats.map((s) => fmtDate(s.day));
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-3 grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4">
        {[
          { l: 'Avg daily volume (last 7 days)', v: c?.recent !== null && c?.recent !== undefined ? fmtBytes(Math.round(c.recent)) : '—' },
          { l: 'Baseline daily volume', v: c?.hasBaseline && c.baseline ? fmtBytes(Math.round(c.baseline)) : 'No baseline' },
          { l: 'Deviation from baseline', v: c?.dev === null || c?.dev === undefined ? 'Unknown' : `${c.dev > 0 ? '+' : ''}${fmtNumber(c.dev, 0)}%`, tone: c?.dev && Math.abs(c.dev) > 50 ? 'text-warning' : undefined },
          { l: 'Days > 150% of baseline', v: c?.daysAbove === null || c?.daysAbove === undefined ? '—' : String(c.daysAbove), tone: c?.daysAbove ? 'text-warning' : undefined },
        ].map((x) => (
          <div key={x.l} className="rounded-xl border border-border bg-card px-4 py-3"><div className="text-xs text-muted-foreground">{x.l}</div><div className={cn('text-lg font-semibold tabular text-mono mt-1', x.tone)}>{x.v}</div></div>
        ))}
      </div>
      <Panel title="Daily volume vs baseline" description={`${stats.length} days of collector statistics. Baseline is the learned normal daily volume for this flow.`}>
        <Chart type="line" height={280}
          ariaLabel={`Daily bytes for ${r.data.ref} over ${stats.length} days${c?.dev !== null && c?.dev !== undefined ? `, last 7 days ${Math.round(c.dev)}% versus baseline` : ''}`}
          series={[
            { name: 'Observed', type: 'area', data: stats.map((s) => Number(s.bytes)) },
            ...(c?.hasBaseline ? [{ name: 'Baseline', type: 'line', data: stats.map((s) => (s.baseline_bytes === null ? null : Number(s.baseline_bytes))) }] : []),
          ] as any}
          options={{
            xaxis: { categories: cats, tickAmount: Math.min(10, cats.length) },
            yaxis: { labels: { formatter: (v: number) => fmtBytes(Math.round(v)) } },
            stroke: { width: [2, 2], dashArray: [0, 5], curve: 'smooth' },
            fill: { type: ['gradient', 'solid'], gradient: { opacityFrom: 0.3, opacityTo: 0.02 } },
            colors: [cssVar('--chart-1'), cssVar('--muted-foreground')],
            tooltip: { y: { formatter: (v: number) => (v === null || v === undefined ? 'n/a' : fmtBytes(Math.round(v))) } },
            legend: { position: 'top' },
          }} />
      </Panel>
      <Panel title="Sessions per day">
        <Chart type="bar" height={180} ariaLabel={`Sessions per day for ${r.data.ref}`} series={[{ name: 'Sessions', data: stats.map((s) => Number(s.sessions)) }]}
          options={{ xaxis: { categories: cats, tickAmount: Math.min(10, cats.length) }, colors: [cssVar('--chart-2')] }} />
      </Panel>
    </div>
  );
}

export default function FlowDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<FlowRow>('network_flows', id);
  useAiRecordContext(rec.data ? { type: 'network_flows', id, label: `${rec.data.data.ref} ${rec.data.data.src_name ?? rec.data.data.src_ip} → ${rec.data.data.dst_name ?? rec.data.data.dst_ip} ${rec.data.data.protocol}` } : null);
  const [escalate, setEscalate] = useState<string[] | null>(null);
  const { setStatus } = useFlowActions();
  return (
    <>
      <RecordDetail<FlowRow>
        resource="network_flows" id={id}
        title={(f) => `${f.src_name ?? f.src_ip} → ${f.dst_name ?? f.dst_ip}`}
        crumbs={(f) => [{ title: f.ref }]}
        eyebrow={(f) => <span className="inline-flex flex-wrap gap-x-2"><span className="font-mono text-xs">{f.ref}</span><span>·</span><span>{f.protocol}{f.port ? `/${f.port}` : ''} ({f.transport.toUpperCase()})</span>{f.site_name && <><span>·</span><span>{f.site_name}</span></>}</span>}
        badges={(f) => <><StatusBadge value={f.approval_status} /><OriginBadge origin={f.origin} />{f.unusual && <StatusBadge value="flagged" label="Unusual" tone="warn" />}{!f.in_baseline && <Pill tone="warn" icon={false}>Not in baseline</Pill>}</>}
        status={(f) => <StatusBadge value={f.approval_status} />}
        lastObserved={(f) => (f.origin === 'observed' ? f.last_seen : null)}
        actions={(r) => {
          const f = r.data;
          if (!r.permissions.write) return <Button variant="outline" onClick={() => navigate(`/network/map?focus=${f.src_asset_id ?? f.dst_asset_id ?? ''}`)}><MapIcon className="size-4" />Show on map</Button>;
          return (
            <>
              {(f.src_asset_id || f.dst_asset_id) && <Button variant="outline" onClick={() => navigate(`/network/map?focus=${f.src_asset_id ?? f.dst_asset_id}`)}><MapIcon className="size-4" />Show on map</Button>}
              <Button variant="outline" onClick={() => setStatus(f, { in_baseline: !f.in_baseline }, f.in_baseline ? 'Removed from baseline' : 'Added to baseline')}><ListPlus className="size-4" />{f.in_baseline ? 'Remove from baseline' : 'Add to baseline'}</Button>
              {f.approval_status !== 'unapproved' && <Button variant="outline" onClick={() => setStatus(f, { approval_status: 'unapproved' }, 'Marked unapproved')}><Ban className="size-4" />Mark unapproved</Button>}
              <Button variant="outline" onClick={() => setEscalate([f.id])}><Siren className="size-4" />Escalate</Button>
              {f.approval_status !== 'approved' && <Button onClick={() => setStatus(f, { approval_status: 'approved' }, 'Flow approved')}><CheckCircle2 className="size-4" />Approve</Button>}
            </>
          );
        }}
        summary={() => <EscalatePanel ids={escalate} onClose={() => setEscalate(null)} onDone={() => rec.refetch()} />}
        tabs={[
          { key: 'overview', label: 'Overview', render: (r) => {
            const f = r.data;
            return (
              <div className="grid gap-5 lg:grid-cols-2">
                <Panel title="Endpoints">
                  <FieldList items={[
                    { label: 'Source', value: f.src_asset_id ? <AssetLink id={f.src_asset_id} name={f.src_name} /> : <span className="text-warning">Unknown device</span> },
                    { label: 'Source IP', value: <span className="font-mono text-xs">{f.src_ip}</span> },
                    { label: 'Source zone', value: f.src_zone_name },
                    { label: 'Destination', value: f.dst_asset_id ? <AssetLink id={f.dst_asset_id} name={f.dst_name} /> : <span className="text-warning">Unknown device</span> },
                    { label: 'Destination IP', value: <span className="font-mono text-xs">{f.dst_ip}</span> },
                    { label: 'Destination zone', value: f.dst_zone_name },
                    { label: 'Highest criticality involved', value: <SeverityBadge value={f.max_criticality} /> },
                    { label: 'Conduit', value: f.conduit_id ? <Link className="hover:text-primary" to={`/network/zones/conduits/${f.conduit_id}`}>{f.conduit_name}</Link> : f.src_zone_name !== f.dst_zone_name ? <span className="text-warning">Crosses zones without a documented conduit</span> : 'Within one zone' },
                  ]} />
                </Panel>
                <Panel title="Communication">
                  <FieldList items={[
                    { label: 'Protocol', value: f.protocol },
                    { label: 'Port / transport', value: <span className="font-mono text-xs">{f.port ?? '—'} / {f.transport}</span> },
                    { label: 'Direction', value: f.direction === 'bidirectional' ? 'Bidirectional' : 'Unidirectional' },
                    { label: 'Origin', value: <OriginBadge origin={f.origin} /> },
                    { label: 'First seen', value: f.origin === 'observed' ? fmtDateTime(f.first_seen) : 'Not observed' },
                    { label: 'Last seen', value: f.origin === 'observed' ? `${fmtDateTime(f.last_seen)} (${fmtRelative(f.last_seen)})` : 'Not observed' },
                    { label: 'Total volume', value: f.bytes_total ? fmtBytes(f.bytes_total) : null },
                    { label: 'Packets', value: f.packets_total ? fmtNumber(f.packets_total) : null },
                    { label: 'Sessions (24h)', value: f.sessions_24h ?? null },
                    { label: 'Baseline', value: f.in_baseline ? 'Part of the learned baseline' : <span className="text-warning">Not part of the baseline</span> },
                    { label: 'Unusual behaviour', value: f.unusual ? <span className="text-warning">{f.unusual_reason ?? 'Flagged'}</span> : 'None detected', wide: true },
                  ]} />
                </Panel>
              </div>
            );
          } },
          { key: 'trend', label: 'Trend & baseline', count: (r) => r.related.stats?.length, render: (r) => <TrendTab r={r} /> },
          { key: 'segmentation', label: 'Segmentation', count: (r) => r.related.deviations?.length, render: (r) => (
            <RelatedList title="Policy deviations caused by this flow" rows={r.related.deviations} href={(d) => `/network/segmentation/${d.id}`}
              empty="This flow does not violate any active segmentation policy."
              columns={[
                { key: 'ref', label: 'Deviation', render: (d) => <span className="flex flex-col"><span className="font-medium">{d.title}</span><span className="font-mono text-xs text-muted-foreground">{d.ref}</span></span> },
                { key: 'severity', label: 'Severity', render: (d) => <SeverityBadge value={d.severity} /> },
                { key: 'status', label: 'Status', render: (d) => <StatusBadge value={d.status} /> },
              ]} />
          ) },
        ]}
      />
    </>
  );
}
