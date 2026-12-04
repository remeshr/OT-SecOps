import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useRecord } from '@/hooks/use-resource';
import { RecordFormPage } from '@/components/app/form-page';
import { PageSkeleton } from '@/components/app/states';
import { Notice } from '@/modules/threats/common';
import { ACCOUNT_FORM, isoIn, REQUEST_FORM, ROLE_FORM, VENDOR_FORM } from './shared';

/** Create / edit pages for Access Management records (replace the former pop-up forms). */

const ACCOUNT_SECTIONS = [
  { title: 'Account', description: 'The account as it exists on the OT system.', fields: ['username', 'display_name', 'account_type', 'privilege', 'system', 'site_id'] },
  { title: 'Ownership & security', fields: ['owner_id', 'mfa_status', 'last_used_at', 'password_last_changed'] },
  { title: 'Scope & review', fields: ['asset_ids', 'next_recertification', 'source'] },
];

export function AccountFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="ot_accounts" id={id} fields={ACCOUNT_FORM} sections={ACCOUNT_SECTIONS}
      title={id ? undefined : 'Add OT account'}
      description={id ? undefined : 'Record an account that exists on an OT system. This does not create the account on the system.'}
      initial={id ? undefined : { account_type: 'local', privilege: 'operator', mfa_status: 'unknown', status: 'active' }}
      backTo={id ? `/access/accounts/${id}` : '/access/accounts'}
      crumbs={[{ title: 'OT Accounts', path: '/access/accounts' }, { title: id ? 'Edit' : 'New account' }]}
      submitLabel={id ? 'Save changes' : 'Add account'}
      onSaved={(row) => navigate(`/access/accounts/${row.id}`)} />
  );
}

const REQUEST_SECTIONS = [
  { title: 'Who and what', description: 'The person needing access and the privilege requested.', fields: ['request_type', 'requester_name', 'privilege', 'vendor_identity_id', 'ot_account_id', 'site_id'] },
  { title: 'Scope & time window', description: 'Privileged and vendor access must have a start and end no more than 30 days apart.', fields: ['asset_ids', 'starts_at', 'ends_at'] },
  { title: 'Justification', fields: ['justification'] },
];

const requestListPath = (type?: string) => (type === 'privileged' ? '/access/privileged' : '/access/requests');

export function RequestFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const rec = useRecord<{ request_type: string; status: string; ref: string }>('access_requests', id);
  if (id && rec.isLoading) return <PageSkeleton />;
  const type = id ? rec.data?.data.request_type : params.get('type') ?? undefined;
  const start = new Date(Math.ceil(Date.now() / 3600_000) * 3600_000);
  const pending = id && rec.data?.data.status === 'pending';
  return (
    <RecordFormPage resource="access_requests" id={id} fields={REQUEST_FORM(type)} sections={REQUEST_SECTIONS}
      title={id ? `Edit ${rec.data?.data.ref ?? 'request'}` : type === 'privileged' ? 'Request time-limited privileged access' : 'New OT access request'}
      description={id ? undefined : 'Saved as a draft; submit it for approval from the request.'}
      initial={id ? undefined : {
        request_type: type ?? 'privileged', privilege: (type ?? 'privileged') === 'privileged' ? 'engineer' : undefined,
        vendor_identity_id: params.get('vendor_identity_id') ?? undefined, ot_account_id: params.get('ot_account_id') ?? undefined,
        starts_at: start.toISOString(), ends_at: isoIn(1, start),
      }}
      backTo={id ? `${requestListPath(type)}?request=${id}` : requestListPath(type)}
      crumbs={[{ title: type === 'privileged' ? 'Privileged Access' : 'Access Requests', path: requestListPath(type) }, { title: id ? 'Edit' : 'New request' }]}
      submitLabel={id ? 'Save changes' : 'Save draft'}
      aside={pending ? <Notice tone="warn" title="Pending approval">Changing assets, privilege or the time window invalidates the pending approval; resubmit afterwards.</Notice> : undefined}
      onSaved={(row) => navigate(`${requestListPath(row.request_type ?? type)}?request=${row.id}`)} />
  );
}

const VENDOR_SECTIONS = [
  { title: 'Identity', fields: ['vendor', 'name', 'email', 'sponsor_id', 'site_id'] },
  { title: 'Access controls', fields: ['access_method', 'mfa_status', 'access_expires', 'nda_on_file'] },
  { title: 'Approved scope', description: 'Each remote-access window still needs an access request.', fields: ['asset_ids', 'approved_scope'] },
];

export function VendorFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="vendor_identities" id={id} fields={VENDOR_FORM} sections={VENDOR_SECTIONS}
      title={id ? 'Edit vendor identity' : 'Add vendor identity'}
      description={id ? undefined : 'Records the identity and its approved scope. Each remote-access window still needs an access request.'}
      initial={id ? undefined : { mfa_status: 'enforced', status: 'active' }}
      backTo={id ? `/access/vendors?vendor=${id}` : '/access/vendors'}
      crumbs={[{ title: 'Vendor Remote Access', path: '/access/vendors' }, { title: id ? 'Edit' : 'New vendor identity' }]}
      submitLabel={id ? 'Save changes' : 'Add vendor identity'}
      onSaved={(row) => navigate(`/access/vendors?vendor=${row.id}`)} />
  );
}

const ROLE_SECTIONS = [
  { title: 'Role', fields: ['name', 'system', 'privilege', 'member_count', 'owner_id'] },
  { title: 'Permissions', description: 'What the role allows on the system.', fields: ['permissions', 'description'] },
];

export function RoleFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="ot_roles" id={id} fields={ROLE_FORM} sections={ROLE_SECTIONS}
      title={id ? undefined : 'Add OT role'}
      description={id ? undefined : 'Documents a role that exists on an OT system. It does not create or change the role on the system.'}
      initial={id ? undefined : { privilege: 'operator' }}
      backTo="/access/roles" crumbs={[{ title: 'Roles & Permissions', path: '/access/roles' }, { title: id ? 'Edit' : 'New role' }]}
      submitLabel={id ? 'Save changes' : 'Add role'}
      onSaved={() => navigate('/access/roles')} />
  );
}
