import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { get } from '@/lib/api';
import { cn } from '@/lib/utils';
import { RefSelect, UserSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PERIOD_OPTIONS } from './meta';
import type { CatalogType, FilterSpec, ReportFilters } from './types';

const VENDOR_SOURCE: Record<string, string> = { assets: 'assets', vulns: 'vulnerabilities', patches: 'patches' };

function FacetMulti({ resource, field, value, onChange, id }: { resource: string; field: string; value: string[]; onChange: (v: string[]) => void; id: string }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['r', resource, 'facet', field], queryFn: () => get<{ value: string; count: number }[]>(`/r/${resource}/facets/${field}`), enabled: open, staleTime: 60_000 });
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} variant="outline" mode="input" placeholder={!value.length} className="w-full justify-between h-auto min-h-8.5 py-1" role="combobox" aria-expanded={open}>
          <span className="flex flex-wrap gap-1 min-w-0 text-left">
            {!value.length && 'Any'}
            {value.map((v) => (
              <span key={v} className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 text-xs">{v}
                <X className="size-3 opacity-60" aria-label={`Remove ${v}`} onClick={(e) => { e.stopPropagation(); toggle(v); }} />
              </span>
            ))}
          </span>
          <ChevronsUpDown className="size-3.5 opacity-60 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search…" />
          <CommandList>
            <CommandEmpty>{q.isLoading ? 'Loading…' : 'No values'}</CommandEmpty>
            <CommandGroup>
              {(q.data ?? []).filter((o) => o.value).map((o) => (
                <CommandItem key={o.value} value={o.value} onSelect={() => toggle(o.value)}>
                  <span className="flex-1 truncate">{o.value}</span>
                  <span className="text-xs text-muted-foreground tabular">{o.count}</span>
                  {value.includes(o.value) && <Check className="size-4 text-primary" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function ChipGroup({ spec, value, onChange }: { spec: FilterSpec; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={spec.label}>
      {spec.options!.map((o) => {
        const on = value.includes(o.value);
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
            className={cn('h-7 rounded-md border px-2 text-xs transition-colors', on ? 'border-primary/50 bg-primary/10 text-primary font-medium' : 'border-input text-muted-foreground hover:bg-accent')}>
            {on && <Check className="inline size-3 me-1 -mt-0.5" aria-hidden />}{o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Filter form driven by the report type's supported filters (the same definition the server validates). */
export function ReportFiltersForm({ type, value, onChange, layout = 'stack', idPrefix = 'rf' }: {
  type: CatalogType; value: ReportFilters; onChange: (f: ReportFilters) => void; layout?: 'stack' | 'grid'; idPrefix?: string;
}) {
  const set = (k: keyof ReportFilters, v: any) => onChange({ ...value, [k]: v });
  const arr = (k: keyof ReportFilters) => ((value[k] as string[] | undefined) ?? []);
  return (
    <div className={cn('grid gap-4', layout === 'grid' && 'sm:grid-cols-2')}>
      {type.filters.map((f) => {
        const id = `${idPrefix}-${f.key}`;
        let input: React.ReactNode;
        switch (f.key) {
          case 'site': input = <RefSelect id={id} resource="sites" value={value.site ?? null} onChange={(v) => set('site', v)} filters={{ kind: ['site'] }} placeholder="All permitted sites" />; break;
          case 'plant': input = <RefSelect id={id} resource="sites" value={value.plant ?? null} onChange={(v) => set('plant', v)} filters={{ kind: ['plant'] }} placeholder="Any plant" />; break;
          case 'zone': input = <RefSelect id={id} resource="zones" multiple value={arr('zone')} onChange={(v) => set('zone', v)} placeholder="Any zone" />; break;
          case 'asset_group': input = <RefSelect id={id} resource="asset_groups" value={value.asset_group ?? null} onChange={(v) => set('asset_group', v)} placeholder="Any group" />; break;
          case 'category': input = <RefSelect id={id} resource="asset_categories" multiple value={arr('category')} onChange={(v) => set('category', v)} placeholder="Any category" />; break;
          case 'vendor': input = <FacetMulti id={id} resource={VENDOR_SOURCE[type.module] ?? 'assets'} field="vendor" value={arr('vendor')} onChange={(v) => set('vendor', v)} />; break;
          case 'owner': input = <UserSelect id={id} value={arr('owner')[0] ?? null} onChange={(v) => set('owner', v ? [v] : [])} placeholder="Any owner" />; break;
          case 'period':
            input = (
              <Select value={value.period ?? '30d'} onValueChange={(v) => set('period', v)}>
                <SelectTrigger id={id}><SelectValue /></SelectTrigger>
                <SelectContent>{PERIOD_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
            );
            break;
          default: input = f.options ? <ChipGroup spec={f} value={arr(f.key)} onChange={(v) => set(f.key, v)} /> : null;
        }
        const isGroup = !!f.options && !['period', 'site', 'plant', 'owner'].includes(f.key);
        return (
          <div key={f.key} className={cn('flex flex-col gap-1.5', layout === 'grid' && isGroup && 'sm:col-span-2')}>
            {isGroup ? <span className="text-[0.8125rem] font-medium" id={`${id}-label`}>{f.label}</span> : <Label htmlFor={id} className="text-[0.8125rem]">{f.label}</Label>}
            {input}
            {f.help && <p className="text-[0.6875rem] text-muted-foreground">{f.help}</p>}
          </div>
        );
      })}
    </div>
  );
}
