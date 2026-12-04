import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, List, Pencil, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '@/lib/api';
import { displayTimezone, fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { SiteSelectInline } from '@/components/app/pickers';
import { InlinePanel } from '@/components/app/form-page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SimulatedBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Notice, Segmented } from '../vulnerabilities/kit';
import { WindowTimes } from './plan';

interface Win {
  id: string; ref: string; title: string; kind: string; status: string; starts_at: string; ends_at: string; site_id: string; site_name: string; site_timezone: string; production_constraints?: string;
  owner_name?: string; approved_change_count: number; deployment_count: number; deployments: any[]; changes: any[]; assessments: any[];
}
const KIND_CLS: Record<string, string> = {
  maintenance: 'bg-info-soft text-info border-info/30',
  blackout: 'bg-danger-soft text-danger border-danger/30 [background-image:repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklab,var(--danger)_12%,transparent)_6px_8px)]',
  shutdown: 'bg-warning-soft text-warning border-warning/30',
};
const KIND_LABEL: Record<string, string> = { maintenance: 'Maintenance', blackout: 'Blackout', shutdown: 'Shutdown' };

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function MonthGrid({ month, windows, conflictIds, onPick }: { month: Date; windows: Win[]; conflictIds: Set<string>; onPick: (w: Win) => void }) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // Monday start
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const today = dayKey(new Date());
  return (
    <div role="grid" aria-label={`Maintenance calendar ${month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}`} className="grid grid-cols-7 border-t border-s border-border rounded-lg overflow-hidden">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} role="columnheader" className="border-e border-b border-border bg-muted/60 px-2 py-1.5 text-[0.6875rem] font-medium text-muted-foreground">{d}</div>)}
      {days.map((d) => {
        const ds = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), de = ds + 86400_000;
        const items = windows.filter((w) => new Date(w.starts_at).getTime() < de && new Date(w.ends_at).getTime() > ds);
        const out = d.getMonth() !== month.getMonth();
        return (
          <div key={d.toISOString()} role="gridcell" aria-label={`${d.toDateString()}: ${items.length} window(s)`} className={cn('min-h-24 border-e border-b border-border p-1.5 flex flex-col gap-1', out && 'bg-muted/30')}>
            <span className={cn('text-xs tabular self-end rounded-full px-1.5', dayKey(d) === today ? 'bg-primary text-primary-foreground' : out ? 'text-muted-foreground/60' : 'text-muted-foreground')}>{d.getDate()}</span>
            {items.slice(0, 3).map((w) => (
              <button key={w.id} type="button" onClick={() => onPick(w)} title={`${w.title} (${KIND_LABEL[w.kind]}) · ${w.site_name}`}
                className={cn('text-left truncate rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium', KIND_CLS[w.kind], w.status === 'cancelled' && 'line-through opacity-60')}>
                {conflictIds.has(w.id) && <AlertTriangle className="inline size-3 me-0.5" aria-label="Conflict" />}{KIND_LABEL[w.kind]}: {w.title}
              </button>
            ))}
            {items.length > 3 && <span className="text-[0.6875rem] text-muted-foreground">+{items.length - 3} more</span>}
          </div>
        );
      })}
    </div>
  );
}

function WindowDetail({ w, conflicts, onClose }: { w: Win | null; conflicts: any[]; onClose: () => void }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (w) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [w?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!w) return null;
  const mine = conflicts.filter((c) => c.a === w.id || c.b === w.id);
  const heading = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2';
  const row = 'flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm';
  return (
    <div ref={ref} className="scroll-mt-24">
      <InlinePanel open title={w.title} description={`${w.ref} · ${KIND_LABEL[w.kind]} · ${w.site_name}`} onCancel={onClose}>
        <div className="flex flex-col gap-5">
          {mine.map((c) => <Notice key={c.a + c.b} tone={c.severity === 'high' ? 'bad' : 'warn'} title="Conflict">{c.reason}</Notice>)}
          <div className="grid gap-5 lg:grid-cols-2">
            <FieldList columns={1} items={[
              { label: 'When (site time)', value: <WindowTimes starts={w.starts_at} ends={w.ends_at} tz={w.site_timezone} /> },
              { label: 'Status', value: <StatusBadge value={w.status} /> }, { label: 'Owner', value: w.owner_name },
              { label: 'Production constraints', value: w.production_constraints },
            ]} />
            <div className="flex flex-col gap-5 min-w-0">
              <div>
                <h3 className={heading}>Deployments ({w.deployments.length})</h3>
                {w.deployments.length ? <ul className="flex flex-col gap-1.5">{w.deployments.map((d) => <li key={d.id} className={row}><Link to={`/patches/deployments/${d.id}`} className="hover:text-primary truncate min-w-0"><span className="font-mono text-xs">{d.ref}</span> {d.title}</Link><span className="flex gap-1"><StatusBadge value={d.status} />{d.simulated && <SimulatedBadge />}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">None</p>}
              </div>
              <div>
                <h3 className={heading}>Change requests ({w.changes.length}) · approved {w.approved_change_count}</h3>
                {w.changes.length ? <ul className="flex flex-col gap-1.5">{w.changes.map((c) => <li key={c.id} className={row}><Link to={`/tasks/changes/${c.id}`} className="hover:text-primary truncate min-w-0"><span className="font-mono text-xs">{c.ref}</span> {c.title}</Link><StatusBadge value={c.status} /></li>)}</ul> : <p className="text-sm text-muted-foreground">None</p>}
              </div>
              {w.assessments.length > 0 && (
                <div>
                  <h3 className={heading}>Assessments ({w.assessments.length})</h3>
                  <ul className="flex flex-col gap-1.5">{w.assessments.map((j) => <li key={j.id} className={row}><Link to={`/vulnerabilities/assessments/${j.id}`} className="hover:text-primary truncate min-w-0"><span className="font-mono text-xs">{j.ref}</span> {j.name}</Link><StatusBadge value={j.status} /></li>)}</ul>
                </div>
              )}
            </div>
          </div>
          {can('tasks:write') && <Button variant="outline" className="self-start" onClick={() => navigate(`/patches/windows/${w.id}/edit`)}><Pencil className="size-4" />Edit window</Button>}
        </div>
      </InlinePanel>
    </div>
  );
}

function WindowRowDetail({ r }: { r: any }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="p-4 sm:p-5 flex flex-col gap-4 min-w-0">
      <FieldList columns={2} items={[
        { label: 'Type', value: KIND_LABEL[r.kind] }, { label: 'Status', value: <StatusBadge value={r.status} /> },
        { label: 'When (site time)', value: <WindowTimes starts={r.starts_at} ends={r.ends_at} tz={r.site_timezone} />, wide: true },
        { label: 'Site', value: r.site_name }, { label: 'Owner', value: r.owner_name },
        { label: 'Approved changes', value: r.approved_change_count }, { label: 'Deployments', value: r.deployment_count },
        { label: 'Production constraints', value: r.production_constraints, wide: true },
      ]} />
      {can('tasks:write') && <Button variant="outline" className="self-start" onClick={() => navigate(`/patches/windows/${r.id}/edit`)}><Pencil className="size-4" />Edit window</Button>}
    </div>
  );
}

const LIST_COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 90 },
  { key: 'title', label: 'Window', kind: 'title', width: 280, sub: (r) => r.site_name },
  { key: 'kind', label: 'Type', width: 120, render: (r) => <span className={cn('rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium', KIND_CLS[r.kind])}>{KIND_LABEL[r.kind]}</span> },
  { key: 'starts_at', label: 'Starts (site time)', width: 210, render: (r) => <span className="flex flex-col"><span className="tabular">{fmtDateTime(r.starts_at, r.site_timezone)}</span><span className="text-[0.6875rem] text-muted-foreground">{r.site_timezone}</span></span> },
  { key: 'ends_at', label: 'Ends (site time)', width: 180, render: (r) => <span className="tabular">{fmtDateTime(r.ends_at, r.site_timezone)}</span> },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'approved_change_count', label: 'Approved changes', kind: 'number', width: 140 },
  { key: 'deployment_count', label: 'Deployments', kind: 'number', width: 120 },
  { key: 'production_constraints', label: 'Production constraints', width: 260 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
];

export default function WindowsPage() {
  const { can, sites } = useAuth();
  const [view, setView] = useState<'calendar' | 'list'>('calendar');
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [site, setSite] = useState<string | null>(null);
  const [picked, setPicked] = useState<Win | null>(null);
  const navigate = useNavigate();
  const from = new Date(month.getFullYear(), month.getMonth(), -6).toISOString();
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 8).toISOString();
  const cal = useQuery({ queryKey: ['r', 'maintenance_windows', 'calendar', from, site], queryFn: () => get<{ windows: Win[]; conflicts: any[] }>('/maintenance-windows/calendar', { from, to, site_id: site ?? undefined }), enabled: view === 'calendar' });
  const conflictIds = useMemo(() => new Set((cal.data?.conflicts ?? []).flatMap((c) => [c.a, c.b])), [cal.data]);
  const topSites = sites.filter((s) => s.kind === 'site');
  return (
    <Page title="Maintenance Windows" description="Maintenance windows, blackout periods and shutdowns per site, with production constraints, conflicts and the changes planned in each window."
      actions={<>
        <Segmented label="View" value={view} onChange={(v) => setView((v || 'calendar') as any)} options={[{ value: 'calendar', label: <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" />Calendar</span> }, { value: 'list', label: <span className="inline-flex items-center gap-1"><List className="size-3.5" />List</span> }]} />
        {can('tasks:write') && <Button onClick={() => navigate('/patches/windows/new')}><Plus className="size-4" />New window</Button>}
      </>}>
      {view === 'calendar' && <WindowDetail w={picked} conflicts={cal.data?.conflicts ?? []} onClose={() => setPicked(null)} />}
      {view === 'calendar' ? (
        <Card className="p-3 sm:p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" mode="icon" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="size-4" /></Button>
            <h2 className="text-base font-semibold text-mono w-40 sm:w-44 text-center" aria-live="polite">{month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</h2>
            <Button variant="outline" mode="icon" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="size-4" /></Button>
            <Button variant="ghost" size="sm" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>Today</Button>
            <SiteSelectInline value={site} onChange={setSite} sites={topSites} className="ms-auto" />
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {Object.keys(KIND_LABEL).map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span aria-hidden className={cn('inline-block size-3 rounded border', KIND_CLS[k])} />{KIND_LABEL[k]}</span>)}
            <span className="inline-flex items-center gap-1"><AlertTriangle className="size-3" aria-hidden />Conflict</span>
            <span className="ms-auto">Grid placed in your timezone ({displayTimezone()}); details show site local time.</span>
          </div>
          {cal.isError ? <ErrorState error={cal.error} onRetry={() => cal.refetch()} /> : cal.isLoading ? <Skeleton className="h-[32rem] w-full ots-skeleton" /> : (
            <div className="overflow-x-auto"><div className="min-w-[720px]"><MonthGrid month={month} windows={cal.data?.windows ?? []} conflictIds={conflictIds} onPick={setPicked} /></div></div>
          )}
          {(cal.data?.conflicts.length ?? 0) > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Conflicts in view ({cal.data!.conflicts.length})</h3>
              {cal.data!.conflicts.map((c) => <Notice key={c.a + c.b} tone={c.severity === 'high' ? 'bad' : 'warn'}>{c.reason}</Notice>)}
            </div>
          )}
          {!cal.isLoading && !cal.data?.windows.length && <EmptyState icon={<CalendarDays />} title="No windows this month" description="Create maintenance windows and blackout periods so deployments and assessments can be scheduled safely." />}
        </Card>
      ) : (
        <ResourceTable resource="maintenance_windows" columns={LIST_COLUMNS} defaultSort="starts_at" exportTitle="Maintenance windows" selectable={false}
          filters={[{ key: 'kind' }, { key: 'status' }, { key: 'site_id', label: 'Site' }, { key: 'starts_at', kind: 'daterange' }, { key: 'owner_id', label: 'Owner' }]}
          drawerTitle={(r: any) => `${r.ref} · ${r.title}`} drawer={(r: any) => <WindowRowDetail r={r} />}
          emptyState={<EmptyState icon={<CalendarDays />} title="No maintenance windows" />} />
      )}
    </Page>
  );
}
