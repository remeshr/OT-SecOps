import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, KeyRound, Plus, Power, PowerOff, RefreshCw, RotateCw, Settings2, Trash2 } from 'lucide-react';
import { Link, useMatch, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, patch, post, put } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { ConfirmStrip, InlinePanel } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { RefSelect } from '@/components/app/pickers';
import { FieldList, Panel, Timeline } from '@/components/app/record-detail';
import { EmptyState, ErrorState, PageSkeleton, StaleBanner } from '@/components/app/states';
import { CapabilityBadge, DemoBadge, Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Stepper, StepperIndicator, StepperItem, StepperNav, StepperSeparator, StepperTitle, StepperTrigger } from '@/components/ui/stepper';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Callout, TestResult, type TestOutcome } from '../admin/settings-kit';
import { CATEGORY_LABEL, IntegrationStatus, SupportBadge, type Integration } from './shared';

interface Detail { data: Integration; events: { id: string; level: string; kind: string; message: string; at: string }[]; history: { id: string; action: string; actor_label: string; outcome: string; at: string; changes?: any }[] }

const DATA_TYPES: Record<string, [string, string][]> = {
  ot_sensor: [['assets', 'Assets & identities'], ['flows', 'Communication flows'], ['alerts', 'Alerts & detections'], ['vulnerabilities', 'Vulnerability matches']],
  siem: [['alerts', 'Alerts'], ['incidents', 'Incidents'], ['audit_events', 'Audit events'], ['approvals', 'Approval decisions']],
  firewall: [['policies', 'Security policies'], ['objects', 'Address & service objects'], ['nat', 'NAT rules'], ['hit_counts', 'Rule hit counts']],
  vendor: [['advisories', 'Advisories'], ['lifecycle', 'Lifecycle & end-of-support'], ['firmware', 'Firmware releases']],
  backup: [['job_results', 'Backup job results'], ['restore_tests', 'Restore verification'], ['inventory', 'Protected device inventory']],
  itsm: [['tasks', 'Remediation tasks'], ['change_requests', 'Change requests'], ['incidents', 'Incidents']],
  threat_intel: [['indicators', 'Indicators'], ['reports', 'Threat reports']],
  remote_access: [['sessions', 'Session metadata'], ['vendors', 'Vendor identities']],
  identity: [['users', 'Users'], ['groups', 'Groups']],
};
const MAPPING_TARGETS: Record<string, string[]> = {
  siem: ['severity', 'title', 'site', 'asset', 'category', 'timestamp'], itsm: ['priority', 'assignment_group', 'title', 'description', 'due_date', 'status'],
  backup: ['asset_identifier', 'job_status', 'completed_at', 'size_bytes', 'storage_ref'], firewall: ['rule_name', 'source_zone', 'destination_zone', 'service', 'action'],
  ot_sensor: ['asset_name', 'ip_address', 'mac_address', 'vendor', 'model', 'firmware', 'serial_number'], vendor: ['vendor', 'product', 'affected_versions', 'cve', 'severity'],
};
const FREQS: [string, string][] = [['manual', 'Manual only'], ['15', 'Every 15 minutes'], ['60', 'Hourly'], ['240', 'Every 4 hours'], ['1440', 'Daily']];
const STEPS = ['Connection', 'Credentials', 'Scope & permissions', 'Data mapping', 'Sync frequency', 'Test', 'Enable'];

type Creds = { method: 'token' | 'apiKey' | 'basic'; token?: string; apiKey?: string; username?: string; password?: string };

function CredentialFields({ value, onChange }: { value: Creds; onChange: (c: Creds) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5"><Label htmlFor="cred-method">Authentication method</Label>
        <Select value={value.method} onValueChange={(m) => onChange({ method: m as Creds['method'] })}>
          <SelectTrigger id="cred-method"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="token">Bearer / HEC token</SelectItem><SelectItem value="apiKey">API key</SelectItem><SelectItem value="basic">Username & password</SelectItem></SelectContent>
        </Select>
      </div>
      {value.method === 'token' && <div className="flex flex-col gap-1.5"><Label htmlFor="cred-token">Token</Label><Input id="cred-token" type="password" autoComplete="new-password" value={value.token ?? ''} onChange={(e) => onChange({ ...value, token: e.target.value })} /></div>}
      {value.method === 'apiKey' && <div className="flex flex-col gap-1.5"><Label htmlFor="cred-key">API key</Label><Input id="cred-key" type="password" autoComplete="new-password" value={value.apiKey ?? ''} onChange={(e) => onChange({ ...value, apiKey: e.target.value })} /></div>}
      {value.method === 'basic' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5"><Label htmlFor="cred-user">Username</Label><Input id="cred-user" autoComplete="off" value={value.username ?? ''} onChange={(e) => onChange({ ...value, username: e.target.value })} /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="cred-pass">Password</Label><Input id="cred-pass" type="password" autoComplete="new-password" value={value.password ?? ''} onChange={(e) => onChange({ ...value, password: e.target.value })} /></div>
        </div>
      )}
    </div>
  );
}
const credFields = (c: Creds) => Object.fromEntries(Object.entries(c).filter(([k, v]) => k !== 'method' && v)) as Record<string, string>;
const credValid = (c: Creds) => (c.method === 'basic' ? !!c.username && !!c.password : !!(c.token || c.apiKey));

function SetupWizard({ i, refetch, isDemo }: { i: Integration; refetch: () => void; isDemo: boolean }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [step, setStep] = useState(1);
  const [url, setUrl] = useState(i.config?.url ?? '');
  const [name, setName] = useState(i.name);
  const [creds, setCreds] = useState<Creds>({ method: 'token' });
  const [sites, setSites] = useState<string[]>(i.scope?.siteIds ?? []);
  const [types, setTypes] = useState<string[]>(i.scope?.dataTypes ?? (DATA_TYPES[i.category] ?? []).map(([k]) => k));
  const [mappings, setMappings] = useState<{ source: string; target: string }[]>(i.data_mapping?.mappings ?? []);
  const [freq, setFreq] = useState(i.sync_frequency_minutes ? String(i.sync_frequency_minutes) : 'manual');
  const [test, setTest] = useState<TestOutcome | null>(null);
  const done = () => { refetch(); qc.invalidateQueries({ queryKey: ['integrations'] }); };
  const fail = (e: unknown) => toast.error(errorMessage(e));
  const saveCfg = useMutation({ mutationFn: (body: any) => patch(`/integrations/${i.id}`, body), onSuccess: () => { done(); setStep((s) => Math.min(7, s + 1)); }, onError: fail });
  const saveCreds = useMutation({ mutationFn: () => put(`/integrations/${i.id}/credentials`, { fields: credFields(creds) }), onSuccess: () => { toast.success('Credentials stored securely'); setCreds({ method: creds.method }); done(); setStep(3); }, onError: fail });
  const runTest = useMutation({ mutationFn: () => post<TestOutcome>(`/integrations/${i.id}/test`, {}), onSuccess: (r) => { setTest(r); done(); }, onError: fail });
  const enable = useMutation({ mutationFn: () => post(`/integrations/${i.id}/enable`, {}), onSuccess: () => { toast.success('Integration enabled'); done(); }, onError: fail });
  const writable = can('integrations:write');
  const adminable = can('integrations:admin');
  const typesFor = DATA_TYPES[i.category] ?? [];
  const targets = MAPPING_TARGETS[i.category] ?? ['field'];
  const nav = (
    <div className="flex flex-wrap justify-between gap-2 pt-4 border-t border-border">
      <Button variant="outline" onClick={() => setStep((s) => Math.max(1, s - 1))} disabled={step === 1}>Back</Button>
      {step < 7 && <Button variant="ghost" onClick={() => setStep((s) => s + 1)}>Skip step</Button>}
    </div>
  );
  return (
    <Card className="p-4 sm:p-5 flex flex-col gap-6 min-w-0">
      <div className="md:hidden flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>Step {step} of {STEPS.length}</span><span className="tabular">{Math.round((step / STEPS.length) * 100)}%</span></div>
        <div className="text-sm font-semibold text-mono">{STEPS[step - 1]}</div>
        <Progress value={(step / STEPS.length) * 100} className="h-1.5" />
      </div>
      <Stepper value={step} onValueChange={setStep} className="hidden md:block overflow-x-auto">
        <StepperNav className="min-w-[680px]">
          {STEPS.map((t, n) => (
            <StepperItem key={t} step={n + 1} completed={step > n + 1}>
              <StepperTrigger className="flex flex-col items-center gap-1.5">
                <StepperIndicator>{step > n + 1 ? <Check className="size-3.5" /> : n + 1}</StepperIndicator>
                <StepperTitle className="text-xs text-center">{t}</StepperTitle>
              </StepperTrigger>
              {n < STEPS.length - 1 && <StepperSeparator className="mx-1 mb-5" />}
            </StepperItem>
          ))}
        </StepperNav>
      </Stepper>

      {step === 1 && (
        <div className="flex flex-col gap-4 max-w-2xl">
          <div className="flex flex-col gap-1.5"><Label htmlFor="w-name">Display name</Label><Input id="w-name" value={name} onChange={(e) => setName(e.target.value)} disabled={!writable} /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="w-url">Endpoint URL</Label><Input id="w-url" value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="https://siem.example.com:8088/services/collector" disabled={!writable} />
            <p className="text-xs text-muted-foreground">HTTPS only. Requests come from the OT Security Operations server, never from OT networks. Link-local and metadata addresses are refused.</p></div>
          {isDemo && !url && <Callout tone="warn">In the demonstration organisation you can leave the URL empty; tests then return a clearly labelled simulated result.</Callout>}
          <div className="flex gap-2"><Button onClick={() => saveCfg.mutate({ name, config: { ...i.config, url } })} disabled={!writable || saveCfg.isPending || (url !== '' && !url.startsWith('https://'))}>Save & continue</Button></div>
        </div>
      )}
      {step === 2 && (
        <div className="flex flex-col gap-4 max-w-2xl">
          <div className="flex items-center gap-2 text-sm"><KeyRound className="size-4 text-muted-foreground" aria-hidden />Stored credentials:
            {i.credentials.configured ? <span className="font-mono">{i.credentials.hint}</span> : <span className="text-muted-foreground">none</span>}
            {i.credentials.updatedAt && <span className="text-xs text-muted-foreground">· updated {fmtRelative(i.credentials.updatedAt)}</span>}</div>
          {adminable ? <CredentialFields value={creds} onChange={setCreds} /> : <p className="text-sm text-muted-foreground">Managing credentials requires Integrations › Administer.</p>}
          <p className="text-xs text-muted-foreground">Encrypted at rest and only used by the server. Credentials are never shown again — only the last four characters.</p>
          <div className="flex gap-2"><Button onClick={() => saveCreds.mutate()} disabled={!adminable || !credValid(creds) || saveCreds.isPending}>{i.credentials.configured ? 'Replace credentials' : 'Store credentials'}</Button></div>
        </div>
      )}
      {step === 3 && (
        <div className="flex flex-col gap-4 max-w-2xl">
          <div className="flex flex-col gap-1.5"><Label htmlFor="w-sites">Sites in scope</Label><RefSelect id="w-sites" resource="sites" multiple value={sites} onChange={setSites} placeholder="All sites" /></div>
          {typesFor.length > 0 && (
            <fieldset className="flex flex-col gap-2"><legend className="text-sm font-medium mb-1">Data exchanged</legend>
              {typesFor.map(([k, l]) => <label key={k} className="flex items-center gap-2 text-sm"><Checkbox checked={types.includes(k)} onCheckedChange={(c) => setTypes(c ? [...types, k] : types.filter((x) => x !== k))} disabled={!writable} />{l}</label>)}
            </fieldset>
          )}
          <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground flex flex-col gap-1.5">
            <span className="font-medium text-foreground text-sm">Permissions granted to this connector</span>
            <div className="flex flex-wrap gap-1">{i.capabilities.map((c) => <CapabilityBadge key={c} value={c} />)}</div>
            {i.capabilities.includes('approved_actions') ? 'Actions are only taken after an approved change request.' : 'This connector cannot change anything on OT systems.'}
          </div>
          <div className="flex gap-2"><Button onClick={() => saveCfg.mutate({ scope: { ...i.scope, siteIds: sites, dataTypes: types } })} disabled={!writable || saveCfg.isPending}>Save & continue</Button></div>
        </div>
      )}
      {step === 4 && (
        <div className="flex flex-col gap-4 max-w-3xl">
          <p className="text-sm text-muted-foreground">Map fields from the external system to OT Security Operations fields. Leave empty to use the connector defaults.</p>
          <ul className="flex flex-col gap-2">
            {mappings.map((m, n) => (
              <li key={n} className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto] items-center">
                <Input aria-label={`Source field ${n + 1}`} placeholder="External field, e.g. urgency" value={m.source} onChange={(e) => setMappings(mappings.map((x, j) => (j === n ? { ...x, source: e.target.value } : x)))} disabled={!writable} />
                <span className="text-muted-foreground text-xs text-center" aria-hidden>→</span>
                <Select value={m.target} onValueChange={(v) => setMappings(mappings.map((x, j) => (j === n ? { ...x, target: v } : x)))} disabled={!writable}>
                  <SelectTrigger aria-label={`Target field ${n + 1}`}><SelectValue placeholder="OT Security Operations field" /></SelectTrigger>
                  <SelectContent>{targets.map((t) => <SelectItem key={t} value={t}>{humanize(t)}</SelectItem>)}</SelectContent>
                </Select>
                <Button variant="ghost" mode="icon" size="sm" aria-label={`Remove mapping ${n + 1}`} onClick={() => setMappings(mappings.filter((_, j) => j !== n))} disabled={!writable}><Trash2 className="size-4" /></Button>
              </li>
            ))}
          </ul>
          <Button variant="dashed" size="sm" className="self-start" onClick={() => setMappings([...mappings, { source: '', target: targets[0] }])} disabled={!writable}><Plus className="size-3.5" />Add mapping</Button>
          <div className="flex gap-2"><Button onClick={() => saveCfg.mutate({ data_mapping: { ...i.data_mapping, mappings: mappings.filter((m) => m.source.trim()) } })} disabled={!writable || saveCfg.isPending}>Save & continue</Button></div>
        </div>
      )}
      {step === 5 && (
        <div className="flex flex-col gap-4 max-w-2xl">
          <div className="flex flex-col gap-1.5"><Label htmlFor="w-freq">Synchronisation frequency</Label>
            <Select value={freq} onValueChange={setFreq} disabled={!writable}><SelectTrigger id="w-freq"><SelectValue /></SelectTrigger><SelectContent>{FREQS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></div>
          <Callout tone="neutral">The frequency is recorded with the connector configuration. Scheduled pulls for this connector type are not run by the platform in this release; push-based connectors (collectors, webhooks) deliver data as it happens.</Callout>
          <div className="flex gap-2"><Button onClick={() => saveCfg.mutate({ sync_frequency_minutes: freq === 'manual' ? null : Number(freq) })} disabled={!writable || saveCfg.isPending}>Save & continue</Button></div>
        </div>
      )}
      {step === 6 && (
        <div className="flex flex-col gap-4 max-w-2xl">
          <p className="text-sm text-muted-foreground">{i.config?.url ? `Contacts ${i.config.url} from the server (5-second timeout) using the stored credentials. Success is only reported when the endpoint answers.` : isDemo || i.support_level === 'demo' ? 'No URL configured: the demonstration connector returns a simulated result.' : 'Configure an endpoint URL first.'}</p>
          <div><Button onClick={() => runTest.mutate()} disabled={!writable || runTest.isPending}><RefreshCw className={cn('size-4', runTest.isPending && 'animate-spin')} />{runTest.isPending ? 'Testing…' : 'Run connection test'}</Button></div>
          <TestResult result={test} />
          {test?.ok && <Button variant="outline" className="self-start" onClick={() => setStep(7)}>Continue</Button>}
        </div>
      )}
      {step === 7 && (
        <div className="flex flex-col gap-4 max-w-2xl">
          <FieldList columns={2} items={[
            { label: 'Endpoint', value: i.config?.url || (isDemo ? 'Demonstration (none)' : null) },
            { label: 'Credentials', value: i.credentials.configured ? i.credentials.hint : 'None stored' },
            { label: 'Sites', value: (i.scope?.siteIds ?? []).length ? `${i.scope.siteIds.length} selected` : 'All sites' },
            { label: 'Frequency', value: i.sync_frequency_minutes ? `Every ${i.sync_frequency_minutes} min` : 'Manual' },
            { label: 'Last test', value: i.last_test ? `${i.last_test.level === 'info' ? 'Passed' : 'Failed'} ${fmtRelative(i.last_test.at)}` : 'Never' },
            { label: 'Status', value: <IntegrationStatus i={i} isDemo={isDemo} /> },
          ]} />
          <p className="text-xs text-muted-foreground">Enabling requires a successful connection test within the last 24 hours. Live integrations need a real (not simulated) test.</p>
          <div className="flex gap-2">
            {i.status !== 'connected' ? <Button onClick={() => enable.mutate()} disabled={!adminable || enable.isPending}><Power className="size-4" />Enable integration</Button> : <Pill tone="good">Enabled</Pill>}
          </div>
        </div>
      )}
      {nav}
    </Card>
  );
}

function RotatePanel({ i, open, onOpenChange, onDone }: { i: Integration; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [creds, setCreds] = useState<Creds>({ method: 'token' });
  const [reason, setReason] = useState('');
  useEffect(() => { if (!open) { setCreds({ method: 'token' }); setReason(''); } }, [open]);
  const rotate = useMutation({
    mutationFn: () => post(`/integrations/${i.id}/rotate`, { fields: credFields(creds), reason: reason || undefined }),
    onSuccess: () => { toast.success('Credentials rotated. Run a connection test to confirm.'); onOpenChange(false); onDone(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <InlinePanel open={open} title="Rotate credentials" description={`Create the new credential in ${i.provider} first, store it here, then revoke the old one at the source.`}
      onCancel={() => onOpenChange(false)} onSubmit={() => rotate.mutate()} submitLabel="Rotate" busy={rotate.isPending} disabled={!credValid(creds)}>
      <div className="grid gap-4 lg:grid-cols-2">
        <CredentialFields value={creds} onChange={setCreds} />
        <div className="flex flex-col gap-1.5"><Label htmlFor="rot-reason">Reason (optional)</Label><Textarea id="rot-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Scheduled 90-day rotation" /></div>
      </div>
    </InlinePanel>
  );
}

export default function IntegrationDetailPage() {
  const { id } = useParams();
  const { can, isDemo } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['integration', id], queryFn: () => get<Detail>(`/integrations/${id}`), enabled: !!id });
  const setupMode = !!useMatch('/integrations/:id/setup');
  const [rotate, setRotate] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [test, setTest] = useState<TestOutcome | null>(null);
  const refetch = () => { q.refetch(); qc.invalidateQueries({ queryKey: ['integrations'] }); };
  const fail = (e: unknown) => toast.error(errorMessage(e));
  const retry = useMutation({ mutationFn: () => post<TestOutcome>(`/integrations/${id}/retry`, {}), onSuccess: (r) => { setTest(r); refetch(); }, onError: fail });
  const disable = useMutation({ mutationFn: () => post(`/integrations/${id}/disable`, {}), onSuccess: () => { toast.success('Integration disabled'); setConfirmDisable(false); refetch(); }, onError: fail });
  const tab = params.get('tab') ?? (q.data?.data.status === 'not_configured' ? 'setup' : 'overview');
  const errors = useMemo(() => (q.data?.events ?? []).filter((e) => e.level === 'error'), [q.data]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <Page title="Integration"><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></Page>;
  const i = q.data.data;
  if (i.support_level === 'unsupported') {
    return (
      <Page title={i.name} crumbs={[{ title: i.name }]} meta={<SupportBadge level="unsupported" />}>
        <Card><EmptyState title="Not available in this release" description={`${i.description ?? ''} This connector is listed so you can see what is planned; it cannot be configured or enabled.`} /></Card>
      </Page>
    );
  }
  const admin = can('integrations:admin');
  if (setupMode) {
    return (
      <Page title={`Set up ${i.name}`} crumbs={[{ title: i.name, path: `/integrations/${i.id}` }, { title: 'Setup' }]} description={`${i.provider} · connection, credentials, scope, mapping, frequency, test and enable.`}
        meta={<div className="flex items-center gap-1.5 flex-wrap"><IntegrationStatus i={i} isDemo={isDemo} /><SupportBadge level={i.support_level} /></div>}
        actions={<Button variant="ghost" asChild><Link to={`/integrations/${i.id}`}><ArrowLeft className="size-4" />Back to integration</Link></Button>}>
        {i.support_level === 'demo' && <StaleBanner tone="warn" title="Demonstration — not live">This connector never contacts a live system. Results are simulated and labelled.</StaleBanner>}
        <SetupWizard i={i} refetch={refetch} isDemo={isDemo} />
      </Page>
    );
  }
  return (
    <Page title={i.name} crumbs={[{ title: i.name }]} description={`${i.provider} · ${CATEGORY_LABEL[i.category] ?? humanize(i.category)}`}
      meta={<div className="flex items-center gap-1.5 flex-wrap"><IntegrationStatus i={i} isDemo={isDemo} /><SupportBadge level={i.support_level} />{isDemo && <DemoBadge />}</div>}
      actions={<>
        {can('integrations:write') && ['connected', 'error', 'degraded'].includes(i.status) && <Button variant="outline" onClick={() => retry.mutate()} disabled={retry.isPending}><RefreshCw className={cn('size-4', retry.isPending && 'animate-spin')} />Retry connection</Button>}
        {can('integrations:write') && <Button variant="outline" asChild><Link to={`/integrations/${i.id}/setup`}><Settings2 className="size-4" />{i.status === 'not_configured' ? 'Set up' : 'Setup wizard'}</Link></Button>}
        {admin && i.credentials.configured && <Button variant="outline" onClick={() => setRotate(true)}><RotateCw className="size-4" />Rotate credentials</Button>}
        {admin && i.status !== 'disabled' && i.status !== 'not_configured' && <Button variant="destructive" onClick={() => setConfirmDisable(true)}><PowerOff className="size-4" />Disable</Button>}
      </>}>
      {i.status === 'error' && <StaleBanner tone="bad" title="This integration is failing" lastSeen={i.last_success_at}>{errors[0]?.message ?? 'The last connection attempt failed.'}</StaleBanner>}
      {i.support_level === 'demo' && <StaleBanner tone="warn" title="Demonstration — not live">This connector never contacts a live system. Results are simulated and labelled.</StaleBanner>}
      <ConfirmStrip open={confirmDisable} message={<>Disable <strong>{i.name}</strong>? Data exchange stops until it is enabled again.</>} confirmLabel="Disable integration"
        onConfirm={() => disable.mutate()} onCancel={() => setConfirmDisable(false)} busy={disable.isPending} />
      <RotatePanel i={i} open={rotate} onOpenChange={setRotate} onDone={refetch} />
      <TestResult result={test} />
      <Tabs value={tab} onValueChange={(v) => { const p = new URLSearchParams(params); p.set('tab', v); setParams(p, { replace: true }); }}>
        <div className="overflow-x-auto -mx-1 px-1"><TabsList variant="line" className="min-w-max">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="setup">Setup</TabsTrigger>
          <TabsTrigger value="events">Events & errors{errors.length ? <span className="ms-1.5 rounded-full bg-danger-soft px-1.5 text-[0.6875rem] text-danger">{errors.length}</span> : null}</TabsTrigger>
          <TabsTrigger value="history">Audit history</TabsTrigger>
        </TabsList></div>
        <TabsContent value="overview" className="mt-4">
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div className="flex flex-col gap-5 min-w-0">
              <Panel title="About this connector"><p className="text-sm">{i.description}</p><div className="mt-3 flex flex-wrap gap-1">{i.capabilities.map((c) => <CapabilityBadge key={c} value={c} />)}</div></Panel>
              <Panel title="Health">
                <FieldList columns={3} items={[
                  { label: 'Status', value: <IntegrationStatus i={i} isDemo={isDemo} /> },
                  { label: 'Last successful sync', value: i.last_success_at ? `${fmtRelative(i.last_success_at)}` : 'Never', hint: i.last_success_at ? fmtDateTime(i.last_success_at) : undefined },
                  { label: 'Last sync attempt', value: i.last_sync_at ? fmtRelative(i.last_sync_at) : 'Never' },
                  { label: 'Last connection test', value: i.last_test ? `${i.last_test.level === 'info' ? 'Passed' : 'Failed'} ${fmtRelative(i.last_test.at)}` : 'Never' },
                  { label: 'Consecutive errors', value: String(i.error_count) },
                  { label: 'Sync frequency', value: i.sync_frequency_minutes ? `Every ${i.sync_frequency_minutes} min` : 'Manual' },
                ]} />
                {i.last_test && <p className={cn('mt-3 text-xs', i.last_test.level === 'error' ? 'text-danger' : 'text-muted-foreground')}>{i.last_test.message}</p>}
              </Panel>
            </div>
            <aside className="flex flex-col gap-5">
              <Panel title="Credentials" actions={admin && <Button size="sm" variant="ghost" onClick={() => { if (i.credentials.configured) { setRotate(true); window.scrollTo({ top: 0, behavior: 'smooth' }); } else setParams({ tab: 'setup' }); }}>{i.credentials.configured ? 'Rotate' : 'Configure'}</Button>}>
                <FieldList columns={1} items={[
                  { label: 'Stored secret', value: i.credentials.configured ? <span className="font-mono">{i.credentials.hint}</span> : 'None' },
                  { label: 'Last rotated', value: i.credential_rotated_at ? `${fmtRelative(i.credential_rotated_at)}` : 'Never' },
                ]} />
                {i.credential_rotated_at && Date.now() - new Date(i.credential_rotated_at).getTime() > 90 * 864e5 && <p className="mt-2 text-xs text-warning">Credentials are older than 90 days. Consider rotating them.</p>}
              </Panel>
              <Panel title="Scope">
                <FieldList columns={1} items={[
                  { label: 'Endpoint', value: i.config?.url ? <span className="font-mono text-xs break-all">{i.config.url}</span> : null },
                  { label: 'Sites', value: (i.scope?.siteIds ?? []).length ? `${i.scope.siteIds.length} site(s)` : 'All sites' },
                  { label: 'Data exchanged', value: (i.scope?.dataTypes ?? []).map((t: string) => humanize(t)).join(', ') || null },
                ]} />
              </Panel>
            </aside>
          </div>
        </TabsContent>
        <TabsContent value="setup" className="mt-4"><SetupWizard i={i} refetch={refetch} isDemo={isDemo} /></TabsContent>
        <TabsContent value="events" className="mt-4">
          <Panel title="Events & error history" description="Connection tests, configuration changes, credential rotations and errors.">
            {q.data.events.length ? <Timeline items={q.data.events.map((e) => ({ id: e.id, at: e.at, title: humanize(e.kind), detail: e.message, tone: e.level === 'error' ? 'bad' : e.level === 'warning' ? 'warn' : 'neutral', badge: e.level }))} />
              : <p className="text-sm text-muted-foreground">No events yet.</p>}
          </Panel>
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <Panel title="Audit history">
            {q.data.history.length ? <Timeline items={q.data.history.map((h) => ({ id: h.id, at: h.at, title: humanize(h.action.replace(/\./g, ' ')), actor: h.actor_label, tone: h.outcome === 'success' ? 'neutral' : 'bad' }))} />
              : <p className="text-sm text-muted-foreground">No changes recorded.</p>}
          </Panel>
        </TabsContent>
      </Tabs>
    </Page>
  );
}
