import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, CalendarClock, ChartBar, ChartBarBig, ChartLine, ChartPie, Check, Copy, Database, ExternalLink, Loader2, RefreshCw, Save, Search, Table2, X, type LucideIcon,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, patch, post } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { datumId, GroupChart, toData, type ChartDatum } from './custom-chart';
import { CustomFiltersEditor } from './custom-filters';
import { GenerateBar } from './format-picker';
import { MODULE_LABEL } from './meta';
import { formatCell } from './report-document';
import type { AggFn, CustomChart, CustomDefinition, CustomSource, DateBucket } from './types';
import { useCustomPreview, useCustomSources, useCustomTemplate, useDebounced, useGenerateCustom } from './use-reports';

const CHARTS: { key: CustomChart; label: string; icon: LucideIcon }[] = [
  { key: 'donut', label: 'Donut', icon: ChartPie }, { key: 'pie', label: 'Pie', icon: ChartPie }, { key: 'bar', label: 'Bar', icon: ChartBar },
  { key: 'hbar', label: 'Horizontal', icon: ChartBarBig }, { key: 'line', label: 'Line', icon: ChartLine }, { key: 'table', label: 'Table only', icon: Table2 },
];
const AGGS: { key: AggFn; label: string }[] = [{ key: 'count', label: 'Count of records' }, { key: 'sum', label: 'Sum of' }, { key: 'avg', label: 'Average of' }, { key: 'min', label: 'Minimum of' }, { key: 'max', label: 'Maximum of' }];
const BUCKETS: DateBucket[] = ['day', 'week', 'month', 'quarter', 'year'];
const PREFERRED_GROUPS = ['severity', 'status', 'criticality', 'priority', 'rating', 'category_id', 'category', 'type', 'site_id'];

/** Sensible starting definition for a data source. */
function defaultsFor(s: CustomSource): CustomDefinition {
  const cols = s.fields.filter((f) => f.column);
  const pick = [s.titleField, 'ref', ...cols.filter((f) => f.type === 'enum').map((f) => f.key), 'site_name', 'owner_name', ...cols.map((f) => f.key)];
  const columns = [...new Set(pick)].filter((k) => cols.some((c) => c.key === k)).slice(0, 6);
  const group = PREFERRED_GROUPS.map((k) => s.fields.find((f) => f.key === k && f.groupable)).find(Boolean) ?? s.fields.find((f) => f.groupable && f.type === 'enum') ?? null;
  return { source: s.name, title: `${s.plural} report`, description: '', columns: columns.length ? columns : cols.slice(0, 1).map((c) => c.key), filters: {},
    groupBy: group?.key ?? null, dateBucket: 'month', aggregate: { fn: 'count' }, chart: group?.type === 'date' || group?.type === 'datetime' ? 'line' : 'donut', sort: null, limit: 500, topN: 12 };
}

const parse = <T,>(s: string | null, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };

function Panel({ title, step, children, className, aside }: { title: string; step: number; children: React.ReactNode; className?: string; aside?: React.ReactNode }) {
  return (
    <section className={cn('rounded-xl border border-border bg-card shadow-[var(--shadow-card)] min-w-0', className)} aria-labelledby={`cb-${step}`}>
      <header className="flex items-center gap-2.5 px-4 pt-4">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[0.6875rem] font-semibold text-primary">{step}</span>
        <h2 id={`cb-${step}`} className="text-sm font-semibold text-mono flex-1">{title}</h2>
        {aside}
      </header>
      <div className="p-4 pt-3">{children}</div>
    </section>
  );
}

export default function CustomBuilderPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { can, user } = useAuth();
  const invalidate = useInvalidate();
  const sources = useCustomSources();
  const tpl = useCustomTemplate(id);
  const generate = useGenerateCustom();
  const [def, setDef] = useState<CustomDefinition | null>(null);
  const [activeFilters, setActiveFilters] = useState<string[]>([]);
  const [drill, setDrill] = useState<{ id: string; value: string | null; label: string } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [colQuery, setColQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);

  // Initialise from a saved custom report, or from URL hints (dashboard drill-through), or the first source.
  useEffect(() => {
    if (def || !sources.data) return;
    if (id) {
      if (!tpl.data) return;
      setDef(tpl.data.definition); setSavedSnapshot(JSON.stringify(tpl.data.definition));
      setActiveFilters(Object.keys(tpl.data.definition.filters ?? {}));
      return;
    }
    const src = sources.data.find((s) => s.name === params.get('source')) ?? sources.data.find((s) => s.name === 'vulnerabilities') ?? sources.data[0];
    if (!src) return;
    const d = defaultsFor(src);
    const g = params.get('groupBy');
    if (g && src.fields.some((f) => f.key === g && f.groupable)) d.groupBy = g;
    const f = parse<Record<string, any>>(params.get('f'), {});
    d.filters = f; setActiveFilters(Object.keys(f));
    if (params.get('title')) d.title = params.get('title')!;
    const ch = params.get('chart') as CustomChart | null;
    if (ch && CHARTS.some((c) => c.key === ch)) d.chart = ch;
    setDef(d);
    if (params.has('drill')) { const v = params.get('drill'); setDrill({ id: v ?? '__null__', value: v === '__null__' ? null : v, label: params.get('drillLabel') ?? v ?? 'Unknown' }); }
  }, [sources.data, tpl.data, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const source = sources.data?.find((s) => s.name === def?.source);
  const debounced = useDebounced(def, 350);
  const preview = useCustomPreview(debounced, drill ? { value: drill.value } : null);
  const p = preview.data;
  const groupField = source?.fields.find((f) => f.key === def?.groupBy);
  const data = useMemo<ChartDatum[]>(() => (p ? toData(p.groups, p.other, p.group?.type === 'enum') : []), [p]);
  const dirty = !!def && JSON.stringify(def) !== savedSnapshot;

  // Changing the grouping invalidates drill-down and hidden categories.
  useEffect(() => { setHidden(new Set()); }, [def?.source, def?.groupBy, def?.dateBucket]);
  useEffect(() => { if (!params.has('drill') || def?.groupBy !== params.get('groupBy')) setDrill(null); }, [def?.source, def?.groupBy, def?.dateBucket]); // eslint-disable-line react-hooks/exhaustive-deps

  if (sources.isLoading || (id && tpl.isLoading)) return <PageSkeleton />;
  if (sources.isError) return <Page title="Custom report"><ErrorState error={sources.error} onRetry={() => sources.refetch()} /></Page>;
  if (id && tpl.isError) return <Page title="Custom report"><ErrorState error={tpl.error} onRetry={() => tpl.refetch()} /></Page>;
  if (!sources.data?.length) return <Page title="Custom report"><EmptyState icon={<Database />} title="No data sources available" description="You need read access to at least one module to build a custom report." /></Page>;
  if (!def || !source) return <PageSkeleton />;
  if (id && tpl.data && !tpl.data.allowed) return <Page title={tpl.data.name}><EmptyState title="You can’t open this custom report" description={`It reports on ${source.plural.toLowerCase()}, which you don’t have permission to read.`} /></Page>;

  const set = <K extends keyof CustomDefinition>(k: K, v: CustomDefinition[K]) => setDef((d) => (d ? { ...d, [k]: v } : d));
  const columnFields = source.fields.filter((f) => f.column);
  const groupable = source.fields.filter((f) => f.groupable);
  const numeric = source.fields.filter((f) => f.numeric);
  const sortable = source.fields.filter((f) => f.sortable && (f.column || f.key === 'created_at' || f.key === 'updated_at'));
  const isDate = groupField?.type === 'date' || groupField?.type === 'datetime';
  const moveCol = (i: number, dir: -1 | 1) => { const j = i + dir; if (j < 0 || j >= def.columns.length) return; const n = [...def.columns]; [n[i], n[j]] = [n[j], n[i]]; set('columns', n); };
  const changeSource = (name: string) => { const s = sources.data!.find((x) => x.name === name); if (s) { setDef({ ...defaultsFor(s), title: def.title === `${source.plural} report` ? `${s.plural} report` : def.title }); setActiveFilters([]); setDrill(null); } };
  const selectDatum = (d: ChartDatum | null) => setDrill(d ? { id: datumId(d), value: d.key, label: d.label } : null);
  const toggleHidden = (k: string) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const recordHref = (r: Record<string, any>) => (p?.source.route && r.id ? p.source.route.replace(':id', r.id) : null);

  const save = async (mode: 'update' | 'new') => {
    if (!def.title.trim()) { toast.error('Give the report a title'); return; }
    setSaving(true);
    try {
      const body = { name: def.title.trim(), description: def.description || null, definition: def };
      const res = mode === 'update' && id ? await patch<{ data: { id: string } }>(`/reports/custom/templates/${id}`, body) : await post<{ data: { id: string } }>('/reports/custom/templates', body);
      toast.success(mode === 'update' ? 'Custom report updated' : 'Custom report saved');
      invalidate('report_templates');
      setSavedSnapshot(JSON.stringify(def));
      if (mode === 'new' || !id) navigate(`/reports/custom/${res.data.id}`, { replace: true });
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setSaving(false); }
  };

  const canSave = can('reports:write');
  const ownReport = !id || tpl.data?.created_by === user?.id || can('reports:admin');
  const scheduleHref = id ? `/reports/scheduled/new?type=custom&tpl=${id}&name=${encodeURIComponent(def.title)}` : null;

  return (
    <Page title={id ? def.title || 'Custom report' : 'Create a custom report'} crumbs={[{ title: 'Custom reports', path: '/reports/custom' }, { title: id ? 'Edit' : 'New' }]}
      description="Pick any data you can access, shape it, and watch the preview update live. Click a slice or bar to drill into its records."
      actions={
        <>
          {canSave && id && <Button variant="outline" onClick={() => save('new')} disabled={saving}><Copy className="size-4" />Save as copy</Button>}
          {canSave && ownReport && <Button onClick={() => save(id ? 'update' : 'new')} disabled={saving || (!!id && !dirty)}>{saving ? <Loader2 className="size-4 animate-spin" /> : id && !dirty ? <Check className="size-4" /> : <Save className="size-4" />}{id ? (dirty ? 'Save changes' : 'Saved') : 'Save report'}</Button>}
        </>
      }>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] items-start">
        {/* ---------------- Configuration */}
        <div className="flex flex-col gap-4 min-w-0">
          <Panel step={1} title="Data source">
            <Select value={def.source} onValueChange={changeSource}>
              <SelectTrigger aria-label="Data source"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-80">
                {Object.entries(sources.data.reduce<Record<string, CustomSource[]>>((m, s) => { (m[s.module] ??= []).push(s); return m; }, {})).map(([mod, list]) => (
                  <SelectGroup key={mod}>
                    <SelectLabel>{MODULE_LABEL[mod] ?? mod.replace(/^\w/, (c) => c.toUpperCase())}</SelectLabel>
                    {list.map((s) => <SelectItem key={s.name} value={s.name}>{s.plural}</SelectItem>)}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
            {source.description && <p className="text-[0.6875rem] text-muted-foreground mt-2">{source.description}</p>}
            {!source.canExport && <p className="text-[0.6875rem] text-warning mt-2">You can preview this data but not export it (needs “{source.module}:export”).</p>}
          </Panel>

          <Panel step={2} title="Visualise">
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Chart type">
                {CHARTS.map((c) => {
                  const on = def.chart === c.key;
                  return (
                    <button key={c.key} type="button" role="radio" aria-checked={on} onClick={() => set('chart', c.key)}
                      className={cn('flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-[0.6875rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground')}>
                      <c.icon className={cn('size-4', c.key === 'pie' && 'fill-current/20', c.key === 'hbar' && 'rotate-0')} aria-hidden />{c.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cb-group">Group by</Label>
                <Select value={def.groupBy ?? '__none'} onValueChange={(v) => { const g = groupable.find((f) => f.key === v); setDef({ ...def, groupBy: v === '__none' ? null : v, chart: v === '__none' ? 'table' : (g?.type === 'date' || g?.type === 'datetime') && (def.chart === 'pie' || def.chart === 'donut') ? 'line' : def.chart === 'table' ? 'donut' : def.chart }); }}>
                  <SelectTrigger id="cb-group"><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="__none">No grouping (table only)</SelectItem>
                    {groupable.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {isDate && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">Time interval</span>
                  <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Time interval">
                    {BUCKETS.map((b) => (
                      <button key={b} type="button" role="radio" aria-checked={def.dateBucket === b} onClick={() => set('dateBucket', b)}
                        className={cn('h-7 rounded-md border px-2 text-xs capitalize', def.dateBucket === b ? 'border-primary/50 bg-primary/10 text-primary font-medium' : 'border-input text-muted-foreground hover:bg-accent')}>{b}</button>
                    ))}
                  </div>
                </div>
              )}
              {def.groupBy && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="cb-agg">Measure</Label>
                    <Select value={def.aggregate.fn} onValueChange={(v) => set('aggregate', { fn: v as AggFn, field: v === 'count' ? null : def.aggregate.field ?? numeric[0]?.key ?? null })}>
                      <SelectTrigger id="cb-agg"><SelectValue /></SelectTrigger>
                      <SelectContent>{AGGS.filter((a) => a.key === 'count' || numeric.length).map((a) => <SelectItem key={a.key} value={a.key}>{a.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="cb-aggf">Numeric field</Label>
                    <Select value={def.aggregate.field ?? ''} onValueChange={(v) => set('aggregate', { ...def.aggregate, field: v })} disabled={def.aggregate.fn === 'count'}>
                      <SelectTrigger id="cb-aggf"><SelectValue placeholder={def.aggregate.fn === 'count' ? '—' : 'Choose'} /></SelectTrigger>
                      <SelectContent>{numeric.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
              )}
              {def.groupBy && !isDate && (
                <div className="flex items-center gap-3">
                  <Label htmlFor="cb-top" className="shrink-0">Show top</Label>
                  <input id="cb-top" type="range" min={3} max={30} value={def.topN} onChange={(e) => set('topN', Number(e.target.value))} className="flex-1 accent-[var(--primary)]" />
                  <span className="w-14 text-right text-xs tabular text-muted-foreground">{def.topN} groups</span>
                </div>
              )}
            </div>
          </Panel>

          <Panel step={3} title="Filters" aside={Object.keys(def.filters).length ? <button type="button" className="text-xs text-primary hover:underline" onClick={() => { set('filters', {}); setActiveFilters([]); }}>Clear</button> : null}>
            <div className="flex flex-col gap-3">
              <div className="relative">
                <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" aria-hidden />
                <Input className="ps-8" placeholder={`Search ${source.plural.toLowerCase()}…`} aria-label="Search text" value={def.q ?? ''} onChange={(e) => set('q', e.target.value || undefined)} maxLength={200} />
              </div>
              <CustomFiltersEditor source={source} value={def.filters} onChange={(f) => set('filters', f)} active={activeFilters} setActive={setActiveFilters} />
              <p className="text-[0.6875rem] text-muted-foreground">Your organisation and site scope always apply on top of these filters.</p>
            </div>
          </Panel>

          <Panel step={4} title={`Columns (${def.columns.length})`} aside={<button type="button" className="text-xs text-primary hover:underline" onClick={() => set('columns', defaultsFor(source).columns)}>Reset</button>}>
            <Input placeholder="Find a column…" aria-label="Find a column" value={colQuery} onChange={(e) => setColQuery(e.target.value)} className="mb-2" />
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border max-h-72 overflow-y-auto">
              {[...def.columns, ...columnFields.map((c) => c.key).filter((k) => !def.columns.includes(k))]
                .map((k) => columnFields.find((c) => c.key === k)).filter((c): c is NonNullable<typeof c> => !!c && (!colQuery || c.label.toLowerCase().includes(colQuery.toLowerCase())))
                .map((c) => {
                  const i = def.columns.indexOf(c.key);
                  return (
                    <li key={c.key} className="flex items-center gap-2 px-2.5 py-1 text-[0.8125rem]">
                      <input id={`col-${c.key}`} type="checkbox" className="size-4 accent-[var(--primary)]" checked={i >= 0} disabled={i >= 0 && def.columns.length === 1}
                        onChange={(e) => set('columns', e.target.checked ? [...def.columns, c.key].slice(0, 30) : def.columns.filter((x) => x !== c.key))} />
                      <label htmlFor={`col-${c.key}`} className="flex-1 truncate">{c.label}</label>
                      {i >= 0 && <>
                        <Button variant="ghost" mode="icon" size="sm" disabled={i === 0} onClick={() => moveCol(i, -1)} aria-label={`Move ${c.label} up`}><ArrowUp className="size-3.5" /></Button>
                        <Button variant="ghost" mode="icon" size="sm" disabled={i === def.columns.length - 1} onClick={() => moveCol(i, 1)} aria-label={`Move ${c.label} down`}><ArrowDown className="size-3.5" /></Button>
                      </>}
                    </li>
                  );
                })}
            </ul>
            <p className="text-[0.6875rem] text-muted-foreground mt-2">Up to 30 columns. More than six renders documents in landscape.</p>
          </Panel>

          <Panel step={5} title="Sort & rows">
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1.5 col-span-2 sm:col-span-1">
                <Label htmlFor="cb-sort">Sort by</Label>
                <Select value={def.sort?.field ?? '__default'} onValueChange={(v) => set('sort', v === '__default' ? null : { field: v, dir: def.sort?.dir ?? 'desc' })}>
                  <SelectTrigger id="cb-sort"><SelectValue /></SelectTrigger>
                  <SelectContent className="max-h-72"><SelectItem value="__default">Default order</SelectItem>{sortable.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5 col-span-2 sm:col-span-1">
                <Label htmlFor="cb-dir">Direction</Label>
                <Select value={def.sort?.dir ?? 'desc'} onValueChange={(v) => def.sort && set('sort', { ...def.sort, dir: v as 'asc' | 'desc' })} disabled={!def.sort}>
                  <SelectTrigger id="cb-dir"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="desc">Descending</SelectItem><SelectItem value="asc">Ascending</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5 col-span-2">
                <Label htmlFor="cb-limit">Row limit for the detail table</Label>
                <Input id="cb-limit" type="number" min={1} max={10000} value={def.limit} onChange={(e) => set('limit', Math.max(1, Math.min(10000, Number(e.target.value) || 1)))} />
                <p className="text-[0.6875rem] text-muted-foreground">Charts always use every matching record. PDF shows up to 1,500 rows, Word 2,000, HTML 5,000; Excel all rows up to the limit.</p>
              </div>
            </div>
          </Panel>

          <Panel step={6} title="Title & description">
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5"><Label htmlFor="cb-title">Title</Label><Input id="cb-title" value={def.title} maxLength={160} onChange={(e) => set('title', e.target.value)} /></div>
              <div className="flex flex-col gap-1.5"><Label htmlFor="cb-desc">Description</Label><Textarea id="cb-desc" rows={2} maxLength={1000} value={def.description ?? ''} onChange={(e) => set('description', e.target.value)} placeholder="Shown under the title in every format" /></div>
            </div>
          </Panel>
        </div>

        {/* ---------------- Live preview */}
        <div className="flex flex-col gap-4 min-w-0 lg:sticky lg:top-4">
          <section className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)] overflow-hidden min-w-0" aria-labelledby="cb-preview" aria-busy={preview.isFetching}>
            <div className="relative px-4 sm:px-5 py-4 border-b border-border bg-gradient-to-br from-primary/[0.08] via-transparent to-transparent">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-primary">Live preview · {source.plural}</p>
                  <h2 id="cb-preview" className="text-lg font-semibold text-mono leading-snug break-words">{def.title || 'Untitled report'}</h2>
                  {def.description && <p className="text-xs text-muted-foreground mt-0.5 break-words">{def.description}</p>}
                </div>
                <span className="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground" aria-live="polite">
                  {preview.isFetching ? <><Loader2 className="size-3 animate-spin" />Updating…</> : p ? <button type="button" onClick={() => preview.refetch()} className="inline-flex items-center gap-1 hover:text-foreground"><RefreshCw className="size-3" />Live</button> : null}
                </span>
              </div>
              <dl className="mt-4 grid grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4 gap-2">
                {[
                  { l: 'Records matched', v: p ? fmtNumber(p.records) : '—' },
                  { l: p?.valueLabel ?? 'Measure', v: p?.overall != null ? fmtNumber(p.overall, 2) : '—' },
                  { l: 'Groups', v: p ? (p.group ? fmtNumber(p.groupCount) : 'None') : '—' },
                  { l: drill ? `Rows in “${drill.label}”` : 'Rows shown', v: p ? `${fmtNumber(p.shown)} / ${fmtNumber(p.matched)}` : '—' },
                ].map((k) => (
                  <div key={k.l} className="rounded-lg border border-border bg-card/80 px-3 py-2 min-w-0">
                    <dt className="text-[0.6875rem] text-muted-foreground truncate">{k.l}</dt>
                    <dd className="text-lg font-semibold tabular text-mono truncate">{k.v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className={cn('p-4 sm:p-5 transition-opacity', preview.isFetching && 'opacity-70')}>
              {preview.isError && !p ? <ErrorState error={preview.error} onRetry={() => preview.refetch()} className="py-8" />
                : !p ? <Skeleton className="h-72 w-full ots-skeleton" />
                : (
                  <>
                    {preview.isError && <p role="alert" className="mb-3 rounded-md border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">{errorMessage(preview.error)} — showing the last valid preview.</p>}
                    {p.group && def.chart !== 'table' ? (
                      data.length ? (
                        <GroupChart data={data} chart={def.chart as Exclude<CustomChart, 'table'>} valueLabel={p.valueLabel} hidden={hidden} onToggle={toggleHidden}
                          selected={drill?.id ?? null} onSelect={selectDatum} ariaLabel={`${p.valueLabel} by ${p.group.label}`} height={320} />
                      ) : <p className="py-10 text-center text-sm text-muted-foreground">No records match these filters.</p>
                    ) : p.group ? (
                      <div className="overflow-x-auto rounded-lg border border-border">
                        <table className="w-full text-[0.8125rem]">
                          <thead className="bg-muted/60 text-left"><tr><th scope="col" className="px-3 py-2 font-medium">{p.group.label}</th><th scope="col" className="px-3 py-2 font-medium text-right">{p.valueLabel}</th></tr></thead>
                          <tbody>{data.map((d) => (
                            <tr key={datumId(d)} className={cn('border-t border-border', drill?.id === datumId(d) && 'bg-primary/5')}>
                              <td className="px-3 py-1.5">{d.isOther ? d.label : <button type="button" className="hover:underline text-left" onClick={() => selectDatum(drill?.id === datumId(d) ? null : d)}>{d.label}</button>}</td>
                              <td className="px-3 py-1.5 text-right tabular">{fmtNumber(d.value, 2)}</td>
                            </tr>))}
                          </tbody>
                        </table>
                      </div>
                    ) : <p className="text-xs text-muted-foreground">Choose a “Group by” field to add a chart.</p>}
                    {p.group && p.groupCount > p.groups.length && <p className="mt-2 text-[0.6875rem] text-muted-foreground">Showing {p.groups.length} of {p.groupCount} groups{p.other != null ? '; the rest are combined as “Other”' : ''}.</p>}
                  </>
                )}
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)] min-w-0" aria-labelledby="cb-rows">
            <div className="flex flex-wrap items-center gap-2 px-4 sm:px-5 py-3 border-b border-border">
              <h2 id="cb-rows" className="text-sm font-semibold text-mono flex-1">Detail records</h2>
              {drill && (
                <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 ps-2.5 pe-1 py-0.5 text-xs text-primary">
                  {groupField?.label ?? 'Group'}: {drill.label}
                  <button type="button" onClick={() => setDrill(null)} className="rounded-full p-0.5 hover:bg-primary/15" aria-label="Clear drill-down"><X className="size-3" /></button>
                </span>
              )}
              {p && <span className="text-xs text-muted-foreground">{fmtNumber(p.shown)} of {fmtNumber(p.matched)} shown in preview</span>}
            </div>
            {!p ? <div className="p-4"><Skeleton className="h-40 ots-skeleton" /></div> : !p.rows.length ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">No records match.</p> : (
              <div className="overflow-x-auto max-h-[460px]">
                <table className="w-full text-[0.8125rem]">
                  <thead className="sticky top-0 z-[1] bg-muted text-left">
                    <tr>{p.columns.map((c) => <th key={c.key} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">{c.label}</th>)}{source.route && <th scope="col" className="w-8"><span className="sr-only">Open</span></th>}</tr>
                  </thead>
                  <tbody>
                    {p.rows.map((r, i) => {
                      const href = recordHref(r);
                      return (
                        <tr key={r.id ?? i} className="border-t border-border hover:bg-accent/50">
                          {p.columns.map((c) => <td key={c.key} className={cn('px-3 py-1.5 align-top max-w-[22rem]', (c.type === 'number' || c.type === 'integer') && 'text-right tabular')}><span className="line-clamp-2 break-words">{formatCell(r[c.key], c, undefined as unknown as string)}</span></td>)}
                          {source.route && <td className="px-2 py-1.5">{href && <Link to={href} className="text-muted-foreground hover:text-primary" aria-label="Open record"><ExternalLink className="size-3.5" /></Link>}</td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)] p-4 sm:p-5 flex flex-col gap-3 min-w-0" aria-labelledby="cb-out">
            <h2 id="cb-out" className="text-sm font-semibold text-mono">Export & schedule</h2>
            <GenerateBar canExport={!!p?.canExport} initial={['pdf', 'xlsx']} label="Generate"
              deniedReason={`Generating files requires “reports:export” and “${source.module}:export”.`}
              onGenerate={(f) => generate(id && !dirty ? { templateId: id } : { definition: def }, f)} />
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {scheduleHref && can('reports:write') ? (
                <Button size="sm" variant="outline" asChild disabled={dirty}><Link to={scheduleHref}><CalendarClock className="size-3.5" />Schedule this report</Link></Button>
              ) : <span>{can('reports:write') ? 'Save the report to schedule it.' : 'Scheduling requires the Reports “Create & edit” permission.'}</span>}
              {dirty && id && <span className="text-warning">Unsaved changes — schedules use the saved version.</span>}
              {id && !ownReport && <span>Only the author can change this report — use “Save as copy”.</span>}
            </div>
            <p className="text-[0.6875rem] text-muted-foreground">Files are generated in the background with your permissions at generation time; download links expire after 7 days.</p>
          </section>
        </div>
      </div>
    </Page>
  );
}
