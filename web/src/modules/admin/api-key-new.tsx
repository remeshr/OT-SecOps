import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Check, ClipboardCopy } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, post } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { ConfirmStrip, FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { ApiKey } from './api-keys';
import { PermissionMatrix, usePermCatalog } from './roles';
import { Callout, useCopy } from './settings-kit';

const PRESETS: { label: string; scopes: string[] }[] = [
  { label: 'SIEM: read alerts, incidents & audit', scopes: ['threats:read', 'incidents:read', 'audit:read'] },
  { label: 'CMDB sync: read assets & sites', scopes: ['assets:read'] },
  { label: 'Reporting: read & export', scopes: ['dashboard:read', 'reports:read', 'reports:export', 'vulns:read', 'assets:read'] },
];
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const BACK = '/admin/api-keys';
const CRUMBS = [{ title: 'New API key' }];
const Err = ({ msg }: { msg?: string }) => (msg ? <p className="text-xs text-danger" role="alert">{msg}</p> : null);

/** Result view: the key is shown exactly once; leaving requires confirming it was stored. */
function KeyCreated({ created }: { created: { key: string; name: string } }) {
  const navigate = useNavigate();
  const copy = useCopy();
  const [ack, setAck] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const leave = () => (ack ? navigate(BACK) : setLeaving(true));
  return (
    <Page title="Copy your new API key" crumbs={CRUMBS} description="This is the only time the full key is shown. Store it in your secrets manager now."
      actions={<Button variant="ghost" onClick={leave}><ArrowLeft className="size-4" />Back</Button>}>
      <Card className="max-w-3xl">
        <CardContent className="p-5 sm:p-6 flex flex-col gap-4">
          <Callout tone="warn" icon={<AlertTriangle />} title="Shown once">OT Security Operations stores only a hash of the key. If it is lost, revoke it and create a new one.</Callout>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-key">API key for “{created.name}”</Label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input id="new-key" readOnly value={created.key} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" onClick={() => copy(created.key, 'API key copied')}><ClipboardCopy className="size-4" />Copy</Button>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Example request</span>
            <pre className="rounded-lg bg-muted p-3 text-xs overflow-x-auto">{`curl -H "Authorization: Bearer ${created.key.slice(0, 12)}…" \\\n  ${window.location.origin}/api/v1/r/assets?pageSize=10`}</pre>
          </div>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={ack} onCheckedChange={(c) => { setAck(!!c); setLeaving(false); }} />I have stored this key securely</label>
          <ConfirmStrip open={leaving} tone="default" message="Leave without confirming you stored the key? It cannot be shown again." confirmLabel="Leave anyway"
            onConfirm={() => navigate(BACK)} onCancel={() => setLeaving(false)} />
          <div className="flex justify-end"><Button onClick={() => navigate(BACK)} disabled={!ack}><Check className="size-4" />Done</Button></div>
        </CardContent>
      </Card>
    </Page>
  );
}

/** /admin/api-keys/new */
export default function NewApiKeyPage() {
  const qc = useQueryClient();
  const { me } = useAuth();
  const catalog = usePermCatalog();
  const mine = useMemo(() => new Set(me?.permissions ?? []), [me?.permissions]);
  const [name, setName] = useState('');
  const [service, setService] = useState(true);
  const [scopes, setScopes] = useState<string[]>([]);
  const [expires, setExpires] = useState(isoDate(new Date(Date.now() + 90 * 864e5)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ key: string; name: string } | null>(null);
  const max = isoDate(new Date(Date.now() + 365 * 864e5));
  const create = useMutation({
    mutationFn: () => post<ApiKey & { key: string }>('/api-keys', { name: name.trim(), scopes, serviceAccount: service, expiresAt: new Date(`${expires}T23:59:59`).toISOString() }),
    onSuccess: (r) => { setCreated({ key: r.key, name: r.name }); qc.invalidateQueries({ queryKey: ['api-keys'] }); qc.invalidateQueries({ queryKey: ['admin', 'overview'] }); window.scrollTo({ top: 0 }); },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors ?? {}).length) {
        const f = e.fieldErrors; setErrors({ name: f.name, scopes: f.scopes, expires: f.expiresAt ?? f.expires_at });
        setFormError('Please correct the highlighted fields.');
      } else { setFormError(errorMessage(e)); toast.error(errorMessage(e)); }
    },
  });
  if (created) return <KeyCreated created={created} />;
  const submit = () => {
    const e: Record<string, string> = {};
    if (name.trim().length < 3) e.name = 'Enter a name of at least 3 characters';
    if (!scopes.length) e.scopes = 'Select at least one scope';
    if (!expires) e.expires = 'Choose an expiry date';
    else if (expires > max) e.expires = 'Keys must expire within one year';
    setErrors(e); setFormError(Object.keys(e).length ? 'Please complete the required fields.' : null);
    if (!Object.keys(e).length) create.mutate();
  };
  return (
    <FormPage title="Create API key" crumbs={CRUMBS} backTo={BACK} onSubmit={submit} busy={create.isPending} error={formError} submitLabel="Create key"
      description="Keys authenticate as “Authorization: Bearer ots_…”. Scopes are limited to permissions you hold; every key expires within one year.">
      <FormSection title="Key details">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5 sm:col-span-2 min-w-0">
            <Label htmlFor="k-name">Name</Label>
            <Input id="k-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Splunk SIEM pull" maxLength={80} autoFocus aria-invalid={!!errors.name || undefined} />
            <Err msg={errors.name} />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <Label htmlFor="k-exp">Expires on</Label>
            <Input id="k-exp" type="date" value={expires} min={isoDate(new Date(Date.now() + 864e5))} max={max} onChange={(e) => setExpires(e.target.value)} aria-invalid={!!errors.expires || undefined} />
            <Err msg={errors.expires} />
          </div>
        </div>
        <label className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
          <span><span className="text-sm font-medium">Service account</span><span className="block text-xs text-muted-foreground">For an unattended system rather than a person. Recorded as a service account and must expire within one year.</span></span>
          <Switch checked={service} onCheckedChange={setService} />
        </label>
      </FormSection>
      <FormSection title="Scopes" description="Grant read access only unless the integration must change records.">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Presets:</span>
            {PRESETS.map((p) => <Button key={p.label} type="button" size="sm" variant="outline" onClick={() => setScopes(p.scopes.filter((s) => mine.has(s)))}>{p.label}</Button>)}
          </div>
          {catalog.data ? <PermissionMatrix value={scopes} onChange={setScopes} catalog={catalog.data} grantable={(p) => mine.has(p)} /> : <div className="h-48 rounded bg-accent ots-skeleton" />}
          <p className="text-xs text-muted-foreground">{scopes.length} scope{scopes.length === 1 ? '' : 's'} selected.</p>
          <Err msg={errors.scopes} />
        </div>
      </FormSection>
    </FormPage>
  );
}
