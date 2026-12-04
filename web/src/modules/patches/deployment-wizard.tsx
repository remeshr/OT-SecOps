import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, Save, Send } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, patch as apiPatch, post } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { EnumSelect, RefSelect } from '@/components/app/pickers';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Stepper, StepperContent, StepperIndicator, StepperItem, StepperNav, StepperPanel, StepperSeparator, StepperTitle, StepperTrigger } from '@/components/ui/stepper';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Field, LinesEditor, Notice } from '../vulnerabilities/kit';
import { ChangePlanReview, usePlanCheck, WindowTimes, type DeploymentRecord } from './plan';
import { IntegrityBadge, PatchReadiness, readiness, updateTypeLabel } from './shared';

const STEPS = ['Update', 'Targets', 'Window', 'Change plan', 'Review & submit'];

interface Plan { prechecks: string[]; steps: string[]; successCriteria: string[]; abortCriteria: string[]; backupConfirmed: boolean; expectedDowntimeMinutes: number | null; dependencies: string }

function defaultPlan(p: any): Plan {
  const fw = p?.update_type === 'firmware';
  return {
    prechecks: [fw ? 'Verified backup of current program/configuration exists (≤ 24 h)' : 'System image or snapshot taken (≤ 24 h)', 'No active critical process alarms', 'Shift supervisor permission-to-work issued', ...(fw ? ['Controller mode confirmed with operations'] : ['Services healthy before change'])],
    steps: fw ? ['Place device in maintenance / PROG mode', `Load ${p?.target_version ?? 'target firmware'} using the vendor tool`, 'Verify firmware revision', 'Restore program/configuration if required', 'Return to RUN']
      : ['Stage the update from the OT update server', 'Install the update', 'Reboot if required', 'Verify services and application connectivity'],
    successCriteria: [`Device reports ${p?.target_version ?? 'the target version'}`, 'I/O and communications healthy', 'Operator acceptance recorded'],
    abortCriteria: ['Process upset or unplanned trip', 'Device fails to return to normal operation within 15 minutes', 'Loss of view at HMI > 5 minutes'],
    backupConfirmed: false, expectedDowntimeMinutes: p?.downtime_minutes ?? null, dependencies: p?.prerequisites ?? '',
  };
}

export default function DeploymentWizardPage() {
  const [params] = useSearchParams();
  const editId = params.get('edit') ?? undefined;
  const existing = useRecord<DeploymentRecord>('deployments', editId);
  if (editId && existing.isLoading) return <PageSkeleton />;
  if (editId && existing.isError) return <Page title="Deployment unavailable"><Card><ErrorState error={existing.error} onRetry={() => existing.refetch()} /></Card></Page>;
  return <Wizard key={editId ?? 'new'} initialPatch={params.get('patch')} existing={existing.data} />;
}

function Wizard({ initialPatch, existing }: { initialPatch: string | null; existing?: { data: DeploymentRecord; related: any } }) {
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const { can } = useAuth();
  const ex = existing?.data;
  const [step, setStep] = useState(1);
  const [patchId, setPatchId] = useState<string | null>(ex?.patch_id ?? initialPatch);
  const [siteId, setSiteId] = useState<string | null>(ex?.site_id ?? null);
  const [targets, setTargets] = useState<string[]>(existing?.related.targets?.map((t: any) => t.asset_id) ?? []);
  const [windowId, setWindowId] = useState<string | null>(ex?.window_id ?? null);
  const [method, setMethod] = useState<string>(ex?.method ?? 'manual');
  const [rollbackId, setRollbackId] = useState<string | null>(ex?.rollback_plan_id ?? null);
  const [crId, setCrId] = useState<string | null>(ex?.change_request_id ?? null);
  const [title, setTitle] = useState(ex?.title ?? '');
  const [plan, setPlan] = useState<Plan | null>(ex ? { ...defaultPlan(null), ...ex.plan } : null);
  const [savedId, setSavedId] = useState<string | undefined>(ex?.id);

  const patch = useRecord<any>('patches', patchId ?? undefined);
  const p = patch.data?.data;
  useEffect(() => { if (p && !plan) setPlan(defaultPlan(p)); if (p && !title) setTitle(p.title); if (p && !ex) setMethod(p.deployment_method ?? 'manual'); }, [p]); // eslint-disable-line react-hooks/exhaustive-deps
  const eligible = useQuery({ queryKey: ['r', 'deployments', 'eligible', patchId], queryFn: () => get<any[]>('/deployments/eligible-targets', { patch_id: patchId }), enabled: !!patchId });
  const sites = useMemo(() => [...new Map((eligible.data ?? []).map((a) => [a.site_id, a.site_name])).entries()], [eligible.data]);
  useEffect(() => { if (!siteId && sites.length === 1) setSiteId(sites[0][0]); }, [sites]); // eslint-disable-line react-hooks/exhaustive-deps
  // Existing targets of an edited deployment may no longer be "eligible" (e.g. pending); keep them listed.
  const siteAssets = (eligible.data ?? []).filter((a) => !siteId || a.site_id === siteId);
  const from = useMemo(() => new Date().toISOString(), []);
  const to = useMemo(() => new Date(Date.now() + 180 * 86400_000).toISOString(), []);
  const cal = useQuery({ queryKey: ['r', 'maintenance_windows', 'calendar', siteId, from], queryFn: () => get<any>('/maintenance-windows/calendar', { from, to, site_id: siteId }), enabled: !!siteId });
  const windows = (cal.data?.windows ?? []).filter((w: any) => w.kind === 'maintenance' && w.status !== 'cancelled' && new Date(w.starts_at) > new Date());
  const blockers = (wid: string) => (cal.data?.conflicts ?? []).filter((c: any) => (c.a === wid || c.b === wid) && c.severity === 'high');
  const sel = windows.find((w: any) => w.id === windowId);

  const body = () => ({ patch_id: patchId, title, window_id: windowId, method, target_asset_ids: targets, rollback_plan_id: rollbackId, change_request_id: crId, plan });
  const save = useMutation({
    mutationFn: () => (savedId ? apiPatch<any>(`/deployments/${savedId}`, body()) : post<any>('/deployments', body())),
    onSuccess: (row) => { setSavedId(row.id); invalidate('deployments'); toast.success(savedId ? 'Draft updated' : `Draft ${row.ref} saved`); setStep(5); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saved = useRecord<DeploymentRecord>('deployments', savedId);
  const check = usePlanCheck(savedId, step === 5, saved.data?.data.updated_at);
  const submit = useMutation({
    mutationFn: () => post<any>(`/deployments/${savedId}/submit`),
    onSuccess: () => { invalidate('deployments', 'patches'); toast.success('Submitted for approval'); navigate(`/patches/deployments/${savedId}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const canNext = [!!patchId, targets.length > 0, !!windowId && !blockers(windowId).length, !!plan && !!rollbackId && !!title.trim() && plan.steps.length > 0, true][step - 1];
  const next = () => (step === 4 ? save.mutate() : setStep(step + 1));
  const toggle = (id: string) => setTargets(targets.includes(id) ? targets.filter((x) => x !== id) : [...targets, id]);
  if (!can('patches:write')) return <Page title="Plan deployment"><Notice tone="warn">Planning deployments requires patches:write.</Notice></Page>;

  return (
    <Page title={ex ? `Edit ${ex.ref}` : 'Plan deployment'} crumbs={[{ title: 'Deployment Status', path: '/patches/deployments' }, { title: ex ? ex.ref : 'New' }]}
      description="Build a reviewable change plan. Nothing runs from this wizard: the plan is submitted for approval, and execution happens only inside the approved window.">
      {ex && ['approved', 'pending_approval'].includes(ex.status) && <Notice tone="warn" title="Editing a submitted plan">Saving material changes (targets, window, method, plan, rollback) invalidates the current approval and returns the deployment to draft.</Notice>}
      <Card className="p-4 sm:p-5 min-w-0">
        <Stepper value={step} onValueChange={(v) => v < step && setStep(v)} indicators={{ completed: <Check className="size-3.5" /> }}>
          <StepperNav className="mb-6">
            {STEPS.map((s, i) => (
              <StepperItem key={s} step={i + 1} completed={step > i + 1} className="relative flex-1 items-start">
                <StepperTrigger className="flex flex-col items-start gap-2 text-left" disabled={i + 1 > step}>
                  <StepperIndicator className="data-[state=completed]:bg-success data-[state=completed]:text-white data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=inactive]:bg-accent data-[state=inactive]:text-muted-foreground size-7 text-xs">{i + 1}</StepperIndicator>
                  <StepperTitle className="text-[0.6875rem] leading-tight sm:text-sm">{s}</StepperTitle>
                </StepperTrigger>
                {i < STEPS.length - 1 && <StepperSeparator className="absolute top-3.5 inset-x-0 start-9 -end-2 m-0 group-data-[state=completed]/step:bg-success" />}
              </StepperItem>
            ))}
          </StepperNav>
          <StepperPanel>
            <StepperContent value={1}>
              <div className="flex flex-col gap-4 max-w-3xl">
                <Field label="Update to deploy" htmlFor="wz-p" required help="Only updates with assets still missing them are listed.">
                  <RefSelect id="wz-p" resource="patches" value={patchId} disabled={!!ex} onChange={(v) => { setPatchId(v); setTargets([]); setSiteId(null); setWindowId(null); setPlan(null); setRollbackId(null); setTitle(''); }} filters={{ affected_asset_count: { gt: 0 } }} />
                </Field>
                {p && (
                  <Panel title={`${p.ref} — ${p.title}`}>
                    <div className="flex flex-wrap gap-2 mb-3"><SeverityBadge value={p.severity} /><PatchReadiness compatibility={p.compatibility_status} test={p.test_status} /><IntegrityBadge value={p.integrity_status} /></div>
                    <dl className="grid sm:grid-cols-3 gap-3 text-sm">
                      <div><dt className="text-xs text-muted-foreground">Type</dt><dd>{updateTypeLabel(p.update_type)}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Target version</dt><dd className="font-mono text-xs">{p.target_version ?? '—'}</dd></div>
                      <div><dt className="text-xs text-muted-foreground">Missing on</dt><dd>{p.affected_asset_count} asset(s)</dd></div>
                    </dl>
                    {readiness(p.compatibility_status, p.test_status) !== 'validated' && readiness(p.compatibility_status, p.test_status) !== 'conditional' && (
                      <Notice tone="warn" className="mt-3" title="This update is not validated">You can draft a plan, but submission is refused until a signed-off compatibility test exists and integrity is verified.</Notice>
                    )}
                  </Panel>
                )}
              </div>
            </StepperContent>

            <StepperContent value={2}>
              <div className="flex flex-col gap-4">
                {sites.length > 1 && (
                  <Field label="Site" htmlFor="wz-site" help="A deployment covers one site so it can use that site's maintenance window.">
                    <EnumSelect id="wz-site" value={siteId} onChange={(v) => { setSiteId(v); setTargets([]); setWindowId(null); }} options={sites.map(([id, name]) => ({ value: id, label: name }))} />
                  </Field>
                )}
                {eligible.isLoading ? <p className="text-sm text-muted-foreground">Loading affected assets…</p> : !siteAssets.length ? <Notice tone="info">No eligible assets: every applicable asset already has this update, or none are in your site scope.</Notice> : (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">
                        <th scope="col" className="px-3 py-2 w-10"><Checkbox aria-label="Select all eligible assets" checked={siteAssets.length > 0 && siteAssets.every((a) => targets.includes(a.id))} onCheckedChange={(v) => setTargets(v ? siteAssets.map((a) => a.id) : [])} /></th>
                        {['Asset', 'Criticality', 'Installed', 'Zone', 'Dependent systems', 'Status'].map((h) => <th key={h} scope="col" className="px-3 py-2 font-normal">{h}</th>)}
                      </tr></thead>
                      <tbody>
                        {siteAssets.map((a) => (
                          <tr key={a.id} className={cn('border-t border-border', targets.includes(a.id) && 'bg-primary/5')}>
                            <td className="px-3 py-2"><Checkbox aria-label={`Target ${a.name}`} checked={targets.includes(a.id)} onCheckedChange={() => toggle(a.id)} /></td>
                            <td className="px-3 py-2"><span className="font-medium">{a.name}</span> <SafetyBadge value={a.safety_relevant} /><div className="font-mono text-[0.6875rem] text-muted-foreground">{a.ref} · {a.category_name}</div></td>
                            <td className="px-3 py-2"><SeverityBadge value={a.criticality} /></td>
                            <td className="px-3 py-2 font-mono text-xs">{a.installed_version ?? a.firmware ?? a.os ?? '—'}</td>
                            <td className="px-3 py-2">{a.zone_name ?? '—'}</td>
                            <td className="px-3 py-2 text-xs">{a.dependents ? <span className="text-warning">{a.dependents}</span> : <span className="text-muted-foreground">None recorded</span>}</td>
                            <td className="px-3 py-2"><StatusBadge value={a.patch_status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {targets.some((t) => siteAssets.find((a) => a.id === t)?.safety_relevant) && <Notice tone="bad" title="Safety-relevant targets selected">Operations & safety sign-off is mandatory; consider deploying these separately from non-safety assets.</Notice>}
                <p className="text-xs text-muted-foreground">{targets.length} target(s) selected. Only assets affected by this update (missing, failed or pending) can be targeted.</p>
              </div>
            </StepperContent>

            <StepperContent value={3}>
              <div className="flex flex-col gap-3">
                {cal.isLoading ? <p className="text-sm text-muted-foreground">Loading maintenance windows…</p> : !windows.length ? (
                  <Notice tone="warn" title="No upcoming maintenance window at this site">Create a maintenance window first. <Link to="/patches/windows/new" className="underline">Create window</Link></Notice>
                ) : windows.map((w: any) => {
                  const bl = blockers(w.id);
                  return (
                    <label key={w.id} className={cn('flex items-start gap-3 rounded-lg border p-3 cursor-pointer', windowId === w.id ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/40', bl.length && 'opacity-80')}>
                      <input type="radio" name="wz-window" className="mt-1 accent-[var(--primary)]" checked={windowId === w.id} onChange={() => setWindowId(w.id)} disabled={bl.length > 0} />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium">{w.ref} · {w.title}</div>
                        <div className="text-sm"><WindowTimes starts={w.starts_at} ends={w.ends_at} tz={w.site_timezone} /></div>
                        {w.production_constraints && <div className="text-xs text-muted-foreground mt-1">Constraints: {w.production_constraints}</div>}
                        <div className="text-xs text-muted-foreground mt-1">{w.deployments.length} deployment(s), {w.changes.length} change(s) already planned</div>
                        {bl.map((c: any) => <div key={c.a + c.b} className="text-xs text-danger mt-1">Blocked: {c.reason}</div>)}
                      </div>
                    </label>
                  );
                })}
              </div>
            </StepperContent>

            <StepperContent value={4}>
              {plan && (
                <div className="grid gap-5 lg:grid-cols-2">
                  <Field label="Title" htmlFor="wz-t" required className="lg:col-span-2"><Input id="wz-t" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
                  <Field label="Method" htmlFor="wz-m" help={method === 'automated' ? 'Automated execution needs a validated integration for these assets. None is connected; in demo organisations runs are simulated.' : 'Guided manual workflow: an engineer confirms every step per target and records post-checks.'}>
                    <EnumSelect id="wz-m" value={method} onChange={(v) => setMethod(v ?? 'manual')} options={[{ value: 'manual', label: 'Manual (guided checklist)' }, { value: 'vendor_assisted', label: 'Vendor-assisted (guided checklist)' }, { value: 'automated', label: 'Automated (validated integration only)' }]} />
                  </Field>
                  <Field label="Rollback plan" htmlFor="wz-rb" required help={<Link to={`/patches/rollback/new${patchId ? `?patch=${patchId}` : ''}`} className="underline">Create a rollback plan</Link>}>
                    <RefSelect id="wz-rb" resource="rollback_plans" value={rollbackId} onChange={setRollbackId} filters={patchId ? { patch_id: [patchId] } : undefined} />
                  </Field>
                  <Field label="Linked change request" htmlFor="wz-cr"><RefSelect id="wz-cr" resource="change_requests" value={crId} onChange={setCrId} placeholder="Optional" /></Field>
                  <Field label="Expected downtime per target (minutes)" htmlFor="wz-dt"><Input id="wz-dt" type="number" min={0} value={plan.expectedDowntimeMinutes ?? ''} onChange={(e) => setPlan({ ...plan, expectedDowntimeMinutes: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
                  <Field label="Dependencies & prerequisites" htmlFor="wz-dep" className="lg:col-span-2"><Textarea id="wz-dep" rows={2} value={plan.dependencies} onChange={(e) => setPlan({ ...plan, dependencies: e.target.value })} /></Field>
                  <Field label="Pre-checks" htmlFor="wz-pre"><LinesEditor id="wz-pre" value={plan.prechecks} onChange={(v) => setPlan({ ...plan, prechecks: v })} placeholder="Add a pre-check" /></Field>
                  <Field label="Execution steps" htmlFor="wz-steps" required><LinesEditor id="wz-steps" value={plan.steps} onChange={(v) => setPlan({ ...plan, steps: v })} placeholder="Add a step" /></Field>
                  <Field label="Success criteria" htmlFor="wz-sc"><LinesEditor id="wz-sc" value={plan.successCriteria} onChange={(v) => setPlan({ ...plan, successCriteria: v })} placeholder="Add a criterion" /></Field>
                  <Field label="Abort criteria" htmlFor="wz-ab"><LinesEditor id="wz-ab" value={plan.abortCriteria} onChange={(v) => setPlan({ ...plan, abortCriteria: v })} placeholder="Add an abort criterion" /></Field>
                  <label className="lg:col-span-2 flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5 text-sm">
                    <span>I confirm a current backup of every target's configuration/program exists (or will be taken in the pre-checks) <span className="text-danger">*</span></span>
                    <Switch checked={plan.backupConfirmed} onCheckedChange={(v) => setPlan({ ...plan, backupConfirmed: v })} aria-label="Backup confirmed" />
                  </label>
                </div>
              )}
            </StepperContent>

            <StepperContent value={5}>
              {saved.data && check.data ? (
                <ChangePlanReview dep={saved.data.data} related={saved.data.related} check={check.data} />
              ) : <p className="text-sm text-muted-foreground">Preparing review…</p>}
            </StepperContent>
          </StepperPanel>
        </Stepper>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <Button variant="outline" onClick={() => (step === 1 ? navigate(-1) : setStep(step - 1))}><ChevronLeft className="size-4" />{step === 1 ? 'Cancel' : 'Back'}</Button>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {sel && step >= 3 && <span className="hidden md:inline text-xs text-muted-foreground">Window: {sel.ref} · {fmtDateTime(sel.starts_at, sel.site_timezone)} ({sel.site_timezone})</span>}
            {step < 5 ? (
              <Button onClick={next} disabled={!canNext || save.isPending}>{step === 4 ? <><Save className="size-4" />{save.isPending ? 'Saving…' : 'Save draft & review'}</> : <>Next<ChevronRight className="size-4" /></>}</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => navigate(`/patches/deployments/${savedId}`)}>Keep as draft</Button>
                <Button onClick={() => submit.mutate()} disabled={submit.isPending || !check.data || check.data.problems.length > 0 || !['draft'].includes(saved.data?.data.status ?? '')}>
                  <Send className="size-4" />{submit.isPending ? 'Submitting…' : 'Submit for approval'}
                </Button>
              </>
            )}
          </div>
        </div>
        {step === 5 && check.data?.problems.length > 0 && <p className="mt-2 text-xs text-danger text-right">Resolve the blocking checks above before submitting ({humanize('draft')} saved).</p>}
      </Card>
    </Page>
  );
}
