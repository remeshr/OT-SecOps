import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, ExternalLink, Pencil, Share2, Star, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage, get, patch } from '@/lib/api';
import { fmtRelative, humanize } from '@/lib/format';
import { useResourceMeta } from '@/hooks/use-resource';
import { ConfirmStrip } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import type { SavedView } from '@/components/app/resource-table/saved-views';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type View = SavedView & { updated_at?: string; created_at?: string };

/** List pages whose table state key differs from the resource's detail route. */
const KNOWN_LIST_ROUTES: Record<string, string> = {
  'admin-users': '/admin/users', 'admin-users-review': '/admin/users?tab=review', 'admin-sites': '/admin/sites', 'admin-audit': '/admin/audit-logs',
  'admin-email-log': '/admin/smtp', 'integrations-collectors': '/integrations', assets: '/assets', users: '/admin/users', audit_events: '/admin/audit-logs', collectors: '/integrations',
};

export default function SavedViewsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const meta = useResourceMeta();
  const q = useQuery({ queryKey: ['saved-views', 'all'], queryFn: () => get<View[]>('/saved-views') });
  const [tab, setTab] = useState('mine');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['saved-views'] });
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => patch(`/saved-views/${id}`, body), onSuccess: () => { refresh(); setRenaming(null); }, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (id: string) => del(`/saved-views/${id}`), onSuccess: () => { toast.success('View deleted'); setDeleting(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });

  const routeFor = (key: string): string | null => {
    if (KNOWN_LIST_ROUTES[key]) return KNOWN_LIST_ROUTES[key];
    const r = meta.data?.[key.split(':')[0]]?.route;
    return r ? r.replace(/\/:id.*$/, '') || null : null;
  };
  const open = (v: View) => {
    const base = routeFor(v.resource);
    if (!base) { toast.error('The list page for this view could not be determined'); return; }
    const [path, existing] = base.split('?');
    const p = new URLSearchParams(existing ?? '');
    const s = v.state ?? {};
    if (s.filters && Object.keys(s.filters).length) p.set('f', JSON.stringify(s.filters));
    if (s.q) p.set('q', s.q);
    if (s.sort) p.set('sort', s.sort);
    if (s.pageSize && s.pageSize !== 25) p.set('ps', String(s.pageSize));
    navigate(`${path}${p.toString() ? `?${p}` : ''}`);
  };
  const rows = (q.data ?? []).filter((v) => (tab === 'mine' ? v.mine : !v.mine));
  const groups = useMemo(() => {
    const m = new Map<string, View[]>();
    for (const v of rows) m.set(v.resource, [...(m.get(v.resource) ?? []), v]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [rows]);
  const label = (key: string) => meta.data?.[key]?.plural ?? humanize(key.replace(/^admin-/, '').replace(/-/g, '_'));

  return (
    <Page title="Saved Views" description="Saved filters, sort and columns for record lists. Shared views are visible to everyone in the organisation; each person still sees only records they are authorised for.">
      <Tabs value={tab} onValueChange={setTab}><TabsList variant="line"><TabsTrigger value="mine">My views ({(q.data ?? []).filter((v) => v.mine).length})</TabsTrigger><TabsTrigger value="shared">Shared with me ({(q.data ?? []).filter((v) => !v.mine).length})</TabsTrigger></TabsList></Tabs>
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : !groups.length && !q.isLoading ? (
        <Card><EmptyState icon={<Bookmark />} title={tab === 'mine' ? 'You have no saved views' : 'Nothing has been shared with you'} description="Use the Views menu on any record list to save the current filters, sort and columns." /></Card>
      ) : groups.map(([resource, views]) => (
        <Card key={resource} className="overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-border"><h2 className="text-sm font-semibold text-mono">{label(resource)}</h2><span className="text-xs text-muted-foreground">{views.length} view{views.length === 1 ? '' : 's'}</span></div>
          <ul className="divide-y divide-border">
            {views.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                {v.is_default ? <Star className="size-4 text-warning" aria-label="Default view" /> : v.shared ? <Share2 className="size-4 text-muted-foreground" aria-label="Shared" /> : <Bookmark className="size-4 text-muted-foreground" aria-hidden />}
                {renaming?.id === v.id ? (
                  <form className="flex flex-wrap gap-2 flex-1 min-w-0" onSubmit={(e) => { e.preventDefault(); update.mutate({ id: v.id, body: { name: renaming.name } }); }}>
                    <Input value={renaming.name} onChange={(e) => setRenaming({ id: v.id, name: e.target.value })} className="h-8 w-full sm:w-64" autoFocus aria-label="View name" maxLength={80} />
                    <Button type="submit" size="sm" disabled={!renaming.name.trim()}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
                  </form>
                ) : <button type="button" className="font-medium text-sm hover:text-primary text-left" onClick={() => open(v)}>{v.name}</button>}
                <span className="text-xs text-muted-foreground">{Object.keys(v.state?.filters ?? {}).length} filter(s){v.state?.q ? ` · “${v.state.q}”` : ''}{v.state?.sort ? ` · sorted by ${humanize(v.state.sort.replace(/^-/, ''))}` : ''}</span>
                {!v.mine && <Pill tone="neutral" icon={false}>by {v.owner_name}</Pill>}
                <span className="ms-auto flex flex-wrap items-center gap-2">
                  {v.mine && (
                    <>
                      <label className="flex items-center gap-1.5 text-xs"><Switch size="sm" checked={v.shared} onCheckedChange={(c) => update.mutate({ id: v.id, body: { shared: c } })} />Shared</label>
                      <label className="flex items-center gap-1.5 text-xs"><Switch size="sm" checked={v.is_default} onCheckedChange={(c) => update.mutate({ id: v.id, body: { is_default: c } })} />Default</label>
                      <Button size="sm" variant="ghost" aria-label={`Rename ${v.name}`} onClick={() => setRenaming({ id: v.id, name: v.name })}><Pencil className="size-3.5" /></Button>
                      <Button size="sm" variant="ghost" className="text-danger" aria-label={`Delete ${v.name}`} onClick={() => setDeleting(v.id)}><Trash2 className="size-3.5" /></Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" onClick={() => open(v)} disabled={!routeFor(v.resource)}><ExternalLink className="size-3.5" />Open</Button>
                </span>
                {v.updated_at && <span className="basis-full text-[0.6875rem] text-muted-foreground ps-7">Updated {fmtRelative(v.updated_at)}</span>}
                {deleting === v.id && <div className="basis-full"><ConfirmStrip open message={<>Delete the view <strong>{v.name}</strong>? People it is shared with lose it too.</>} confirmLabel="Delete view"
                  onConfirm={() => remove.mutate(v.id)} onCancel={() => setDeleting(null)} busy={remove.isPending} /></div>}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </Page>
  );
}
