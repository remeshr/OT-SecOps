import { lazy, Suspense, useMemo } from 'react';
import type { ApexOptions } from 'apexcharts';
import { useTheme } from 'next-themes';
import { usePrefersReducedMotion } from '@/hooks/use-motion';
import { usePhone } from '@/components/app/use-media-query';
import { Skeleton } from '@/components/ui/skeleton';

const ReactApexChart = lazy(() => import('react-apexcharts'));

export function cssVar(name: string) {
  if (typeof window === 'undefined') return '#888';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

export const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'];
export function severityColor(v: string) {
  return cssVar(`--sev-${v === 'observation' ? 'info' : v}`) || cssVar('--chart-5');
}
export function seriesPalette() {
  return ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-6', '--chart-5'].map(cssVar);
}

/**
 * Theme-aware ApexCharts wrapper. Animates on first mount only (respecting reduced motion);
 * routine data refreshes update in place without replaying entrance animations.
 */
export function Chart({ type, series, options, height = 260, ariaLabel, animate = true }: {
  type: 'line' | 'area' | 'bar' | 'donut' | 'pie' | 'radialBar' | 'heatmap' | 'scatter';
  series: ApexOptions['series'];
  options?: ApexOptions;
  height?: number | string;
  ariaLabel: string;
  animate?: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const reduced = usePrefersReducedMotion();
  // Phones: ~20% shorter charts (min 180px) so a dashboard doesn't become an endless scroll.
  const phone = usePhone();
  const h = phone && typeof height === 'number' ? Math.max(180, Math.round(height * 0.8)) : height;
  const merged = useMemo<ApexOptions>(() => {
    const fg = cssVar('--muted-foreground');
    const grid = cssVar('--chart-grid');
    const base: ApexOptions = {
      chart: {
        background: 'transparent', foreColor: fg, fontFamily: 'Nunito, ui-sans-serif, system-ui', toolbar: { show: false }, zoom: { enabled: false },
        animations: { enabled: animate && !reduced, speed: 550, animateGradually: { enabled: true, delay: 60 }, dynamicAnimation: { enabled: false } },
        parentHeightOffset: 0,
      },
      theme: { mode: resolvedTheme === 'dark' ? 'dark' : 'light' },
      colors: seriesPalette(),
      grid: { borderColor: grid, strokeDashArray: 3, padding: { left: 6, right: 6 } },
      dataLabels: { enabled: false },
      legend: { fontSize: '12px', labels: { colors: fg }, markers: { size: 5 }, itemMargin: { horizontal: 8 } },
      tooltip: { theme: resolvedTheme === 'dark' ? 'dark' : 'light' },
      stroke: { width: type === 'line' || type === 'area' ? 2 : 0, curve: 'smooth' },
      xaxis: { axisBorder: { show: false }, axisTicks: { show: false }, labels: { style: { fontSize: '11px' } } },
      yaxis: { labels: { style: { fontSize: '11px' } } },
      states: { hover: { filter: { type: 'darken' } } },
      plotOptions: {
        bar: { borderRadius: 3, columnWidth: '48%', barHeight: '62%' },
        pie: { donut: { size: '72%', labels: { show: true, name: { fontSize: '12px' }, value: { fontSize: '20px', fontWeight: 600, color: cssVar('--foreground') }, total: { show: true, label: 'Total', color: fg, fontSize: '12px' } } } },
      },
      // Narrow screens: legend below the plot, fewer/rotated axis labels.
      responsive: [{
        breakpoint: 640,
        options: {
          legend: { position: 'bottom', horizontalAlign: 'center', fontSize: '11px', itemMargin: { horizontal: 6, vertical: 2 } },
          xaxis: { labels: { rotate: -45, hideOverlappingLabels: true, trim: true, style: { fontSize: '10px' } }, tickAmount: type === 'line' || type === 'area' ? 5 : undefined },
          yaxis: { labels: { style: { fontSize: '10px' } } },
        },
      }],
    };
    return deepMerge(base, options ?? {});
  }, [options, resolvedTheme, reduced, animate, type]);
  return (
    <div role="img" aria-label={ariaLabel} className="w-full min-w-0 max-w-full">
      <Suspense fallback={<Skeleton className="w-full ots-skeleton" style={{ height: h }} />}>
        <ReactApexChart key={resolvedTheme} type={type} series={series} options={merged} height={h} width="100%" />
      </Suspense>
    </div>
  );
}

function deepMerge<T>(a: T, b: any): T {
  if (Array.isArray(b) || typeof b !== 'object' || b === null) return (b === undefined ? a : b) as T;
  const out: any = { ...(a as any) };
  for (const k of Object.keys(b)) if (b[k] !== undefined) out[k] = k in out && typeof out[k] === 'object' && !Array.isArray(out[k]) ? deepMerge(out[k], b[k]) : b[k];
  return out;
}

/** Tiny inline sparkline (SVG), gaps shown for missing days. */
export function Sparkline({ values, width = 96, height = 28, className, label }: { values: (number | null)[]; width?: number; height?: number; className?: string; label?: string }) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return <span className="text-[0.6875rem] text-muted-foreground">No trend yet</span>;
  const min = Math.min(...nums), max = Math.max(...nums), span = max - min || 1;
  const step = width / Math.max(1, values.length - 1);
  const segments: string[] = [];
  let cur = '';
  values.forEach((v, i) => {
    if (v === null) { if (cur) segments.push(cur); cur = ''; return; }
    const x = i * step, y = height - 3 - ((v - min) / span) * (height - 6);
    cur += `${cur ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  });
  if (cur) segments.push(cur);
  return (
    <svg width={width} height={height} className={className} role="img" aria-label={label ?? 'Trend'}>
      {segments.map((d, i) => <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />)}
    </svg>
  );
}
