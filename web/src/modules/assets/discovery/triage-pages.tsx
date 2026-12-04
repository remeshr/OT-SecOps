/**
 * Unknown-asset triage pages (replacing the former pop-up dialogs of the review queue):
 * - /assets/:id/identify — record what a discovered device is
 * - /assets/:id/approve  — approve the device as a managed OT asset
 * Both return to the page the user came from (Discovery review queue or Network › Unknown Connections).
 */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, post } from '@/lib/api';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { FormPage, FormSection, RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { EnumSelect, RefSelect, UserSelect } from '@/components/app/pickers';
import type { FormField } from '@/components/app/record-form';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { DialogField } from '../asset-actions';
import { CRITICALITY_OPTIONS } from '../shared';

export const IDENTIFY_FORM: FormField[] = [
  { key: 'name', required: true },
  { key: 'hostname' },
  { key: 'category_id', label: 'Category' },
  { key: 'vendor' },
  { key: 'model' },
  { key: 'firmware' },
  { key: 'serial_number', help: 'Serial + vendor + model form the identity fingerprint used for reconciliation.' },
  { key: 'mac_addresses', kind: 'tags' },
  { key: 'zone_id', label: 'Zone' },
  { key: 'operational_role', wide: true },
  { key: 'description', wide: true },
];

const IDENTIFY_SECTIONS: FormSectionSpec[] = [
  { title: 'Identity', description: 'What the device is and the role it plays in the process.', fields: ['name', 'hostname', 'category_id', 'operational_role'] },
  { title: 'Hardware & firmware', description: 'Used to build the identity fingerprint and to match vulnerabilities and advisories.', fields: ['vendor', 'model', 'firmware', 'serial_number', 'mac_addresses'] },
  { title: 'Placement', fields: ['zone_id', 'description'] },
];

export function IdentifyAssetPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<any>('assets', id);
  const a = rec.data?.data;
  return (
    <RecordFormPage resource="assets" id={id} fields={IDENTIFY_FORM} sections={IDENTIFY_SECTIONS}
      title={`Identify ${a?.name ?? 'device'}`} submitLabel="Save identification"
      crumbs={[{ title: 'Discovery', path: '/assets/discovery?tab=unknown' }, { title: a?.ref ?? 'Identify' }, { title: 'Identify' }]}
      description={<span className="inline-flex flex-wrap items-center gap-1.5">Record what the device is. It stays in the review queue until approved as managed. Current status: <StatusBadge value={a?.management_status} /></span>}
      onSaved={() => navigate(-1)} />
  );
}

export function ApproveAssetPage() {
  const { id = '' } = useParams();
  const rec = useRecord<any>('assets', id);
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !rec.data) return <Page title="Asset unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  return <ApproveForm key={id} asset={rec.data.data} />;
}

function ApproveForm({ asset }: { asset: any }) {
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [cat, setCat] = useState<string | null>(asset.category_id ?? null);
  const [owner, setOwner] = useState<string | null>(asset.owner_id ?? null);
  const [crit, setCrit] = useState<string | null>(asset.criticality === 'unknown' ? null : asset.criticality ?? null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!cat) { setError('Choose a category before approving the device.'); return; }
    setBusy(true); setError(null);
    try {
      await post(`/assets/${asset.id}/triage`, { action: 'approve', category_id: cat, owner_id: owner ?? undefined, criticality: crit ?? undefined, reason: note || undefined });
      invalidate('assets'); toast.success(`${asset.name} is now managed`); navigate(-1);
    } catch (err) {
      const fe = err instanceof ApiError ? Object.values(err.fieldErrors ?? {}) : [];
      setError([errorMessage(err), ...fe].filter((x, i, a) => x && a.indexOf(x) === i).join(' — '));
    } finally { setBusy(false); }
  };
  return (
    <FormPage title={`Approve ${asset.name} as managed`} crumbs={[{ title: 'Discovery', path: '/assets/discovery?tab=unknown' }, { title: asset.ref ?? asset.name }, { title: 'Approve' }]}
      description="Confirms the device is a legitimate OT asset. It joins the managed inventory with its category, owner and criticality; the decision is recorded as a comment and in the audit log."
      onSubmit={submit} busy={busy} error={error} submitLabel="Approve as managed" disabled={!cat}
      meta={<StatusBadge value={asset.management_status} />}>
      <FormSection title="Classification">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Category" htmlFor="ap-cat" required><RefSelect id="ap-cat" resource="asset_categories" value={cat} onChange={setCat} /></DialogField>
          <DialogField label="Criticality" htmlFor="ap-crit"><EnumSelect id="ap-crit" value={crit} onChange={setCrit} options={CRITICALITY_OPTIONS} allowEmpty /></DialogField>
        </div>
      </FormSection>
      <FormSection title="Accountability">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Primary owner" htmlFor="ap-owner" help="Recommended — unowned assets are flagged in Asset Owners."><UserSelect id="ap-owner" value={owner} onChange={(v) => setOwner(v)} permission="assets:read" /></DialogField>
          <DialogField label="Review note" htmlFor="ap-note"><Textarea id="ap-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Confirmed with line 3 controls engineer" /></DialogField>
        </div>
      </FormSection>
    </FormPage>
  );
}
