import { useParams } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { RecordFormPage } from '@/components/app/form-page';
import { Callout } from './settings-kit';
import { SITE_FORM } from './sites';

/** /admin/sites/new and /admin/sites/:id/edit — full-page location form. */
export default function SiteFormPage() {
  const { id } = useParams();
  const { org } = useAuth();
  return (
    <RecordFormPage resource="sites" id={id} fields={SITE_FORM} backTo="/admin/sites"
      title={id ? undefined : 'Add location'} submitLabel={id ? 'Save changes' : 'Add location'}
      initial={id ? undefined : { kind: 'site', status: 'operational', timezone: org?.timezone }}
      description="Changing a parent moves everything beneath it. Site scope on user accounts follows the hierarchy."
      sections={[
        { title: 'Location', description: 'Identity and place in the site → plant → production-area hierarchy.', fields: ['code', 'name', 'kind', 'parent_id'] },
        { title: 'Operations', fields: ['timezone', 'status', 'owner_id'] },
        { title: 'Address & notes', fields: ['location', 'country', 'description'] },
      ]}
      aside={<Callout tone="info" title="Hierarchy">Plants belong to a site; production areas belong to a plant. Assets, collectors and user access are scoped to these locations.</Callout>} />
  );
}
