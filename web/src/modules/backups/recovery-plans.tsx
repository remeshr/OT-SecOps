import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, LifeBuoy, ListOrdered, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useSaveRecord } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { RecordFormPage } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { useCreateRedirect } from '@/modules/threats/common';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BACKUP_EVIDENCE_WARNING } from './shared';

interface Step { order?: number; title: string; owner?: string | null; duration_minutes?: number | null; notes?: string | null }

const FORM: FormField[] = [
  { key: 'name', required: true, wide: true },
  { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
  { key: 'owner_id', label: 'Responsible' },
  { key: 'rto_hours', label: 'Recovery time objective (hours)' },
  { key: 'rpo_hours', label: 'Recovery point objective (hours)' },
  { key: 'status' },
  { key: 'last_exercised', label: 'Last exercised' },
  { key: 'last_reviewed', label: 'Last reviewed' },
  { key: 'asset_ids', label: 'Assets in scope', resource: 'assets', kind: 'multiref', wide: true },
  { key: 'scope', wide: true },
  { key: 'dependencies', label: 'Recovery dependencies', wide: true, placeholder: 'e.g. Domain controller and historian must be restored before SCADA servers; vendor licence server reachable.' },
];
const daysSince = (d?: string) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000) : null);

const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Recovery plan', kind: 'title', width: 280, sub: (r) => `${(r.steps ?? []).length} steps · ${r.asset_count} assets` },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'rto_hours', label: 'RTO', width: 90, render: (r) => r.rto_hours != null ? `${r.rto_hours} h` : <span className="text-warning text-xs">Not set</span> },
  { key: 'rpo_hours', label: 'RPO', width: 90, render: (r) => r.rpo_hours != null ? `${r.rpo_hours} h` : <span className="text-warning text-xs">Not set</span> },
  { key: 'last_exercised', label: 'Last exercised', width: 150, render: (r) => { const d = daysSince(r.last_exercised); return d === null ? <span className="text-danger text-xs">Never exercised</span> : <span className={cn('tabular', d > 365 && 'text-warning')}>{fmtDate(String(r.last_exercised).slice(0, 10))}</span>; } },
  { key: 'last_reviewed', label: 'Last reviewed', kind: 'date', width: 130 },
  { key: 'owner_name', label: 'Responsible', kind: 'user', width: 150 },
  { key: 'site_name', label: 'Site', width: 150 },
];

export function RecoveryPlansPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/backups/recovery-plans/new');
  return (
    <Page title="Recovery Plans" description="Ordered recovery procedures with owners, durations, dependencies and recovery objectives (RTO/RPO), exercised and reviewed regularly."
      actions={can('backups:write') && <Button onClick={() => navigate('/backups/recovery-plans/new')}><Plus className="size-4" />New recovery plan</Button>}>
      <ResourceTable resource="recovery_plans" columns={COLUMNS} filters={[{ key: 'status' }, { key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Responsible' }, { key: 'last_exercised', kind: 'daterange' }]}
        rowHref={(r) => `/backups/recovery-plans/${r.id}`} exportTitle="Recovery plans"
        emptyState={<EmptyState icon={<LifeBuoy />} title="No recovery plans" description="Document how each production area is restored after a cyber incident: order of systems, owners, dependencies and objectives."
          action={can('backups:write') && <Button onClick={() => navigate('/backups/recovery-plans/new')}><Plus className="size-4" />New recovery plan</Button>} />} />
    </Page>
  );
}

/** Editable ordered list of recovery steps (used on the plan editor page and inline on the plan detail). */
function StepRows({ value, onChange }: { value: Step[]; onChange: (v: Step[]) => void }) {
  const upd = (i: number, patch: Partial<Step>) => onChange(value.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, dir: -1 | 1) => { const a = [...value]; const j = i + dir; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; onChange(a); };
  return (
    <div className="flex flex-col gap-2">
      <div className="hidden md:grid grid-cols-[2rem_1fr_11rem_7rem_5.5rem] gap-2 text-xs text-muted-foreground px-1"><span>#</span><span>Step</span><span>Owner / role</span><span>Duration (min)</span><span /></div>
      {value.map((s, i) => (
        <div key={i} className="grid gap-2 grid-cols-[1.5rem_minmax(0,1fr)] md:grid-cols-[2rem_1fr_11rem_7rem_5.5rem] items-center rounded-lg border border-border p-2 md:border-0 md:p-0">
          <span className="text-sm tabular text-muted-foreground">{i + 1}</span>
          <Input aria-label={`Step ${i + 1} title`} value={s.title} onChange={(e) => upd(i, { title: e.target.value })} placeholder="e.g. Restore historian VM from last verified image" />
          <Input aria-label={`Step ${i + 1} owner`} className="col-start-2 md:col-start-auto" value={s.owner ?? ''} onChange={(e) => upd(i, { owner: e.target.value })} placeholder="Owner or role" />
          <Input aria-label={`Step ${i + 1} duration in minutes`} className="col-start-2 md:col-start-auto" type="number" min={0} placeholder="Minutes" value={s.duration_minutes ?? ''} onChange={(e) => upd(i, { duration_minutes: e.target.value === '' ? null : Number(e.target.value) })} />
          <div className="flex gap-0.5 col-start-2 md:col-start-auto justify-end md:justify-start">
            <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></Button>
            <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={`Move step ${i + 1} down`} disabled={i === value.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></Button>
            <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={`Remove step ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button>
          </div>
        </div>
      ))}
      <Button type="button" size="sm" variant="dashed" className="self-start" onClick={() => onChange([...value, { title: '', owner: '', duration_minutes: null }])}><Plus className="size-3.5" />Add step</Button>
    </div>
  );
}

function StepsEditor({ planId, steps, canEdit }: { planId: string; steps: Step[]; canEdit: boolean }) {
  const [draft, setDraft] = useState<Step[]>(steps);
  const [editing, setEditing] = useState(false);
  const save = useSaveRecord('recovery_plans', { onSuccess: () => setEditing(false) });
  useEffect(() => { if (!editing) setDraft(steps); }, [steps, editing]);
  const total = (editing ? draft : steps).reduce((s, x) => s + (Number(x.duration_minutes) || 0), 0);
  const unknown = (editing ? draft : steps).filter((x) => x.duration_minutes == null || x.duration_minutes === ('' as any)).length;
  return (
    <Panel title="Recovery steps" description={`${steps.length} step(s) · estimated ${Math.floor(total / 60)} h ${total % 60} min${unknown ? ` + ${unknown} step(s) without a duration` : ''}`}
      actions={canEdit && (editing ? (
        <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => { setDraft(steps); setEditing(false); }}>Cancel</Button>
          <Button size="sm" disabled={save.isPending || draft.some((s) => !s.title.trim())} onClick={() => save.mutate({ id: planId, values: { steps: draft } })}><Save className="size-3.5" />{save.isPending ? 'Saving…' : 'Save steps'}</Button></div>
      ) : <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="size-3.5" />Edit steps</Button>)}>
      {editing ? (
        <StepRows value={draft} onChange={setDraft} />
      ) : !steps.length ? <EmptyState icon={<ListOrdered />} title="No steps defined" description="Add the ordered steps to restore operations, with an owner and expected duration for each." className="py-6" /> : (
        <ol className="flex flex-col gap-2">
          {steps.map((s, i) => (
            <li key={i} className="flex flex-wrap sm:flex-nowrap items-start gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold">{i + 1}</span>
              <div className="flex-1 min-w-0"><div className="text-sm font-medium">{s.title}</div>{s.notes && <div className="text-xs text-muted-foreground">{s.notes}</div>}</div>
              <span className="text-xs text-muted-foreground ms-9 sm:ms-0">{s.owner || 'No owner'}</span>
              <span className="text-xs tabular w-16 text-right">{s.duration_minutes != null ? `${s.duration_minutes} min` : '—'}</span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export function RecoveryPlanDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const ready = useQuery({ queryKey: ['r', 'recovery_plans', 'readiness', id], queryFn: () => get<{ assets: any[] }>(`/recovery-plans/${id}/readiness`), enabled: !!id });
  return (
    <RecordDetail<any>
      resource="recovery_plans" id={id}
      title={(p) => p.name}
      eyebrow={(p) => p.scope}
      badges={(p) => <><span className="font-mono text-xs text-muted-foreground">{p.ref}</span><StatusBadge value={p.status} />{!p.last_exercised && <Pill tone="warn">Never exercised</Pill>}</>}
      evidence={{ defaultRestricted: true, warning: BACKUP_EVIDENCE_WARNING }}
      actions={(rec) => rec.permissions.write && <Button variant="outline" onClick={() => navigate(`/backups/recovery-plans/${rec.data.id}/edit`)}><Pencil className="size-4" />Edit plan</Button>}
      summary={(rec) => {
        const p = rec.data;
        const total = (p.steps ?? []).reduce((s: number, x: Step) => s + (Number(x.duration_minutes) || 0), 0) / 60;
        return (
          <Panel>
            <FieldList columns={3} items={[
              { label: 'Recovery time objective', value: p.rto_hours != null ? `${p.rto_hours} h` : null },
              { label: 'Recovery point objective', value: p.rpo_hours != null ? `${p.rpo_hours} h` : null },
              { label: 'Estimated duration (steps)', value: p.steps?.length ? <span className={cn(p.rto_hours != null && total > p.rto_hours && 'text-danger font-medium')}>{total.toFixed(1)} h{p.rto_hours != null && total > p.rto_hours ? ' — exceeds RTO' : ''}</span> : null },
              { label: 'Last exercised', value: p.last_exercised ? `${fmtDate(String(p.last_exercised).slice(0, 10))} (${fmtRelative(p.last_exercised)})` : 'Never' },
              { label: 'Last reviewed', value: p.last_reviewed ? fmtDate(String(p.last_reviewed).slice(0, 10)) : 'Never' },
              { label: 'Responsible', value: p.owner_name },
            ]} />
          </Panel>
        );
      }}
      tabs={[
        { key: 'steps', label: 'Steps', count: (rec) => rec.data.steps?.length, render: (rec) => (
          <div className="flex flex-col gap-5">
            <StepsEditor planId={rec.data.id} steps={rec.data.steps ?? []} canEdit={rec.permissions.write} />
            <Panel title="Recovery dependencies"><p className="text-sm whitespace-pre-wrap">{rec.data.dependencies || <span className="text-muted-foreground">Not documented — dependencies are unknown.</span>}</p></Panel>
          </div>
        ) },
        { key: 'assets', label: 'Assets & readiness', count: (rec) => rec.data.asset_count, render: (rec) => (
          <RelatedList title="Assets in scope" rows={ready.data?.assets} href={(a: any) => `/assets/${a.id}`} empty={ready.isLoading ? 'Loading…' : 'No assets in scope.'}
            columns={[
              { key: 'name', label: 'Asset', render: (a: any) => <span className="inline-flex items-center gap-1.5">{a.name}{a.safety_relevant && <SafetyBadge value />}</span> },
              { key: 'criticality', label: 'Criticality', render: (a: any) => <SeverityBadge value={a.criticality} /> },
              { key: 'backup_ok', label: 'Backup completed', render: (a: any) => a.backup_ok ? <StatusBadge value="succeeded" label={`Yes · ${fmtRelative(a.last_success_at)}`} /> : <StatusBadge value="missing" label="No completed backup" /> },
              { key: 'restore_verified_at', label: 'Restore verified', render: (a: any) => a.restore_verified_at ? <StatusBadge value="verified" label={fmtRelative(a.restore_verified_at)} /> : <Pill tone="neutral">Not verified</Pill> },
              { key: 'last_restore_minutes', label: 'Last restore time', render: (a: any) => {
                if (a.last_restore_minutes == null) return '—';
                const over = rec.data.rto_hours != null && a.last_restore_minutes / 60 > rec.data.rto_hours;
                return <span className={cn('tabular', over && 'text-danger font-medium')}>{a.last_restore_minutes} min{over ? ' (exceeds RTO)' : ''}</span>;
              } },
            ]} />
        ) },
      ]}
    />
  );
}

const STEPS_FIELD: FormField = {
  key: 'steps', label: 'Ordered steps', kind: 'custom', wide: true,
  help: 'Steps without a title are ignored. Each step should name an owner or role and an expected duration.',
  render: (v, set) => <StepRows value={Array.isArray(v) ? v : []} onChange={set} />,
};

/** Recovery plan editor — /backups/recovery-plans/new and /backups/recovery-plans/:id/edit. */
export function RecoveryPlanFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="recovery_plans" id={id} fields={[...FORM, STEPS_FIELD]}
      initial={id ? undefined : { status: 'draft', steps: [] }}
      title={id ? undefined : 'New recovery plan'}
      backTo={id ? `/backups/recovery-plans/${id}` : '/backups/recovery-plans'}
      crumbs={id ? [{ title: 'Recovery plan', path: `/backups/recovery-plans/${id}` }, { title: 'Edit' }] : [{ title: 'New recovery plan' }]}
      sections={[
        { title: 'Plan', fields: ['name', 'site_id', 'owner_id', 'status', 'scope'] },
        { title: 'Recovery objectives', description: 'Targets the ordered steps are compared against.', fields: ['rto_hours', 'rpo_hours', 'last_exercised', 'last_reviewed'] },
        { title: 'Scope and dependencies', fields: ['asset_ids', 'dependencies'] },
        { title: 'Recovery steps', description: 'Order of systems and actions to restore operations.', fields: ['steps'] },
      ]}
      transform={(v) => ({ ...v, steps: (v.steps ?? []).filter((x: Step) => x.title?.trim()) })}
      onSaved={(r) => navigate(`/backups/recovery-plans/${r?.id ?? id}`)} />
  );
}
