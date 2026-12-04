import { useMemo, useRef } from 'react';
import type { ApexOptions } from 'apexcharts';
import { Eye, EyeOff } from 'lucide-react';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Chart, cssVar, seriesPalette, severityColor, SEVERITY_ORDER } from '@/components/app/charts';
import type { CustomChart, CustomGroup } from './types';

export interface ChartDatum { key: string | null; label: string; value: number; isOther?: boolean }
const SEV_KEYS = new Set([...SEVERITY_ORDER, 'observation']);
const PRIO: Record<string, string> = { p1: 'critical', p2: 'high', p3: 'medium', p4: 'low' };

/** Stable key used for hide/select state (null group = "__null__"). */
export const datumId = (d: { key: string | null; isOther?: boolean }) => (d.isOther ? '__other__' : d.key ?? '__null__');

export function toData(groups: CustomGroup[], other: number | null, enumLike: boolean): ChartDatum[] {
  return [
    ...groups.map((g) => ({ key: g.key, label: enumLike && g.key ? humanize(g.label) : g.label, value: g.value })),
    ...(other ? [{ key: null, label: 'Other', value: other, isOther: true }] : []),
  ];
}

export function colorsFor(data: ChartDatum[]) {
  const pal = seriesPalette();
  let i = 0;
  return data.map((d) => {
    const k = String(d.key ?? '').toLowerCase();
    if (SEV_KEYS.has(k)) return severityColor(k);
    if (PRIO[k]) return severityColor(PRIO[k]);
    if (d.isOther || d.key === null) return cssVar('--muted-foreground');
    return pal[i++ % pal.length];
  });
}

/**
 * Interactive chart for grouped data: hover tooltips, click a slice/bar/point to drill into that group,
 * and an accessible legend that toggles categories on and off. Works for pie, donut, bar, horizontal bar and line.
 */
export function GroupChart({ data, chart, valueLabel, hidden, onToggle, selected, onSelect, height = 300, ariaLabel, legend = true, compact }: {
  data: ChartDatum[]; chart: Exclude<CustomChart, 'table'>; valueLabel: string; hidden: Set<string>; onToggle?: (id: string) => void;
  selected?: string | null; onSelect?: (d: ChartDatum | null) => void; height?: number; ariaLabel: string; legend?: boolean; compact?: boolean;
}) {
  const allColors = useMemo(() => colorsFor(data), [data]);
  const visible = data.map((d, i) => ({ d, c: allColors[i] })).filter((x) => !hidden.has(datumId(x.d)));
  const total = data.filter((d) => !hidden.has(datumId(d))).reduce((s, d) => s + d.value, 0) || 1;
  const visRef = useRef(visible); visRef.current = visible;
  const selRef = useRef(onSelect); selRef.current = onSelect;
  const pick = (i: number) => { const v = visRef.current[i]; if (v && selRef.current && !v.d.isOther) selRef.current(v.d); };
  const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));

  const isPie = chart === 'pie' || chart === 'donut';
  const labels = visible.map((x) => x.d.label);
  const values = visible.map((x) => x.d.value);
  const colors = visible.map((x) => x.c);
  const selIndex = visible.findIndex((x) => datumId(x.d) === selected);
  const options = useMemo<ApexOptions>(() => ({
    chart: { events: { dataPointSelection: (_e: unknown, _c: unknown, cfg: any) => pick(cfg.dataPointIndex), markerClick: (_e: unknown, _c: unknown, cfg: any) => pick(cfg.dataPointIndex) } },
    colors,
    labels: isPie ? labels : undefined,
    legend: { show: false },
    tooltip: { y: { formatter: (v: number) => `${fmt(v)}${isPie ? ` (${Math.round((v / total) * 100)}%)` : ''}`, title: { formatter: (s: string) => (isPie ? `${s}:` : `${valueLabel}:`) } } },
    states: { active: { filter: { type: 'none' } } },
    stroke: isPie ? { width: 2, colors: [cssVar('--card')] } : chart === 'line' ? { width: 3, curve: 'smooth' } : { width: 0 },
    ...(chart === 'line' ? { markers: { size: 5, hover: { size: 7 } } } : {}),
    xaxis: isPie ? undefined : { categories: labels, labels: { trim: true, hideOverlappingLabels: true, style: { fontSize: compact ? '10px' : '11px' } } },
    yaxis: isPie ? undefined : { labels: { formatter: (v: number) => fmt(v), maxWidth: chart === 'hbar' ? 160 : 80 } },
    plotOptions: {
      bar: { horizontal: chart === 'hbar', distributed: chart !== 'line', borderRadius: 4, columnWidth: '56%', barHeight: '68%' },
      pie: { expandOnClick: true, donut: { size: chart === 'donut' ? '68%' : '0%', labels: { show: chart === 'donut', total: { show: true, label: valueLabel, formatter: () => fmt(values.reduce((a, b) => a + b, 0)) } } } },
    },
    dataLabels: { enabled: isPie && !compact, formatter: (v: number) => (v >= 6 ? `${Math.round(v)}%` : ''), dropShadow: { enabled: false }, style: { fontSize: '11px', fontWeight: 600 } },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [JSON.stringify(labels), JSON.stringify(values), JSON.stringify(colors), chart, valueLabel, compact, total]);

  const series = isPie ? values : [{ name: valueLabel, data: values }];
  const type = isPie ? (chart === 'pie' ? 'pie' : 'donut') : chart === 'line' ? 'line' : 'bar';
  const chartHeight = chart === 'hbar' ? Math.max(height, 40 + visible.length * 30) : height;

  return (
    <div className={cn('grid gap-4 min-w-0', legend && !compact && 'lg:grid-cols-[minmax(0,1fr)_minmax(200px,260px)]')}>
      <div className="min-w-0">
        {visible.length ? <Chart key={`${type}-${selIndex}`} type={type} series={series} options={options} height={chartHeight} ariaLabel={ariaLabel} />
          : <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height }}>All categories are hidden — turn one on in the legend.</p>}
      </div>
      {legend && (
        <ul className={cn('flex flex-col gap-1 min-w-0 text-[0.8125rem]', compact ? 'max-h-48' : 'max-h-[320px]', 'overflow-y-auto pe-1')} aria-label="Legend">
          {data.map((d, i) => {
            const id = datumId(d);
            const off = hidden.has(id);
            const on = selected === id;
            return (
              <li key={id} className={cn('flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors', on ? 'bg-primary/10 ring-1 ring-primary/30' : 'hover:bg-accent', off && 'opacity-50')}>
                <span className="size-2.5 shrink-0 rounded-sm" style={{ background: allColors[i] }} aria-hidden />
                {onSelect && !d.isOther ? (
                  <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline focus-visible:outline-none focus-visible:underline" onClick={() => onSelect(on ? null : d)} aria-pressed={on}
                    title={on ? 'Show all rows' : `Show only “${d.label}” rows`}>{d.label}</button>
                ) : <span className="min-w-0 flex-1 truncate">{d.label}</span>}
                <span className="tabular text-xs text-muted-foreground shrink-0">{fmt(d.value)}{!off && <span className="ms-1">({Math.round((d.value / total) * 100)}%)</span>}</span>
                {onToggle && (
                  <button type="button" onClick={() => onToggle(id)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`${off ? 'Show' : 'Hide'} ${d.label}`} aria-pressed={!off}>
                    {off ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
