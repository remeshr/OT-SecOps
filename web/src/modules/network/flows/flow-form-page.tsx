import { useNavigate, useSearchParams } from 'react-router-dom';
import { RecordFormPage } from '@/components/app/form-page';
import { FLOW_FORM } from './flows-page';

/** /network/flows/new — document an intended communication flow (full page instead of a dialog). */
export default function FlowFormPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const prefill: Record<string, unknown> = Object.fromEntries([...params.entries()].filter(([k]) => FLOW_FORM.some((f) => f.key === k)));
  if (prefill.port) prefill.port = Number(prefill.port);
  return (
    <RecordFormPage resource="network_flows" fields={FLOW_FORM} title="Document a communication flow" submitLabel="Document flow"
      description="Documented flows describe intended communication. They are shown dashed on the map and are labelled Documented until a collector observes them."
      backTo="/network/flows" crumbs={[{ title: 'Document a flow' }]}
      initial={{ transport: 'tcp', direction: 'unidirectional', ...prefill }}
      sections={[
        { title: 'Source', description: 'The device that initiates the communication.', fields: ['src_asset_id', 'src_ip'] },
        { title: 'Destination', description: 'The device that receives the communication.', fields: ['dst_asset_id', 'dst_ip'] },
        { title: 'Protocol', fields: ['protocol', 'port', 'transport', 'direction'] },
        { title: 'Location', description: 'Where the flow belongs and which conduit should carry it.', fields: ['site_id', 'conduit_id'] },
      ]}
      transform={(v) => ({ ...v, origin: 'documented', approval_status: 'approved', in_baseline: true })}
      onSaved={(row) => navigate(`/network/flows/${row.id}`)} />
  );
}
