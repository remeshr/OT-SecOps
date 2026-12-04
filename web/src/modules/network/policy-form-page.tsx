import { useParams } from 'react-router-dom';
import { RecordFormPage } from '@/components/app/form-page';
import { POLICY_FORM } from './segmentation-page';

const BACK = '/network/segmentation?tab=policies';

/** /network/segmentation/policies/new and /network/segmentation/policies/:id/edit */
export default function PolicyFormPage() {
  const { id } = useParams();
  return (
    <RecordFormPage resource="segmentation_policies" id={id} fields={POLICY_FORM} backTo={BACK}
      title={id ? undefined : 'New segmentation policy rule'} submitLabel={id ? 'Save rule' : 'Create rule'}
      crumbs={[{ title: id ? 'Edit policy rule' : 'New policy rule' }]}
      description="Policy rules document intent. They are compared with observed traffic; they are not pushed to firewalls."
      initial={id ? undefined : { action: 'allow', status: 'draft' }}
      sections={[
        { title: 'Rule', description: 'Name the rule and decide whether the communication is allowed or denied.', fields: ['name', 'action', 'status'] },
        { title: 'Scope', description: 'Zones, protocol and port the rule applies to. Leave empty to match any.', fields: ['from_zone_id', 'to_zone_id', 'protocol', 'port'] },
        { title: 'Rationale', fields: ['rationale'] },
      ]} />
  );
}
