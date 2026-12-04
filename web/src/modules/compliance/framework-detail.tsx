import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { FieldList, Panel, RecordDetail } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { AssessmentBar, LicenceNote, NotCertificationNote } from './shared';

export const CONTROL_COLUMNS: ColumnSpec<any>[] = [
  { key: 'control_id', label: 'Control', kind: 'mono', width: 110, sortable: true },
  { key: 'title', label: 'Title', kind: 'title', width: 300, sub: (r) => r.domain ?? '' },
  { key: 'applicability', label: 'Applicability', kind: 'status', width: 140 },
  { key: 'implementation_status', label: 'Implementation', kind: 'status', width: 170 },
  { key: 'assessment_status', label: 'Assessment', width: 160, render: (r) => r.assessment_status === 'not_assessed' ? <StatusBadge value="unknown" label="Not assessed" /> : <StatusBadge value={r.assessment_status} /> },
  { key: 'last_assessed', label: 'Last assessed', kind: 'date', width: 130 },
  { key: 'evidence_count', label: 'Current evidence', width: 130, render: (r) => r.evidence_count ? <span className="tabular">{r.evidence_count}</span> : <span className="text-warning text-xs">None</span> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'next_review', label: 'Next review', kind: 'date', width: 120 },
  { key: 'framework_name', label: 'Framework', hidden: true },
];

function Effectiveness({ frameworkId }: { frameworkId: string }) {
  const f = useQuery({
    queryKey: ['r', 'controls', 'facet', frameworkId],
    queryFn: () => get<{ value: string; count: number }[]>('/r/controls/facets/assessment_status', { filters: { framework_id: [frameworkId], applicability: ['applicable'] } }),
  });
  const n = (k: string) => f.data?.find((x) => x.value === k)?.count ?? 0;
  if (!f.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <AssessmentBar effective={n('effective')} partial={n('partially_effective')} ineffective={n('ineffective')} unassessed={n('not_assessed')} label="Applicable controls" />;
}

export default function FrameworkDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <RecordDetail<any>
      resource="frameworks" id={id}
      title={(f) => f.name}
      eyebrow={(f) => `Version ${f.version}${f.scope ? ` · ${f.scope}` : ''}`}
      badges={(f) => <><span className="font-mono text-xs text-muted-foreground">{f.ref}</span><StatusBadge value={f.status} /></>}
      actions={(rec) => (
        <>
          {rec.permissions.write && <Button variant="outline" onClick={() => navigate(`/compliance/frameworks/${id}/edit`)}><Pencil className="size-4" />Edit</Button>}
          {can('compliance:write') && <Button onClick={() => navigate(`/compliance/controls/new?framework=${id}`)}><Plus className="size-4" />Add control</Button>}
        </>
      )}
      summary={(rec) => (
        <div className="flex flex-col gap-3">
          <LicenceNote source={rec.data.content_source} note={rec.data.license_note} />
          <Panel title="Assessment status" description={`${rec.data.applicable_count} applicable of ${rec.data.control_count} controls · ${rec.data.implemented_count} implemented (self-reported)`}>
            <Effectiveness frameworkId={id} />
            <NotCertificationNote className="mt-3" />
          </Panel>
        </div>
      )}
      tabs={[
        {
          key: 'controls', label: 'Controls', count: (rec) => rec.data.control_count, render: () => (
            <ResourceTable resource="controls" stateKey={`controls-${id}`} columns={CONTROL_COLUMNS} baseFilters={{ framework_id: [id] }} defaultSort="control_id"
              filters={[{ key: 'applicability' }, { key: 'implementation_status' }, { key: 'assessment_status' }, { key: 'domain', kind: 'enum', facet: true }, { key: 'owner_id', label: 'Owner' }, { key: 'evidence_count', kind: 'numberrange' }]}
              rowHref={(r) => `/compliance/controls/${r.id}`} exportTitle="Framework controls"
              bulkActions={[
                { label: 'Assign owner', perm: 'compliance:write', prompt: { field: 'owner_id', label: 'Control owner', kind: 'user' } },
                { label: 'Set implementation', perm: 'compliance:write', prompt: { field: 'implementation_status', label: 'Implementation', kind: 'enum', options: ['implemented', 'partially_implemented', 'planned', 'not_implemented'].map((v) => ({ value: v, label: humanize(v) })) } },
                { label: 'Set next review', perm: 'compliance:write', prompt: { field: 'next_review', label: 'Next review', kind: 'date' } },
              ]}
              emptyState={<EmptyState title="No controls in this framework" description="Add controls manually. Use your own wording or authorised text." />} />
          ),
        },
        {
          key: 'about', label: 'About', render: (rec) => (
            <Panel title="Framework"><FieldList items={[
              { label: 'Name', value: rec.data.name }, { label: 'Version', value: rec.data.version }, { label: 'Content source', value: humanize(rec.data.content_source) },
              { label: 'Licence note', value: rec.data.license_note, wide: true }, { label: 'Scope', value: rec.data.scope, wide: true }, { label: 'Description', value: rec.data.description, wide: true },
            ]} /></Panel>
          ),
        },
      ]}
    />
  );
}
