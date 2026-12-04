import { createContext, useContext, type ReactNode } from 'react';
import { ArrowRight, Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useInView } from '@/hooks/use-motion';
import { EmptyState } from '@/components/app/states';
import { Card, CardContent, CardHeader, CardHeading, CardTitle, CardToolbar } from '@/components/ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { WidgetSize } from './types';

/** Whether entrance animations may play (first load only) and whether the widget has scrolled into view. */
interface MotionCtx { animate: boolean; visible: boolean }
const Motion = createContext<MotionCtx>({ animate: false, visible: true });
export const useWidgetMotion = () => useContext(Motion);

export const SIZE_CLASS: Record<WidgetSize, string> = {
  sm: 'lg:col-span-4',
  md: 'lg:col-span-6',
  lg: 'lg:col-span-8',
  xl: 'lg:col-span-12',
};

export function WidgetCard({ title, definition, links, actions, children, size = 'md', index = 0, animate, minH = 300, className, id }: {
  title: string;
  definition: ReactNode;
  links?: { label: string; href: string }[];
  actions?: ReactNode;
  children: ReactNode;
  size?: WidgetSize;
  index?: number;
  animate: boolean;
  minH?: number;
  className?: string;
  id?: string;
}) {
  const { ref, visible } = useInView<HTMLDivElement>('0px 0px -60px 0px');
  const shown = !animate || visible;
  return (
    <section ref={ref} id={id} aria-labelledby={id ? `${id}-title` : undefined}
      className={cn('col-span-12', SIZE_CLASS[size], animate && 'ots-inview', className)}
      data-visible={shown} style={animate ? { transitionDelay: `${Math.min(index, 6) * 50}ms` } : undefined}>
      <Card className="h-full flex flex-col" style={{ minHeight: minH }}>
        <CardHeader className="min-h-13 py-3 gap-2">
          <CardHeading className="flex items-center gap-1.5 min-w-0">
            <CardTitle id={id ? `${id}-title` : undefined} className="text-[0.9375rem] truncate">{title}</CardTitle>
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="rounded p-0.5 text-muted-foreground hover:text-foreground shrink-0" aria-label={`About “${title}”`}>
                  <Info className="size-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-80 text-xs" align="start">
                <p className="font-medium text-foreground mb-1">{title}</p>
                <div className="text-muted-foreground space-y-1.5">{definition}</div>
              </PopoverContent>
            </Popover>
          </CardHeading>
          {actions && <CardToolbar>{actions}</CardToolbar>}
        </CardHeader>
        <CardContent className="flex-1 flex flex-col gap-3 pt-4">
          <Motion.Provider value={{ animate, visible: shown }}>{shown ? children : <div className="flex-1" aria-hidden />}</Motion.Provider>
        </CardContent>
        {links?.length ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-5 py-2.5 text-xs">
            {links.map((l) => (
              <Link key={l.href + l.label} to={l.href} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                {l.label}<ArrowRight className="size-3" aria-hidden />
              </Link>
            ))}
          </div>
        ) : null}
      </Card>
    </section>
  );
}

export function WidgetEmpty({ title, description, icon }: { title: string; description?: ReactNode; icon?: ReactNode }) {
  return <EmptyState className="py-6 flex-1" icon={icon} title={title} description={description} />;
}

/** Horizontal meter row with an accessible link — used instead of unlabeled charts for categorical breakdowns. */
export function MeterRow({ label, value, max, href, tone = 'bg-primary/70', suffix, sub }: { label: ReactNode; value: number; max: number; href?: string; tone?: string; suffix?: ReactNode; sub?: ReactNode }) {
  const pct = max > 0 ? Math.max(value > 0 ? 2 : 0, (value / max) * 100) : 0;
  const inner = (
    <>
      <div className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
        <span className="truncate text-foreground">{label}</span>
        <span className="tabular text-muted-foreground shrink-0">{value.toLocaleString()}{suffix}</span>
      </div>
      <div className="h-1.5 rounded-full bg-accent overflow-hidden mt-1" aria-hidden>
        <div className={cn('h-full rounded-full transition-[width] duration-500', tone)} style={{ width: `${pct}%` }} />
      </div>
      {sub && <div className="text-[0.6875rem] text-muted-foreground mt-0.5">{sub}</div>}
    </>
  );
  return href ? <Link to={href} className="block rounded-md px-1.5 py-1 -mx-1.5 hover:bg-accent/60 focus-visible:outline-2">{inner}</Link> : <div className="px-1.5 py-1 -mx-1.5">{inner}</div>;
}

export function StatTile({ label, value, href, tone = 'neutral', hint }: { label: string; value: number | null | undefined; href?: string; tone?: 'good' | 'warn' | 'bad' | 'neutral'; hint?: string }) {
  const color = { good: 'text-success', warn: 'text-warning', bad: 'text-danger', neutral: 'text-mono' }[tone];
  const body = (
    <>
      <div className="text-[0.6875rem] text-muted-foreground leading-tight">{label}</div>
      <div className={cn('text-xl font-semibold tabular mt-1', value ? color : 'text-mono')}>{value ?? '—'}</div>
      {hint && <div className="text-[0.6875rem] text-muted-foreground">{hint}</div>}
    </>
  );
  const cls = 'rounded-lg border border-border bg-background/40 px-3 py-2.5 min-w-0';
  return href ? <Link to={href} className={cn(cls, 'hover:border-primary/40 focus-visible:outline-2')} aria-label={`${label}: ${value ?? 'no data'}. View records`}>{body}</Link> : <div className={cls}>{body}</div>;
}
