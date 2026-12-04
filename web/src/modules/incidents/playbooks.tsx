import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpenCheck, Plus, Save, Trash2, Undo2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { patch } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { EnumSelect } from '@/components/app/pickers';
import { Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import type { FormField } from '@/components/app/record-form';
import { RecordFormPage } from '@/components/app/form-page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { describeError, Notice, useCreateRedirect } from '@/modules/threats/common';

export interface Step { id: string; title: string; role?: string | null; kind: 'task' | 'decision' | 'approval'; approvalRequired?: boolean; evidenceRequired?: boolean; productionImpact?: boolean; guidance?: string | null }
interface PlaybookRow { id: string; ref: string; name: string; description?: string; incident_category?: string; version: number; steps: Step[]; step_count: number; roles: string[]; status: string; owner_name?: string; history: { version: number; steps: Step[]; changedAt: string; changedBy: string }[]; usage_count: number; updated_at: string }

const FORM: FormField[] = [
  { key: 'name', required: true, wide: true }, { key: 'incident_category', placeholder: 'e.g. Ransomware on Level 3' }, { key: 'status' },
  { key: 'owner_id', label: 'Playbook owner' }, { key: 'description', wide: true },
];
const COLUMNS: ColumnSpec<PlaybookRow>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 90 },
  { key: 'name', label: 'Playbook', kind: 'title', width: 300, sub: (r) => r.incident_category ?? 'Any incident' },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
  { key: 'version', label: 'Version', width: 85, render: (r) => <span className="tabular">v{r.version}</span> },
  { key: 'step_count', label: 'Steps', kind: 'number', width: 80 },
  { key: 'roles', label: 'Roles', width: 260, render: (r) => <Tags values={r.roles} max={3} /> },
  { key: 'usage_count', label: 'Used by', width: 100, render: (r) => `${r.usage_count} incident${r.usage_count === 1 ? '' : 's'}` },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'updated_at', label: 'Updated', kind: 'relative', width: 120 },
];

export function PlaybooksListPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/incidents/playbooks/new');
  return (
    <Page title="Response Playbooks" description="Versioned response templates. Each step names a responsible role and flags decision points, approvals, required evidence and production impact."
      actions={can('incidents:write') && <Button onClick={() => navigate('/incidents/playbooks/new')}><Plus className="size-4" />New playbook</Button>}>
      <ResourceTable<PlaybookRow> resource="playbooks" columns={COLUMNS} filters={[{ key: 'status' }, { key: 'incident_category', kind: 'enum', facet: true }]} defaultSort="name"
        rowHref={(r) => `/incidents/playbooks/${r.id}`} exportTitle="Response playbooks" selectable={false}
        emptyState={<EmptyState icon={<BookOpenCheck />} title="No playbooks yet" description="Create a playbook for your most likely OT incidents — e.g. suspicious engineering-workstation activity, ransomware in Level 3, unauthorised PLC change."
          action={can('incidents:write') && <Button onClick={() => navigate('/incidents/playbooks/new')}><Plus className="size-4" />New playbook</Button>} />} />
    </Page>
  );
}

export function PlaybookDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <RecordDetail<PlaybookRow> resource="playbooks" id={id} recordType="playbooks" title={(r) => r.name} titleText={(r) => r.name} crumbs={(r) => [{ title: r.ref }]}
        eyebrow={(r) => `${r.incident_category ?? 'Any incident category'} · version ${r.version} · ${r.step_count} steps`}
        badges={(r) => <><StatusBadge value={r.status} /><span className="font-mono text-xs text-muted-foreground">v{r.version}</span></>}
        actions={() => can('incidents:write') && <Button variant="outline" onClick={() => navigate(`/incidents/playbooks/${id}/edit`)}>Edit details</Button>}
        summary={(r) => r.data.description ? <Panel><p className="text-sm text-secondary-foreground">{r.data.description}</p></Panel> : null}
        tabs={[
          { key: 'steps', label: 'Steps', count: (r) => r.data.step_count, render: (r) => <StepsEditor pb={r.data} canEdit={can('incidents:write') && r.permissions.write} /> },
          { key: 'versions', label: 'Version history', count: (r) => r.data.history?.length, render: (r) => <PlaybookVersions pb={r.data} /> },
        ]} />
    </>
  );
}

const PB_SECTIONS = [
  { title: 'Playbook', description: 'Which incidents the playbook applies to.', fields: ['name', 'incident_category', 'description'] },
  { title: 'Lifecycle & ownership', fields: ['status', 'owner_id'] },
];

/** /incidents/playbooks/new — create a playbook (steps are added in the steps editor afterwards). */
export function PlaybookNewPage() {
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="playbooks" fields={FORM} sections={PB_SECTIONS} title="New response playbook" initial={{ status: 'draft' }}
      description="Create the playbook, then add its steps in the steps editor." backTo="/incidents/playbooks" crumbs={[{ title: 'New playbook' }]}
      submitLabel="Create playbook" onSaved={(row) => navigate(`/incidents/playbooks/${row.id}`)} />
  );
}

/** /incidents/playbooks/:id/edit — edit playbook details. */
export function PlaybookEditPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="playbooks" id={id} fields={FORM} sections={PB_SECTIONS} title="Edit playbook details"
      description="Steps are edited on the playbook page; saving steps creates a new version." backTo={`/incidents/playbooks/${id}`}
      crumbs={[{ title: 'Edit' }]} onSaved={() => navigate(`/incidents/playbooks/${id}`)} />
  );
}

const KIND_OPTS = [{ value: 'task', label: 'Task' }, { value: 'decision', label: 'Decision point' }, { value: 'approval', label: 'Approval step' }];
const newStep = (): Step => ({ id: `s${Math.random().toString(36).slice(2, 8)}`, title: '', role: '', kind: 'task', approvalRequired: false, evidenceRequired: false, productionImpact: false, guidance: '' });

function StepsEditor({ pb, canEdit }: { pb: PlaybookRow; canEdit: boolean }) {
  const invalidate = useInvalidate();
  const [steps, setSteps] = useState<Step[]>(pb.steps ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setSteps(pb.steps ?? []); }, [pb.steps]);
  const dirty = useMemo(() => JSON.stringify(steps) !== JSON.stringify(pb.steps ?? []), [steps, pb.steps]);
  const set = (i: number, p: Partial<Step>) => setSteps(steps.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const move = (i: number, d: -1 | 1) => { const a = [...steps]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setSteps(a); };
  const save = async () => {
    setSaving(true); setError(null);
    try { await patch(`/r/playbooks/${pb.id}`, { steps }); invalidate('playbooks'); toast.success(`Saved as version ${pb.version + 1}`); }
    catch (e) { setError(describeError(e)); }
    finally { setSaving(false); }
  };
  if (!canEdit) return <StepsView steps={pb.steps ?? []} />;
  return (
    <Panel title="Steps editor" description={pb.usage_count ? `Saving creates version ${pb.version + 1}. Incidents that already applied an earlier version keep their tasks.` : `Saving creates version ${pb.version + 1}.`}
      actions={<div className="flex flex-wrap gap-2">
        {dirty && <Button size="sm" variant="ghost" onClick={() => setSteps(pb.steps ?? [])}><Undo2 className="size-3.5" />Discard</Button>}
        <Button size="sm" onClick={save} disabled={!dirty || saving || steps.some((s) => !s.title.trim())}><Save className="size-3.5" />{saving ? 'Saving…' : 'Save new version'}</Button>
      </div>}>
      <div className="flex flex-col gap-3">
        {error && <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
        {!steps.length && <EmptyState title="No steps yet" description="Add steps in the order responders should follow them." className="py-6" />}
        {steps.map((s, i) => (
          <fieldset key={s.id} className={cn('rounded-lg border p-3 flex flex-col gap-3', s.productionImpact ? 'border-danger/30' : 'border-border')}>
            <legend className="sr-only">Step {i + 1}</legend>
            <div className="flex flex-wrap items-start gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold mt-1.5" aria-hidden>{i + 1}</span>
              <div className="flex-1 min-w-60 grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                <Input aria-label={`Step ${i + 1} title`} value={s.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="What to do" maxLength={300} />
                <Input aria-label={`Step ${i + 1} responsible role`} value={s.role ?? ''} onChange={(e) => set(i, { role: e.target.value })} placeholder="Role (e.g. Control engineer)" maxLength={80} />
                <EnumSelect value={s.kind} onChange={(v) => set(i, { kind: (v ?? 'task') as Step['kind'], approvalRequired: v === 'approval' ? true : s.approvalRequired })} options={KIND_OPTS} />
              </div>
              <div className="flex gap-0.5">
                <Button type="button" size="sm" variant="ghost" mode="icon" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></Button>
                <Button type="button" size="sm" variant="ghost" mode="icon" aria-label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></Button>
                <Button type="button" size="sm" variant="ghost" mode="icon" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps(steps.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 ps-8 text-sm">
              <label className="flex items-center gap-2"><Switch checked={!!s.approvalRequired || s.kind === 'approval'} disabled={s.kind === 'approval'} onCheckedChange={(v) => set(i, { approvalRequired: v })} />Approval required</label>
              <label className="flex items-center gap-2"><Switch checked={!!s.evidenceRequired} onCheckedChange={(v) => set(i, { evidenceRequired: v })} />Evidence required</label>
              <label className="flex items-center gap-2"><Switch checked={!!s.productionImpact} onCheckedChange={(v) => set(i, { productionImpact: v })} />Affects production</label>
            </div>
            <div className="ps-8"><Textarea aria-label={`Step ${i + 1} guidance`} rows={2} value={s.guidance ?? ''} onChange={(e) => set(i, { guidance: e.target.value })} placeholder="Guidance for responders (optional)" maxLength={2000} /></div>
          </fieldset>
        ))}
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setSteps([...steps, newStep()])}><Plus className="size-3.5" />Add step</Button>
        {steps.some((s) => s.productionImpact) && <Notice tone="warn">Steps that affect production create tasks flagged for authorisation. Responders must propose them as response actions, approved by the incident commander and an operational safety review.</Notice>}
      </div>
    </Panel>
  );
}

function StepsView({ steps }: { steps: Step[] }) {
  return (
    <Panel title="Steps">
      {!steps.length ? <p className="text-sm text-muted-foreground">No steps defined.</p> : (
        <ol className="flex flex-col gap-3">
          {steps.map((s, i) => (
            <li key={s.id ?? i} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold" aria-hidden>{i + 1}</span>
              <div className="flex-1">
                <div className="text-sm font-medium">{s.title}</div>
                <div className="flex flex-wrap gap-1.5 mt-1 text-xs">
                  {s.role && <span className="text-muted-foreground">{s.role}</span>}
                  {s.kind !== 'task' && <StatusBadge value={s.kind} tone="info" label={s.kind === 'decision' ? 'Decision point' : 'Approval step'} />}
                  {s.approvalRequired && s.kind !== 'approval' && <StatusBadge value="approval" tone="warn" label="Approval required" />}
                  {s.evidenceRequired && <StatusBadge value="evidence" tone="neutral" label="Evidence required" />}
                  {s.productionImpact && <StatusBadge value="production" tone="bad" label="Affects production" />}
                </div>
                {s.guidance && <p className="text-xs text-secondary-foreground mt-1 whitespace-pre-wrap">{s.guidance}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function PlaybookVersions({ pb }: { pb: PlaybookRow }) {
  const [view, setView] = useState<number | null>(null);
  const versions = [...(pb.history ?? [])].reverse().map((h) => ({ ...h, id: String(h.version) }));
  const shown = versions.find((v) => v.version === view);
  return (
    <div className="flex flex-col gap-5">
      <RelatedList title={`Earlier versions (current: v${pb.version})`} rows={versions} empty="No earlier versions — steps have not been changed since creation."
        columns={[
          { key: 'version', label: 'Version', render: (v) => <span className="font-mono">v{v.version}</span> },
          { key: 'steps', label: 'Steps', render: (v) => `${v.steps?.length ?? 0} steps` },
          { key: 'changedAt', label: 'Replaced', render: (v) => fmtDateTime(v.changedAt) },
          { key: 'changedBy', label: 'Changed by' },
          { key: 'x', label: '', render: (v) => <Button size="sm" variant="ghost" onClick={() => setView(view === v.version ? null : v.version)}>{view === v.version ? 'Hide' : 'View steps'}</Button> },
        ]} />
      {shown && <><p className="text-xs text-muted-foreground">Showing steps of v{shown.version} ({humanize('read_only')}).</p><StepsView steps={shown.steps ?? []} /></>}
    </div>
  );
}
