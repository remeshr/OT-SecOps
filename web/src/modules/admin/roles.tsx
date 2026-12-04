import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, Lock, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage, get, post } from '@/lib/api';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { ConfirmStrip } from '@/components/app/form-page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';

export interface Role { id: string; key: string; name: string; description?: string; permissions: string[]; is_system: boolean; member_count: number; updated_at: string }
export interface PermCatalog { modules: { key: string; label: string }[]; actions: { key: string; label: string }[]; all: string[] }

export const useRoles = () => useQuery({ queryKey: ['admin', 'roles'], queryFn: () => get<Role[]>('/admin/roles') });
export const usePermCatalog = () => useQuery({ queryKey: ['admin', 'permissions'], queryFn: () => get<PermCatalog>('/admin/permissions'), staleTime: Infinity });

/** Modules × actions matrix. Read-only for system roles; only permissions the editor holds can be granted. */
export function PermissionMatrix({ value, onChange, readOnly, catalog, grantable }: {
  value: string[]; onChange?: (v: string[]) => void; readOnly?: boolean; catalog: PermCatalog; grantable?: (p: string) => boolean;
}) {
  const set = new Set(value);
  const toggle = (perms: string[], on: boolean) => {
    const next = new Set(value);
    for (const p of perms) if (!grantable || grantable(p) || !on) { if (on) next.add(p); else next.delete(p); }
    onChange?.([...next].sort());
  };
  return (
    <div className="overflow-x-auto overscroll-x-contain rounded-lg border border-border [-webkit-overflow-scrolling:touch]">
      <table className="w-full min-w-[640px] text-sm border-separate border-spacing-0">
        <caption className="sr-only">Permission matrix: modules by actions</caption>
        <thead className="bg-muted/60">
          <tr>
            <th scope="col" className="sticky left-0 z-20 bg-muted text-left font-medium text-xs text-muted-foreground px-3 py-2 min-w-36 sm:min-w-44 border-r border-border shadow-[4px_0_6px_-4px_rgb(0_0_0/0.12)]">Module</th>
            {catalog.actions.map((a) => {
              const col = catalog.modules.map((m) => `${m.key}:${a.key}`);
              const all = col.every((p) => set.has(p));
              return (
                <th key={a.key} scope="col" className="px-2 py-2 text-center font-medium text-xs text-muted-foreground">
                  <div className="flex flex-col items-center gap-1">
                    <span>{a.label}</span>
                    {!readOnly && <Checkbox aria-label={`All modules: ${a.label}`} checked={all} onCheckedChange={(c) => toggle(col, !!c)} />}
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {catalog.modules.map((m) => {
            const row = catalog.actions.map((a) => `${m.key}:${a.key}`);
            const count = row.filter((p) => set.has(p)).length;
            return (
              <tr key={m.key} className="group">
                <th scope="row" className="sticky left-0 z-10 bg-card group-hover:bg-muted text-left font-normal px-3 py-2 border-t border-r border-border shadow-[4px_0_6px_-4px_rgb(0_0_0/0.12)]">
                  <div className="flex items-center gap-2">
                    {!readOnly && <Checkbox aria-label={`All actions: ${m.label}`} checked={count === row.length ? true : count ? 'indeterminate' : false} onCheckedChange={(c) => toggle(row, !!c)} />}
                    <span className={cn('text-[0.8125rem] leading-tight', count ? 'text-foreground' : 'text-muted-foreground')}>{m.label}</span>
                  </div>
                </th>
                {catalog.actions.map((a) => {
                  const p = `${m.key}:${a.key}`;
                  const can = !grantable || grantable(p);
                  return (
                    <td key={a.key} className="text-center px-2 py-1.5 border-t border-border group-hover:bg-muted/50">
                      {readOnly ? (set.has(p) ? <ShieldCheck className="inline size-4 text-success" aria-label={`${m.label}: ${a.label} granted`} /> : <span className="text-muted-foreground" aria-label={`${m.label}: ${a.label} not granted`}>·</span>)
                        : <Checkbox aria-label={`${m.label}: ${a.label}`} checked={set.has(p)} disabled={!can && !set.has(p)} onCheckedChange={(c) => toggle([p], !!c)} title={can ? undefined : 'You do not hold this permission'} />}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="sm:hidden border-t border-border px-3 py-1.5 text-[0.6875rem] text-muted-foreground">Swipe sideways to see every action.</p>
    </div>
  );
}

export function RolesPanel() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const roles = useRoles();
  const [deleting, setDeleting] = useState<Role | null>(null);
  const duplicate = useMutation({
    mutationFn: (r: Role) => post<Role>(`/admin/roles/${r.id}/duplicate`, {}),
    onSuccess: (r) => { toast.success(`Created “${r.name}”`); qc.invalidateQueries({ queryKey: ['admin', 'roles'] }); navigate(`/admin/roles/${r.id}/edit`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (r: Role) => del(`/admin/roles/${r.id}`),
    onSuccess: () => { toast.success('Role deleted'); setDeleting(null); qc.invalidateQueries({ queryKey: ['admin', 'roles'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const admin = can('admin:admin');
  if (roles.isError) return <Card><ErrorState error={roles.error} onRetry={() => roles.refetch()} /></Card>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">System roles follow least privilege and cannot be changed. Duplicate one as a starting point for a custom role.</p>
        {admin && <Button asChild className="shrink-0"><Link to="/admin/roles/new"><Plus className="size-4" />Create role</Link></Button>}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(roles.data ?? []).map((r, i) => (
          <Card key={r.id} className="p-4 flex flex-col gap-3 ots-reveal" style={{ '--i': i } as React.CSSProperties}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium text-mono text-sm truncate">{r.name}</div>
                <div className="text-xs text-muted-foreground">{r.member_count} member{r.member_count === 1 ? '' : 's'} · {r.permissions.length} permissions</div>
              </div>
              {r.is_system ? <Pill tone="neutral" icon={<Lock aria-hidden />}>System</Pill> : <Pill tone="brand" icon={false}>Custom</Pill>}
            </div>
            {r.description && <p className="text-xs text-muted-foreground line-clamp-3">{r.description}</p>}
            <div className="mt-auto flex flex-wrap gap-1.5">
              {r.is_system || !admin
                ? <Button size="sm" variant="outline" asChild><Link to={`/admin/roles/${r.id}`}><Eye className="size-3.5" />View permissions</Link></Button>
                : <Button size="sm" variant="outline" asChild><Link to={`/admin/roles/${r.id}/edit`}><Pencil className="size-3.5" />Edit</Link></Button>}
              {admin && <Button size="sm" variant="ghost" onClick={() => duplicate.mutate(r)} disabled={duplicate.isPending}><Copy className="size-3.5" />Duplicate</Button>}
              {admin && !r.is_system && (
                <Button size="sm" variant="ghost" className="text-danger" disabled={remove.isPending || r.member_count > 0} title={r.member_count ? 'Reassign members before deleting' : undefined}
                  onClick={() => setDeleting(r)}>
                  <Trash2 className="size-3.5" />Delete
                </Button>
              )}
            </div>
            <ConfirmStrip open={deleting?.id === r.id} message={<>Delete <strong>{r.name}</strong>? This cannot be undone.</>} confirmLabel="Delete"
              onConfirm={() => remove.mutate(r)} onCancel={() => setDeleting(null)} busy={remove.isPending} />
            {!r.is_system && <div className="text-[0.6875rem] text-muted-foreground">Updated {fmtRelative(r.updated_at)}</div>}
          </Card>
        ))}
        {roles.data && !roles.data.length && <EmptyState title="No roles" description="Roles are provisioned with the organisation." />}
      </div>
    </div>
  );
}
