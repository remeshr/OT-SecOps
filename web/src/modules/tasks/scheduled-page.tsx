import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { CalendarDays, ListOrdered } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDateTime, fmtTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Page } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, StatusBadge, type Tone } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isoDay } from './lib';
import { MonthCalendar, monthRange, type CalendarItem } from './month-calendar';

interface Item { kind: string; id: string; ref?: string; title: string; start: string; end?: string; allDay?: boolean; status?: string; site?: string; owner?: string; severity?: string; href: string; detail?: string }
interface Res { items: Item[]; sources: Record<string, boolean> }

const KINDS: Record<string, { label: string; tone: Tone }> = {
  maintenance_window: { label: 'Maintenance windows', tone: 'brand' }, blackout: { label: 'Blackouts', tone: 'bad' }, restore_test: { label: 'Restore tests', tone: 'info' },
  recertification: { label: 'Recertifications', tone: 'warn' }, report: { label: 'Report schedules', tone: 'neutral' }, audit: { label: 'Audits', tone: 'info' },
  task: { label: 'Tasks', tone: 'brand' }, risk_review: { label: 'Risk reviews', tone: 'warn' }, policy_review: { label: 'Policy reviews', tone: 'neutral' },
};
const SOURCE_LABEL: Record<string, string> = { tasks: 'tasks', maintenance: 'maintenance windows', restoreTests: 'restore tests', recertifications: 'access recertifications', reports: 'report schedules', audits: 'audits & policy reviews', riskReviews: 'risk reviews' };

/** Calendar day of an item: date-only values arrive as midnight UTC. */
const dayKey = (v: string, allDay?: boolean) => (allDay ? String(v).slice(0, 10) : isoDay(new Date(v)));

export default function ScheduledPage() {
  const navigate = useNavigate();
  const [view, setView] = useState<'agenda' | 'calendar'>('agenda');
  const [month, setMonth] = useState(new Date());
  const [kinds, setKinds] = useState<string[]>([]);
  const range = view === 'calendar' ? { from: monthRange(month).fromIso, to: monthRange(month).toIso } : { from: isoDay(new Date()), to: isoDay(addDays(new Date(), 60)) };
  const q = useQuery({ queryKey: ['scheduled', range.from, range.to], queryFn: () => get<Res>('/tasks/scheduled', range) });
  const items = useMemo(() => (q.data?.items ?? []).filter((i) => !kinds.length || kinds.includes(i.kind)), [q.data, kinds]);
  const missing = Object.entries(q.data?.sources ?? {}).filter(([, v]) => !v).map(([k]) => SOURCE_LABEL[k] ?? k);
  const grouped = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) { const k = dayKey(it.start, it.allDay); const arr = m.get(k) ?? []; arr.push(it); m.set(k, arr); }
    return [...m.entries()];
  }, [items]);
  const calItems: CalendarItem[] = items.map((i) => ({ id: `${i.kind}-${i.id}`, day: dayKey(i.start, i.allDay), label: i.title, title: `${KINDS[i.kind]?.label ?? i.kind}: ${i.title}${i.site ? ` · ${i.site}` : ''}`, tone: KINDS[i.kind]?.tone as any, onSelect: () => navigate(i.href) }));
  const present = [...new Set((q.data?.items ?? []).map((i) => i.kind))];

  return (
    <Page title="Scheduled Activities" description="Upcoming maintenance windows, blackouts, restore tests, access recertifications, report runs, audits, reviews and scheduled tasks in one place.">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-input overflow-hidden text-sm" role="group" aria-label="View">
          {([['agenda', 'Agenda (60 days)', ListOrdered], ['calendar', 'Calendar', CalendarDays]] as const).map(([k, l, Icon], i) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={cn('h-8 px-3 inline-flex items-center gap-1.5 hover:bg-accent', i && 'border-s border-input', view === k && 'bg-accent text-primary font-medium')}><Icon className="size-4" />{l}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by type">
          {present.map((k) => (
            <button key={k} type="button" aria-pressed={kinds.includes(k)} onClick={() => setKinds((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))}
              className={cn('rounded-full border px-2.5 h-7 text-xs', kinds.includes(k) ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-accent')}>{KINDS[k]?.label ?? k}</button>
          ))}
          {kinds.length > 0 && <button type="button" className="text-xs text-primary px-2" onClick={() => setKinds([])}>Clear</button>}
        </div>
      </div>
      {missing.length > 0 && <p className="text-xs text-muted-foreground">Not shown because your role cannot view them: {missing.join(', ')}.</p>}
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : view === 'calendar' ? (
        <Card className="p-4"><MonthCalendar month={month} onMonthChange={setMonth} items={calItems} loading={q.isFetching} /></Card>
      ) : q.isLoading ? <Skeleton className="h-96 ots-skeleton" /> : !grouped.length ? (
        <Card><EmptyState icon={<CalendarDays />} title="Nothing scheduled in the next 60 days" description="Schedule maintenance windows, restore tests and reviews so that work is planned around production." /></Card>
      ) : (
        <Card className="divide-y divide-border">
          {grouped.map(([day, list]) => (
            <section key={day} className="grid gap-2 px-4 py-3 md:grid-cols-[10rem_1fr]" aria-label={day}>
              <h3 className="text-sm font-semibold text-mono">{format(new Date(`${day}T12:00:00`), 'EEE d MMM yyyy')}{day === isoDay(new Date()) && <span className="ms-2 text-xs text-primary">Today</span>}</h3>
              <ul className="flex flex-col gap-1.5">
                {list.map((i) => (
                  <li key={`${i.kind}-${i.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="w-24 text-xs tabular text-muted-foreground">{i.allDay ? 'All day' : i.end ? `${fmtTime(i.start)}–${fmtTime(i.end)}` : fmtTime(i.start)}</span>
                    <Pill tone={KINDS[i.kind]?.tone ?? 'neutral'} icon={false}>{KINDS[i.kind]?.label.replace(/s$/, '') ?? i.kind}</Pill>
                    <Link to={i.href} className="flex-1 min-w-48 hover:text-primary" title={i.end ? `Until ${fmtDateTime(i.end)}` : undefined}>{i.title}</Link>
                    {i.site && <span className="text-xs text-muted-foreground">{i.site}</span>}
                    {i.owner && <span className="text-xs text-muted-foreground">{i.owner}</span>}
                    {i.status && <StatusBadge value={i.status} />}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Card>
      )}
      <p className="text-xs text-muted-foreground">Times are shown in your display timezone; maintenance windows also apply in the site’s local time. Report schedules show the next run only.</p>
    </Page>
  );
}
