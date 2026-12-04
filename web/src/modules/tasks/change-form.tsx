import { useMemo } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useRecord } from '@/hooks/use-resource';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';

export const CHANGE_FORM: FormField[] = [
  { key: 'title', required: true, wide: true },
  { key: 'category', help: 'Emergency changes still require approval before implementation.' },
  { key: 'change_type' },
  { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
  { key: 'risk_level', label: 'Change risk' },
  { key: 'asset_ids', label: 'Affected assets', resource: 'assets', kind: 'multiref', wide: true },
  { key: 'window_id', label: 'Maintenance window', resource: 'maintenance_windows' },
  { key: 'safety_review', label: 'Safety review' },
  { key: 'scope', wide: true },
  { key: 'reason', wide: true },
  { key: 'impact', label: 'Operational impact', wide: true },
  { key: 'implementation_plan', wide: true },
  { key: 'validation_plan', label: 'Validation', wide: true },
  { key: 'recovery_plan', label: 'Recovery / back-out plan', wide: true },
];

const CHANGE_SECTIONS: FormSectionSpec[] = [
  { title: 'Change', description: 'Classify the change and its risk to operations.', fields: ['title', 'category', 'change_type', 'risk_level', 'safety_review'] },
  { title: 'Scope & schedule', description: 'Where the change applies and when it can be carried out.', fields: ['site_id', 'window_id', 'asset_ids', 'scope'] },
  { title: 'Justification & impact', fields: ['reason', 'impact'] },
  { title: 'Plans', description: 'Approval is bound to these plans — any material edit after submission invalidates it.', fields: ['implementation_plan', 'validation_plan', 'recovery_plan'] },
];

const UUID = /^[0-9a-f-]{36}$/i;
/** Prefill keys accepted by /tasks/changes/new (besides `assets`, a comma-separated id list). */
const PREFILL_KEYS = ['title', 'category', 'change_type', 'risk_level', 'safety_review', 'site_id', 'window_id', 'scope', 'reason', 'impact'] as const;

/** /tasks/changes/new — saved as a draft; submitted for approval from the change page. */
export function NewChangePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const initial = useMemo(() => {
    const out: Record<string, any> = {
      category: 'normal', change_type: 'configuration', risk_level: 'medium', safety_review: 'required',
      asset_ids: (params.get('assets') ?? '').split(',').filter((x) => UUID.test(x)),
    };
    for (const k of PREFILL_KEYS) { const v = params.get(k); if (v) out[k] = v; }
    return out;
  }, [params]);
  return (
    <RecordFormPage key={params.toString()} resource="change_requests" fields={CHANGE_FORM} sections={CHANGE_SECTIONS} initial={initial}
      title="New change request" description="Saved as a draft. Submit it for approval from the change page once all plans are complete."
      crumbs={[{ title: 'New change request' }]} backTo="/tasks/changes" submitLabel="Save draft"
      onSaved={(row) => navigate(`/tasks/changes/${row.id}`)} />
  );
}

/** /tasks/changes/:id/edit */
export function EditChangePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<any>('change_requests', id);
  const status = rec.data?.data?.status;
  const warn = ['submitted', 'approved', 'scheduled'].includes(status);
  return (
    <RecordFormPage resource="change_requests" id={id} fields={CHANGE_FORM} sections={CHANGE_SECTIONS} backTo={`/tasks/changes/${id}`}
      crumbs={[{ title: 'Edit change request' }]}
      description={warn ? <span className="text-warning">Warning: changing scope, plans, window or assets invalidates the current approval and returns the change to draft.</span> : undefined}
      onSaved={() => navigate(`/tasks/changes/${id}`)} />
  );
}
