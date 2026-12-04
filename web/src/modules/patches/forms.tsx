/**
 * Full-page create/edit forms for the Patch management module (replace the former pop-up dialogs).
 * Routes: /patches/new, /patches/:id/edit, /patches/advisories/new, /patches/testing/new|:id/edit,
 * /patches/windows/new|:id/edit, /patches/rollback/new|:id/edit.
 */
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { Notice } from '../vulnerabilities/kit';

// ---------------------------------------------------------------------------------------------- Updates

const PATCH_CREATE: FormField[] = [
  { key: 'title', required: true, wide: true }, { key: 'patch_identifier', required: true, help: 'Vendor KB, package or release identifier' }, { key: 'vendor', required: true },
  { key: 'update_type', required: true }, { key: 'severity' }, { key: 'target_version' }, { key: 'applicable_versions' }, { key: 'products', kind: 'tags', wide: true },
  { key: 'advisory_id', label: 'Vendor advisory' }, { key: 'release_date' }, { key: 'package_source', wide: true }, { key: 'checksum', wide: true, help: 'SHA-256 published by the vendor. Integrity stays “unverified” until checked.' },
  { key: 'integrity_status' }, { key: 'reboot_required' }, { key: 'downtime_minutes' }, { key: 'vendor_qualified' }, { key: 'deployment_method' }, { key: 'owner_id', label: 'Owner' },
  { key: 'prerequisites', wide: true }, { key: 'vendor_guidance', wide: true },
];
const PATCH_EDIT: FormField[] = [
  { key: 'title', required: true, wide: true }, { key: 'patch_identifier', required: true }, { key: 'vendor', required: true }, { key: 'update_type', required: true }, { key: 'severity' },
  { key: 'target_version', help: 'Changing the package version, checksum or source invalidates approvals bound to it.' }, { key: 'applicable_versions' }, { key: 'products', kind: 'tags', wide: true },
  { key: 'release_date' }, { key: 'package_source', wide: true }, { key: 'checksum', wide: true }, { key: 'integrity_status' }, { key: 'reboot_required' }, { key: 'downtime_minutes' },
  { key: 'vendor_qualified' }, { key: 'deployment_method' }, { key: 'lifecycle', help: 'Approval for deployment requires compatibility evidence.' }, { key: 'owner_id', label: 'Owner' },
  { key: 'prerequisites', wide: true }, { key: 'vendor_guidance', wide: true },
];
const PATCH_SECTIONS: FormSectionSpec[] = [
  { title: 'Identity', description: 'What the update is and who is accountable for it.', fields: ['title', 'patch_identifier', 'vendor', 'update_type', 'severity', 'advisory_id', 'release_date', 'lifecycle', 'owner_id'] },
  { title: 'Package & integrity', description: 'Versions, applicability and the vendor-published checksum.', fields: ['target_version', 'applicable_versions', 'products', 'package_source', 'checksum', 'integrity_status'] },
  { title: 'Operational considerations', description: 'Downtime, reboot and deployment method used to plan the change.', fields: ['reboot_required', 'downtime_minutes', 'vendor_qualified', 'deployment_method', 'prerequisites', 'vendor_guidance'] },
];

export function PatchFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  if (!can('patches:write')) return <NoAccess title={id ? 'Edit update' : 'Add update'} perm="patches:write" />;
  return id ? (
    <RecordFormPage resource="patches" id={id} fields={PATCH_EDIT} sections={PATCH_SECTIONS} backTo={`/patches/${id}`}
      crumbs={[{ title: 'Patch Inventory', path: '/patches' }, { title: 'Edit' }]} onSaved={() => navigate(`/patches/${id}`)} />
  ) : (
    <RecordFormPage resource="patches" fields={PATCH_CREATE} sections={PATCH_SECTIONS} title="Add update" backTo="/patches" submitLabel="Add update"
      description="New updates start as “available” and not validated. Approval for deployment requires compatibility evidence."
      crumbs={[{ title: 'Patch Inventory', path: '/patches' }, { title: 'New' }]}
      initial={{ update_type: 'os_patch', severity: 'medium', integrity_status: 'unverified', vendor_qualified: 'unknown', deployment_method: 'manual' }}
      onSaved={(row) => navigate(`/patches/${row.id}`)} />
  );
}

// ---------------------------------------------------------------------------------------------- Advisories

const ADVISORY_FORM: FormField[] = [
  { key: 'advisory_id', label: 'Advisory ID', required: true }, { key: 'vendor', required: true }, { key: 'title', required: true, wide: true }, { key: 'severity', required: true },
  { key: 'published_at', required: true }, { key: 'source', required: true, placeholder: 'e.g. Vendor PSIRT, CISA ICS advisory' }, { key: 'url', wide: true },
  { key: 'products', kind: 'tags', wide: true }, { key: 'cves', kind: 'tags', wide: true }, { key: 'summary', wide: true },
];

export function AdvisoryFormPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  if (!can('vulns:write')) return <NoAccess title="Add vendor advisory" perm="vulns:write" />;
  return (
    <RecordFormPage resource="vendor_advisories" fields={ADVISORY_FORM} title="Add vendor advisory" submitLabel="Add advisory" backTo="/patches/advisories"
      description="Advisories are matched against the asset inventory. Matches are evidence for findings — review each advisory for applicability."
      crumbs={[{ title: 'Vendor Advisories', path: '/patches/advisories' }, { title: 'New' }]}
      sections={[
        { title: 'Advisory', description: 'Identifier, publisher and severity as published.', fields: ['advisory_id', 'vendor', 'title', 'severity', 'published_at', 'source', 'url'] },
        { title: 'Scope', description: 'Affected products and vulnerability identifiers used for matching.', fields: ['products', 'cves', 'summary'] },
      ]}
      initial={{ severity: 'high', published_at: new Date().toISOString() }}
      onSaved={(row) => navigate(`/patches/advisories/${row.id}`)} />
  );
}

// ---------------------------------------------------------------------------------------------- Compatibility tests

const TEST_FORM: FormField[] = [
  { key: 'patch_id', label: 'Update', required: true, wide: true }, { key: 'environment', required: true, placeholder: 'e.g. Northfield lab rack, vendor lab, virtual staging' },
  { key: 'tested_by', label: 'Tester' }, { key: 'target_equivalence', wide: true, help: 'How closely the test system matches production (hardware, firmware, project, I/O).' },
  { key: 'dependencies', wide: true }, { key: 'test_plan', wide: true }, { key: 'outcome' }, { key: 'tested_at' },
  { key: 'findings', label: 'Findings / evidence', wide: true, help: 'Required before sign-off. Attach files via the update’s evidence tab.' },
];
const TEST_SECTIONS: FormSectionSpec[] = [
  { title: 'Update & environment', description: 'What was tested, where, and how closely the test system matches production.', fields: ['patch_id', 'environment', 'tested_by', 'target_equivalence', 'dependencies'] },
  { title: 'Plan & outcome', description: 'Independent sign-off happens on the test record once it is completed.', fields: ['test_plan', 'outcome', 'tested_at', 'findings'] },
];

export function TestFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const patch = params.get('patch') ?? undefined;
  if (!can('patches:write')) return <NoAccess title="Record compatibility test" perm="patches:write" />;
  const back = patch && !id ? `/patches/${patch}` : '/patches/testing';
  return (
    <RecordFormPage resource="patch_tests" id={id} fields={TEST_FORM} sections={TEST_SECTIONS} backTo={back}
      title={id ? undefined : 'Record compatibility test'} submitLabel={id ? 'Save changes' : 'Record test'}
      crumbs={[{ title: 'Compatibility & Testing', path: '/patches/testing' }, { title: id ? 'Edit' : 'New' }]}
      initial={id ? undefined : { patch_id: patch, outcome: 'planned' }}
      onSaved={() => navigate(back)} />
  );
}

// ---------------------------------------------------------------------------------------------- Maintenance windows

const WINDOW_FORM: FormField[] = [
  { key: 'title', required: true, wide: true }, { key: 'site_id', label: 'Site', required: true, refFilters: { kind: ['site', 'plant', 'area'] } }, { key: 'kind', required: true },
  { key: 'starts_at', required: true, help: 'Entered in your local time; displayed in the site timezone too.' }, { key: 'ends_at', required: true }, { key: 'status' }, { key: 'owner_id', label: 'Owner' },
  { key: 'production_constraints', wide: true, placeholder: 'e.g. Line 2 down only; no work on boiler B-1; SIS bypass not permitted' },
];
const WINDOW_SECTIONS: FormSectionSpec[] = [
  { title: 'Window', description: 'Maintenance windows allow work; blackouts forbid it; shutdowns are planned production stops.', fields: ['title', 'site_id', 'kind', 'status', 'owner_id'] },
  { title: 'Timing & constraints', fields: ['starts_at', 'ends_at', 'production_constraints'] },
];

export function WindowFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  if (!can('tasks:write')) return <NoAccess title={id ? 'Edit maintenance window' : 'New maintenance window'} perm="tasks:write" />;
  return (
    <RecordFormPage resource="maintenance_windows" id={id} fields={WINDOW_FORM} sections={WINDOW_SECTIONS} backTo="/patches/windows"
      title={id ? undefined : 'New maintenance window'} submitLabel={id ? 'Save changes' : 'Create window'}
      description={id ? 'Deployments and assessments in this window re-check it at execution time (must be open and must not overlap a blackout).' : undefined}
      crumbs={[{ title: 'Maintenance Windows', path: '/patches/windows' }, { title: id ? 'Edit' : 'New' }]}
      initial={id ? undefined : { kind: 'maintenance', status: 'proposed' }}
      onSaved={() => navigate('/patches/windows')} />
  );
}

// ---------------------------------------------------------------------------------------------- Rollback plans

const ROLLBACK_FORM: FormField[] = [
  { key: 'title', required: true, wide: true }, { key: 'patch_id', label: 'Update' }, { key: 'rollback_supported', required: true },
  { key: 'prerequisites', wide: true, help: 'Firmware downgrade is not assumed possible: document vendor support, saved images and licences.' },
  { key: 'steps', label: 'Recovery steps', wide: true }, { key: 'verification_criteria', wide: true }, { key: 'estimated_minutes' }, { key: 'engineer_id', label: 'Responsible engineer' },
  { key: 'last_validated' }, { key: 'status' },
];
const ROLLBACK_SECTIONS: FormSectionSpec[] = [
  { title: 'Plan', description: 'Whether rollback is supported for this update and who is responsible.', fields: ['title', 'patch_id', 'rollback_supported', 'status', 'engineer_id', 'estimated_minutes', 'last_validated'] },
  { title: 'Recovery procedure', description: 'Prerequisites, steps and how to verify the system is back to its known-good state.', fields: ['prerequisites', 'steps', 'verification_criteria'] },
];

export function RollbackFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  if (!can('patches:write')) return <NoAccess title={id ? 'Edit rollback plan' : 'New rollback plan'} perm="patches:write" />;
  return (
    <RecordFormPage resource="rollback_plans" id={id} fields={ROLLBACK_FORM} sections={ROLLBACK_SECTIONS} backTo="/patches/rollback"
      title={id ? undefined : 'New rollback plan'} submitLabel={id ? 'Save changes' : 'Create rollback plan'}
      crumbs={[{ title: 'Rollback Plans', path: '/patches/rollback' }, { title: id ? 'Edit' : 'New' }]}
      initial={id ? undefined : { rollback_supported: 'unknown', status: 'draft', patch_id: params.get('patch') ?? undefined }}
      onSaved={() => navigate('/patches/rollback')} />
  );
}

// ----------------------------------------------------------------------------------------------

function NoAccess({ title, perm }: { title: string; perm: string }) {
  return <Page title={title}><Notice tone="warn">This action requires {perm}.</Notice></Page>;
}
