import { Plus, Trash2 } from 'lucide-react';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { RefSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { CustomFilterValue, CustomSource, FilterOps, SourceField } from './types';

const ops = (v: CustomFilterValue | undefined): FilterOps => (v && typeof v === 'object' && !Array.isArray(v) ? (v as FilterOps) : {});
const arr = (v: CustomFilterValue | undefined): string[] => (Array.isArray(v) ? v.map(String) : ops(v).in ? (ops(v).in as string[]) : []);

/** Value editor for one filter, chosen by the field type from the server's metadata. */
function FilterValueEditor({ f, value, onChange, id }: { f: SourceField; value: CustomFilterValue | undefined; onChange: (v: CustomFilterValue | undefined) => void; id: string }) {
  const o = ops(value);
  const range = (k: 'gte' | 'lte', v: string) => { const n = { ...o, [k]: v === '' ? undefined : f.type === 'number' || f.type === 'integer' ? Number(v) : v }; onChange(Object.values(n).some((x) => x !== undefined) ? n : undefined); };
  switch (f.type) {
    case 'enum': {
      const sel = arr(value);
      return (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={f.label}>
          {(f.enum ?? []).map((e) => {
            const on = sel.includes(e);
            return (
              <button key={e} type="button" aria-pressed={on} onClick={() => { const n = on ? sel.filter((x) => x !== e) : [...sel, e]; onChange(n.length ? n : undefined); }}
                className={cn('h-7 rounded-md border px-2 text-xs transition-colors', on ? 'border-primary/50 bg-primary/10 text-primary font-medium' : 'border-input text-muted-foreground hover:bg-accent')}>{humanize(e)}</button>
            );
          })}
        </div>
      );
    }
    case 'bool':
      return (
        <Select value={o.eq === true ? 'yes' : o.eq === false ? 'no' : 'any'} onValueChange={(v) => onChange(v === 'any' ? undefined : { eq: v === 'yes' })}>
          <SelectTrigger id={id}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="any">Any</SelectItem><SelectItem value="yes">Yes</SelectItem><SelectItem value="no">No</SelectItem></SelectContent>
        </Select>
      );
    case 'ref':
      return f.ref ? <RefSelect id={id} resource={f.ref} multiple value={arr(value)} onChange={(v: string[]) => onChange(v.length ? v : undefined)} placeholder="Any" /> : null;
    case 'number': case 'integer':
      return (
        <div className="grid grid-cols-2 gap-2">
          <Input id={id} type="number" inputMode="decimal" placeholder="Min" aria-label={`${f.label} minimum`} value={o.gte as any ?? ''} onChange={(e) => range('gte', e.target.value)} />
          <Input type="number" inputMode="decimal" placeholder="Max" aria-label={`${f.label} maximum`} value={o.lte as any ?? ''} onChange={(e) => range('lte', e.target.value)} />
        </div>
      );
    case 'date': case 'datetime':
      return (
        <div className="grid grid-cols-2 gap-2">
          <Input id={id} type="date" aria-label={`${f.label} from`} value={String(o.gte ?? '').slice(0, 10)} onChange={(e) => range('gte', e.target.value)} />
          <Input type="date" aria-label={`${f.label} to`} value={String(o.lte ?? '').slice(0, 10)} onChange={(e) => range('lte', e.target.value ? `${e.target.value}T23:59:59Z` : '')} />
        </div>
      );
    case 'array':
      return <Input id={id} placeholder="Includes value…" value={String(o.has ?? '')} onChange={(e) => onChange(e.target.value ? { has: e.target.value } : undefined)} maxLength={300} />;
    default:
      return <Input id={id} placeholder="Contains…" value={String(o.contains ?? (typeof value === 'string' ? value : ''))} onChange={(e) => onChange(e.target.value ? { contains: e.target.value } : undefined)} maxLength={300} />;
  }
}

/** Filter list driven by the resource's filterable fields (the same whitelist the server enforces). */
export function CustomFiltersEditor({ source, value, onChange, active, setActive }: {
  source: CustomSource; value: Record<string, CustomFilterValue>; onChange: (v: Record<string, CustomFilterValue>) => void;
  active: string[]; setActive: (keys: string[]) => void;
}) {
  const filterable = source.fields.filter((f) => f.filterable && f.type !== 'json' && f.type !== 'uuid' && !(f.type === 'array' && f.arrayOf === 'uuid'));
  const keys = [...new Set([...active, ...Object.keys(value)])].filter((k) => filterable.some((f) => f.key === k));
  const remaining = filterable.filter((f) => !keys.includes(f.key));
  const set = (k: string, v: CustomFilterValue | undefined) => { const n = { ...value }; if (v === undefined) delete n[k]; else n[k] = v; onChange(n); };
  return (
    <div className="flex flex-col gap-3">
      {!keys.length && <p className="text-xs text-muted-foreground">No filters — every record in your authorised scope is included.</p>}
      {keys.map((k) => {
        const f = filterable.find((x) => x.key === k)!;
        return (
          <div key={k} className="rounded-lg border border-border p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`cf-${k}`} className="text-[0.8125rem] font-medium truncate">{f.label}</label>
              <Button type="button" size="sm" variant="ghost" mode="icon" onClick={() => { set(k, undefined); setActive(active.filter((x) => x !== k)); }} aria-label={`Remove ${f.label} filter`}><Trash2 className="size-3.5" /></Button>
            </div>
            <FilterValueEditor f={f} id={`cf-${k}`} value={value[k]} onChange={(v) => set(k, v)} />
          </div>
        );
      })}
      {remaining.length > 0 && (
        <Select value="" onValueChange={(k) => setActive([...active, k])}>
          <SelectTrigger aria-label="Add a filter" className="border-dashed"><span className="inline-flex items-center gap-1.5 text-muted-foreground"><Plus className="size-3.5" />Add a filter</span></SelectTrigger>
          <SelectContent className="max-h-72">{remaining.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
        </Select>
      )}
    </div>
  );
}
