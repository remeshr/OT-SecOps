import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ListChecks, Plus, Save, Trash2 } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { fmtDate } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useInvalidate, useRecord, useSaveRecord } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { type FormField } from '@/components/app/record-form';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import { EnumSelect } from '@/components/app/pickers';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { ScoreBar, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '../vulnerabilities/kit';
import { DriftBadge, useCreateRedirect } from './shared';

interface Rule { id: string; title: string; check: string; expected: string; severity: string }
interface BaselineRow { id: string; ref: string; name: string; category_id?: string; category_name?: string; version: string; description?: string; rules: Rule[]; rule_count: number; item_count: number; status: string; owner_name?: string; created_at: string; updated_at: string }

const COLUMNS: ColumnSpec<BaselineRow>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Baseline template', kind: 'title', width: 300, sub: (r) => r.description ?? '' },
  { key: 'category_name', label: 'Asset type', width: 180 },
  { key: 'version', label: 'Version', kind: 'mono', width: 90 },
  { key: 'rule_count', label: 'Rules', kind: 'number', width: 90 },
  { key: 'item_count', label: 'Assigned configurations', kind: 'number', width: 170 },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'updated_at', label: 'Updated', kind: 'relative', width: 120 },
];
const FORM: FormField[] = [
  { key: 'name', required: true, wide: true }, { key: 'category_id', label: 'Asset type (category)' }, { key: 'version' }, { key: 'status' }, { key: 'owner_id', label: 'Owner' }, { key: 'description', wide: true },
];

export function BaselinesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const redirect = useCreateRedirect('/configuration/baselines/new');
  if (redirect) return redirect;
  return (
    <Page title="Secure Baselines" description="Baseline templates by asset type. Each rule defines what is checked, the expected value and its severity; configurations are evaluated against the assigned baseline with evidence."
      actions={can('config:write') && <Button onClick={() => navigate('/configuration/baselines/new')}><Plus className="size-4" />New baseline</Button>}>
      <ResourceTable<BaselineRow> resource="baselines" columns={COLUMNS} defaultSort="name" rowHref={(r) => `/configuration/baselines/${r.id}`} exportTitle="Secure baselines"
        filters={[{ key: 'status' }, { key: 'category_id', label: 'Asset type' }, { key: 'owner_id', label: 'Owner' }]}
        emptyState={<EmptyState icon={<ListChecks />} title="No baselines" description="Create a baseline template per asset type (controllers, HMIs, switches, firewalls, workstations)." />} />
    </Page>
  );
}

function RulesEditor({ b, canEdit }: { b: BaselineRow; canEdit: boolean }) {
  const [rules, setRules] = useState<Rule[]>(b.rules ?? []);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { setRules(b.rules ?? []); setDirty(false); }, [b.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useSaveRecord('baselines', { onSuccess: () => setDirty(false) });
  const set = (i: number, patch: Partial<Rule>) => { setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r))); setDirty(true); };
  const move = (i: number, d: number) => { const n = [...rules]; [n[i], n[i + d]] = [n[i + d], n[i]]; setRules(n); setDirty(true); };
  const add = () => { setRules([...rules, { id: `R-${String(rules.length + 1).padStart(2, '0')}`, title: '', check: '', expected: '', severity: 'medium' }]); setDirty(true); };
  return (
    <Panel title={`Rules (${rules.length})`} description="IDs must be unique. Changing rules affects future evaluations; existing check results keep their evidence."
      actions={canEdit && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={add}><Plus className="size-3.5" />Add rule</Button><Button size="sm" onClick={() => save.mutate({ id: b.id, values: { rules } })} disabled={!dirty || save.isPending}><Save className="size-3.5" />{save.isPending ? 'Saving…' : 'Save rules'}</Button></div>}>
      {!rules.length ? <p className="text-sm text-muted-foreground">No rules yet.</p> : (
        <div className="overflow-x-auto -mx-5">
          <table className="w-full text-sm">
            <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">{['ID', 'Requirement', 'Check key', 'Expected', 'Severity', ''].map((h, i) => <th key={i} scope="col" className="px-3 py-2 font-normal">{h}</th>)}</tr></thead>
            <tbody>
              {rules.map((r, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="px-3 py-2 w-28"><Input aria-label={`Rule ${i + 1} ID`} value={r.id} disabled={!canEdit} onChange={(e) => set(i, { id: e.target.value })} className="font-mono text-xs" /></td>
                  <td className="px-3 py-2 min-w-64"><Input aria-label={`Rule ${i + 1} requirement`} value={r.title} disabled={!canEdit} onChange={(e) => set(i, { title: e.target.value })} /></td>
                  <td className="px-3 py-2 w-40"><Input aria-label={`Rule ${i + 1} check key`} value={r.check} disabled={!canEdit} onChange={(e) => set(i, { check: e.target.value })} className="font-mono text-xs" /></td>
                  <td className="px-3 py-2 min-w-48"><Input aria-label={`Rule ${i + 1} expected value`} value={r.expected} disabled={!canEdit} onChange={(e) => set(i, { expected: e.target.value })} /></td>
                  <td className="px-3 py-2 w-36">{canEdit ? <EnumSelect value={r.severity} onChange={(v) => set(i, { severity: v ?? 'medium' })} options={['critical', 'high', 'medium', 'low']} /> : <SeverityBadge value={r.severity} />}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{canEdit && <>
                    <Button size="sm" variant="ghost" mode="icon" aria-label={`Move ${r.id} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></Button>
                    <Button size="sm" variant="ghost" mode="icon" aria-label={`Move ${r.id} down`} disabled={i === rules.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></Button>
                    <Button size="sm" variant="ghost" mode="icon" aria-label={`Remove ${r.id}`} onClick={() => { setRules(rules.filter((_, j) => j !== i)); setDirty(true); }}><Trash2 className="size-3.5" /></Button>
                  </>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dirty && <p className="mt-3 text-xs text-warning">Unsaved changes.</p>}
    </Panel>
  );
}

const EXC_FORM: FormField[] = [
  { key: 'rule_id', label: 'Rule ID', required: true }, { key: 'config_item_id', label: 'Configuration (empty = all assigned)' }, { key: 'reason', required: true, wide: true }, { key: 'expires_at', required: true },
];

function ActivateException({ e }: { e: any }) {
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const save = useSaveRecord('baseline_exceptions', { onSuccess: () => invalidate('baselines', 'config_items') });
  if (e.status !== 'pending' || !can('config:approve')) return null;
  return <Button size="sm" variant="outline" disabled={save.isPending} onClick={(ev) => { ev.stopPropagation(); save.mutate({ id: e.id, values: { status: 'active' } }); }}>Approve & activate</Button>;
}

export function BaselineDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const rec = useRecord<BaselineRow>('baselines', id);
  useAiRecordContext(rec.data ? { type: 'baselines', id, label: rec.data.data.name } : null);
  const navigate = useNavigate();
  return (
    <>
      <RecordDetail<BaselineRow> resource="baselines" id={id} title={(b) => b.name} crumbs={(b) => [{ title: 'Secure Baselines', path: '/configuration/baselines' }, { title: b.ref }]}
        eyebrow={(b) => <span className="text-xs">{b.ref} · {b.category_name ?? 'Any asset type'} · v{b.version}</span>} badges={(b) => <StatusBadge value={b.status} />}
        actions={() => can('config:write') && <><Button variant="outline" onClick={() => navigate(`/configuration/baselines/${id}/exceptions/new`)}>Add exception</Button><Button variant="outline" onClick={() => navigate(`/configuration/baselines/${id}/edit`)}>Edit details</Button></>}
        tabs={[
          { key: 'rules', label: 'Rules', count: (r) => r.data.rule_count, render: (r) => <RulesEditor b={r.data} canEdit={can('config:write')} /> },
          { key: 'items', label: 'Assigned configurations', count: (r) => r.related.items?.length, render: (r) => (
            <RelatedList rows={r.related.items} href={(c) => `/configuration/${c.id}?tab=checks`} empty="No configuration uses this baseline."
              columns={[{ key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'name', label: 'Configuration' }, { key: 'asset_name', label: 'Asset' }, { key: 'site_name', label: 'Site' },
                { key: 'drift_status', label: 'Drift', render: (c) => <DriftBadge value={c.drift_status} /> }, { key: 'compliance_score', label: 'Compliance', render: (c) => <ScoreBar value={c.compliance_score} /> }]} />
          ) },
          { key: 'exceptions', label: 'Baseline exceptions', count: (r) => r.related.exceptions?.length, render: (r) => (
            <>
              <Notice tone="info" className="mb-4">Exceptions exempt a rule (for one configuration or all) until expiry. Excepted rules are reported as “Exception”, never as passed.</Notice>
              <RelatedList rows={r.related.exceptions} empty="No exceptions."
                columns={[{ key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'rule_id', label: 'Rule', className: 'font-mono text-xs' }, { key: 'config_name', label: 'Configuration', render: (e) => e.config_name ?? 'All assigned' },
                  { key: 'reason', label: 'Reason' }, { key: 'approver_name', label: 'Approver' }, { key: 'expires_at', label: 'Expires', render: (e) => fmtDate(e.expires_at) }, { key: 'status', label: 'Status', render: (e) => <StatusBadge value={e.status} /> }, { key: 'act', label: '', render: (e) => <ActivateException e={e} /> }]} />
            </>
          ) },
        ]} />
    </>
  );
}

const SECTIONS: FormSectionSpec[] = [
  { title: 'Template', description: 'Name the baseline and the asset type it applies to.', fields: ['name', 'category_id', 'version'] },
  { title: 'Governance', description: 'Draft baselines are not used for evaluation until active.', fields: ['status', 'owner_id', 'description'] },
];

/** Create / edit page for a baseline template (rules are edited on the detail page). */
export function BaselineFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="baselines" fields={FORM} id={id} sections={SECTIONS}
      title={id ? undefined : 'New baseline'}
      description={id ? 'Rules are edited on the Rules tab of the baseline.' : 'Create the template first; you will add its rules on the next screen.'}
      initial={id ? undefined : { version: '1.0', status: 'draft' }}
      transform={id ? undefined : (v) => ({ ...v, rules: [] })}
      submitLabel={id ? 'Save changes' : 'Create baseline'}
      backTo={id ? `/configuration/baselines/${id}` : '/configuration/baselines'}
      crumbs={[{ title: 'Secure Baselines', path: '/configuration/baselines' }, { title: id ? 'Edit' : 'New' }]}
      onSaved={(row) => navigate(id ? `/configuration/baselines/${id}` : `/configuration/baselines/${row.id}?tab=rules`)} />
  );
}

const EXC_SECTIONS: FormSectionSpec[] = [
  { title: 'Scope', description: 'Exempt one rule for a single configuration, or for every configuration assigned to this baseline.', fields: ['rule_id', 'config_item_id'] },
  { title: 'Justification', description: 'Exceptions are time-bound. Excepted rules are reported as “Exception”, never as passed.', fields: ['reason', 'expires_at'] },
];

/** Add a baseline exception (route /configuration/baselines/:id/exceptions/new). */
export function BaselineExceptionFormPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const rec = useRecord<BaselineRow>('baselines', id);
  const b = rec.data?.data;
  const back = `/configuration/baselines/${id}?tab=exceptions`;
  const fields: FormField[] = EXC_FORM.map((f) => f.key === 'rule_id' && b?.rules?.length
    ? { ...f, kind: 'select', options: b.rules.map((r) => ({ value: r.id, label: `${r.id} · ${r.title || r.check}` })) }
    : f.key === 'config_item_id' ? { ...f, refFilters: { baseline_id: [id] } } : f);
  return (
    <RecordFormPage key={b ? 'ready' : 'loading'} resource="baseline_exceptions" fields={fields} sections={EXC_SECTIONS}
      title="Add baseline exception" description={<>{b ? <>{b.ref} · {b.name} v{b.version}. </> : null}New exceptions start as pending until an approver activates them.</>}
      initial={{ status: 'pending', ...(params.get('rule') ? { rule_id: params.get('rule') } : {}), ...(params.get('config') ? { config_item_id: params.get('config') } : {}) }}
      transform={(v) => ({ ...v, baseline_id: id })} submitLabel="Add exception" backTo={back}
      crumbs={[{ title: 'Secure Baselines', path: '/configuration/baselines' }, { title: b?.ref ?? 'Baseline', path: `/configuration/baselines/${id}` }, { title: 'New exception' }]}
      onSaved={() => { rec.refetch(); navigate(back); }} />
  );
}
