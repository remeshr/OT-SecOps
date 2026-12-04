import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, ListFilter, Search, X } from 'lucide-react';
import { get } from '@/lib/api';
import { fmtDate, fmtNumber, humanize } from '@/lib/format';
import type { Filters } from '@/lib/list-state';
import { cn } from '@/lib/utils';
import type { FieldMeta, ResourceMeta } from '@/hooks/use-resource';
import { Button } from '@/components/ui/button';
import { Input, InputWrapper } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import type { FilterSpec } from './types';

export interface ResolvedFilter extends FilterSpec { label: string; kind: NonNullable<FilterSpec['kind']>; field?: FieldMeta }

export function resolveFilters(specs: FilterSpec[], meta?: ResourceMeta): ResolvedFilter[] {
  return specs.map((s) => {
    const field = meta?.fields[s.key];
    const kind: ResolvedFilter['kind'] = s.kind ?? (field?.type === 'enum' ? 'enum' : field?.type === 'ref' ? 'ref' : field?.type === 'bool' ? 'bool'
      : field?.type === 'date' || field?.type === 'datetime' ? 'daterange' : field?.type === 'array' ? 'tags' : field?.type === 'number' || field?.type === 'integer' ? 'numberrange' : 'enum');
    return { ...s, kind, field, label: s.label ?? field?.label ?? humanize(s.key), options: s.options ?? (field?.enum ? field.enum.map((v) => ({ value: v, label: humanize(v) })) : undefined), resource: s.resource ?? field?.ref };
  });
}

/** Human-readable description of a filter value (chips & export "Applied Filters"). */
export function describeFilter(f: ResolvedFilter, value: any, refLabels: Record<string, string> = {}): string {
  if (value === undefined || value === null || value === '') return '';
  if (f.kind === 'bool') return value === true || value === 'true' ? 'Yes' : 'No';
  if (f.kind === 'daterange' || f.kind === 'numberrange') {
    const fmt = (x: any) => (f.kind === 'daterange' ? fmtDate(x) : fmtNumber(x));
    if (value.gte && value.lte) return `${fmt(value.gte)} – ${fmt(value.lte)}`;
    if (value.gte) return `from ${fmt(value.gte)}`;
    if (value.lte) return `until ${fmt(value.lte)}`;
    return '';
  }
  const arr: string[] = Array.isArray(value) ? value : typeof value === 'object' ? (value.in ?? [value.eq].filter(Boolean)) : [value];
  return arr.map((v) => refLabels[v] ?? f.options?.find((o) => o.value === v)?.label ?? (v === '__null__' ? 'None' : humanize(v))).join(', ');
}

function useFacet(resource: string, f: ResolvedFilter, filters: Filters, q: string, open: boolean) {
  return useQuery({
    queryKey: ['r', resource, 'facet', f.key, filters, q],
    queryFn: () => get<{ value: string; label?: string; count: number }[]>(`/r/${resource}/facets/${f.key}`, { filters, q }),
    enabled: open && (f.kind === 'enum' || f.kind === 'ref' || f.kind === 'tags'),
    staleTime: 30_000,
  });
}

function MultiSelectFilter({ resource, f, value, onChange, filters, q }: { resource: string; f: ResolvedFilter; value: any; onChange: (v: any) => void; filters: Filters; q: string }) {
  const [open, setOpen] = useState(false);
  const facet = useFacet(resource, f, filters, q, open);
  const selected: string[] = Array.isArray(value) ? value : value ? [value] : [];
  const options = useMemo(() => {
    const counts = new Map((facet.data ?? []).map((x) => [String(x.value ?? '__null__'), x]));
    const base = f.options?.length ? f.options : (facet.data ?? []).map((x) => ({ value: String(x.value ?? '__null__'), label: x.label ?? (x.value == null ? 'None' : humanize(x.value)) }));
    return base.map((o) => ({ ...o, count: counts.get(o.value)?.count }));
  }, [f.options, facet.data]);
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  const refLabels = Object.fromEntries((facet.data ?? []).map((x) => [String(x.value), x.label ?? String(x.value)]));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn('h-8 shrink-0 font-normal', selected.length && 'border-primary/40 bg-primary/5 text-primary')} aria-label={`Filter by ${f.label}`}>
          {f.label}
          {selected.length > 0 && <span className="rounded bg-primary/15 px-1 text-[0.6875rem] font-semibold">{selected.length}</span>}
          <ChevronDown className="size-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 max-w-[calc(100vw-1rem)] p-0" align="start">
        <Command>
          {options.length > 7 && <CommandInput placeholder={`Search ${f.label.toLowerCase()}…`} />}
          <CommandList className="max-h-72">
            <CommandEmpty>{facet.isLoading ? 'Loading…' : 'No values'}</CommandEmpty>
            <CommandGroup>
              {options.map((o) => {
                const on = selected.includes(o.value);
                return (
                  <CommandItem key={o.value} value={`${o.label} ${o.value}`} onSelect={() => toggle(o.value)} className="gap-2">
                    <span className={cn('flex size-4 items-center justify-center rounded border', on ? 'bg-primary border-primary text-primary-foreground' : 'border-input')}>{on && <Check className="size-3" />}</span>
                    <span className="flex-1 truncate">{refLabels[o.value] && f.kind === 'ref' ? refLabels[o.value] : o.label}</span>
                    {o.count !== undefined && <span className="text-xs text-muted-foreground tabular">{fmtNumber(o.count)}</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
          {selected.length > 0 && (
            <div className="border-t border-border p-1.5"><Button variant="ghost" size="sm" className="w-full" onClick={() => onChange(undefined)}>Clear</Button></div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function RangeFilter({ f, value, onChange }: { f: ResolvedFilter; value: any; onChange: (v: any) => void }) {
  const [draft, setDraft] = useState<{ gte?: string; lte?: string }>(value ?? {});
  useEffect(() => setDraft(value ?? {}), [value]);
  const active = value && (value.gte || value.lte);
  const type = f.kind === 'daterange' ? 'date' : 'number';
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn('h-8 shrink-0 font-normal', active && 'border-primary/40 bg-primary/5 text-primary')}>
          {f.label}{active && <span className="text-[0.6875rem] max-w-40 truncate">· {describeFilter(f, value)}</span>}<ChevronDown className="size-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 max-w-[calc(100vw-1rem)]" align="start">
        <div className="grid grid-cols-1 min-[300px]:grid-cols-2 gap-2">
          <label className="text-xs text-muted-foreground flex flex-col gap-1">From<Input type={type} value={draft.gte ?? ''} onChange={(e) => setDraft({ ...draft, gte: e.target.value || undefined })} /></label>
          <label className="text-xs text-muted-foreground flex flex-col gap-1">To<Input type={type} value={draft.lte ?? ''} onChange={(e) => setDraft({ ...draft, lte: e.target.value || undefined })} /></label>
        </div>
        {f.kind === 'daterange' && (
          <div className="flex flex-wrap gap-1 mt-2">
            {[7, 30, 90, 365].map((d) => (
              <Button key={d} variant="outline" size="sm" onClick={() => { const from = new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10); setDraft({ gte: from }); onChange({ gte: from }); }}>
                Last {d === 365 ? '12 months' : `${d} days`}
              </Button>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-2 mt-3">
          <Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>Clear</Button>
          <Button size="sm" onClick={() => onChange(draft.gte || draft.lte ? draft : undefined)}>Apply</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function BoolFilter({ f, value, onChange }: { f: ResolvedFilter; value: any; onChange: (v: any) => void }) {
  const opts = [{ v: undefined, l: 'Any' }, { v: true, l: 'Yes' }, { v: false, l: 'No' }];
  return (
    <div role="group" aria-label={f.label} className="inline-flex shrink-0 h-8 [@media(pointer:coarse)]:h-10 items-center rounded-md border border-input bg-background text-xs overflow-hidden whitespace-nowrap">
      <span className="px-2 text-muted-foreground">{f.label}</span>
      {opts.map((o) => (
        <button key={o.l} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}
          className={cn('h-full px-2 border-s border-input hover:bg-accent', value === o.v && 'bg-primary/10 text-primary font-medium')}>{o.l}</button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder = 'Search…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft === value) return;
    const t = setTimeout(() => onChange(draft), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  return (
    <InputWrapper className="w-full sm:w-64 h-8">
      <Search className="size-4 text-muted-foreground" aria-hidden />
      <input aria-label={placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder}
        className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
      {draft && <button type="button" aria-label="Clear search" onClick={() => { setDraft(''); onChange(''); }}><X className="size-3.5 text-muted-foreground" /></button>}
    </InputWrapper>
  );
}

export function FilterControls({ resource, filters, values, q, onChange, primaryCount = 4, className }: {
  resource: string; filters: ResolvedFilter[]; values: Filters; q: string; onChange: (key: string, v: any) => void; primaryCount?: number; className?: string;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? filters : filters.slice(0, primaryCount);
  const others = Object.fromEntries(Object.entries(values));
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)} role="group" aria-label="Filters">
      {visible.map((f) => {
        const rest = { ...others };
        delete rest[f.key];
        if (f.kind === 'bool') return <BoolFilter key={f.key} f={f} value={values[f.key]} onChange={(v) => onChange(f.key, v)} />;
        if (f.kind === 'daterange' || f.kind === 'numberrange') return <RangeFilter key={f.key} f={f} value={values[f.key]} onChange={(v) => onChange(f.key, v)} />;
        return <MultiSelectFilter key={f.key} resource={resource} f={f} value={values[f.key]} onChange={(v) => onChange(f.key, v)} filters={rest} q={q} />;
      })}
      {filters.length > primaryCount && (
        <Button variant="ghost" size="sm" className="h-8 shrink-0" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
          <ListFilter className="size-3.5" /> {showAll ? 'Fewer filters' : `More filters (${filters.length - primaryCount})`}
        </Button>
      )}
    </div>
  );
}

export function FilterChips({ filters, values, q, onRemove, onClearAll, refLabels }: {
  filters: ResolvedFilter[]; values: Filters; q: string; onRemove: (key: string) => void; onClearAll: () => void; refLabels?: Record<string, string>;
}) {
  const chips = filters.filter((f) => describeFilter(f, values[f.key]));
  const extra = Object.keys(values).filter((k) => !filters.some((f) => f.key === k) && values[k] !== undefined);
  if (!chips.length && !q && !extra.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
      {q && <Chip label="Search" value={`“${q}”`} onRemove={() => onRemove('__q')} />}
      {chips.map((f) => <Chip key={f.key} label={f.label} value={describeFilter(f, values[f.key], refLabels)} onRemove={() => onRemove(f.key)} />)}
      {extra.map((k) => <Chip key={k} label={humanize(k)} value={typeof values[k] === 'object' ? JSON.stringify(values[k]) : String(values[k])} onRemove={() => onRemove(k)} />)}
      <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onClearAll}>Clear filters</Button>
    </div>
  );
}

function Chip({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary/5 pl-2 pr-1 h-6 text-xs text-primary max-w-full sm:max-w-80 min-w-0">
      <span className="text-muted-foreground shrink-0">{label}:</span>
      <span className="truncate font-medium">{value}</span>
      <button type="button" aria-label={`Remove filter ${label}`} onClick={onRemove} className="shrink-0 rounded p-0.5 hover:bg-primary/10 relative after:absolute after:-inset-2 after:content-['']"><X className="size-3" /></button>
    </span>
  );
}
