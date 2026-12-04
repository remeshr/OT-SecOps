import { useMemo, type ReactNode } from 'react';
import { addDays, addMonths, endOfMonth, endOfWeek, format, isSameMonth, isToday, startOfMonth, startOfWeek } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { isoDay } from './lib';

export interface CalendarItem { id: string; day: string; label: ReactNode; title?: string; tone?: 'brand' | 'warn' | 'bad' | 'good' | 'neutral' | 'info'; onSelect?: () => void }

const TONE: Record<string, string> = {
  brand: 'bg-primary/10 text-primary border-primary/20', warn: 'bg-warning-soft text-warning border-warning/25', bad: 'bg-danger-soft text-danger border-danger/25',
  good: 'bg-success-soft text-success border-success/25', neutral: 'bg-neutral-soft text-neutral border-border', info: 'bg-info-soft text-info border-info/25',
};

export function monthRange(month: Date) {
  const from = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const to = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  return { from, to, fromIso: isoDay(from), toIso: isoDay(to) };
}

/** Accessible month grid (Monday-first) showing items per day; keyboard reachable items. */
export function MonthCalendar({ month, onMonthChange, items, maxPerDay = 3, toolbar, loading }: {
  month: Date; onMonthChange: (d: Date) => void; items: CalendarItem[]; maxPerDay?: number; toolbar?: ReactNode; loading?: boolean;
}) {
  const { from, to } = monthRange(month);
  const days = useMemo(() => {
    const out: Date[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }, [from.getTime(), to.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItem[]>();
    for (const it of items) { const arr = m.get(it.day) ?? []; arr.push(it); m.set(it.day, arr); }
    return m;
  }, [items]);
  const weeks: Date[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" mode="icon" size="sm" aria-label="Previous month" onClick={() => onMonthChange(addMonths(month, -1))}><ChevronLeft className="size-4" /></Button>
        <h3 className="text-sm font-semibold text-mono min-w-28 sm:min-w-32 text-center" aria-live="polite">{format(month, 'MMMM yyyy')}</h3>
        <Button variant="outline" mode="icon" size="sm" aria-label="Next month" onClick={() => onMonthChange(addMonths(month, 1))}><ChevronRight className="size-4" /></Button>
        <Button variant="ghost" size="sm" onClick={() => onMonthChange(new Date())}>Today</Button>
        {loading && <span className="text-xs text-muted-foreground">Loading…</span>}
        {toolbar && <div className="w-full sm:w-auto sm:ms-auto flex flex-wrap items-center gap-2">{toolbar}</div>}
      </div>
      {/* Phones: agenda list of this month's days that have items. Tablet and up: month grid. */}
      <ol className="sm:hidden flex flex-col divide-y divide-border rounded-lg border border-border" aria-label={`Agenda for ${format(month, 'MMMM yyyy')}`}>
        {days.filter((d) => isSameMonth(d, month) && byDay.get(isoDay(d))?.length).map((d) => {
          const list = byDay.get(isoDay(d)) ?? [];
          const today = isToday(d);
          return (
            <li key={isoDay(d)} className="flex gap-3 px-3 py-2.5">
              <div className={cn('flex w-11 shrink-0 flex-col items-center rounded-md py-1', today ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
                <span className="text-[0.625rem] uppercase">{format(d, 'EEE')}</span>
                <span className="text-base font-semibold tabular leading-5">{format(d, 'd')}</span>
              </div>
              <ul className="flex-1 min-w-0 flex flex-col gap-1">
                {list.map((it) => (
                  <li key={it.id}>
                    <button type="button" title={it.title} onClick={it.onSelect} disabled={!it.onSelect}
                      className={cn('w-full truncate rounded border px-2 py-1.5 text-left text-xs', TONE[it.tone ?? 'brand'], it.onSelect && 'active:brightness-95')}>
                      {it.label}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
        {!days.some((d) => isSameMonth(d, month) && byDay.get(isoDay(d))?.length) && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing scheduled this month.</li>}
      </ol>
      <div className="hidden sm:block overflow-x-auto">
        <table className="w-full min-w-[720px] table-fixed border-collapse text-xs" aria-label={`Calendar for ${format(month, 'MMMM yyyy')}`}>
          <thead>
            <tr>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <th key={d} scope="col" className="py-1.5 text-left font-medium text-muted-foreground px-2">{d}</th>)}</tr>
          </thead>
          <tbody>
            {weeks.map((w, wi) => (
              <tr key={wi}>
                {w.map((d) => {
                  const key = isoDay(d);
                  const list = byDay.get(key) ?? [];
                  const today = isToday(d);
                  return (
                    <td key={key} className={cn('align-top border border-border h-28 p-1.5', !isSameMonth(d, month) && 'bg-muted/50')}>
                      <div className={cn('mb-1 inline-flex size-6 items-center justify-center rounded-full tabular', today ? 'bg-primary text-primary-foreground font-semibold' : isSameMonth(d, month) ? 'text-foreground' : 'text-muted-foreground')}>
                        <span className="sr-only">{format(d, 'EEEE d MMMM')}{today ? ' (today)' : ''}</span><span aria-hidden>{format(d, 'd')}</span>
                      </div>
                      <ul className="flex flex-col gap-1">
                        {list.slice(0, maxPerDay).map((it) => (
                          <li key={it.id}>
                            <button type="button" title={it.title} onClick={it.onSelect} disabled={!it.onSelect}
                              className={cn('w-full truncate rounded border px-1.5 py-0.5 text-left text-[0.6875rem] leading-4', TONE[it.tone ?? 'brand'], it.onSelect && 'hover:brightness-95')}>
                              {it.label}
                            </button>
                          </li>
                        ))}
                        {list.length > maxPerDay && <li className="text-[0.6875rem] text-muted-foreground px-1" title={list.slice(maxPerDay).map((x) => x.title).join('\n')}>+{list.length - maxPerDay} more</li>}
                      </ul>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
