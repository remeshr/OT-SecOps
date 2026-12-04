import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, KeyRound, Plus, ShieldOff } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { ConfirmStrip } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';

export interface ApiKey { id: string; name: string; prefix: string; scopes: string[]; service_account: boolean; expires_at: string | null; last_used_at: string | null; revoked_at: string | null; created_at: string; created_by_name?: string; status: 'active' | 'expired' | 'revoked' }

function Scopes({ scopes }: { scopes: string[] }) {
  return <div className="flex flex-wrap gap-1">{scopes.slice(0, 4).map((s) => <code key={s} className="rounded bg-muted px-1 text-[0.6875rem]">{s}</code>)}{scopes.length > 4 && <span className="text-xs text-muted-foreground" title={scopes.join(', ')}>+{scopes.length - 4}</span>}</div>;
}

export default function ApiKeysPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { can } = useAuth();
  const [showRevoked, setShowRevoked] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: () => get<ApiKey[]>('/api-keys') });
  const revoke = useMutation({
    mutationFn: (k: ApiKey) => post(`/api-keys/${k.id}/revoke`, {}),
    onSuccess: () => { toast.success('Key revoked. Requests using it are rejected immediately.'); setRevoking(null); qc.invalidateQueries({ queryKey: ['api-keys'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const admin = can('admin:admin');
  useEffect(() => { if (params.get('create') === '1' && admin) navigate('/admin/api-keys/new', { replace: true }); }, [params, admin, navigate]);
  const rows = (keys.data ?? []).filter((k) => showRevoked || k.status === 'active');
  const askRevoke = (k: ApiKey) => { setRevoking(k); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const createBtn = admin && <Button asChild><Link to="/admin/api-keys/new"><Plus className="size-4" />Create API key</Link></Button>;
  return (
    <Page title="API Keys & Service Accounts" description="Scoped, expiring credentials for SIEM, CMDB, reporting and other automation."
      actions={<>
        <Button variant="outline" asChild><Link to="/integrations/api"><BookOpen className="size-4" />API documentation</Link></Button>
        {createBtn}
      </>}>
      <ConfirmStrip open={!!revoking} message={<>Revoke <strong>{revoking?.name}</strong>? Systems using it stop working immediately.</>} confirmLabel="Revoke key"
        onConfirm={() => revoking && revoke.mutate(revoking)} onCancel={() => setRevoking(null)} busy={revoke.isPending} />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-border">
          <span className="text-sm text-muted-foreground">{(keys.data ?? []).filter((k) => k.status === 'active').length} active key(s)</span>
          <label className="flex items-center gap-2 text-xs"><Switch size="sm" checked={showRevoked} onCheckedChange={setShowRevoked} />Show revoked & expired</label>
        </div>
        {keys.isError ? <ErrorState error={keys.error} onRetry={() => keys.refetch()} /> : !rows.length && !keys.isLoading ? (
          <EmptyState icon={<KeyRound />} title="No API keys" description="Create a key for each integration so it can be scoped, monitored and revoked independently." action={createBtn} />
        ) : (
          <>
            <ul className="lg:hidden divide-y divide-border">
              {rows.map((k) => {
                const soon = k.status === 'active' && k.expires_at && new Date(k.expires_at).getTime() - Date.now() < 30 * 864e5;
                return (
                  <li key={k.id} className="p-4 flex flex-col gap-2 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><div className="font-medium break-words">{k.name}</div><div className="font-mono text-xs text-muted-foreground">{k.prefix}…</div></div>
                      <StatusBadge value={k.status} />
                    </div>
                    {k.service_account && <Pill tone="info" icon={false} className="self-start">Service account</Pill>}
                    <Scopes scopes={k.scopes} />
                    <div className="text-xs text-muted-foreground">
                      <span className={soon ? 'text-warning' : ''}>Expires {k.expires_at ? fmtDate(k.expires_at) : 'never'}</span> · last used {k.last_used_at ? fmtRelative(k.last_used_at) : 'never'} · created {fmtRelative(k.created_at)}{k.created_by_name ? ` by ${k.created_by_name}` : ''}
                    </div>
                    {admin && k.status === 'active' && <Button size="sm" variant="outline" className="self-start text-danger" onClick={() => askRevoke(k)}><ShieldOff className="size-3.5" />Revoke</Button>}
                  </li>
                );
              })}
            </ul>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
                  {['Name', 'Key', 'Scopes', 'Status', 'Expires', 'Last used', 'Created'].map((h) => <th key={h} scope="col" className="text-left font-medium px-4 py-2">{h}</th>)}
                  <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody>
                  {rows.map((k) => {
                    const soon = k.status === 'active' && k.expires_at && new Date(k.expires_at).getTime() - Date.now() < 30 * 864e5;
                    return (
                      <tr key={k.id} className="border-t border-border align-top">
                        <td className="px-4 py-3"><div className="font-medium">{k.name}</div>{k.service_account && <Pill tone="info" icon={false} className="mt-1">Service account</Pill>}</td>
                        <td className="px-4 py-3 font-mono text-xs">{k.prefix}…</td>
                        <td className="px-4 py-3 max-w-72"><Scopes scopes={k.scopes} /></td>
                        <td className="px-4 py-3"><StatusBadge value={k.status} /></td>
                        <td className={`px-4 py-3 tabular ${soon ? 'text-warning' : ''}`}>{k.expires_at ? fmtDate(k.expires_at) : 'Never'}</td>
                        <td className="px-4 py-3">{k.last_used_at ? fmtRelative(k.last_used_at) : <span className="text-muted-foreground">Never</span>}</td>
                        <td className="px-4 py-3 text-muted-foreground">{fmtRelative(k.created_at)}{k.created_by_name ? ` · ${k.created_by_name}` : ''}</td>
                        <td className="px-4 py-3 text-right">{admin && k.status === 'active' && <Button size="sm" variant="ghost" className="text-danger" onClick={() => askRevoke(k)}><ShieldOff className="size-3.5" />Revoke</Button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </Page>
  );
}
