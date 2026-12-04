import { useParams } from 'react-router-dom';
import { RecordFormPage } from '@/components/app/form-page';
import { Callout } from '../admin/settings-kit';

/** /integrations/collectors/:id/edit — name, site, protocols and collection scope. */
export default function CollectorEditPage() {
  const { id } = useParams();
  return (
    <RecordFormPage resource="collectors" id={id} backTo={`/integrations/collectors/${id}`}
      crumbs={[{ title: 'Collectors', path: '/integrations' }, { title: 'Edit scope' }]}
      description="Collection mode is not changed here — active capability always requires an approved request."
      fields={[{ key: 'name', required: true }, { key: 'site_id', label: 'Site' }, { key: 'protocols', kind: 'tags', wide: true }, { key: 'scope', label: 'Collection scope', kind: 'tags', wide: true, placeholder: '10.20.0.0/16, span-ot-core' }]}
      sections={[{ title: 'Collector', fields: ['name', 'site_id'] }, { title: 'Coverage', description: 'Protocols and networks or SPAN ports this collector observes.', fields: ['protocols', 'scope'] }]}
      aside={<Callout tone="info" title="Coverage reporting">Protocols and scope drive coverage reporting and passive parser tuning. They do not change what the collector is permitted to do.</Callout>} />
  );
}
