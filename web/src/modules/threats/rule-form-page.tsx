import { useNavigate, useParams } from 'react-router-dom';
import { RecordFormPage } from '@/components/app/form-page';
import { RULE_FORM } from './rules-list';

const SECTIONS = [
  { title: 'Rule', description: 'What the rule detects and how severe a match is.', fields: ['name', 'category', 'severity', 'description'] },
  { title: 'Detection', description: 'Data the rule needs and the versioned detection logic.', fields: ['data_sources', 'logic'] },
  { title: 'Ownership', fields: ['owner_id'] },
];

/** /threats/rules/new — create a draft detection rule. */
export function RuleNewPage() {
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="detection_rules" fields={RULE_FORM} sections={SECTIONS} title="New detection rule"
      description="New rules start as drafts. Run a historical replay test, then submit for approval to activate."
      initial={{ severity: 'medium', category: 'suspicious_activity' }} backTo="/threats/rules"
      crumbs={[{ title: 'New rule' }]} submitLabel="Create rule"
      onSaved={(row) => navigate(`/threats/rules/${row.id}`)} />
  );
}

/** /threats/rules/:id/edit — edit rule details (logic changes go through “Tune logic” so they are versioned). */
export function RuleEditPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="detection_rules" id={id} fields={RULE_FORM.filter((f) => f.key !== 'logic')}
      sections={SECTIONS.map((s) => ({ ...s, fields: s.fields.filter((k) => k !== 'logic') }))}
      title="Edit rule details" description="Logic changes are made with “Tune logic” on the rule page so they are versioned."
      backTo={`/threats/rules/${id}`} crumbs={[{ title: 'Edit' }]}
      onSaved={() => navigate(`/threats/rules/${id}`)} />
  );
}
