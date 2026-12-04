import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { post } from '@/lib/api';
import { useInvalidate } from '@/hooks/use-resource';
import { RecordFormPage } from '@/components/app/form-page';
import { ASSET_FORM } from '@/modules/assets/assets-list';

const BACK = '/network/unknown?tab=endpoints';

/**
 * /network/unknown/endpoints/:ip/asset — create an asset record for an unknown address seen on the network
 * (full page instead of a dialog). After saving, the address's flows are attributed to the new asset.
 */
export default function UnknownEndpointAssetPage() {
  const { ip: rawIp = '' } = useParams();
  const ip = decodeURIComponent(rawIp);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [linking, setLinking] = useState(false);
  return (
    <RecordFormPage resource="assets" fields={ASSET_FORM} title={`Create asset for ${ip}`} submitLabel="Create asset" backTo={BACK}
      crumbs={[{ title: 'Unknown endpoints', path: BACK }, { title: ip }]}
      description="The new asset starts as unidentified until it is reviewed and approved as managed. Its flows are attributed to it automatically."
      initial={{ name: `Unknown ${ip}`, ip_addresses: [ip], site_id: params.get('site') || undefined, management_status: 'unidentified', criticality: 'unknown' }}
      sections={[
        { title: 'Identity', description: 'What the device is. IP address is never used as identity.', fields: ['name', 'hostname', 'category_id', 'criticality', 'operational_role', 'safety_relevant', 'management_status'] },
        { title: 'Location', fields: ['site_id', 'plant_id', 'area_id', 'zone_id'] },
        { title: 'Technical', fields: ['vendor', 'model', 'firmware', 'os', 'serial_number', 'ip_addresses', 'mac_addresses', 'protocols'] },
        { title: 'Ownership', fields: ['owner_id', 'backup_owner_id'] },
        { title: 'Notes', fields: ['tags', 'description'] },
      ]}
      transform={(v) => ({ ...v, discovery_source: 'Analyst — unknown connection review', id_confidence: 40 })}
      onSaved={async (row) => {
        if (linking) return;
        setLinking(true);
        try {
          const r = await post<{ linked: number }>('/network/unknown-endpoints/link', { ip, asset_id: row.id, add_ip: false, note: 'Asset created from unknown connection review' });
          toast.success(`${row.ref} created and ${r.linked} flow(s) attributed`);
        } catch (e: any) { toast.warning(`${row.ref} created, but flows could not be attributed: ${e.message}`); }
        finally { setLinking(false); invalidate('network_flows', 'assets'); navigate(BACK); }
      }} />
  );
}
