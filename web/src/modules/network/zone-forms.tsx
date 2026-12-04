import { useNavigate, useParams } from 'react-router-dom';
import { RecordFormPage } from '@/components/app/form-page';
import { CONDUIT_FORM, ZONE_FORM } from './zones-page';

/** /network/zones/new and /network/zones/:id/edit */
export function ZoneFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="zones" id={id} fields={ZONE_FORM} title={id ? undefined : 'New zone'} submitLabel={id ? 'Save zone' : 'Create zone'}
      backTo={id ? `/network/zones/${id}` : '/network/zones'} crumbs={[{ title: id ? 'Edit zone' : 'New zone' }]}
      description="Zones group assets with similar security requirements per site and Purdue level (IEC 62443)."
      sections={[
        { title: 'Zone', fields: ['name', 'site_id', 'purdue_level', 'security_level_target'] },
        { title: 'Ownership & description', fields: ['owner_id', 'description'] },
      ]}
      onSaved={(row) => navigate(`/network/zones/${row.id}`)} />
  );
}

/** /network/zones/conduits/new and /network/zones/conduits/:id/edit */
export function ConduitFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="conduits" id={id} fields={CONDUIT_FORM} title={id ? undefined : 'New conduit'} submitLabel={id ? 'Save conduit' : 'Create conduit'}
      backTo={id ? `/network/zones/conduits/${id}` : '/network/zones?tab=conduits'} crumbs={[{ title: 'Conduits', path: '/network/zones?tab=conduits' }, { title: id ? 'Edit conduit' : 'New conduit' }]}
      description="Conduits document which protocols and ports are authorised between two zones. Observed flows are compared against them."
      initial={id ? undefined : { direction: 'bidirectional', status: 'draft', allowed_protocols: [], allowed_ports: [] }}
      sections={[
        { title: 'Path', description: 'The two zones this conduit connects.', fields: ['name', 'from_zone_id', 'to_zone_id', 'direction', 'status'] },
        { title: 'Authorised communication', fields: ['allowed_protocols', 'allowed_ports', 'enforcement_point'] },
        { title: 'Ownership & evidence', fields: ['owner_id', 'description'] },
      ]}
      onSaved={(row) => navigate(`/network/zones/conduits/${row.id}`)} />
  );
}
