import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useRecord } from '@/hooks/use-resource';
import { RecordFormPage } from '@/components/app/form-page';
import { PageSkeleton } from '@/components/app/states';
import { AUDIT_FORM } from './audits';
import { EVIDENCE_FORM } from './evidence-page';
import { FINDING_FORM } from './findings-page';
import { POLICY_FORM } from './policies';
import { CONTROL_FORM, FRAMEWORK_FORM } from './shared';

/** Only same-origin relative paths are accepted as a return target. */
const safePath = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') ? v : undefined);
const pick = (params: URLSearchParams, keys: string[]) => Object.fromEntries(keys.map((k) => [k, params.get(k)]).filter(([, v]) => v)) as Record<string, string>;

/** /compliance/frameworks/new and /compliance/frameworks/:id/edit */
export function FrameworkFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="frameworks" id={id} fields={FRAMEWORK_FORM}
      initial={id ? undefined : { status: 'active', content_source: 'organisation' }}
      title={id ? undefined : 'New framework'}
      description="Use licensed or authorised framework content. Summary-only mappings should paraphrase controls rather than copy standard text."
      backTo={id ? `/compliance/frameworks/${id}` : '/compliance/frameworks'}
      crumbs={[{ title: id ? 'Edit framework' : 'New framework' }]}
      sections={[
        { title: 'Framework', fields: ['name', 'version', 'status', 'scope', 'description'] },
        { title: 'Content and licence', description: 'Licensed or summary-only content is labelled on every page.', fields: ['content_source', 'license_note'] },
      ]}
      onSaved={(r) => navigate(`/compliance/frameworks/${r?.id ?? id}`)} />
  );
}

/** /compliance/controls/new (?framework=<id>) and /compliance/controls/:id/edit */
export function ControlFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const framework = params.get('framework');
  const fields = id ? CONTROL_FORM.filter((f) => f.key !== 'framework_id') : CONTROL_FORM;
  return (
    <RecordFormPage resource="controls" id={id} fields={fields}
      initial={id ? undefined : { applicability: 'applicable', implementation_status: 'not_implemented', ...(framework ? { framework_id: framework } : {}) }}
      title={id ? undefined : 'Add control'}
      description="A not-applicable control requires a rationale. Assessment results are recorded through audit worksheets."
      backTo={id ? `/compliance/controls/${id}` : framework ? `/compliance/frameworks/${framework}` : '/compliance/frameworks'}
      crumbs={[{ title: id ? 'Edit control' : 'Add control' }]}
      sections={[
        { title: 'Control', fields: ['framework_id', 'control_id', 'title', 'domain', 'description'] },
        { title: 'Ownership and applicability', fields: ['owner_id', 'applicability', 'applicability_reason', 'implementation_status', 'next_review'] },
      ]}
      onSaved={(r) => navigate(`/compliance/controls/${r?.id ?? id}`)} />
  );
}

/** /compliance/policies/new and /compliance/policies/:id/edit (an approved policy is edited as a new version). */
export function PolicyFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<any>('policies', id);
  if (id && rec.isLoading) return <PageSkeleton />;
  const approved = rec.data?.data?.status === 'approved';
  return (
    <RecordFormPage resource="policies" id={id} fields={POLICY_FORM}
      initial={id ? undefined : { doc_type: 'policy', version: '1.0' }}
      title={id ? (approved ? 'New version' : 'Edit document') : 'New document'}
      description={id ? (approved ? 'Changing the content creates a new draft version; the approved version is archived and approval must be requested again.' : undefined) : 'Created as a draft. Submit it for approval from the policy page.'}
      backTo={id ? `/compliance/policies/${id}` : '/compliance/policies'}
      crumbs={[{ title: id ? (approved ? 'New version' : 'Edit') : 'New document' }]}
      sections={[
        { title: 'Document', fields: ['title', 'doc_type', 'version', 'owner_id', 'summary'] },
        { title: 'Dates', description: 'When the document applies and when it must be reviewed.', fields: ['effective_date', 'review_date'] },
        { title: 'Mapping', fields: ['control_ids'] },
        { title: 'Content', fields: ['content'] },
      ]}
      onSaved={(r) => navigate(`/compliance/policies/${r?.id ?? id}`)} />
  );
}

/** /compliance/audits/new and /compliance/audits/:id/edit */
export function AuditFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="audits" id={id} fields={AUDIT_FORM}
      initial={id ? undefined : { audit_type: 'internal', status: 'planned' }}
      title={id ? undefined : 'Plan audit'} submitLabel={id ? undefined : 'Plan audit'}
      backTo={id ? `/compliance/audits/${id}` : '/compliance/audits'}
      crumbs={[{ title: id ? 'Edit audit' : 'Plan audit' }]}
      sections={[
        { title: 'Audit', fields: ['name', 'audit_type', 'framework_id', 'status', 'scope'] },
        { title: 'People and schedule', fields: ['site_id', 'owner_id', 'lead_auditor', 'scheduled_start', 'scheduled_end'] },
      ]}
      onSaved={(r) => navigate(`/compliance/audits/${r?.id ?? id}`)} />
  );
}

/** /compliance/findings/new (?audit_id, control_id, site_id, return) and /compliance/findings/:id/edit */
export function FindingFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const returnTo = safePath(params.get('return'));
  const prefill = pick(params, ['audit_id', 'control_id', 'site_id', 'owner_id', 'severity']);
  return (
    <RecordFormPage resource="audit_findings" id={id} fields={FINDING_FORM}
      initial={id ? undefined : { severity: 'medium', status: 'open', ...prefill }}
      title={id ? undefined : params.get('heading') ?? 'New finding'}
      backTo={returnTo ?? (id ? `/compliance/findings/${id}` : '/compliance/findings')}
      crumbs={[{ title: id ? 'Edit finding' : 'New finding' }]}
      sections={[
        { title: 'Finding', fields: ['title', 'severity', 'status', 'description'] },
        { title: 'Context', description: 'Where the finding was raised.', fields: ['audit_id', 'control_id', 'site_id'] },
        { title: 'Corrective action', fields: ['owner_id', 'due_date', 'corrective_action'] },
      ]}
      onSaved={(r) => navigate(returnTo ?? `/compliance/findings/${r?.id ?? id}`)} />
  );
}

/** /compliance/evidence/:id/edit — validity, review date and access restriction of an evidence item. */
export function EvidenceEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="evidence" id={id} fields={EVIDENCE_FORM} title="Edit evidence"
      backTo="/compliance/evidence" crumbs={[{ title: 'Edit evidence' }]}
      sections={[
        { title: 'Evidence', fields: ['title', 'kind', 'status', 'description'] },
        { title: 'Validity and review', fields: ['valid_from', 'valid_until', 'review_date'] },
        { title: 'Access', fields: ['restricted'] },
      ]}
      onSaved={() => navigate('/compliance/evidence')} />
  );
}
