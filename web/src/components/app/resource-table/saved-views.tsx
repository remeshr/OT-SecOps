import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkPlus, Check, Link2, Share2, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { del, errorMessage, get, post } from '@/lib/api';
import type { ListState } from '@/lib/list-state';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InlinePanel } from '@/components/app/form-page';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface SavedView { id: string; name: string; resource: string; state: Partial<ListState> & { columns?: string[] }; shared: boolean; is_default: boolean; mine: boolean; owner_name: string }

export function SavedViewsMenu({ viewKey, current, onApply }: { viewKey: string; current: Partial<ListState> & { columns?: string[] }; onApply: (s: SavedView['state']) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  const views = useQuery({ queryKey: ['saved-views', viewKey], queryFn: () => get<SavedView[]>('/saved-views', { resource: viewKey }) });
  const save = useMutation({
    mutationFn: () => post('/saved-views', { resource: viewKey, name, state: current, shared, is_default: isDefault }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['saved-views'] }); toast.success('View saved'); setOpen(false); setName(''); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/saved-views/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['saved-views'] }); toast.success('View deleted'); },
  });
  const copyLink = () => {
    navigator.clipboard?.writeText(window.location.href).then(() => toast.success('Link copied. Recipients only see records they are authorised for.'));
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-8" aria-label="Saved views"><Bookmark className="size-3.5" /><span className="max-sm:sr-only">Views</span>{views.data?.length ? <span className="text-xs text-muted-foreground">{views.data.length}</span> : null}</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>Saved views</DropdownMenuLabel>
          {!views.data?.length && <div className="px-2 py-2 text-xs text-muted-foreground">No saved views yet. Save the current filters, sort and columns for reuse.</div>}
          {views.data?.map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => onApply(v.state)} className="group">
              {v.is_default ? <Star className="size-3.5 text-warning" /> : v.shared ? <Share2 className="size-3.5" /> : <Bookmark className="size-3.5" />}
              <span className="flex-1 truncate">{v.name}</span>
              {!v.mine && <span className="text-[0.6875rem] text-muted-foreground">{v.owner_name}</span>}
              {v.mine && (
                <button type="button" aria-label={`Delete view ${v.name}`} className="opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(pointer:coarse)]:opacity-100 p-0.5 [@media(pointer:coarse)]:p-2 rounded hover:bg-danger-soft"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); remove.mutate(v.id); }}>
                  <Trash2 className="size-3.5 text-danger" />
                </button>
              )}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setOpen(true)}><BookmarkPlus className="size-3.5" />Save current view…</DropdownMenuItem>
          <DropdownMenuItem onSelect={copyLink}><Link2 className="size-3.5" />Copy shareable link</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <InlinePanel open={open} title="Save view" onCancel={() => setOpen(false)} onSubmit={() => save.mutate()} submitLabel="Save view"
        disabled={!name.trim()} busy={save.isPending} className="basis-full w-full order-last">
          <div className="flex flex-col gap-4 max-w-lg">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="view-name">Name</Label>
              <Input id="view-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Critical assets at Northfield" autoFocus maxLength={80} />
            </div>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={shared} onCheckedChange={(v) => setShared(!!v)} />Share with my organisation</label>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={isDefault} onCheckedChange={(v) => setIsDefault(!!v)} />Use as my default view</label>
            <p className="text-xs text-muted-foreground">Shared views store filters only; each viewer still sees only the sites and records they are authorised for.</p>
          </div>
      </InlinePanel>
    </>
  );
}
