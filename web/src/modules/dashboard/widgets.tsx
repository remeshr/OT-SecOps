import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, ArchiveRestore, Bot, CalendarClock, CheckCircle2, ClipboardCheck, Cpu, FileWarning, GitCompareArrows, RefreshCw, ShieldAlert, Siren, Sparkles, Wrench,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, post } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { filterLink } from '@/lib/list-state';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Chart, cssVar, severityColor, SEVERITY_ORDER } from '@/components/app/charts';
import { AnimatedNumber } from '@/components/app/kpi-card';
import { Pill, SafetyBadge, ScoreBar, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { DashboardData, Period, WidgetSize } from './types';
import { MeterRow, StatTile, useWidgetMotion, WidgetCard, WidgetEmpty } from './widget-card';

export interface WidgetProps { data: DashboardData; size: WidgetSize; index: number; animate: boolean; period: Period }
export interface WidgetDef {
  key: string;
  title: string;
  description: string;
  /** Any of these permissions makes the widget available. */
  perms: string[];
  defaultSize: WidgetSize;
  render: (p: WidgetProps) => ReactNode;
}

const OPEN_VULN = ['open', 'triaged', 'in_remediation', 'mitigated'];
const sevRank = (s: string) => { const i = SEVERITY_ORDER.indexOf(s); return i === -1 ? 99 : i; };

// ---------------------------------------------------------------- Security posture
function PostureWidget({ data, size, index, animate }: WidgetProps) {
  const { posture, series, days, snapshots, deltas } = data;
  const { visible } = useWidgetMotion();
  const wide = size === 'lg' || size === 'xl';
  const s = series.posture_score ?? [];
  const recorded = s.filter((v) => v !== null).length;
  const d = deltas.posture_score;
  return (
    <WidgetCard id="w-posture" title="Security posture" size={size} index={index} animate={animate} minH={wide ? 380 : 340}
      definition={<><p>{posture.method}</p><p>Each component is a ratio of records meeting a criterion. Components without data are excluded and listed below — they are never assumed healthy.</p></>}
      links={[{ label: 'Executive posture report', href: '/reports/preview/executive_posture' }]}>
      <div className={cn('grid gap-5', wide && 'md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]')}>
        <div className="flex flex-col gap-2">
          <div className="flex items-end gap-2">
            <span className="text-4xl font-semibold tracking-tight text-mono"><AnimatedNumber value={posture.score} /></span>
            {posture.score !== null && <span className="text-muted-foreground mb-1">/ 100</span>}
          </div>
          <p className="text-xs text-muted-foreground">
            {posture.score === null ? 'No component has data for this scope, so no score is shown.'
              : d?.value != null ? <>{d.value > 0 ? '+' : ''}{d.value} pts vs {data.comparison.key === 'yoy' ? 'same date last year' : 'start of period'} ({fmtDate(d.previousDay)})</>
              : d?.reason ?? 'No comparison data'}
          </p>
          {posture.excluded.length > 0 && (
            <div className="rounded-md border border-warning/25 bg-warning-soft px-2.5 py-2 text-xs text-warning">
              <span className="font-medium">Excluded (no data):</span> {posture.excluded.join(', ')}
            </div>
          )}
          {wide && (
            <div className="mt-1 min-h-36">
              {snapshots.scoped ? <p className="text-xs text-muted-foreground">Trend not shown for a site-scoped view — snapshots are recorded organisation-wide.</p>
                : recorded < 2 ? <p className="text-xs text-muted-foreground">Not enough recorded daily snapshots for a trend yet ({recorded} recorded in this period). Gaps are never filled in.</p>
                : visible && (
                  <Chart type="area" height={150} ariaLabel={`Posture score trend, ${recorded} recorded days`} animate={animate}
                    series={[{ name: 'Posture score', data: s }]}
                    options={{
                      xaxis: { categories: days, type: 'datetime', labels: { datetimeUTC: false, style: { fontSize: '10px' } } },
                      yaxis: { min: 0, max: 100, tickAmount: 2, labels: { style: { fontSize: '10px' } } },
                      fill: { type: 'gradient', gradient: { opacityFrom: 0.3, opacityTo: 0.02 } },
                      tooltip: { x: { format: 'dd MMM yyyy' } },
                    }} />
                )}
            </div>
          )}
        </div>
        <ul className="flex flex-col divide-y divide-border" aria-label="Posture score components">
          {posture.components.map((c) => (
            <li key={c.key} className="py-2 first:pt-0">
              <div className="flex items-center justify-between gap-2 text-[0.8125rem]">
                <Tooltip>
                  <TooltipTrigger asChild><span tabIndex={0} className="truncate underline decoration-dotted decoration-muted-foreground/40 underline-offset-2">{c.label}</span></TooltipTrigger>
                  <TooltipContent className="max-w-xs">{c.explanation}</TooltipContent>
                </Tooltip>
                <span className="text-[0.6875rem] text-muted-foreground shrink-0">weight {c.weight}%</span>
              </div>
              <div className="flex items-center gap-3 mt-1">
                <div className="flex-1"><ScoreBar value={c.score} /></div>
                <span className="text-[0.6875rem] text-muted-foreground tabular w-24 text-right shrink-0">
                  {c.score === null ? 'excluded' : `${fmtNumber(c.numerator, 1)} / ${fmtNumber(c.denominator)}`}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Asset distribution
function AssetDistribution({ data, size, index, animate }: WidgetProps) {
  const [tab, setTab] = useState<'category' | 'site'>('category');
  const cats: any[] = data.widgets.assetsByCategory ?? [];
  const sites: any[] = data.widgets.assetsBySite ?? [];
  const rows = tab === 'category' ? cats.slice(0, 8) : sites.slice(0, 8);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const total = cats.reduce((s, r) => s + r.value, 0);
  return (
    <WidgetCard id="w-assets" title="Asset distribution" size={size} index={index} animate={animate}
      definition="Non-retired assets in scope, by asset category or by site. Each bar opens the matching filtered inventory."
      links={[{ label: 'All assets', href: '/assets' }, { label: 'Lifecycle', href: '/assets/lifecycle' }]}
      actions={
        <div className="inline-flex rounded-md border border-input overflow-hidden text-xs" role="group" aria-label="Group assets by">
          {(['category', 'site'] as const).map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)} className={cn('h-7 px-2.5 hover:bg-accent', tab === t && 'bg-accent text-primary font-medium', t === 'site' && 'border-s border-input')}>
              {t === 'category' ? 'Category' : 'Site'}
            </button>
          ))}
        </div>
      }>
      {!total ? <WidgetEmpty icon={<Cpu />} title="No assets in scope" description="Assets appear once collectors observe them or an inventory is imported." /> : (
        <>
          <p className="text-xs text-muted-foreground"><span className="text-mono font-semibold text-base tabular me-1">{fmtNumber(total)}</span>assets in scope</p>
          <div className="flex flex-col gap-1">
            {rows.map((r) => (
              <MeterRow key={r.id ?? r.label} label={r.label} value={r.value} max={max}
                href={tab === 'category' ? (r.id ? filterLink('/assets', { category_id: [r.id] }) : '/assets') : filterLink('/assets', { site_id: [r.id] })}
                sub={tab === 'site' && r.critical ? `${fmtNumber(r.critical)} critical` : undefined} />
            ))}
          </div>
        </>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Vulnerability severity & ageing
function VulnAgeing({ data, size, index, animate }: WidgetProps) {
  const { visible } = useWidgetMotion();
  const sev: any[] = [...(data.widgets.vulnSeverity ?? [])].sort((a, b) => sevRank(a.label) - sevRank(b.label));
  const ageing: any[] = [...(data.widgets.vulnAgeing ?? [])].sort((a, b) => sevRank(a.severity) - sevRank(b.severity));
  const total = sev.reduce((s, r) => s + r.value, 0);
  const overdue = ageing.reduce((s, r) => s + (r.overdue ?? 0), 0);
  const buckets = [['d0_30', '0–30 d'], ['d31_90', '31–90 d'], ['d91_180', '91–180 d'], ['d180_plus', '180+ d']] as const;
  const series = useMemo(() => ageing.map((r) => ({ name: humanize(r.severity), data: buckets.map(([k]) => r[k] ?? 0) })), [data.widgets.vulnAgeing]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <WidgetCard id="w-vulns" title="Vulnerability severity & remediation ageing" size={size} index={index} animate={animate} minH={340}
      definition={<><p>Open findings (open, triaged, in remediation, mitigated) by severity. Ageing counts unresolved findings (excluding mitigated) by time since first detection.</p><p>Overdue = past the remediation due date.</p></>}
      links={[{ label: 'Prioritisation', href: '/vulnerabilities/prioritisation' }, { label: 'Overdue findings', href: filterLink('/vulnerabilities', { overdue: true }) }]}>
      {!total ? <WidgetEmpty icon={<ShieldAlert />} title="No open vulnerabilities in scope" description="Findings appear from passive detection, assessments and vendor advisory matching." /> : (
        <>
          <div className="flex flex-wrap gap-2">
            {sev.map((s) => (
              <Link key={s.label} to={filterLink('/vulnerabilities', { severity: [s.label], status: OPEN_VULN })} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 hover:border-primary/40">
                <SeverityBadge value={s.label} /><span className="text-sm font-semibold tabular">{fmtNumber(s.value)}</span>
              </Link>
            ))}
            {overdue > 0 && <Link to={filterLink('/vulnerabilities', { overdue: true })} className="ms-auto"><Pill tone="bad">{fmtNumber(overdue)} overdue</Pill></Link>}
          </div>
          <div className="min-h-52">
            {visible && (
              <Chart type="bar" height={210} animate={animate} ariaLabel={`Open findings by age bucket and severity. ${series.map((s) => `${s.name}: ${s.data.join(', ')}`).join('; ')}`}
                series={series}
                options={{
                  chart: { stacked: true },
                  colors: ageing.map((r) => severityColor(r.severity)),
                  xaxis: { categories: buckets.map(([, l]) => l) },
                  yaxis: { labels: { formatter: (v: number) => String(Math.round(v)) } },
                  legend: { position: 'bottom' },
                  plotOptions: { bar: { columnWidth: '42%' } },
                }} />
            )}
          </div>
        </>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Patch readiness & deployments
const LIFECYCLE = ['available', 'under_review', 'testing', 'approved', 'deploying', 'deployed', 'rejected'];
function PatchStatus({ data, size, index, animate, period }: WidgetProps) {
  const pipeline: any[] = data.widgets.patchReadiness ?? [];
  const deps: any[] = data.widgets.deploymentStatus ?? [];
  const compat: any[] = data.widgets.patchCompatibility ?? [];
  const pmax = Math.max(1, ...pipeline.map((r) => r.value));
  const dTotal = deps.reduce((s, r) => s + r.value, 0);
  const simulated = deps.reduce((s, r) => s + (r.simulated ?? 0), 0);
  const untested = compat.find((c) => c.label === 'untested')?.value ?? 0;
  return (
    <WidgetCard id="w-patches" title="Patch readiness & deployment status" size={size} index={index} animate={animate}
      definition={<><p>Pipeline: updates by lifecycle stage (superseded excluded). An update cannot be approved without compatibility evidence.</p><p>Deployments: created in the selected period, by status. Success is only shown when confirmed by the executing system or engineer.</p></>}
      links={[{ label: 'Updates', href: '/patches' }, { label: 'Deployments', href: '/patches/deployments' }]}>
      {!pipeline.length && !deps.length ? <WidgetEmpty icon={<Wrench />} title="No updates tracked yet" description="Vendor advisories and imported patch catalogues populate the update pipeline." /> : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h4 className="text-xs font-medium text-muted-foreground mb-1.5">Update pipeline</h4>
            <div className="flex flex-col gap-0.5">
              {LIFECYCLE.map((l) => { const v = pipeline.find((p) => p.label === l)?.value ?? 0; return v ? <MeterRow key={l} label={humanize(l)} value={v} max={pmax} href={filterLink('/patches', { lifecycle: [l] })} tone={l === 'rejected' ? 'bg-danger/70' : l === 'deployed' ? 'bg-success/70' : 'bg-primary/70'} /> : null; })}
            </div>
            {untested > 0 && <p className="text-[0.6875rem] text-warning mt-1.5">{fmtNumber(untested)} active update(s) have no compatibility test yet.</p>}
          </div>
          <div>
            <h4 className="text-xs font-medium text-muted-foreground mb-1.5">Deployments ({period})</h4>
            {!dTotal ? <p className="text-xs text-muted-foreground">No deployments created in this period.</p> : (
              <ul className="flex flex-col gap-1.5">
                {deps.sort((a, b) => b.value - a.value).map((d) => (
                  <li key={d.label}>
                    <Link to={filterLink('/patches/deployments', { status: [d.label] })} className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 -mx-1.5 hover:bg-accent/60">
                      <StatusBadge value={d.label} /><span className="text-sm tabular font-medium">{fmtNumber(d.value)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {simulated > 0 && <p className="text-[0.6875rem] text-warning mt-1.5">{fmtNumber(simulated)} simulated in demo mode — nothing was installed.</p>}
          </div>
        </div>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Risk heatmap
const LIK = ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'];
const IMP = ['Negligible', 'Minor', 'Moderate', 'Major', 'Severe'];
function RiskHeatmap({ data, size, index, animate }: WidgetProps) {
  const cells: any[] = data.widgets.riskHeatmap ?? [];
  const t = data.widgets.riskThresholds ?? { critical: 15, high: 10, medium: 5 };
  const total = cells.reduce((s, c) => s + c.value, 0);
  const band = (score: number) => (score >= t.critical ? ['bg-danger/80 text-white', 'Critical'] : score >= t.high ? ['bg-[color-mix(in_oklab,var(--sev-high)_70%,transparent)] text-white', 'High'] : score >= t.medium ? ['bg-warning-soft text-warning', 'Medium'] : ['bg-success-soft text-success', 'Low']);
  const OPEN = ['identified', 'open', 'treatment_in_progress', 'accepted'];
  return (
    <WidgetCard id="w-risk" title="Risk heatmap" size={size} index={index} animate={animate} minH={340}
      definition={<><p>Open risks (not closed) by inherent likelihood × impact on a 1–5 scale. Cell shading uses the organisation’s rating thresholds (critical ≥ {t.critical}, high ≥ {t.high}, medium ≥ {t.medium}).</p><p>Inherent values are used so each cell opens exactly the same set of risks; residual ratings are shown on the risk register.</p></>}
      links={[{ label: 'Risk register', href: '/risks' }, { label: 'Mitigation plans', href: '/risks/mitigation' }]}>
      {!total ? <WidgetEmpty icon={<AlertTriangle />} title="No open risks recorded" description="Add risks to the register or run a risk assessment." /> : (
        <div className="flex gap-2">
          <div className="flex items-center"><span className="text-[0.6875rem] text-muted-foreground [writing-mode:vertical-rl] rotate-180">Likelihood →</span></div>
          <div className="flex-1 min-w-0">
            <table className="w-full border-separate border-spacing-1 table-fixed" aria-label="Risk heatmap: rows are likelihood 5 to 1, columns impact 1 to 5">
              <tbody>
                {[5, 4, 3, 2, 1].map((l) => (
                  <tr key={l}>
                    <th scope="row" className="w-6 text-[0.6875rem] font-normal text-muted-foreground text-right pe-1"><abbr title={LIK[l - 1]} className="no-underline">{l}</abbr></th>
                    {[1, 2, 3, 4, 5].map((i) => {
                      const v = cells.find((c) => c.likelihood === l && c.impact === i)?.value ?? 0;
                      const [cls, name] = band(l * i);
                      const label = `Likelihood ${l} (${LIK[l - 1]}), impact ${i} (${IMP[i - 1]}): ${v} risk${v === 1 ? '' : 's'}, ${name} band`;
                      return (
                        <td key={i} className="p-0">
                          {v ? (
                            <Link to={filterLink('/risks', { likelihood: [l], impact: [i], status: OPEN })} aria-label={label} title={label}
                              className={cn('flex h-10 items-center justify-center rounded-md text-sm font-semibold tabular hover:ring-2 hover:ring-primary/50 focus-visible:outline-2', cls)}>{v}</Link>
                          ) : (
                            <div aria-label={label} title={label} className={cn('h-10 rounded-md opacity-35', cls.split(' ')[0])} />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr>
                  <td />
                  {[1, 2, 3, 4, 5].map((i) => <td key={i} className="text-center text-[0.6875rem] text-muted-foreground"><abbr title={IMP[i - 1]} className="no-underline">{i}</abbr></td>)}
                </tr>
              </tbody>
            </table>
            <div className="text-center text-[0.6875rem] text-muted-foreground">Impact →</div>
          </div>
        </div>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Top exposed critical assets
function TopExposed({ data, size, index, animate }: WidgetProps) {
  const rows: any[] = data.widgets.topExposed ?? [];
  return (
    <WidgetCard id="w-exposed" title="Top exposed critical assets" size={size} index={index} animate={animate}
      definition="Critical and high-criticality assets with open vulnerabilities, ranked by an exposure indicator: critical vulns ×10, other open vulns ×2, +15 critical / +8 high criticality, +10 safety-relevant. The ranking is an ordering aid, not a risk score."
      links={[{ label: 'Affected assets', href: filterLink('/vulnerabilities/affected-assets', { criticality: ['critical', 'high'], status: ['affected'] }) }]}>
      {!rows.length ? <WidgetEmpty icon={<CheckCircle2 />} title="No critical assets with open vulnerabilities" description="No critical or high-criticality asset in scope currently has an open finding." /> : (
        <ul className="flex flex-col divide-y divide-border -my-1">
          {rows.slice(0, size === 'sm' ? 5 : 7).map((a) => (
            <li key={a.id} className="py-2 flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <Link to={`/assets/${a.id}`} className="font-medium text-[0.8125rem] text-mono hover:text-primary truncate block">{a.name}</Link>
                <div className="text-[0.6875rem] text-muted-foreground truncate">{a.ref} · {[a.category_name, a.site_name, a.zone_name].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {a.safety_relevant && <SafetyBadge value />}
                <SeverityBadge value={a.criticality} />
              </div>
              <div className="text-right shrink-0 w-24">
                <div className="text-xs tabular"><span className="font-semibold">{a.vuln_count}</span> vulns{a.critical_vuln_count ? <span className="text-danger"> · {a.critical_vuln_count} crit</span> : null}</div>
                <div className="text-[0.6875rem] text-muted-foreground tabular">{a.open_alerts ? `${a.open_alerts} open alert${a.open_alerts === 1 ? '' : 's'}` : 'No open alerts'}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Network communication overview
function NetworkWidget({ data, size, index, animate }: WidgetProps) {
  const n = data.widgets.network ?? { flows: 0 };
  const protocols: any[] = data.widgets.protocols ?? [];
  const pmax = Math.max(1, ...protocols.map((p) => p.value));
  return (
    <WidgetCard id="w-network" title="Network communication overview" size={size} index={index} animate={animate}
      definition={<><p>Known communication flows in scope by approval status. Unusual = deviates from the learned baseline. Documented flows are recorded manually rather than observed by a collector.</p></>}
      links={[{ label: 'Flows', href: '/network/flows' }, { label: 'Segmentation', href: '/network/segmentation' }, { label: 'Network map', href: '/network/map' }]}>
      {!n.flows ? <WidgetEmpty icon={<GitCompareArrows />} title="No communication flows known" description="Flows are learned passively by plant collectors or documented manually." /> : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <StatTile label="Approved" value={n.approved} tone="good" href={filterLink('/network/flows', { approval_status: ['approved'] })} />
            <StatTile label="Unreviewed" value={n.unreviewed} tone="warn" href={filterLink('/network/flows', { approval_status: ['unreviewed'] })} />
            <StatTile label="Unapproved" value={n.unapproved} tone="bad" href={filterLink('/network/flows', { approval_status: ['unapproved', 'escalated'] })} />
            <StatTile label="Unusual" value={n.unusual} tone="warn" href={filterLink('/network/flows', { unusual: true })} />
          </div>
          <div>
            <h4 className="text-xs font-medium text-muted-foreground mb-1">Protocol mix ({fmtNumber(n.flows)} flows, {fmtNumber(n.protocols)} protocols)</h4>
            <div className={cn('grid gap-x-5', size !== 'sm' && 'sm:grid-cols-2')}>
              {protocols.map((p) => <MeterRow key={p.label} label={p.label} value={p.value} max={pmax} href={filterLink('/network/flows', { protocol: [p.label] })} tone="bg-[var(--chart-2)]" />)}
            </div>
          </div>
          {n.documented > 0 && <p className="text-[0.6875rem] text-muted-foreground">{fmtNumber(n.documented)} flow(s) are documented, not observed.</p>}
        </>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Alerts & incidents trend
function AlertsTrend({ data, size, index, animate }: WidgetProps) {
  const { visible } = useWidgetMotion();
  const trend: any[] = data.widgets.alertTrend ?? [];
  const unit = data.widgets.alertTrendUnit ?? 'day';
  const totals = data.widgets.alertTotals ?? {};
  const hasInc = trend.some((t) => t.incidents !== null);
  const sum = trend.reduce((s, t) => s + t.alerts, 0);
  return (
    <WidgetCard id="w-alerts" title="Alerts & incidents trend" size={size} index={index} animate={animate} minH={360}
      definition={<><p>Alerts by first-seen {unit}, with the critical/high subset{hasInc ? ', and incidents by detection date' : ''}. Every alert is counted, so zero means no alerts were raised.</p></>}
      links={[{ label: 'Alerts', href: '/threats/alerts' }, ...(hasInc ? [{ label: 'Incidents', href: '/incidents' }] : [])]}>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <StatTile label="Open alerts" value={totals.open} href={filterLink('/threats/alerts', { status: ['new', 'acknowledged', 'investigating', 'escalated'] })} />
        <StatTile label="Untriaged (new)" value={totals.untriaged} tone="warn" href={filterLink('/threats/alerts', { status: ['new'] })} />
        <StatTile label="Open critical" value={totals.open_critical} tone="bad" href={filterLink('/threats/alerts', { severity: ['critical'], status: ['new', 'acknowledged', 'investigating', 'escalated'] })} />
        {hasInc ? <StatTile label="Open incidents" value={data.widgets.openIncidents} tone="warn" href="/incidents" /> : <StatTile label={`Alerts this period`} value={sum} />}
      </div>
      <div className="min-h-56">
        {!sum && !trend.some((t) => t.incidents) ? <p className="text-xs text-muted-foreground py-8 text-center">No alerts or incidents in the selected period.</p> : visible && (
          <Chart type="line" height={220} animate={animate} ariaLabel={`Alerts per ${unit}: ${sum} in total over the period`}
            series={[
              { name: 'All alerts', type: 'column', data: trend.map((t) => t.alerts) },
              { name: 'Critical / high', type: 'column', data: trend.map((t) => t.high) },
              ...(hasInc ? [{ name: 'Incidents', type: 'line', data: trend.map((t) => t.incidents) }] : []),
            ] as any}
            options={{
              colors: [cssVar('--chart-1'), cssVar('--sev-high'), cssVar('--chart-4')],
              xaxis: { categories: trend.map((t) => t.day), type: 'datetime', labels: { datetimeUTC: false, style: { fontSize: '10px' } } },
              yaxis: { labels: { formatter: (v: number) => String(Math.round(v)) } },
              stroke: { width: [0, 0, 2.5], curve: 'smooth' },
              tooltip: { shared: true, intersect: false, x: { format: unit === 'week' ? "'Week of' dd MMM" : 'dd MMM yyyy' } },
              legend: { position: 'bottom' },
              plotOptions: { bar: { columnWidth: trend.length > 40 ? '80%' : '55%' } },
            }} />
        )}
      </div>
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- Lists
function ListShell({ children }: { children: ReactNode }) { return <ul className="flex flex-col divide-y divide-border -my-1">{children}</ul>; }

function Maintenance({ data, size, index, animate }: WidgetProps) {
  const rows: any[] = data.widgets.maintenance ?? [];
  return (
    <WidgetCard id="w-maint" title="Upcoming maintenance windows" size={size} index={index} animate={animate}
      definition="Maintenance, shutdown and blackout windows that have not ended, shown in each site’s local timezone. Blackout windows block deployments."
      links={[{ label: 'Maintenance calendar', href: '/patches/windows' }]}>
      {!rows.length ? <WidgetEmpty icon={<CalendarClock />} title="No upcoming windows" description="Schedule maintenance windows so approved changes can be planned safely." /> : (
        <ListShell>
          {rows.map((w) => (
            <li key={w.id} className="py-2 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[0.8125rem] font-medium text-mono truncate">{w.title}</div>
                <div className="text-[0.6875rem] text-muted-foreground">
                  {fmtDateTime(w.starts_at, w.site_timezone || undefined, true)} → {fmtDateTime(w.ends_at, w.site_timezone || undefined)}
                </div>
                <div className="text-[0.6875rem] text-muted-foreground truncate">{w.site_name} · {fmtNumber(w.approved_change_count ?? 0)} approved change(s)</div>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <Pill tone={w.kind === 'blackout' ? 'bad' : w.kind === 'shutdown' ? 'warn' : 'info'} icon={false}>{humanize(w.kind)}</Pill>
                <StatusBadge value={w.status} />
              </div>
            </li>
          ))}
        </ListShell>
      )}
    </WidgetCard>
  );
}

function Approvals({ data, size, index, animate }: WidgetProps) {
  const rows: any[] = data.widgets.approvals ?? [];
  const total = data.widgets.approvalsPending ?? rows.length;
  return (
    <WidgetCard id="w-approvals" title="Pending approvals" size={size} index={index} animate={animate}
      definition="Approval requests awaiting a decision in scope (oldest first). Approvals bind to the exact plan; changing the plan invalidates them."
      links={[{ label: `Approval inbox${total > rows.length ? ` (${fmtNumber(total)})` : ''}`, href: '/tasks/approvals' }]}>
      {!rows.length ? <WidgetEmpty icon={<ClipboardCheck />} title="Nothing awaiting approval" /> : (
        <ListShell>
          {rows.map((a) => {
            const expiring = a.expires_at && new Date(a.expires_at).getTime() - Date.now() < 2 * 86400_000;
            return (
              <li key={a.id} className="py-2">
                <Link to={`/tasks/approvals?approval=${a.id}`} className="block hover:text-primary">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[0.8125rem] font-medium text-mono truncate">{a.title}</span>
                    <span className="text-[0.6875rem] text-muted-foreground shrink-0">{fmtRelative(a.created_at)}</span>
                  </div>
                  <div className="text-[0.6875rem] text-muted-foreground truncate">
                    {a.ref} · {humanize(a.subject_type)} · {a.current_stage_name ?? 'Stage —'}{a.site_name ? ` · ${a.site_name}` : ''}
                    {expiring && <span className="text-warning"> · expires {fmtRelative(a.expires_at)}</span>}
                  </div>
                </Link>
              </li>
            );
          })}
        </ListShell>
      )}
    </WidgetCard>
  );
}

function ConfigChanges({ data, size, index, animate }: WidgetProps) {
  const rows: any[] = data.widgets.configChanges ?? [];
  return (
    <WidgetCard id="w-config" title="Recent configuration changes" size={size} index={index} animate={animate}
      definition="Most recent detected configuration changes in scope. Authorisation shows whether the change is linked to an approved change request; unknown is not treated as authorised."
      links={[{ label: 'All changes', href: '/configuration/changes' }, { label: 'Unauthorised', href: filterLink('/configuration/changes', { authorised: ['unauthorised'] }) }]}>
      {!rows.length ? <WidgetEmpty icon={<FileWarning />} title="No configuration changes detected" /> : (
        <ListShell>
          {rows.map((c) => (
            <li key={c.id} className="py-2 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[0.8125rem] text-mono truncate">{c.summary}</div>
                <div className="text-[0.6875rem] text-muted-foreground truncate">
                  {c.asset_id ? <Link to={`/assets/${c.asset_id}`} className="hover:text-primary">{c.asset_name}</Link> : c.asset_name} · {c.site_name ?? '—'} · {fmtRelative(c.detected_at)}
                </div>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <StatusBadge value={c.authorised} />
                <StatusBadge value={c.status} />
              </div>
            </li>
          ))}
        </ListShell>
      )}
    </WidgetCard>
  );
}

function Advisories({ data, size, index, animate }: WidgetProps) {
  const rows: any[] = data.widgets.advisories ?? [];
  return (
    <WidgetCard id="w-adv" title="Vendor advisory feed" size={size} index={index} animate={animate}
      definition="Latest published ICS vendor advisories with the number of inventory assets matched by vendor and product. Matches need review before being treated as confirmed exposure."
      links={[{ label: 'All advisories', href: '/patches/advisories' }]}>
      {!rows.length ? <WidgetEmpty icon={<Siren />} title="No advisories imported" description="Enable the vendor advisory feed in Integrations." /> : (
        <ListShell>
          {rows.map((a) => (
            <li key={a.id} className="py-2">
              <Link to={`/patches/advisories/${a.id}`} className="block hover:text-primary">
                <div className="flex items-center gap-2">
                  <SeverityBadge value={a.severity} />
                  <span className="text-[0.8125rem] font-medium text-mono truncate flex-1">{a.title}</span>
                </div>
                <div className="text-[0.6875rem] text-muted-foreground truncate mt-0.5">
                  {a.vendor} · {a.advisory_id} · {fmtDate(a.published_at)} · {a.matched_asset_count ? <span className="text-warning">{a.matched_asset_count} matched asset(s)</span> : 'no inventory match'} · {humanize(a.review_status)}
                </div>
              </Link>
            </li>
          ))}
        </ListShell>
      )}
    </WidgetCard>
  );
}

function Backups({ data, size, index, animate }: WidgetProps) {
  const b = data.widgets.backups;
  const tests: any[] = data.widgets.restoreTests ?? [];
  const pct = (n: number) => (b?.total ? Math.round((n / b.total) * 100) : null);
  return (
    <WidgetCard id="w-backups" title="Backup & restore-test status" size={size} index={index} animate={animate}
      definition={<><p><b>Backup completed</b>: the latest backup job succeeded. <b>Restore verified</b>: a restore test passed. They are reported separately — a completed backup is not evidence that it can be restored.</p><p>Unknown status is not counted as healthy.</p></>}
      links={[{ label: 'Backup status', href: '/backups/status' }, { label: 'Restore testing', href: '/backups/restore-tests' }]}>
      {!b?.total ? <WidgetEmpty icon={<ArchiveRestore />} title="No backups recorded" description="Connect a backup platform or record backups for critical assets." /> : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-border p-3">
              <div className="text-[0.6875rem] text-muted-foreground">Backup completed</div>
              <div className="text-xl font-semibold tabular text-mono">{fmtNumber(b.succeeded)}<span className="text-xs text-muted-foreground font-normal"> / {fmtNumber(b.total)}</span></div>
              <ScoreBar value={pct(b.succeeded)} />
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-[0.6875rem] text-muted-foreground">Restore verified</div>
              <div className="text-xl font-semibold tabular text-mono">{fmtNumber(b.restore_verified)}<span className="text-xs text-muted-foreground font-normal"> / {fmtNumber(b.total)}</span></div>
              <ScoreBar value={pct(b.restore_verified)} />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Link to={filterLink('/backups/status', { status: ['failed'] })}><Pill tone={b.failed ? 'bad' : 'neutral'}>{fmtNumber(b.failed)} failed</Pill></Link>
            <Link to={filterLink('/backups/status', { status: ['stale', 'missing'] })}><Pill tone={b.stale ? 'warn' : 'neutral'}>{fmtNumber(b.stale)} stale / missing</Pill></Link>
            <Link to={filterLink('/backups/status', { status: ['unknown'] })}><Pill tone="neutral">{fmtNumber(b.unknown)} unknown</Pill></Link>
            <Link to={filterLink('/backups/status', { restore_status: ['not_tested'] })}><Pill tone={b.restore_not_tested ? 'warn' : 'neutral'}>{fmtNumber(b.restore_not_tested)} never restore-tested</Pill></Link>
            {b.restore_problem > 0 && <Link to={filterLink('/backups/status', { restore_status: ['failed', 'overdue'] })}><Pill tone="bad">{fmtNumber(b.restore_problem)} restore failed / overdue</Pill></Link>}
          </div>
          {tests.length > 0 && (
            <div>
              <h4 className="text-xs font-medium text-muted-foreground mb-1">Recent restore tests</h4>
              <ul className="flex flex-col gap-1">
                {tests.slice(0, size === 'sm' ? 3 : 4).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 text-[0.8125rem]">
                    <span className="truncate">{t.asset_name}</span>
                    <span className="flex items-center gap-2 shrink-0"><span className="text-[0.6875rem] text-muted-foreground">{fmtDate(t.performed_at ?? t.scheduled_for)}</span><StatusBadge value={t.result} /></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </WidgetCard>
  );
}

function Compliance({ data, size, index, animate }: WidgetProps) {
  const rows: any[] = data.widgets.compliance ?? [];
  return (
    <WidgetCard id="w-compliance" title="Compliance progress" size={size} index={index} animate={animate}
      definition={<><p>Per active framework: applicable controls that have been assessed versus not yet assessed, and how many were assessed effective or partially effective.</p><p>This is self-assessment progress, <b>not a certification</b>.</p></>}
      links={[{ label: 'Frameworks', href: '/compliance/frameworks' }, { label: 'Evidence', href: '/compliance/evidence' }]}>
      {!rows.length ? <WidgetEmpty icon={<ClipboardCheck />} title="No active frameworks" description="Activate a framework to track control assessment progress." /> : (
        <>
          <ul className="flex flex-col gap-3">
            {rows.map((f) => {
              const app = f.applicable_count ?? 0;
              const assessed = Math.min(app, f.assessed_count ?? 0);
              const eff = Math.min(assessed, f.effective_count ?? 0);
              const p = (v: number) => (app ? (v / app) * 100 : 0);
              return (
                <li key={f.id}>
                  <Link to={`/compliance/frameworks/${f.id}`} className="block rounded-md px-1.5 py-1 -mx-1.5 hover:bg-accent/60">
                    <div className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
                      <span className="truncate font-medium text-mono">{f.name}{f.version ? <span className="text-muted-foreground font-normal"> {f.version}</span> : null}</span>
                      <span className="text-[0.6875rem] text-muted-foreground tabular shrink-0">{app ? `${fmtNumber(assessed)} of ${fmtNumber(app)} assessed` : 'No applicable controls'}</span>
                    </div>
                    <div className="flex h-2 rounded-full bg-accent overflow-hidden mt-1" role="img" aria-label={`${f.name}: ${eff} effective or partially effective, ${assessed - eff} assessed other, ${app - assessed} not assessed, of ${app} applicable controls`}>
                      <div className="bg-success/80" style={{ width: `${p(eff)}%` }} />
                      <div className="bg-warning/70" style={{ width: `${p(assessed - eff)}%` }} />
                    </div>
                    <div className="text-[0.6875rem] text-muted-foreground mt-0.5">{fmtNumber(eff)} effective/partial · {fmtNumber(assessed - eff)} assessed, gaps · <span className={app - assessed ? 'text-foreground' : ''}>{fmtNumber(app - assessed)} not assessed</span></div>
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="text-[0.6875rem] text-muted-foreground mt-auto">Self-assessment progress — not a certification or audit opinion.</p>
        </>
      )}
    </WidgetCard>
  );
}

const ACTIVITY_ICON: Record<string, ReactNode> = {
  alert: <Siren />, incident: <AlertTriangle />, deployment: <Wrench />, config_change: <FileWarning />, task_completed: <CheckCircle2 />, restore_test: <ArchiveRestore />,
};
const ACTIVITY_LABEL: Record<string, string> = { alert: 'Alert raised', incident: 'Incident', deployment: 'Deployment', config_change: 'Configuration change', task_completed: 'Task completed', restore_test: 'Restore test' };
function ActivityWidget({ data, size, index, animate }: WidgetProps) {
  const rows: any[] = data.widgets.activity ?? [];
  return (
    <WidgetCard id="w-activity" title="Recent operational activity" size={size} index={index} animate={animate}
      definition="Latest operational events in your scope: alerts raised, incidents, deployments, configuration changes, completed tasks and restore tests. Only modules you can view are included."
      links={[{ label: 'Tasks', href: '/tasks' }]}>
      {!rows.length ? <WidgetEmpty icon={<Activity />} title="No recent activity" /> : (
        <ol className="relative flex flex-col gap-3 ps-5 before:absolute before:start-[0.4375rem] before:top-1 before:bottom-1 before:w-px before:bg-border">
          {rows.map((r) => (
            <li key={`${r.kind}-${r.id}`} className="relative">
              <span className="absolute -start-5 top-0.5 flex size-3.5 items-center justify-center rounded-full bg-card text-muted-foreground [&_svg]:size-3" aria-hidden>{ACTIVITY_ICON[r.kind]}</span>
              <Link to={r.href} className="block hover:text-primary">
                <div className="text-[0.8125rem] text-mono truncate">{r.label}</div>
                <div className="text-[0.6875rem] text-muted-foreground truncate">{ACTIVITY_LABEL[r.kind] ?? humanize(r.kind)}{r.detail ? ` · ${humanize(r.detail)}` : ''}{r.site_name ? ` · ${r.site_name}` : ''} · {fmtRelative(r.at)}</div>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </WidgetCard>
  );
}

// ---------------------------------------------------------------- AI summary
interface AiSummary { summary: string; bullets: string[]; citations: { label: string; href: string }[]; limitations: string[]; generatedAt: string; mode: 'llm' | 'deterministic' }
function AiSummaryWidget({ size, index, animate, period }: WidgetProps) {
  const { can, siteScope } = useAuth();
  const { visible } = useWidgetMotion();
  const allowed = can('ai:read');
  const q = useQuery({
    queryKey: ['dashboard', 'ai-summary', period, siteScope],
    queryFn: () => post<AiSummary>('/ai/summary', { scope: 'dashboard', period }),
    enabled: allowed && visible,
    retry: false,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
  });
  const err = q.error;
  const unavailable = err instanceof ApiError && (err.status === 404 || err.status === 501 || err.status === 503);
  return (
    <WidgetCard id="w-ai" title="AI-generated summary" size={size} index={index} animate={animate} minH={240}
      definition={<><p>A narrative summary of the dashboard data for the selected scope and period, with citations to the records it is based on.</p><p>It is generated from the same data you can see and may be incomplete. Verify before acting; it never replaces the underlying records.</p></>}
      actions={allowed && !unavailable ? <Button variant="ghost" mode="icon" size="sm" aria-label="Regenerate summary" onClick={() => q.refetch()} disabled={q.isFetching}><RefreshCw className={cn('size-3.5', q.isFetching && 'animate-spin')} /></Button> : undefined}>
      {!allowed ? (
        <WidgetEmpty icon={<Bot />} title="AI assistant not enabled for your role" description="Ask an administrator for AI assistant access to see a generated summary." />
      ) : q.isLoading || (q.isFetching && !q.data) ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Generating summary">
          <Skeleton className="h-4 w-3/4 ots-skeleton" /><Skeleton className="h-3 w-full ots-skeleton" /><Skeleton className="h-3 w-5/6 ots-skeleton" /><Skeleton className="h-3 w-2/3 ots-skeleton" />
        </div>
      ) : unavailable ? (
        <WidgetEmpty icon={<Bot />} title="AI summary is not available" description="The summary service is not enabled on this server. No findings are shown rather than guessing — use the widgets and reports for the underlying data." />
      ) : q.isError ? (
        <WidgetEmpty icon={<Bot />} title="The summary could not be generated" description={<>{err instanceof Error ? err.message : 'Unexpected error.'} Nothing is shown in its place. <button type="button" className="text-primary underline" onClick={() => q.refetch()}>Try again</button></>} />
      ) : q.data ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Pill tone={q.data.mode === 'llm' ? 'brand' : 'neutral'} icon={<Sparkles aria-hidden />}>{q.data.mode === 'llm' ? 'AI-generated' : 'Deterministic summary (no AI model)'}</Pill>
            <span className="text-[0.6875rem] text-muted-foreground">Generated {fmtRelative(q.data.generatedAt)}</span>
          </div>
          <p className="text-sm text-foreground">{q.data.summary}</p>
          {q.data.bullets?.length > 0 && <ul className="list-disc ps-5 text-[0.8125rem] space-y-1">{q.data.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>}
          {q.data.citations?.length > 0 && (
            <div className="flex flex-wrap gap-1.5 items-center text-xs">
              <span className="text-muted-foreground">Sources:</span>
              {q.data.citations.map((c, i) => <Link key={i} to={c.href} className="rounded border border-border px-1.5 py-0.5 hover:border-primary/40 hover:text-primary">{c.label}</Link>)}
            </div>
          )}
          {q.data.limitations?.length > 0 && (
            <div className="rounded-md bg-accent/60 px-3 py-2 text-[0.6875rem] text-muted-foreground">
              <span className="font-medium text-foreground">Limitations: </span>{q.data.limitations.join(' ')}
            </div>
          )}
        </div>
      ) : null}
    </WidgetCard>
  );
}

export const WIDGETS: WidgetDef[] = [
  { key: 'posture', title: 'Security posture', description: 'Explainable posture score, components and trend', perms: ['dashboard:read'], defaultSize: 'lg', render: (p) => <PostureWidget {...p} /> },
  { key: 'asset_distribution', title: 'Asset distribution', description: 'Assets by category and site', perms: ['assets:read'], defaultSize: 'md', render: (p) => <AssetDistribution {...p} /> },
  { key: 'vuln_ageing', title: 'Vulnerability severity & ageing', description: 'Open findings by severity and age', perms: ['vulns:read'], defaultSize: 'md', render: (p) => <VulnAgeing {...p} /> },
  { key: 'patch_status', title: 'Patch readiness & deployments', description: 'Update pipeline and deployment outcomes', perms: ['patches:read'], defaultSize: 'md', render: (p) => <PatchStatus {...p} /> },
  { key: 'risk_heatmap', title: 'Risk heatmap', description: '5×5 likelihood × impact', perms: ['risks:read'], defaultSize: 'md', render: (p) => <RiskHeatmap {...p} /> },
  { key: 'top_exposed', title: 'Top exposed critical assets', description: 'Critical assets with open vulnerabilities', perms: ['assets:read'], defaultSize: 'md', render: (p) => <TopExposed {...p} /> },
  { key: 'network', title: 'Network communication', description: 'Flow approval status and protocol mix', perms: ['network:read'], defaultSize: 'md', render: (p) => <NetworkWidget {...p} /> },
  { key: 'alerts_trend', title: 'Alerts & incidents trend', description: 'Detections over the period', perms: ['threats:read'], defaultSize: 'lg', render: (p) => <AlertsTrend {...p} /> },
  { key: 'maintenance', title: 'Upcoming maintenance', description: 'Windows in site timezone', perms: ['patches:read'], defaultSize: 'md', render: (p) => <Maintenance {...p} /> },
  { key: 'approvals', title: 'Pending approvals', description: 'Requests awaiting decision', perms: ['tasks:read'], defaultSize: 'sm', render: (p) => <Approvals {...p} /> },
  { key: 'config_changes', title: 'Recent configuration changes', description: 'Detected changes and authorisation', perms: ['config:read'], defaultSize: 'md', render: (p) => <ConfigChanges {...p} /> },
  { key: 'advisories', title: 'Vendor advisory feed', description: 'Latest ICS advisories and matches', perms: ['vulns:read'], defaultSize: 'sm', render: (p) => <Advisories {...p} /> },
  { key: 'backups', title: 'Backup & restore testing', description: 'Completed vs restore verified', perms: ['backups:read'], defaultSize: 'md', render: (p) => <Backups {...p} /> },
  { key: 'compliance', title: 'Compliance progress', description: 'Assessed vs unassessed controls', perms: ['compliance:read'], defaultSize: 'md', render: (p) => <Compliance {...p} /> },
  { key: 'activity', title: 'Recent operational activity', description: 'Latest events in scope', perms: ['dashboard:read'], defaultSize: 'sm', render: (p) => <ActivityWidget {...p} /> },
  { key: 'ai_summary', title: 'AI-generated summary', description: 'Narrative summary with citations', perms: ['dashboard:read'], defaultSize: 'xl', render: (p) => <AiSummaryWidget {...p} /> },
];
export const widgetDef = (key: string) => WIDGETS.find((w) => w.key === key);
