import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, ClipboardCopy, KeyRound, Pencil, Plus, RotateCw, Send, Trash2, Webhook } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import { fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { ConfirmStrip, InlinePanel } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Callout, TestResult, useCopy, type TestOutcome } from '../admin/settings-kit';

export interface Hook { id: string; name: string; description?: string; url: string; events: string[]; status: string; last_delivery_at?: string; last_status?: string; last_status_code?: number; last_error?: string; failure_count: number; signed: boolean; secret_hint?: string; created_by_name?: string }
export interface EventDef { key: string; label: string; description: string }
interface Catalog { base: string; version: string; resources: { name: string; plural: string; module: string; create: boolean; update: boolean; remove: boolean; fields: { key: string; label: string; type: string; filter: boolean; sort: boolean; write: boolean }[] }[]; webhookEvents: EventDef[] }

export function SecretOnce({ secret, actions }: { secret: string; actions?: React.ReactNode }) {
  const copy = useCopy();
  return (
    <div className="flex flex-col gap-4">
      <Callout tone="warn" icon={<AlertTriangle />} title="Signing secret — shown once">Configure your receiver to verify the <code>X-OTS-Signature</code> header with this secret.</Callout>
      <div className="flex flex-col sm:flex-row gap-2"><Input readOnly value={secret} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} aria-label="Signing secret" /><Button variant="outline" onClick={() => copy(secret, 'Secret copied')}><ClipboardCopy className="size-4" />Copy</Button></div>
      <pre className="rounded-lg bg-muted p-3 text-xs overflow-x-auto">{`// Node.js verification\nconst expected = 'sha256=' + crypto.createHmac('sha256', SECRET)\n  .update(req.headers['x-ots-timestamp'] + '.' + rawBody).digest('hex');\nconst ok = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers['x-ots-signature']));\n// Reject if the timestamp is older than 5 minutes.`}</pre>
      {actions && <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">{actions}</div>}
    </div>
  );
}

function WebhooksPanel() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['webhooks'], queryFn: () => get<{ data: Hook[]; events: EventDef[] }>('/integrations/webhooks') });
  const admin = can('integrations:admin');
  const [results, setResults] = useState<Record<string, TestOutcome>>({});
  const [rotated, setRotated] = useState<{ id: string; secret: string } | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; kind: 'rotate' | 'delete' } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['webhooks'] });
  const test = useMutation({ mutationFn: (h: Hook) => post<TestOutcome>(`/integrations/webhooks/${h.id}/test`, {}), onSuccess: (r, h) => { setResults((x) => ({ ...x, [h.id]: { ...r, at: new Date().toISOString() } })); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const toggle = useMutation({ mutationFn: (h: Hook) => patch(`/integrations/webhooks/${h.id}`, { status: h.status === 'disabled' ? 'active' : 'disabled' }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (h: Hook) => del(`/integrations/webhooks/${h.id}`), onSuccess: () => { toast.success('Webhook deleted'); setConfirm(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const rotate = useMutation({ mutationFn: (h: Hook) => post<{ secret: string }>(`/integrations/webhooks/${h.id}/rotate-secret`, {}), onSuccess: (r, h) => { setRotated({ id: h.id, secret: r.secret }); setConfirm(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const addBtn = admin && <Button asChild className="shrink-0"><Link to="/integrations/api/webhooks/new"><Plus className="size-4" />Add webhook</Link></Button>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const hooks = q.data?.data ?? [];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Push events to your automation, SOAR or chat tooling.</p>
        {addBtn}
      </div>
      {!hooks.length && !q.isLoading ? <Card><EmptyState icon={<Webhook />} title="No webhooks" description="Webhooks deliver signed JSON events such as job completion and integration failures." action={addBtn} /></Card> : (
        <div className="flex flex-col gap-3">
          {hooks.map((h) => (
            <Card key={h.id} className="p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-mono break-words">{h.name}</span><StatusBadge value={h.status} /></div>
                  <div className="font-mono text-xs text-muted-foreground break-all">{h.url}</div>
                  {h.description && <div className="text-xs text-muted-foreground mt-1">{h.description}</div>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {can('integrations:write') && <Button size="sm" variant="outline" onClick={() => test.mutate(h)} disabled={test.isPending}><Send className="size-3.5" />Send test</Button>}
                  {admin && <Button size="sm" variant="ghost" asChild><Link to={`/integrations/api/webhooks/${h.id}/edit`}><Pencil className="size-3.5" />Edit</Link></Button>}
                  {admin && <Button size="sm" variant="ghost" onClick={() => setConfirm({ id: h.id, kind: 'rotate' })}><RotateCw className="size-3.5" />Rotate secret</Button>}
                  {admin && <Button size="sm" variant="ghost" onClick={() => toggle.mutate(h)}>{h.status === 'disabled' ? 'Enable' : 'Disable'}</Button>}
                  {admin && <Button size="sm" variant="ghost" className="text-danger" aria-label={`Delete ${h.name}`} onClick={() => setConfirm({ id: h.id, kind: 'delete' })}><Trash2 className="size-3.5" /></Button>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">{h.events.map((e) => <code key={e} className="rounded bg-muted px-1.5 py-0.5 text-[0.6875rem]">{e}</code>)}</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>Signing: {h.signed ? <span className="font-mono">{h.secret_hint}</span> : 'none'}</span>
                <span>Last delivery: {h.last_delivery_at ? <>{fmtRelative(h.last_delivery_at)} · <span className={h.last_status === 'delivered' ? 'text-success' : 'text-danger'}>{h.last_status}{h.last_status_code ? ` (HTTP ${h.last_status_code})` : ''}</span></> : 'never'}</span>
                {h.failure_count > 0 && <span className="text-danger">{h.failure_count} consecutive failure(s)</span>}
              </div>
              {h.last_error && h.last_status !== 'delivered' && <p className="text-xs text-danger">{h.last_error}</p>}
              <TestResult result={results[h.id]} />
              <ConfirmStrip open={confirm?.id === h.id && confirm.kind === 'rotate'} tone="default" message="Rotate the signing secret? Deliveries are signed with the new secret immediately."
                confirmLabel="Rotate secret" onConfirm={() => rotate.mutate(h)} onCancel={() => setConfirm(null)} busy={rotate.isPending} />
              <ConfirmStrip open={confirm?.id === h.id && confirm.kind === 'delete'} message={<>Delete webhook <strong>{h.name}</strong>? Deliveries stop immediately.</>}
                confirmLabel="Delete webhook" onConfirm={() => remove.mutate(h)} onCancel={() => setConfirm(null)} busy={remove.isPending} />
              <InlinePanel open={rotated?.id === h.id} title="New signing secret" description="The previous secret no longer signs deliveries." onCancel={() => setRotated(null)}>
                {rotated && <SecretOnce secret={rotated.secret} actions={<Button onClick={() => setRotated(null)}>I have copied the secret</Button>} />}
              </InlinePanel>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

const ENDPOINTS: { group: string; items: [string, string, string][] }[] = [
  { group: 'Records (every resource)', items: [
    ['GET', '/api/v1/r/{resource}?page&pageSize&sort=-field&q&filters={json}', 'List with server-side filtering, sorting and pagination.'],
    ['GET', '/api/v1/r/{resource}/{id}', 'One record with related data and your permissions on it.'],
    ['POST', '/api/v1/r/{resource}', 'Create (validated, tenant-checked, audited).'], ['PATCH', '/api/v1/r/{resource}/{id}', 'Update fields.'],
    ['POST', '/api/v1/r/{resource}/export', 'Queue a PDF/XLSX export job.'], ['GET', '/api/v1/meta/resources', 'Field metadata for every resource you can read.'],
  ] },
  { group: 'Workflow & platform', items: [
    ['GET', '/api/v1/approvals/{id}', 'Approval with stages and history.'], ['GET', '/api/v1/jobs/{id}', 'Background job status and result.'],
    ['GET', '/api/v1/files/{id}/download', 'Download an export (permission re-checked).'], ['GET', '/api/v1/search?q=', 'Search across authorised modules.'],
    ['GET', '/api/v1/health', 'Unauthenticated liveness probe.'],
  ] },
  { group: 'Collectors', items: [['POST', '/api/v1/collectors/heartbeat', 'Collector heartbeat (Bearer otc_… collector token).']] },
];

function ApiDocs() {
  const q = useQuery({ queryKey: ['integrations', 'api-catalog'], queryFn: () => get<Catalog>('/integrations/api-catalog') });
  const [filter, setFilter] = useState('');
  const resources = useMemo(() => (q.data?.resources ?? []).filter((r) => `${r.name} ${r.plural}`.toLowerCase().includes(filter.toLowerCase())), [q.data, filter]);
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex flex-col gap-5 min-w-0">
        <Card className="p-5 flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-mono">Authentication</h2>
          <p className="text-sm text-muted-foreground">Create an API key in <Link to="/admin/api-keys" className="text-primary hover:underline">API Keys & Service Accounts</Link> and send it as a bearer token. Keys only reach the modules in their scopes; every call is recorded in the audit log with source “API”.</p>
          <pre className="rounded-lg bg-muted p-3 text-xs overflow-x-auto">{`curl -H "Authorization: Bearer ots_…" \\\n  "${window.location.origin}/api/v1/r/vulnerabilities?pageSize=50&sort=-severity&filters=%7B%22status%22%3A%5B%22open%22%5D%7D"`}</pre>
          <ul className="text-xs text-muted-foreground list-disc pl-5 space-y-1">
            <li>Base path <code>{q.data?.base ?? '/api/v1'}</code> — version {q.data?.version ?? '—'}. Breaking changes ship under a new version prefix.</li>
            <li>Rate limit: 600 requests per minute per key. HTTP 429 means slow down.</li>
            <li>Errors return <code>{'{ "error": { "code", "message", "details" } }'}</code> with the HTTP status.</li>
            <li>Filter operators: value, array (in), or <code>{'{eq, neq, in, nin, contains, gte, lte, gt, lt, isnull, notnull, has, overlaps}'}</code>.</li>
          </ul>
        </Card>
        {ENDPOINTS.map((g) => (
          <Card key={g.group} className="overflow-hidden">
            <div className="px-5 py-3 border-b border-border text-sm font-semibold text-mono">{g.group}</div>
            <ul className="divide-y divide-border">{g.items.map(([m, p, d]) => (
              <li key={p} className="px-5 py-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1"><Pill tone={m === 'GET' ? 'info' : m === 'POST' ? 'good' : 'warn'} icon={false}>{m}</Pill><code className="text-xs break-all">{p}</code><span className="text-xs text-muted-foreground w-full sm:w-auto">{d}</span></li>
            ))}</ul>
          </Card>
        ))}
      </div>
      <Card className="p-0 overflow-hidden self-start">
        <div className="px-4 py-3 border-b border-border flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-mono">Resources you can access</h2>
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter resources…" aria-label="Filter resources" />
        </div>
        {q.isError ? <ErrorState error={q.error} /> : (
          <ul className="max-h-[70vh] overflow-y-auto divide-y divide-border">
            {resources.map((r) => (
              <li key={r.name} className="px-4 py-2.5">
                <details>
                  <summary className="cursor-pointer text-sm"><code className="text-xs">{r.name}</code> <span className="text-muted-foreground">— {r.plural}</span></summary>
                  <div className="mt-2 flex flex-wrap gap-1 text-[0.6875rem]">
                    {['GET list', 'GET one', r.create && 'POST', r.update && 'PATCH', r.remove && 'DELETE'].filter(Boolean).map((x) => <Pill key={x as string} tone="neutral" icon={false}>{x}</Pill>)}
                  </div>
                  <ul className="mt-2 grid gap-0.5 text-xs">{r.fields.map((f) => (
                    <li key={f.key} className="flex gap-2"><code>{f.key}</code><span className="text-muted-foreground">{humanize(f.type)}{f.filter ? ' · filter' : ''}{f.sort ? ' · sort' : ''}{f.write ? ' · write' : ''}</span></li>
                  ))}</ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export default function ApiWebhooksPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'webhooks';
  const setTab = (t: string) => setParams(t === 'webhooks' ? {} : { tab: t }, { replace: true });
  return (
    <Page title="API & Webhooks" description="Programmatic access to OT Security Operations: scoped API keys, signed outbound webhooks and the versioned REST API."
      actions={<Button variant="outline" asChild><Link to="/admin/api-keys"><KeyRound className="size-4" />Manage API keys</Link></Button>}>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" className="max-w-full overflow-x-auto"><TabsTrigger value="webhooks"><Webhook className="size-4" />Webhooks</TabsTrigger><TabsTrigger value="docs"><BookOpen className="size-4" />API documentation</TabsTrigger></TabsList>
        <TabsContent value="webhooks" className="mt-4"><WebhooksPanel /></TabsContent>
        <TabsContent value="docs" className="mt-4"><ApiDocs /></TabsContent>
      </Tabs>
    </Page>
  );
}
