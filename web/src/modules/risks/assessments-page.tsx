import { ClipboardList, Pencil, Plus } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { fmtDate } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { useCreateRedirect } from '@/modules/threats/common';
import { dayOf } from './api';

const FORM: FormField[] = [
  { key: 'name', required: true, wide: true },
  { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
  { key: 'assessor_id', label: 'Assessor' },
  { key: 'methodology', placeholder: 'e.g. IEC 62443-3-2 zone & conduit risk assessment' },
  { key: 'status' },
  { key: 'started_at', label: 'Started' },
  { key: 'completed_at', label: 'Completed' },
  { key: 'risks_identified', label: 'Risks identified' },
  { key: 'scope', wide: true },
  { key: 'summary', wide: true },
];
const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 110 },
  { key: 'name', label: 'Assessment', kind: 'title', width: 280, sub: (r) => r.methodology ?? 'Methodology not recorded' },
  { key: 'site_name', label: 'Site', width: 170 },
  { key: 'assessor_name', label: 'Assessor', kind: 'user', width: 160 },
  { key: 'status', label: 'Status', kind: 'status', width: 130 },
  { key: 'started_at', label: 'Started', kind: 'date', width: 120 },
  { key: 'completed_at', label: 'Completed', kind: 'date', width: 120 },
  { key: 'risks_identified', label: 'Risks identified', kind: 'number', width: 120 },
];

export default function AssessmentsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/risks/assessments/new');
  return (
    <Page title="Risk Assessments" description="Structured OT risk assessments by site and scope, with methodology, assessor and outcomes."
      actions={can('risks:write') && <Button onClick={() => navigate('/risks/assessments/new')}><Plus className="size-4" />New assessment</Button>}>
      <ResourceTable resource="risk_assessments" columns={COLUMNS} filters={[{ key: 'status' }, { key: 'site_id', label: 'Site' }, { key: 'assessor_id', label: 'Assessor' }, { key: 'started_at', kind: 'daterange' }]}
        exportTitle="Risk assessments"
        drawer={(r, closeDrawer) => (
          <div className="p-4 sm:p-5 flex flex-col gap-4">
            <div className="flex items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{r.ref}</span><StatusBadge value={r.status} /></div>
            <FieldList columns={2} items={[
              { label: 'Site', value: r.site_name }, { label: 'Assessor', value: r.assessor_name }, { label: 'Methodology', value: r.methodology },
              { label: 'Started', value: r.started_at ? fmtDate(dayOf(r.started_at)) : null }, { label: 'Completed', value: r.completed_at ? fmtDate(dayOf(r.completed_at)) : null },
              { label: 'Risks identified', value: String(r.risks_identified ?? 0) }, { label: 'Scope', value: r.scope, wide: true }, { label: 'Summary', value: r.summary, wide: true },
            ]} />
            {can('risks:write') && <Button variant="outline" className="self-start" onClick={() => { closeDrawer(); navigate(`/risks/assessments/${r.id}/edit`); }}><Pencil className="size-4" />Edit assessment</Button>}
          </div>
        )}
        emptyState={<EmptyState icon={<ClipboardList />} title="No risk assessments yet" description="Plan a structured assessment per site or zone to identify and score OT risks."
          action={can('risks:write') && <Button onClick={() => navigate('/risks/assessments/new')}><Plus className="size-4" />New assessment</Button>} />} />
    </Page>
  );
}

const SECTIONS: FormSectionSpec[] = [
  { title: 'Assessment', description: 'What is assessed, where and how.', fields: ['name', 'site_id', 'assessor_id', 'methodology', 'scope'] },
  { title: 'Progress & outcome', fields: ['status', 'started_at', 'completed_at', 'risks_identified', 'summary'] },
];

/** /risks/assessments/new and /risks/assessments/:id/edit */
export function AssessmentFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="risk_assessments" id={id} fields={FORM} sections={SECTIONS}
      title={id ? undefined : 'New risk assessment'}
      description={id ? undefined : 'Plan a structured assessment per site or zone to identify and score OT risks.'}
      initial={id ? undefined : { status: 'planned' }}
      backTo="/risks/assessments" crumbs={[{ title: id ? 'Edit' : 'New assessment' }]}
      submitLabel={id ? 'Save changes' : 'Create assessment'}
      onSaved={() => navigate('/risks/assessments')} />
  );
}
