import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, GitPullRequestArrow, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { humanize } from '@/lib/format';
import { Page } from '@/components/app/page';
import { ErrorState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Callout, LastUpdated, NumberInput, ReadOnlyNotice, SaveBar, SettingsCard, SettingsSkeletonRows, sameJson, useHashScroll, useSettingForm } from './settings-kit';

interface Stage { key: string; name: string; permission: string; role?: string | null }
interface Workflow { label: string; expiresHours: number; stages: Stage[] }
interface WfMeta { defaults: Record<string, Workflow>; roles: { key: string; name: string }[]; permissions: string[]; pending: { subject_type: string; n: number }[] }

const MODULE_LABEL: Record<string, string> = { dashboard: 'Dashboard', assets: 'Assets', network: 'Network', vulns: 'Vulnerabilities', patches: 'Patches', config: 'Configuration', threats: 'Threats',
  incidents: 'Incidents', access: 'Access', risks: 'Risks', backups: 'Backups', compliance: 'Compliance', tasks: 'Tasks & approvals', reports: 'Reports', integrations: 'Integrations', admin: 'Administration', audit: 'Audit', ai: 'AI' };
const permLabel = (p: string) => `${MODULE_LABEL[p.split(':')[0]] ?? p.split(':')[0]} › ${humanize(p.split(':')[1])}`;
const useWfMeta = () => useQuery({ queryKey: ['admin', 'workflows'], queryFn: () => get<WfMeta>('/admin/workflows') });

/** /admin/workflows — overview of every approval workflow; each one is edited on its own page. */
export default function WorkflowsPage() {
  const form = useSettingForm<Record<string, Workflow>>('approval_workflows');
  const meta = useWfMeta();
  useHashScroll(form.ready);
  const saved = form.query.data?.value ?? {};
  const pending = Object.fromEntries((meta.data?.pending ?? []).map((p) => [p.subject_type, p.n]));
  const keys = Object.keys(meta.data?.defaults ?? saved);
  const roleName = (k?: string | null) => meta.data?.roles.find((r) => r.key === k)?.name ?? k;

  return (
    <Page title="Approval Workflows" description="Every production-affecting action is approval-gated. Define the stages, who may approve each one, and how long a request stays valid." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={form.readOnly} />
      <Callout tone="info" title="Changes apply to new requests">Requests already pending keep the stages they were created with. Approvals are bound to the exact plan: any material change to the request invalidates them. The requester can never approve their own request.</Callout>
      {meta.isError ? <Card><ErrorState error={meta.error} onRetry={() => meta.refetch()} /></Card> : !form.ready || !meta.data ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {keys.map((k) => {
            const wf = saved[k] ?? meta.data!.defaults[k];
            const changed = !sameJson(wf, meta.data!.defaults[k]);
            return (
              <SettingsCard key={k} id={`wf-${k}`} title={wf.label} icon={<GitPullRequestArrow />}
                description={<>{wf.stages.length} stage{wf.stages.length === 1 ? '' : 's'} · expires after {wf.expiresHours} h{pending[k] ? ` · ${pending[k]} pending` : ''}</>}
                actions={changed ? <Pill tone="brand" icon={false}>Customised</Pill> : <Pill tone="neutral" icon={false}>Default</Pill>}>
                <div className="flex flex-col gap-3 p-5">
                  <ol className="flex flex-col gap-2">
                    {wf.stages.map((s, i) => (
                      <li key={`${s.key}-${i}`} className="flex items-start gap-2.5 text-sm">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold" aria-hidden>{i + 1}</span>
                        <div className="min-w-0">
                          <div className="font-medium break-words">{s.name}</div>
                          <div className="text-xs text-muted-foreground break-words">{permLabel(s.permission)}{s.role ? ` · only ${roleName(s.role)}` : ''}</div>
                        </div>
                      </li>
                    ))}
                  </ol>
                  <Button size="sm" variant="outline" asChild className="self-start"><Link to={`/admin/workflows/${k}`}><Pencil className="size-3.5" />{form.readOnly ? 'View workflow' : 'Edit workflow'}</Link></Button>
                </div>
              </SettingsCard>
            );
          })}
        </div>
      )}
    </Page>
  );
}

/** /admin/workflows/:subjectType — stage editor for one approval workflow. */
export function WorkflowEditorPage() {
  const { subjectType = '' } = useParams();
  const form = useSettingForm<Record<string, Workflow>>('approval_workflows');
  const meta = useWfMeta();
  const ro = form.readOnly;
  const def = meta.data?.defaults[subjectType];
  const wf = form.draft?.[subjectType] ?? def;
  const back = <Button variant="ghost" asChild><Link to={`/admin/workflows#wf-${subjectType}`}><ArrowLeft className="size-4" />Back</Link></Button>;

  if (meta.isError) return <Page title="Approval workflow" actions={back}><Card><ErrorState error={meta.error} onRetry={() => meta.refetch()} /></Card></Page>;
  if (!form.ready || !meta.data) return <Page title="Approval workflow" actions={back}><SettingsSkeletonRows rows={5} /></Page>;
  if (!wf || !def) return <Page title="Workflow not found" actions={back}><Card><ErrorState error={new Error(`There is no approval workflow for “${subjectType}”.`)} /></Card></Page>;

  const pending = meta.data.pending.find((p) => p.subject_type === subjectType)?.n ?? 0;
  const changed = !sameJson(wf, def);
  const setWf = (next: Workflow) => form.set(subjectType, next);
  const setStage = (i: number, s: Partial<Stage>) => setWf({ ...wf, stages: wf.stages.map((x, j) => (j === i ? { ...x, ...s } : x)) });
  const move = (i: number, dir: -1 | 1) => { const st = [...wf.stages]; [st[i], st[i + dir]] = [st[i + dir], st[i]]; setWf({ ...wf, stages: st }); };
  const add = () => {
    let n = wf.stages.length + 1; while (wf.stages.some((s) => s.key === `stage_${n}`)) n++;
    setWf({ ...wf, stages: [...wf.stages, { key: `stage_${n}`, name: 'Additional review', permission: wf.stages[wf.stages.length - 1]?.permission ?? 'tasks:approve', role: null }] });
  };
  const err = (p: string) => form.errors[`${subjectType}.${p}`];

  return (
    <Page title={wf.label} crumbs={[{ title: wf.label }]} description="Stages run in order. Each stage needs one approver who holds the permission (and, optionally, the role)."
      meta={<>{changed ? <Pill tone="brand" icon={false}>Customised</Pill> : <Pill tone="neutral" icon={false}>Default</Pill>}{pending > 0 && <Pill tone="warn" icon={false}>{pending} pending</Pill>}</>}
      actions={<>{back}{changed && !ro && <Button variant="outline" onClick={() => setWf(structuredClone(def))}><RotateCcw className="size-4" />Restore default</Button>}</>}>
      <ReadOnlyNotice show={ro} />
      {pending > 0 && <Callout tone="info">{pending} request{pending === 1 ? ' is' : 's are'} pending. They keep the stages they were created with; your changes apply to new requests only.</Callout>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-5 min-w-0">
          <SettingsCard title="Validity" description="How long a request may wait for approval before it expires.">
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
              <Label htmlFor="wf-exp" className="text-sm">Request expires after</Label>
              <NumberInput id="wf-exp" value={wf.expiresHours} onChange={(v) => setWf({ ...wf, expiresHours: v })} min={1} max={2160} suffix="hours (max 2160)" disabled={ro} />
            </div>
            {err('expiresHours') && <p className="px-5 pb-3 text-xs text-danger" role="alert">{err('expiresHours')}</p>}
          </SettingsCard>
          <SettingsCard title="Stages" description="Up to 6 stages. Reorder with the arrows.">
            <div className="flex flex-col gap-3 p-4 sm:p-5">
              <ol className="flex flex-col gap-3">
                {wf.stages.map((s, i) => (
                  <li key={`${s.key}-${i}`} className="rounded-lg border border-border p-3 sm:p-4 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold" aria-hidden>{i + 1}</span>
                      <Input aria-label={`Stage ${i + 1} name`} value={s.name} onChange={(e) => setStage(i, { name: e.target.value })} disabled={ro} maxLength={120} className="flex-1 min-w-0 basis-40" />
                      {!ro && (
                        <div className="flex shrink-0 ms-auto">
                          <Button variant="ghost" mode="icon" size="sm" aria-label={`Move stage ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-4" /></Button>
                          <Button variant="ghost" mode="icon" size="sm" aria-label={`Move stage ${i + 1} down`} disabled={i === wf.stages.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-4" /></Button>
                          <Button variant="ghost" mode="icon" size="sm" aria-label={`Remove stage ${i + 1}`} disabled={wf.stages.length === 1} onClick={() => setWf({ ...wf, stages: wf.stages.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></Button>
                        </div>
                      )}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <span className="text-xs text-muted-foreground">Approver permission</span>
                        <Select value={s.permission} onValueChange={(v) => setStage(i, { permission: v })} disabled={ro}>
                          <SelectTrigger aria-label={`Stage ${i + 1} approver permission`}><SelectValue /></SelectTrigger>
                          <SelectContent>{meta.data!.permissions.map((p) => <SelectItem key={p} value={p}>{permLabel(p)}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="flex flex-col gap-1.5 min-w-0">
                        <span className="text-xs text-muted-foreground">Required role</span>
                        <Select value={s.role ?? '__any'} onValueChange={(v) => setStage(i, { role: v === '__any' ? null : v })} disabled={ro}>
                          <SelectTrigger aria-label={`Stage ${i + 1} required role`}><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="__any">Any role with the permission</SelectItem>{meta.data!.roles.map((r) => <SelectItem key={r.key} value={r.key}>Only: {r.name}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
              {!ro && wf.stages.length < 6 && <Button variant="dashed" size="sm" onClick={add} className="self-start"><Plus className="size-3.5" />Add stage</Button>}
              {err('stages') && <p className="text-xs text-danger" role="alert">{err('stages')}</p>}
            </div>
          </SettingsCard>
        </div>
        <aside className="flex flex-col gap-3">
          <Callout tone="neutral" title="Separation of duties">The requester can never approve their own request.</Callout>
          <Callout tone="neutral" title="Bound to the plan">Approvals are bound to the exact plan. Any material change to the request invalidates them.</Callout>
        </aside>
      </div>
      <SaveBar form={form} />
    </Page>
  );
}
