import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { get } from '@/lib/api';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useOptions } from '@/hooks/use-resource';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { UserChip } from './resource-table/cells';

interface DirUser { id: string; name: string; email: string; job_title?: string; role_name?: string }

export function useDirectory(permission?: string, q = '') {
  return useQuery({ queryKey: ['directory', permission, q], queryFn: () => get<DirUser[]>('/directory/users', { q, permission }), staleTime: 60_000 });
}

export function UserSelect({ value, onChange, permission, placeholder = 'Select a person', id, allowClear = true, disabled }: {
  value?: string | null; onChange: (id: string | null, user?: DirUser) => void; permission?: string; placeholder?: string; id?: string; allowClear?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const users = useDirectory(permission, q);
  const all = useDirectory(permission);
  const selected = (all.data ?? users.data ?? []).find((u) => u.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} variant="outline" mode="input" placeholder={!selected} className="w-full justify-between" disabled={disabled} role="combobox" aria-expanded={open}>
          {selected ? <UserChip name={selected.name} /> : <span>{placeholder}</span>}
          <span className="flex items-center gap-1">
            {allowClear && selected && <X className="size-3.5 opacity-60" onClick={(e) => { e.stopPropagation(); onChange(null); }} aria-label="Clear" />}
            <ChevronsUpDown className="size-3.5 opacity-60" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 max-w-[calc(100vw-1rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search people…" value={q} onValueChange={setQ} />
          <CommandList>
            <CommandEmpty>{users.isLoading ? 'Loading…' : 'No matching people'}</CommandEmpty>
            <CommandGroup>
              {(users.data ?? []).map((u) => (
                <CommandItem key={u.id} value={u.id} onSelect={() => { onChange(u.id, u); setOpen(false); }}>
                  <div className="flex flex-col flex-1 min-w-0"><span className="truncate">{u.name}</span><span className="text-xs text-muted-foreground truncate">{u.job_title ?? u.email} · {u.role_name}</span></div>
                  {u.id === value && <Check className="size-4 text-primary" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Async reference picker for any resource (`/r/:resource/options`). Supports single or multiple. */
export function RefSelect({ resource, value, onChange, multiple, placeholder = 'Select…', filters, id, disabled, initialLabel }: {
  resource: string; value?: string | string[] | null; onChange: (v: any) => void; multiple?: boolean; placeholder?: string; filters?: Record<string, unknown>; id?: string; disabled?: boolean; initialLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const opts = useOptions(resource, q, filters, open);
  const ids: string[] = multiple ? ((value as string[]) ?? []) : value ? [value as string] : [];
  const selectedQ = useQuery({
    queryKey: ['r', resource, 'options', 'ids', ids],
    queryFn: () => get<{ id: string; label: string; ref?: string }[]>(`/r/${resource}/options`, { ids: ids.join(','), pageSize: 200 }),
    enabled: ids.length > 0,
    staleTime: 60_000,
  });
  const labels = useMemo(() => Object.fromEntries((selectedQ.data ?? []).map((o) => [o.id, o.ref ? `${o.label}` : o.label])), [selectedQ.data]);
  const toggle = (id: string) => {
    if (multiple) onChange(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
    else { onChange(id); setOpen(false); }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} variant="outline" mode="input" placeholder={!ids.length} className="w-full justify-between h-auto min-h-8.5 py-1" disabled={disabled} role="combobox" aria-expanded={open}>
          <span className="flex flex-wrap gap-1 min-w-0 text-left">
            {!ids.length && placeholder}
            {!multiple && ids[0] && <span className="truncate">{labels[ids[0]] ?? initialLabel ?? 'Loading…'}</span>}
            {multiple && ids.map((i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 text-xs">{labels[i] ?? '…'}
                <X className="size-3 opacity-60" aria-label="Remove" onClick={(e) => { e.stopPropagation(); onChange(ids.filter((x) => x !== i)); }} />
              </span>
            ))}
          </span>
          <ChevronsUpDown className="size-3.5 opacity-60 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 max-w-[calc(100vw-1rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search…" value={q} onValueChange={setQ} />
          <CommandList>
            <CommandEmpty>{opts.isLoading ? 'Loading…' : 'No matches'}</CommandEmpty>
            <CommandGroup>
              {!multiple && ids.length > 0 && <CommandItem value="__clear" onSelect={() => { onChange(null); setOpen(false); }} className="text-muted-foreground">Clear selection</CommandItem>}
              {(opts.data ?? []).map((o) => (
                <CommandItem key={o.id} value={o.id} onSelect={() => toggle(o.id)}>
                  <div className="flex flex-col flex-1 min-w-0">
                    <span className="truncate">{o.label}</span>
                    {(o.ref || o.sub) && <span className="text-xs text-muted-foreground truncate">{[o.ref, o.sub].filter(Boolean).join(' · ')}</span>}
                  </div>
                  {ids.includes(o.id) && <Check className="size-4 text-primary" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function EnumSelect({ value, onChange, options, placeholder = 'Select…', id, disabled, allowEmpty }: {
  value?: string | null; onChange: (v: string | null) => void; options: string[] | { value: string; label: string }[]; placeholder?: string; id?: string; disabled?: boolean; allowEmpty?: boolean;
}) {
  const opts = options.map((o) => (typeof o === 'string' ? { value: o, label: humanize(o) } : o));
  return (
    <Select value={value ?? ''} onValueChange={(v) => onChange(v === '__none' ? null : v)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full"><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {allowEmpty && <SelectItem value="__none">—</SelectItem>}
        {opts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function SiteSelectInline({ value, onChange, sites, includeAll = true, className }: { value: string | null; onChange: (v: string | null) => void; sites: { id: string; name: string; kind: string }[]; includeAll?: boolean; className?: string }) {
  return (
    <Select value={value ?? '__all'} onValueChange={(v) => onChange(v === '__all' ? null : v)}>
      <SelectTrigger className={cn('w-56 max-w-full', className)} aria-label="Site"><SelectValue /></SelectTrigger>
      <SelectContent>
        {includeAll && <SelectItem value="__all">All permitted sites</SelectItem>}
        {sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.kind === 'site' ? s.name : `— ${s.name}`}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
