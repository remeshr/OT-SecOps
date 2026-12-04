import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Coins, Database, EyeOff, FileClock, Gauge, History, KeyRound, ListChecks, PlugZap, Plus, ShieldCheck, Users, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Chart } from '@/components/app/charts';
import { Page } from '@/components/app/page';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { InlinePanel } from '@/components/app/form-page';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useRoles } from './roles';
import {
  LastUpdated, NumberInput, ReadOnlyNotice, SaveBar, SecretField, SettingRow, SettingsCard, SettingsSkeletonRows, TestResult, ToggleRow, useHashScroll, useSettingForm, type TestOutcome,
} from './settings-kit';

interface PromptTemplate { version: string; label: string; system: string; createdAt: string; createdBy?: string }
interface AiSettings {
  enabled: boolean; provider: 'anthropic'; model: string; endpoint: string; maxContextRecords: number; maxOutputTokens?: number; permittedCategories: string[];
  redaction: { ipAddresses: boolean; hostnames: boolean; personalNames: boolean; serialNumbers?: boolean }; retentionDays: number; monthlyBudgetUsd: number; dailyRequestLimitPerUser: number;
  roles: string[]; tools: Record<string, boolean>; actionApproval: 'always' | 'state_changing'; promptVersion: string; promptTemplates?: PromptTemplate[];
  lastTest?: { ok: boolean; at: string; message: string; model?: string };
}
interface Usage {
  month: { requests: number; tokensIn: number; tokensOut: number; cost: number; budget: number; budgetUsedPct: number | null };
  models: { model: string; requests: number; tokens_in: number; tokens_out: number; cost: number; estimated: boolean; tool_calls: number }[];
  daily: { day: string; requests: number; cost: number }[];
  users: { name: string; requests: number; tokens: number; cost: number }[];
  pricing: Record<string, { input: number; output: number }>;
}

const MODELS = [
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Most capable — recommended for investigation and analysis' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'Balanced speed and capability' },
  { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Fastest and lowest cost' },
];
const CATEGORIES: [string, string][] = [
  ['assets', 'Assets & inventory'], ['network', 'Network flows & zones'], ['vulnerabilities', 'Vulnerabilities'], ['patches', 'Patches & deployments'], ['config', 'Configuration'],
  ['alerts', 'Alerts & detections'], ['incidents', 'Incidents'], ['access', 'OT accounts & access'], ['risks', 'Risks'], ['backups', 'Backups & recovery'],
  ['compliance', 'Compliance & evidence'], ['tasks', 'Tasks & approvals'], ['reports', 'Reports'],
];
const TOOLS: Record<string, [string, string]> = {
  search_records: ['Search records', 'Find records the user is authorised to see.'], get_record: ['Read record details', 'Open a single record with its related data.'],
  kpis: ['Read KPIs', 'Posture and trend metrics.'], propose_task: ['Propose tasks', 'Draft a task for a human to approve.'],
  propose_change_request: ['Propose change requests', 'Draft a change request; it still follows the approval workflow.'], draft_report: ['Draft reports', 'Prepare a report definition for review.'],
};

function UsageReport() {
  const q = useQuery({ queryKey: ['admin', 'ai-usage'], queryFn: () => get<Usage>('/admin/ai/usage') });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <SettingsSkeletonRows rows={2} />;
  const u = q.data;
  const pct = u.month.budgetUsedPct;
  const anyEstimated = u.models.some((m) => m.estimated);
  return (
    <div className="flex flex-col gap-5 p-5">
      <div className="grid gap-3 sm:grid-cols-4">
        {[['Requests this month', fmtNumber(u.month.requests)], ['Input tokens', fmtNumber(u.month.tokensIn)], ['Output tokens', fmtNumber(u.month.tokensOut)], ['Cost this month', `$${u.month.cost.toFixed(2)}`]].map(([l, v]) => (
          <div key={l} className="rounded-lg border border-border p-3"><div className="text-xs text-muted-foreground">{l}</div><div className="text-lg font-semibold tabular text-mono">{v}</div></div>
        ))}
      </div>
      <div>
        <div className="flex justify-between text-xs mb-1.5"><span className="text-muted-foreground">Monthly budget</span><span className="tabular">${u.month.cost.toFixed(2)} of ${u.month.budget.toFixed(0)}{pct !== null ? ` (${pct.toFixed(0)}%)` : ''}</span></div>
        <div className="h-2 rounded-full bg-accent overflow-hidden" role="meter" aria-valuenow={Math.round(pct ?? 0)} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
          <div className={cn('h-full rounded-full', (pct ?? 0) >= 100 ? 'bg-danger' : (pct ?? 0) >= 80 ? 'bg-warning' : 'bg-success')} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
        </div>
      </div>
      {u.daily.length ? (
        <Chart type="bar" ariaLabel="AI requests per day, last 30 days" height={200}
          series={[{ name: 'Requests', data: u.daily.map((d) => ({ x: d.day, y: d.requests })) }]}
          options={{ xaxis: { type: 'datetime' }, tooltip: { x: { format: 'dd MMM' } } }} />
      ) : <EmptyState icon={<Gauge />} title="No AI usage recorded yet" description="Usage appears here as members use the assistant. Nothing is estimated for days without data." className="py-8" />}
      {u.models.length > 0 && (
        <div className="grid gap-5 lg:grid-cols-2">
          <table className="w-full text-sm">
            <caption className="text-left text-xs font-medium text-muted-foreground mb-2">By model (this month)</caption>
            <thead className="text-xs text-muted-foreground"><tr><th scope="col" className="text-left font-medium py-1">Model</th><th scope="col" className="text-right font-medium">Requests</th><th scope="col" className="text-right font-medium">Tokens</th><th scope="col" className="text-right font-medium">Cost</th></tr></thead>
            <tbody>{u.models.map((m) => <tr key={m.model} className="border-t border-border"><td className="py-1.5 font-mono text-xs">{m.model}</td><td className="text-right tabular">{fmtNumber(m.requests)}</td><td className="text-right tabular">{fmtNumber(m.tokens_in + m.tokens_out)}</td><td className="text-right tabular">${m.cost.toFixed(2)}{m.estimated ? '*' : ''}</td></tr>)}</tbody>
          </table>
          <table className="w-full text-sm">
            <caption className="text-left text-xs font-medium text-muted-foreground mb-2">Top users (this month)</caption>
            <thead className="text-xs text-muted-foreground"><tr><th scope="col" className="text-left font-medium py-1">User</th><th scope="col" className="text-right font-medium">Requests</th><th scope="col" className="text-right font-medium">Cost</th></tr></thead>
            <tbody>{u.users.map((x) => <tr key={x.name} className="border-t border-border"><td className="py-1.5">{x.name}</td><td className="text-right tabular">{fmtNumber(x.requests)}</td><td className="text-right tabular">${x.cost.toFixed(2)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {anyEstimated && <p className="text-xs text-muted-foreground">* Estimated from recorded token counts at list prices (per million tokens: {Object.entries(u.pricing).map(([m, p]) => `${m} $${p.input}/$${p.output}`).join('; ')}). Your provider invoice is authoritative.</p>}
    </div>
  );
}

function PromptVersions({ form }: { form: ReturnType<typeof useSettingForm<AiSettings>> }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [system, setSystem] = useState('');
  const [activate, setActivate] = useState(true);
  const [view, setView] = useState<PromptTemplate | null>(null);
  const saved = form.query.data?.value;
  const done = () => { form.query.refetch().then((r) => r.data && form.setDraft(structuredClone(r.data.value))); qc.invalidateQueries({ queryKey: ['admin', 'overview'] }); };
  const create = useMutation({
    mutationFn: () => post<{ version: string }>('/admin/ai/prompts', { label, system, activate }),
    onSuccess: (r) => { toast.success(`Prompt ${r.version} saved${activate ? ' and activated' : ''}`); setOpen(false); setLabel(''); setSystem(''); done(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const act = useMutation({
    mutationFn: (v: string) => post(`/admin/ai/prompts/${v}/activate`, {}),
    onSuccess: (_r, v) => { toast.success(`Prompt ${v} is now active`); done(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const list = [...(saved?.promptTemplates ?? [])].reverse();
  const active = saved?.promptVersion;
  return (
    <>
      <div className="px-5 py-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Active version:</span><Pill tone="brand" icon={false}>{active}</Pill>
          {!list.some((p) => p.version === active) && <span className="text-xs text-muted-foreground">Built-in platform prompt</span>}
          {!form.readOnly && !open && <Button size="sm" variant="outline" className="ms-auto" onClick={() => setOpen(true)} disabled={form.dirty} title={form.dirty ? 'Save or discard other changes first' : undefined}><Plus className="size-3.5" />New version</Button>}
        </div>
        <InlinePanel open={open} title="New prompt template version" onCancel={() => setOpen(false)} submitLabel="Save version" busy={create.isPending}
          description="Organisation guidance added to the assistant’s system prompt. Platform safety rules (approval-gated actions, authorised data only) always apply and cannot be overridden."
          disabled={label.trim().length < 2 || system.trim().length < 20} onSubmit={() => create.mutate()}>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5"><Label htmlFor="pt-label">Label</Label><Input id="pt-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder="e.g. Plant-floor terminology and escalation contacts" /></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="pt-system">Prompt text</Label><Textarea id="pt-system" rows={10} value={system} onChange={(e) => setSystem(e.target.value)} className="font-mono text-xs" /><span className="text-xs text-muted-foreground">{system.length} / 20,000 characters · at least 20</span></div>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={activate} onCheckedChange={(c) => setActivate(!!c)} />Activate this version immediately</label>
          </div>
        </InlinePanel>
        {list.length ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {list.map((p) => (
              <li key={p.version} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm">
                <span className="font-mono text-xs">{p.version}</span>
                <span className="font-medium">{p.label}</span>
                {p.version === active && <Pill tone="good">Active</Pill>}
                <span className="text-xs text-muted-foreground">{fmtRelative(p.createdAt)}{p.createdBy ? ` by ${p.createdBy}` : ''}</span>
                <span className="ms-auto flex gap-1">
                  <Button size="sm" variant="ghost" aria-expanded={view?.version === p.version} onClick={() => setView(view?.version === p.version ? null : p)}>{view?.version === p.version ? 'Hide' : 'View'}</Button>
                  {!form.readOnly && p.version !== active && <Button size="sm" variant="ghost" onClick={() => act.mutate(p.version)} disabled={act.isPending || form.dirty}>Activate</Button>}
                </span>
                {view?.version === p.version && (
                  <div className="basis-full ots-fade">
                    <p className="text-xs text-muted-foreground mb-1.5">Created {fmtDateTime(p.createdAt)}{p.createdBy ? ` by ${p.createdBy}` : ''}</p>
                    <pre className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs max-h-[50vh] overflow-auto">{p.system}</pre>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-muted-foreground">No custom versions. The assistant uses the built-in, safety-reviewed system prompt. Versions are immutable once saved; activate an older one to roll back.</p>}
      </div>
    </>
  );
}

export default function AiSettingsPage() {
  const { can } = useAuth();
  const form = useSettingForm<AiSettings>('ai');
  const roles = useRoles();
  const d = form.draft;
  const ro = form.readOnly;
  const [test, setTest] = useState<TestOutcome | null>(null);
  const runTest = useMutation({ mutationFn: () => post<TestOutcome>('/admin/ai/test', {}), onSuccess: (r) => { setTest(r); form.query.refetch(); }, onError: (e) => toast.error(errorMessage(e)) });
  useHashScroll(form.ready);
  const toggleIn = (list: string[], v: string, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));
  const toolKeys = useMemo(() => [...new Set([...Object.keys(TOOLS), ...Object.keys(d.tools ?? {})])], [d.tools]);
  const keyInfo = form.query.data?.secrets?.ai_api_key;
  const lastTest = test ?? (form.query.data?.value?.lastTest ?? null);

  return (
    <Page title="AI Configuration" description="Govern the AI assistant: which model it uses, what data it may see, who may use it, what it may propose and what it costs." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {!form.ready ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5 max-w-5xl">
          <SettingsCard id="ai-model" title="Provider & model" icon={<Bot />} description="The assistant answers only from records the member is authorised to see. It never executes changes on OT systems.">
            <ToggleRow id="ai-enabled" label="Enable the AI assistant" checked={d.enabled} onChange={(v) => form.set('enabled', v)} disabled={ro} help="When disabled, the assistant panel is hidden for every member." />
            <SettingRow label="Provider" htmlFor="ai-provider"><Input id="ai-provider" value="Anthropic (Claude)" readOnly disabled /></SettingRow>
            <SettingRow label="Model" htmlFor="ai-model-s" error={form.errors.model}>
              <Select value={d.model} onValueChange={(v) => form.set('model', v)} disabled={ro}>
                <SelectTrigger id="ai-model-s"><SelectValue /></SelectTrigger>
                <SelectContent>{MODELS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label} — <span className="text-muted-foreground">{m.note}</span></SelectItem>)}</SelectContent>
              </Select>
            </SettingRow>
            <SettingRow label="API endpoint" htmlFor="ai-endpoint" help="Change only when routing through an approved HTTPS proxy or regional gateway." error={form.errors.endpoint}>
              <Input id="ai-endpoint" value={d.endpoint} onChange={(e) => form.set('endpoint', e.target.value.trim())} disabled={ro} />
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="ai-key" title="API key & connection" icon={<KeyRound />} description="The key is encrypted on the server and only used for server-side requests. The browser never receives it.">
            <SettingRow label="Provider API key">
              <SecretField name="ai_api_key" label="API key" info={keyInfo} readOnly={ro} onChanged={() => form.query.refetch()}
                help={!keyInfo?.configured ? 'If no organisation key is stored, a server-level key configured by the platform operator is used when present.' : undefined} />
            </SettingRow>
            <SettingRow id="ai-test" label="Connection test" help="Sends one minimal request (a few tokens) to the provider’s Messages API with a 5-second timeout and reports the real outcome.">
              <div className="flex flex-col gap-2">
                <div><Button variant="outline" size="sm" onClick={() => runTest.mutate()} disabled={ro || runTest.isPending || form.dirty}><PlugZap className="size-3.5" />{runTest.isPending ? 'Testing…' : 'Test connection'}</Button>
                  {form.dirty && <span className="ms-2 text-xs text-muted-foreground">Save changes before testing.</span>}</div>
                <TestResult result={lastTest} />
              </div>
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="ai-data" title="Data access & context" icon={<Database />} description="Categories the assistant may read. Site scope and role permissions of the asking member always apply on top.">
            <SettingRow label="Permitted data categories" wide>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {CATEGORIES.map(([k, l]) => (
                  <label key={k} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm cursor-pointer has-[:disabled]:cursor-default">
                    <Checkbox checked={d.permittedCategories?.includes(k)} disabled={ro} onCheckedChange={(c) => form.set('permittedCategories', toggleIn(d.permittedCategories ?? [], k, !!c))} />{l}
                  </label>
                ))}
              </div>
            </SettingRow>
            <SettingRow label="Context limit" help="Maximum records included in a single request." error={form.errors.maxContextRecords}>
              <NumberInput value={d.maxContextRecords} onChange={(v) => form.set('maxContextRecords', v)} min={5} max={200} suffix="records" disabled={ro} />
            </SettingRow>
            <SettingRow label="Maximum response length" help="Upper bound on generated tokens per answer.">
              <NumberInput value={d.maxOutputTokens ?? 4096} onChange={(v) => form.set('maxOutputTokens', v)} min={256} max={64000} step={256} suffix="tokens" disabled={ro} />
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="ai-redaction" title="Redaction & retention" icon={<EyeOff />} description="Mask identifying values before data leaves the platform. Credentials and secrets are always removed.">
            <ToggleRow id="ai-red-ip" label="Redact IP addresses" checked={!!d.redaction?.ipAddresses} onChange={(v) => form.set('redaction', { ...d.redaction, ipAddresses: v })} disabled={ro} />
            <ToggleRow id="ai-red-host" label="Redact hostnames" checked={!!d.redaction?.hostnames} onChange={(v) => form.set('redaction', { ...d.redaction, hostnames: v })} disabled={ro} />
            <ToggleRow id="ai-red-names" label="Redact personal names" checked={!!d.redaction?.personalNames} onChange={(v) => form.set('redaction', { ...d.redaction, personalNames: v })} disabled={ro} />
            <ToggleRow id="ai-red-serial" label="Redact serial numbers" checked={!!d.redaction?.serialNumbers} onChange={(v) => form.set('redaction', { ...d.redaction, serialNumbers: v })} disabled={ro} />
            <SettingRow label="Conversation retention" help="Conversations older than this are deleted by the retention job." error={form.errors.retentionDays}>
              <NumberInput value={d.retentionDays} onChange={(v) => form.set('retentionDays', v)} min={1} max={3650} suffix="days" disabled={ro} />
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="ai-budget" title="Usage limits & budget" icon={<Coins />}>
            <SettingRow label="Monthly budget" help="Shown against month-to-date cost in the usage report below." error={form.errors.monthlyBudgetUsd}>
              <NumberInput value={d.monthlyBudgetUsd} onChange={(v) => form.set('monthlyBudgetUsd', v)} min={0} max={1000000} suffix="USD per month" disabled={ro} />
            </SettingRow>
            <SettingRow label="Daily requests per user" error={form.errors.dailyRequestLimitPerUser}>
              <NumberInput value={d.dailyRequestLimitPerUser} onChange={(v) => form.set('dailyRequestLimitPerUser', v)} min={1} max={10000} suffix="requests" disabled={ro} />
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="ai-roles" title="Role access" icon={<Users />} description="Roles allowed to use the assistant. Members also need the AI Assistant › View permission.">
            <SettingRow label="Allowed roles" wide>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {(roles.data ?? []).map((r) => (
                  <label key={r.key} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm cursor-pointer">
                    <Checkbox checked={d.roles?.includes(r.key)} disabled={ro} onCheckedChange={(c) => form.set('roles', toggleIn(d.roles ?? [], r.key, !!c))} />
                    <span className="truncate">{r.name}</span>{!r.permissions.includes('ai:read') && <span className="ms-auto text-[0.6875rem] text-warning" title="This role lacks the AI Assistant › View permission">no AI permission</span>}
                  </label>
                ))}
              </div>
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="ai-tools" title="Tools & action approval" icon={<Wrench />} description="What the assistant may do. Proposals are never executed automatically on OT systems.">
            {toolKeys.map((k) => (
              <ToggleRow key={k} id={`ai-tool-${k}`} label={TOOLS[k]?.[0] ?? humanize(k)} help={TOOLS[k]?.[1]} checked={!!d.tools?.[k]} onChange={(v) => form.set('tools', { ...d.tools, [k]: v })} disabled={ro} />
            ))}
            <SettingRow id="ai-approval" label="Approval of AI-proposed actions" help="Proposals always appear to the member for review first.">
              <RadioGroup value={d.actionApproval} onValueChange={(v) => form.set('actionApproval', v)} disabled={ro} className="flex flex-col gap-2">
                <label className="flex items-start gap-2 text-sm"><RadioGroupItem value="always" className="mt-0.5" /><span><span className="font-medium">Always require approval</span><span className="block text-xs text-muted-foreground">Every proposed action goes through the “AI-proposed action” approval workflow. Recommended.</span></span></label>
                <label className="flex items-start gap-2 text-sm"><RadioGroupItem value="state_changing" className="mt-0.5" /><span><span className="font-medium">Only for state-changing actions</span><span className="block text-xs text-muted-foreground">Drafts (reports, notes) need only the member’s confirmation; anything that changes records requires approval.</span></span></label>
              </RadioGroup>
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="ai-prompts" title="Prompt templates" icon={<FileClock />} description="Versioned organisation guidance for the assistant."><PromptVersions form={form} /></SettingsCard>

          <SettingsCard id="ai-usage" title="Usage & cost report" icon={<Gauge />} description="Recorded per request by the assistant. Only real usage is shown."><UsageReport /></SettingsCard>

          <SettingsCard id="ai-audit" title="AI audit history" icon={<History />} description="Every AI-initiated read, proposal and decision recorded in the immutable audit log.">
            {can('audit:read') ? (
              <div className="p-3">
                <ResourceTable resource="audit_events" stateKey="admin-ai-audit" compact selectable={false} pageSize={10} defaultSort="-at" baseFilters={{ source: ['ai'] }}
                  columns={[{ key: 'at', label: 'Time', kind: 'datetime', width: 170 }, { key: 'actor_label', label: 'Member', width: 170 }, { key: 'action', label: 'Action', width: 220 },
                    { key: 'target_label', label: 'Target', width: 220 }, { key: 'outcome', label: 'Outcome', kind: 'status', width: 120 }]}
                  emptyState={<EmptyState icon={<ShieldCheck />} title="No AI activity recorded" description="AI actions appear here once members use the assistant." className="py-8" />} />
              </div>
            ) : <p className="px-5 py-4 text-sm text-muted-foreground">Viewing the audit history requires the Audit Logs › View permission.</p>}
          </SettingsCard>
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><ListChecks className="size-3.5" aria-hidden />AI-proposed actions use the “AI-proposed action” workflow in Approval Workflows.</p>
        </div>
      )}
      <SaveBar form={form} />
    </Page>
  );
}
