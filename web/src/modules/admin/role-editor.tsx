import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Lock, Pencil } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, patch, post } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PermissionMatrix, usePermCatalog, useRoles, type Role } from './roles';
import { Callout } from './settings-kit';

const BACK = '/admin/users?tab=roles';
const crumbs = (title: string) => [{ title: 'Roles & permissions', path: BACK }, { title }];

function MatrixBlock({ perms, setPerms, readOnly }: { perms: string[]; setPerms?: (p: string[]) => void; readOnly?: boolean }) {
  const { me } = useAuth();
  const catalog = usePermCatalog();
  const mine = useMemo(() => new Set(me?.permissions ?? []), [me?.permissions]);
  if (catalog.isError) return <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />;
  if (!catalog.data) return <div className="h-64 rounded-lg bg-accent ots-skeleton" />;
  return <PermissionMatrix value={perms} onChange={setPerms} readOnly={readOnly} catalog={catalog.data} grantable={(p) => mine.has(p)} />;
}

/**
 * /admin/roles/new, /admin/roles/:id (view) and /admin/roles/:id/edit — full-page role editor with the permission matrix.
 * System roles and users without Administer see a read-only view.
 */
export default function RoleEditorPage() {
  const { id } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const roles = useRoles();
  const role: Role | undefined = id ? roles.data?.find((r) => r.id === id) : undefined;
  const editing = !id || pathname.endsWith('/edit');
  const readOnly = !can('admin:admin') || !!role?.is_system || !editing;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [perms, setPerms] = useState<string[]>(['dashboard:read']);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => {
    if (role && loaded !== role.id) { setName(role.name); setDescription(role.description ?? ''); setPerms(role.permissions); setLoaded(role.id); }
  }, [role, loaded]);

  const save = useMutation({
    mutationFn: () => (role ? patch(`/admin/roles/${role.id}`, { name: name.trim(), description, permissions: perms }) : post('/admin/roles', { name: name.trim(), description, permissions: perms })),
    onSuccess: () => { toast.success(role ? 'Role updated' : 'Role created'); qc.invalidateQueries({ queryKey: ['admin', 'roles'] }); qc.invalidateQueries({ queryKey: ['r', 'users'] }); navigate(BACK); },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors ?? {}).length) { setErrors(e.fieldErrors); setFormError('Please correct the highlighted fields.'); }
      else { setFormError(errorMessage(e)); toast.error(errorMessage(e)); }
    },
  });
  const duplicate = useMutation({
    mutationFn: (r: Role) => post<Role>(`/admin/roles/${r.id}/duplicate`, {}),
    onSuccess: (r) => { toast.success(`Created “${r.name}”`); qc.invalidateQueries({ queryKey: ['admin', 'roles'] }); navigate(`/admin/roles/${r.id}/edit`); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (id && roles.isLoading) return <PageSkeleton />;
  if (id && (roles.isError || !role)) {
    return <Page title="Role unavailable" crumbs={crumbs('Role')}><Card><ErrorState error={roles.error ?? new Error('This role does not exist or was deleted.')} onRetry={() => roles.refetch()} /></Card></Page>;
  }

  if (readOnly && role) {
    return (
      <Page title={role.name} crumbs={crumbs(role.name)} description={role.description}
        meta={role.is_system ? <Pill tone="neutral" icon={<Lock aria-hidden />}>System</Pill> : <Pill tone="brand" icon={false}>Custom</Pill>}
        actions={<>
          <Button variant="ghost" asChild><Link to={BACK}><ArrowLeft className="size-4" />Back</Link></Button>
          {can('admin:admin') && <Button variant="outline" onClick={() => duplicate.mutate(role)} disabled={duplicate.isPending}><Copy className="size-4" />Duplicate</Button>}
          {can('admin:admin') && !role.is_system && <Button asChild><Link to={`/admin/roles/${role.id}/edit`}><Pencil className="size-4" />Edit</Link></Button>}
        </>}>
        {role.is_system && <Callout tone="neutral" icon={<Lock />} title="System role">System roles follow least privilege and are read-only. Duplicate the role to create an editable copy.</Callout>}
        <Card>
          <CardContent className="p-4 sm:p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-mono">Permissions</h2>
              <span className="text-xs text-muted-foreground">{role.permissions.length} granted · {role.member_count} member{role.member_count === 1 ? '' : 's'}</span>
            </div>
            <MatrixBlock perms={role.permissions} readOnly />
          </CardContent>
        </Card>
      </Page>
    );
  }

  const submit = () => {
    const e: Record<string, string> = {};
    if (name.trim().length < 2) e.name = 'Enter a role name of at least 2 characters';
    if (!perms.length) e.permissions = 'Grant at least one permission';
    setErrors(e); setFormError(Object.keys(e).length ? 'Please complete the required fields.' : null);
    if (!Object.keys(e).length) save.mutate();
  };
  const adminRemoved = role && role.permissions.includes('admin:admin') && !perms.includes('admin:admin');
  const title = role ? `Edit role: ${role.name}` : 'Create custom role';
  return (
    <FormPage title={title} crumbs={crumbs(role ? 'Edit' : 'New role')} backTo={BACK} onSubmit={submit} busy={save.isPending} error={formError}
      submitLabel={role ? 'Save role' : 'Create role'}
      description="Permissions are enforced by the server for every request. You can only grant permissions you hold yourself.">
      <FormSection title="Role details">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1.5 min-w-0">
            <Label htmlFor="role-name">Role name</Label>
            <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus={!role} aria-invalid={!!errors.name || undefined} />
            {errors.name && <p className="text-xs text-danger" role="alert">{errors.name}</p>}
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <Label htmlFor="role-desc">Description</Label>
            <Textarea id="role-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} aria-invalid={!!errors.description || undefined} />
            {errors.description && <p className="text-xs text-danger" role="alert">{errors.description}</p>}
          </div>
        </div>
      </FormSection>
      <FormSection title="Permission matrix" description="Tick an action per module. Use the row and column checkboxes to grant a whole module or action at once.">
        <div className="flex flex-col gap-3">
          <MatrixBlock perms={perms} setPerms={setPerms} />
          <p className="text-xs text-muted-foreground">{perms.length} permission{perms.length === 1 ? '' : 's'} selected. “Administer” on Administration grants control of users, roles and settings.</p>
          {errors.permissions && <p className="text-xs text-danger" role="alert">{errors.permissions}</p>}
          {adminRemoved && <p className="text-xs text-warning">Removing Administration › Administer is refused if no other role keeps an active administrator.</p>}
        </div>
      </FormSection>
    </FormPage>
  );
}
