/**
 * Full-page create/edit forms for the Vulnerability module (replace the former pop-up dialogs).
 */
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { errorMessage } from '@/lib/api';
import { useAction, useRecord, useResourceList } from '@/hooks/use-resource';
import { FormPage, FormSection, RecordFormPage } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { EnumSelect, RefSelect, UserSelect } from '@/components/app/pickers';
import type { FormField } from '@/components/app/record-form';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Field, LinesEditor, Notice } from './kit';
import { CONFIDENCE_META, ConfidenceBadge, EXPOSURE, type VulnRow } from './shared';

// ---- Helpers ---------------------------------------------------------------------------------------

/** Loads a finding for a page form, rendering skeleton / error states. */
function WithVuln({ id, children }: { id?: string; children: (v: VulnRow, related: Record<string, any>) => ReactNode }) {
  const rec = useRecord<VulnRow>('vulnerabilities', id);
  if (!id) return null;
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !rec.data) return <Page title="Finding unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  return <>{children(rec.data.data, rec.data.related ?? {})}</>;
}

function FindingSummary({ v }: { v: VulnRow }) {
  return (
    <FormSection title="Finding">
      <div className="flex flex-col gap-2 text-sm min-w-0">
        <div className="font-mono text-xs text-muted-foreground">{v.ref}{v.cve ? ` · ${v.cve}` : ''}</div>
        <div className="font-medium text-mono break-words">{v.title}</div>
        <div className="flex flex-wrap gap-1.5"><SeverityBadge value={v.severity} /><ConfidenceBadge value={v.confidence} /><StatusBadge value={v.status} /></div>
        <div className="text-xs text-muted-foreground">{v.affected_asset_count} affected asset(s){v.site_name ? ` · ${v.site_name}` : ''}</div>
      </div>
    </FormSection>
  );
}

export function Chips({ value, onChange, options }: { value: string[]; onChange: (v: string[]) => void; options: { value: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o.value);
        return <button type="button" key={o.value} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}
          className={on ? 'rounded-md border border-primary bg-primary/10 px-2 py-1 text-xs text-primary' : 'rounded-md border border-border px-2 py-1 text-xs hover:bg-accent'}>{o.label}</button>;
      })}
    </div>
  );
}

// ---- Add finding -----------------------------------------------------------------------------------

const CREATE_FORM: FormField[] = [
  { key: 'title', required: true, wide: true }, { key: 'cve', label: 'Identifier (CVE / advisory ID)' }, { key: 'severity', required: true },
  { key: 'cvss_score' }, { key: 'scoring_source', placeholder: 'e.g. CVSS v3.1 (NVD), vendor rating' }, { key: 'vendor' }, { key: 'product' },
  { key: 'affected_versions' }, { key: 'fixed_versions' }, { key: 'site_id', label: 'Site' }, { key: 'owner_id', label: 'Owner' },
  { key: 'discovery_source', required: true, placeholder: 'e.g. Manual review of vendor advisory' },
  { key: 'confidence', required: true, help: 'Use “needs validation” unless the version has been verified on the asset.' },
  { key: 'first_detected', required: true }, { key: 'due_date' }, { key: 'network_exposure' }, { key: 'description', wide: true }, { key: 'remediation', wide: true },
];

export function VulnCreatePage() {
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="vulnerabilities" fields={CREATE_FORM} title="Add finding" backTo="/vulnerabilities" crumbs={[{ title: 'Add finding' }]} submitLabel="Add finding"
      description="Manually recorded findings default to “needs validation”. Exploit information is only recorded from a cited source."
      initial={{ confidence: 'needs_validation', severity: 'medium', network_exposure: 'unknown', first_detected: new Date().toISOString(), discovery_source: 'Manual entry' }}
      sections={[
        { title: 'Vulnerability', description: 'What the weakness is and how it is identified.', fields: ['title', 'cve', 'description'] },
        { title: 'Scoring', fields: ['severity', 'cvss_score', 'scoring_source', 'network_exposure'] },
        { title: 'Affected product', fields: ['vendor', 'product', 'affected_versions', 'fixed_versions'] },
        { title: 'Evidence', description: 'Where the finding came from and how confident you are in it.', fields: ['discovery_source', 'confidence', 'first_detected'] },
        { title: 'Ownership & remediation', fields: ['site_id', 'owner_id', 'due_date', 'remediation'] },
      ]}
      onSaved={(row) => navigate(`/vulnerabilities/${row.id}`)} />
  );
}

// ---- Triage ----------------------------------------------------------------------------------------

function TriageForm({ v }: { v: VulnRow }) {
  const navigate = useNavigate();
  const back = `/vulnerabilities/${v.id}`;
  const [s, setS] = useState<any>({ confidence: v.confidence, network_exposure: v.network_exposure, owner_id: v.owner_id ?? null, due_date: v.due_date?.slice(0, 10) ?? null, status: 'triaged', note: '' });
  const act = useAction(`/vulns/${v.id}/triage`, { invalidate: ['vulnerabilities', 'vulnerability_assets'], success: 'Triage recorded — priority recalculated', onSuccess: () => navigate(back) });
  return (
    <FormPage title={`Triage ${v.ref}`} description="Confirm evidence confidence, exposure and ownership. The priority score is recalculated from these inputs."
      crumbs={[{ title: v.ref, path: back }, { title: 'Triage' }]} backTo={back} onSubmit={() => act.mutate(s)} busy={act.isPending}
      error={act.error ? errorMessage(act.error) : null} submitLabel={s.status === 'false_positive' ? 'Mark false positive' : 'Record triage'}
      aside={<FindingSummary v={v} />}>
      <FormSection title="Outcome & evidence">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Outcome" htmlFor="tri-status"><EnumSelect id="tri-status" value={s.status} onChange={(x) => setS({ ...s, status: x })} options={[{ value: 'triaged', label: 'Valid — triaged' }, { value: 'false_positive', label: 'False positive' }]} /></Field>
          <Field label="Evidence confidence" htmlFor="tri-conf"><EnumSelect id="tri-conf" value={s.confidence} onChange={(x) => setS({ ...s, confidence: x })} options={Object.entries(CONFIDENCE_META).map(([k, m]) => ({ value: k, label: m.label }))} /></Field>
          <Field label="Network exposure" htmlFor="tri-exp"><EnumSelect id="tri-exp" value={s.network_exposure} onChange={(x) => setS({ ...s, network_exposure: x })} options={EXPOSURE} /></Field>
          <Field label={s.status === 'false_positive' ? 'Evidence it is a false positive (required)' : 'Triage note'} htmlFor="tri-note" className="sm:col-span-2">
            <Textarea id="tri-note" rows={4} value={s.note} onChange={(e) => setS({ ...s, note: e.target.value })} />
          </Field>
        </div>
      </FormSection>
      <FormSection title="Ownership">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner" htmlFor="tri-owner"><UserSelect id="tri-owner" value={s.owner_id} onChange={(x) => setS({ ...s, owner_id: x })} permission="vulns:read" /></Field>
          <Field label="Due date" htmlFor="tri-due"><Input id="tri-due" type="date" value={s.due_date ?? ''} onChange={(e) => setS({ ...s, due_date: e.target.value || null })} /></Field>
        </div>
      </FormSection>
    </FormPage>
  );
}

export function TriagePage() {
  const { id } = useParams();
  return <WithVuln id={id}>{(v) => <TriageForm v={v} />}</WithVuln>;
}

// ---- Remediation task ------------------------------------------------------------------------------

function TaskForm({ v, assets }: { v: VulnRow; assets?: { id: string; name: string; ref: string }[] }) {
  const navigate = useNavigate();
  const back = `/vulnerabilities/${v.id}`;
  const [s, setS] = useState<any>({ title: `Remediate ${v.ref}: ${v.title}`.slice(0, 300), description: v.remediation ?? '', owner_id: v.owner_id ?? null, due_date: v.due_date?.slice(0, 10) ?? null, requires_retest: true, checklist: [], asset_ids: [], dependencies: [] });
  const act = useAction(`/vulns/${v.id}/tasks`, { invalidate: ['vulnerabilities', 'tasks', 'remediation'], success: (r: any) => `Remediation task ${r.ref} created`, onSuccess: () => navigate(`${back}?tab=remediation`) });
  return (
    <FormPage title="Create remediation task" description={`Linked to ${v.ref} and its affected assets. Closure requires completion evidence and independent approval.`}
      crumbs={[{ title: v.ref, path: back }, { title: 'New remediation task' }]} backTo={back} submitLabel="Create task" busy={act.isPending}
      error={act.error ? errorMessage(act.error) : null} disabled={!s.title?.trim()}
      onSubmit={() => act.mutate({ ...s, asset_ids: s.asset_ids.length ? s.asset_ids : undefined, dependencies: s.dependencies.length ? s.dependencies : undefined })}
      aside={<FindingSummary v={v} />}>
      <FormSection title="Task">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" htmlFor="ct-title" required className="sm:col-span-2"><Input id="ct-title" value={s.title ?? ''} onChange={(e) => setS({ ...s, title: e.target.value })} /></Field>
          <Field label="Description / remediation steps" htmlFor="ct-desc" className="sm:col-span-2"><Textarea id="ct-desc" rows={4} value={s.description ?? ''} onChange={(e) => setS({ ...s, description: e.target.value })} /></Field>
          <Field label="Owner" htmlFor="ct-owner"><UserSelect id="ct-owner" value={s.owner_id} onChange={(x) => setS({ ...s, owner_id: x })} permission="vulns:read" /></Field>
          <Field label="Due date" htmlFor="ct-due"><Input id="ct-due" type="date" value={s.due_date ?? ''} onChange={(e) => setS({ ...s, due_date: e.target.value || null })} /></Field>
        </div>
      </FormSection>
      <FormSection title="Scope & dependencies">
        <div className="flex flex-col gap-4">
          {assets && assets.length > 1 && (
            <Field label="Limit to assets" htmlFor="ct-assets" help="Leave empty to link every affected asset.">
              <div id="ct-assets" className="flex flex-wrap gap-1.5">
                {assets.map((a) => {
                  const on = s.asset_ids?.includes(a.id);
                  return <button type="button" key={a.id} aria-pressed={on} onClick={() => setS({ ...s, asset_ids: on ? s.asset_ids.filter((x: string) => x !== a.id) : [...s.asset_ids, a.id] })}
                    className={on ? 'rounded-md border border-primary bg-primary/10 px-2 py-0.5 text-xs text-primary' : 'rounded-md border border-border px-2 py-0.5 text-xs hover:bg-accent'}>{a.name}</button>;
                })}
              </div>
            </Field>
          )}
          <Field label="Depends on tasks" htmlFor="ct-deps"><RefSelect id="ct-deps" resource="tasks" multiple value={s.dependencies} onChange={(x) => setS({ ...s, dependencies: x })} placeholder="None" /></Field>
        </div>
      </FormSection>
      <FormSection title="Completion criteria">
        <div className="flex flex-col gap-4">
          <Field label="Checklist" htmlFor="ct-check"><LinesEditor id="ct-check" value={s.checklist ?? []} onChange={(x) => setS({ ...s, checklist: x })} placeholder="Add a step and press Enter" /></Field>
          <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
            <span>Require a passed retest of the finding before closure</span>
            <Switch checked={!!s.requires_retest} onCheckedChange={(x) => setS({ ...s, requires_retest: x })} aria-label="Require retest before closure" />
          </label>
        </div>
      </FormSection>
    </FormPage>
  );
}

export function RemediationTaskNewPage() {
  const { id } = useParams();
  return <WithVuln id={id}>{(v, rel) => <TaskForm v={v} assets={rel.assets} />}</WithVuln>;
}

// ---- Risk exception --------------------------------------------------------------------------------

function ExceptionForm({ v }: { v?: VulnRow | null }) {
  const navigate = useNavigate();
  const back = v ? `/vulnerabilities/${v.id}` : '/vulnerabilities/exceptions';
  const exp = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
  const [s, setS] = useState<any>({ vulnerability_id: v?.id ?? null, reason: '', compensating_controls: v?.compensating_controls ?? '', owner_id: v?.owner_id ?? null, expires_at: exp, review_frequency_days: 90 });
  const act = useAction('/vuln-exceptions', { invalidate: ['vuln_exceptions', 'vulnerabilities'], success: 'Exception submitted for approval', onSuccess: () => navigate(v ? `${back}?tab=exceptions` : back) });
  const max = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10);
  return (
    <FormPage title="Request a risk exception" description="Exceptions are time-bound, require compensating controls and are approved by a risk owner (vuln_exception workflow). They are reviewed periodically."
      crumbs={v ? [{ title: v.ref, path: back }, { title: 'Request exception' }] : [{ title: 'Request exception' }]} backTo={back}
      onSubmit={() => act.mutate(s)} busy={act.isPending} error={act.error ? errorMessage(act.error) : null} submitLabel="Submit for approval"
      disabled={!s.vulnerability_id || !s.reason?.trim() || !s.compensating_controls?.trim() || !s.owner_id || !s.expires_at}
      aside={<>
        {v && <FindingSummary v={v} />}
        <Notice tone="info">Submitting creates an approval request. You cannot approve your own request (separation of duties).</Notice>
      </>}>
      <FormSection title="Justification">
        <div className="flex flex-col gap-4">
          {!v && <Field label="Vulnerability" htmlFor="ex-v" required><RefSelect id="ex-v" resource="vulnerabilities" value={s.vulnerability_id} onChange={(x) => setS({ ...s, vulnerability_id: x })} filters={{ status: ['open', 'triaged', 'in_remediation', 'mitigated'] }} /></Field>}
          <Field label="Business reason" htmlFor="ex-r" required><Textarea id="ex-r" rows={4} value={s.reason ?? ''} onChange={(e) => setS({ ...s, reason: e.target.value })} placeholder="Why remediation is not possible or proportionate now" /></Field>
          <Field label="Compensating controls" htmlFor="ex-c" required><Textarea id="ex-c" rows={4} value={s.compensating_controls ?? ''} onChange={(e) => setS({ ...s, compensating_controls: e.target.value })} /></Field>
        </div>
      </FormSection>
      <FormSection title="Ownership & duration">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Exception owner" htmlFor="ex-o" required className="sm:col-span-2"><UserSelect id="ex-o" value={s.owner_id} onChange={(x) => setS({ ...s, owner_id: x })} permission="vulns:read" /></Field>
          <Field label="Expires" htmlFor="ex-e" required help="Maximum 12 months."><Input id="ex-e" type="date" min={new Date().toISOString().slice(0, 10)} max={max} value={s.expires_at ?? ''} onChange={(e) => setS({ ...s, expires_at: e.target.value })} /></Field>
          <Field label="Review every (days)" htmlFor="ex-f"><Input id="ex-f" type="number" min={7} max={365} value={s.review_frequency_days ?? 90} onChange={(e) => setS({ ...s, review_frequency_days: Number(e.target.value) || 90 })} /></Field>
        </div>
      </FormSection>
    </FormPage>
  );
}

export function ExceptionNewPage() {
  const [params] = useSearchParams();
  const vuln = params.get('vuln') ?? undefined;
  if (!vuln) return <ExceptionForm />;
  return <WithVuln id={vuln}>{(v) => <ExceptionForm v={v} />}</WithVuln>;
}

// ---- Assessment job --------------------------------------------------------------------------------

const JOB_FORM: FormField[] = [
  { key: 'name', required: true, wide: true },
  { key: 'method', required: true, options: [{ value: 'connector', label: 'Connector-based (read-only vendor source)' }, { value: 'import', label: 'Import results file' }, { value: 'active', label: 'Active assessment (requires approval)' }] },
  { key: 'policy_id', label: 'Assessment policy', required: true },
  { key: 'site_id', label: 'Site', required: true },
  { key: 'window_id', label: 'Maintenance window', refFilters: { kind: ['maintenance'] }, help: 'Required for active assessments under most policies. Blackout periods are rejected.' },
  { key: 'target_scope', wide: true, placeholder: 'Asset IDs, names, IP addresses or CIDR ranges, e.g. NFD-DC-01, 10.10.40.0/24', help: 'Resolved against the asset inventory before submission. Safety-relevant and excluded categories are blocked.' },
  { key: 'exclusions', wide: true, placeholder: 'e.g. All controllers, SIS zone, fragile serial gateways' },
];

export function AssessmentNewPage() {
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="assessment_jobs" fields={JOB_FORM} title="Plan assessment job" backTo="/vulnerabilities/assessments" crumbs={[{ title: 'Plan assessment' }]} submitLabel="Create draft job"
      description="Jobs are created as drafts. Submitting validates the policy, exclusions and window; active assessments then require approval."
      initial={{ method: 'connector' }}
      sections={[
        { title: 'Assessment', fields: ['name', 'method', 'policy_id'] },
        { title: 'Where & when', fields: ['site_id', 'window_id'] },
        { title: 'Scope', description: 'Targets are resolved against the asset inventory before submission.', fields: ['target_scope', 'exclusions'] },
      ]}
      aside={<Notice tone="warn" title="Active assessments are explicitly authorised only">They run only after approval by security and plant operations, inside an approved maintenance window, against the resolved scope.</Notice>}
      onSaved={(row) => navigate(`/vulnerabilities/assessments/${row.id}`)} />
  );
}

// ---- Assessment policy -----------------------------------------------------------------------------

const METHODS = [
  { value: 'passive', label: 'Passive monitoring' }, { value: 'connector', label: 'Connector (read-only)' },
  { value: 'import', label: 'Import results' }, { value: 'active', label: 'Active assessment' },
];

export function PolicyFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const cats = useResourceList<{ id: string; key: string; name: string }>('asset_categories', { pageSize: 100, sort: 'name' });
  const catOptions = (cats.data?.data ?? []).map((c) => ({ value: c.key, label: c.name }));
  const form: FormField[] = [
    { key: 'name', required: true, wide: true },
    { key: 'description', wide: true },
    { key: 'allowed_methods', label: 'Allowed assessment types', kind: 'custom', wide: true, render: (v, set) => <Chips value={v ?? []} onChange={set} options={METHODS} /> },
    { key: 'permitted_targets', wide: true, placeholder: 'e.g. L2, L3 and DMZ servers and workstations' },
    { key: 'excluded_categories', label: 'Sensitive asset categories excluded', kind: 'custom', wide: true, render: (v, set) => <Chips value={v ?? []} onChange={set} options={catOptions} /> },
    { key: 'exclude_safety_systems', label: 'Always exclude safety-relevant assets' },
    { key: 'requires_maintenance_window', label: 'Require a maintenance window' },
    { key: 'approval_rule', label: 'Approval rule' },
    { key: 'schedule', placeholder: 'e.g. Quarterly, per site' },
    { key: 'status' },
  ];
  return (
    <RecordFormPage key={id ?? 'new'} resource="assessment_policies" fields={form} id={id} backTo="/vulnerabilities/policies"
      title={id ? undefined : 'New assessment policy'} crumbs={[{ title: id ? 'Edit policy' : 'New policy' }]}
      description={id ? 'Changes apply to jobs submitted after saving. Jobs already approved keep their approval only while their own plan is unchanged.' : 'Define how assessments may run. The safe default is passive, connector and import only.'}
      initial={id ? undefined : { allowed_methods: ['passive', 'connector', 'import'], excluded_categories: ['sis'], exclude_safety_systems: true, requires_maintenance_window: true, approval_rule: 'dual', status: 'draft' }}
      sections={[
        { title: 'Policy', fields: ['name', 'description', 'status', 'schedule'] },
        { title: 'Permitted assessments', fields: ['allowed_methods', 'permitted_targets'] },
        { title: 'Safety exclusions', description: 'Sensitive assets that must never be targeted under this policy.', fields: ['excluded_categories', 'exclude_safety_systems'] },
        { title: 'Approval & windows', fields: ['approval_rule', 'requires_maintenance_window'] },
      ]}
      onSaved={() => navigate('/vulnerabilities/policies')} />
  );
}
