import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, Minus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { usePrefersReducedMotion } from '@/hooks/use-motion';
import { Sparkline } from '@/components/app/charts';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** Gentle number transition: animates from the previous value only when real data changes. */
export function AnimatedNumber({ value, digits = 0, suffix = '' }: { value: number | null | undefined; digits?: number; suffix?: string }) {
  const reduced = usePrefersReducedMotion();
  const [display, setDisplay] = useState<number | null>(value ?? null);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (value === null || value === undefined) { setDisplay(null); return; }
    const from = prev.current ?? 0;
    prev.current = value;
    if (reduced || from === value) { setDisplay(value); return; }
    const start = performance.now();
    const dur = 700;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(from + (value - from) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  if (display === null) return <span className="text-muted-foreground">—</span>;
  return <span className="tabular">{fmtNumber(display, digits)}{suffix}</span>;
}

export interface KpiCardProps {
  label: string;
  value: number | null | undefined;
  unit?: string;
  definition: string;
  href?: string;
  trend?: (number | null)[];
  /** Change vs comparison period (absolute); null when no comparison data exists */
  delta?: number | null;
  /** Whether an increase is good (e.g. coverage) or bad (e.g. alerts) */
  higherIsBetter?: boolean;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
  icon?: ReactNode;
  index?: number;
  footnote?: ReactNode;
}

export function KpiCard({ label, value, unit, definition, href, trend, delta, higherIsBetter = false, tone = 'neutral', icon, index = 0, footnote }: KpiCardProps) {
  const toneRing = { good: 'before:bg-success', warn: 'before:bg-warning', bad: 'before:bg-danger', neutral: 'before:bg-primary/40' }[tone];
  const deltaGood = delta === null || delta === undefined || delta === 0 ? null : higherIsBetter ? delta > 0 : delta < 0;
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-muted-foreground [&_svg]:size-3.5">{icon}</span>}
          <span className="text-[0.8125rem] text-muted-foreground leading-tight line-clamp-2 break-words">{label}</span>
        </div>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" onClick={(e) => e.preventDefault()} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground relative after:absolute after:-inset-2.5 after:content-[''] [@media(pointer:coarse)]:after:-inset-3" aria-label={`How "${label}" is calculated`}>
              <Info className="size-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 max-w-[calc(100vw-1rem)] text-xs" align="end" onClick={(e) => e.stopPropagation()}>
            <p className="font-medium text-foreground mb-1">{label}</p>
            <p className="text-muted-foreground">{definition}</p>
          </PopoverContent>
        </Popover>
      </div>
      <div className="flex items-end justify-between gap-2 mt-3 min-w-0">
        <div className="min-w-0 text-[1.4rem] sm:text-[1.65rem] leading-none font-semibold tracking-tight text-mono whitespace-nowrap">
          <AnimatedNumber value={value} digits={unit === '%' ? 1 : 0} />
          {unit && value !== null && value !== undefined && <span className="text-base font-medium text-muted-foreground ms-0.5">{unit}</span>}
        </div>
        {/* Sparkline hides when the card itself is too narrow (container query), e.g. 2-up KPI grids on small phones. */}
        {trend && <span className="hidden @[13rem]:block shrink-0"><Sparkline values={trend} className={cn('text-primary/70', tone === 'bad' && 'text-danger/70', tone === 'good' && 'text-success/70')} label={`${label} trend`} /></span>}
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-2.5 text-xs min-h-4 min-w-0">
        {delta === null || delta === undefined ? (
          <span className="text-muted-foreground">{footnote ?? 'No comparison data'}</span>
        ) : (
          <>
            <span className={cn('inline-flex items-center gap-0.5 font-medium', deltaGood === null ? 'text-muted-foreground' : deltaGood ? 'text-success' : 'text-danger')}>
              {delta > 0 ? <ArrowUpRight className="size-3.5" /> : delta < 0 ? <ArrowDownRight className="size-3.5" /> : <Minus className="size-3.5" />}
              {delta > 0 ? '+' : ''}{fmtNumber(delta, unit === '%' ? 1 : 0)}{unit === '%' ? ' pts' : ''}
            </span>
            <span className="text-muted-foreground">vs comparison period</span>
          </>
        )}
      </div>
    </>
  );
  const cls = cn(
    '@container ots-reveal relative block min-w-0 rounded-xl border border-border bg-card p-3.5 sm:p-4 shadow-[var(--shadow-card)] overflow-hidden transition-[border-color,box-shadow] duration-200',
    'before:absolute before:inset-y-0 before:start-0 before:w-[3px]', toneRing,
    href && 'hover:border-primary/40 hover:shadow-[var(--shadow-pop)] focus-visible:outline-2',
  );
  return href ? (
    <Link to={href} className={cls} style={{ ['--i' as any]: index }} aria-label={`${label}: ${value ?? 'no data'}${unit ?? ''}. View records`}>{body}</Link>
  ) : (
    <div className={cls} style={{ ['--i' as any]: index }}>{body}</div>
  );
}

/**
 * Standard responsive grid for KPI tiles: 1 column on small phones, 2 from 420px (large phones / tablets portrait),
 * 3 from lg and `max` (default 4) from xl. Use instead of hand-written grid classes on dashboards.
 */
export function KpiGrid({ children, className, max = 4 }: { children: ReactNode; className?: string; max?: 3 | 4 | 5 | 6 }) {
  return (
    <div className={cn('grid gap-3 sm:gap-4 grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-3',
      max === 4 && 'xl:grid-cols-4', max === 5 && 'xl:grid-cols-4 2xl:grid-cols-5', max === 6 && 'xl:grid-cols-4 2xl:grid-cols-6', className)}>
      {children}
    </div>
  );
}

/** Responsive grid for dashboard panels/charts: 1 column → 2 from md → `cols` (default 3) from xl. */
export function DashboardGrid({ children, className, cols = 3 }: { children: ReactNode; className?: string; cols?: 2 | 3 | 4 }) {
  return (
    <div className={cn('grid gap-4 sm:gap-5 grid-cols-1 min-w-0 [&>*]:min-w-0', cols >= 2 && 'md:grid-cols-2', cols === 3 && 'xl:grid-cols-3', cols === 4 && 'xl:grid-cols-3 2xl:grid-cols-4', className)}>
      {children}
    </div>
  );
}
