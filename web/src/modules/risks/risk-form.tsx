import { useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, put } from '@/lib/api';
import { EnumSelect, RefSelect } from '@/components/app/pickers';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { type RiskModel, DEFAULT_MODEL, useRiskModel } from './api';
import { RISK_CATEGORIES } from './components';

const scoreField = (key: string, labels: string[], label: string, required = false): FormField => ({
  key, label, required,
  kind: 'custom',
  render: (v, set) => (
    <EnumSelect id={`f-risks-${key}`} value={v === null || v === undefined ? null : String(v)} onChange={(x) => set(x === null ? null : Number(x))} allowEmpty={!required}
      options={labels.map((l, i) => ({ value: String(i + 1), label: `${i + 1} · ${l}` }))} placeholder="Select…" />
  ),
});
const impactField = (key: string, label: string): FormField => ({
  key, label, kind: 'custom',
  render: (v, set) => (
    <EnumSelect id={`f-risks-${key}`} value={v === null || v === undefined ? null : String(v)} onChange={(x) => set(x === null ? null : Number(x))} allowEmpty
      options={['0 · None', '1 · Minimal', '2 · Minor', '3 · Moderate', '4 · Major', '5 · Severe'].map((l, i) => ({ value: String(i), label: l }))} placeholder="Not assessed" />
  ),
});

export function riskFormFields(model: RiskModel = DEFAULT_MODEL, withAssets = true): FormField[] {
  return [
    { key: 'title', required: true, wide: true },
    { key: 'statement', label: 'Risk statement', required: true, wide: true, placeholder: 'If <threat> exploits <weakness>, then <consequence> to <asset/process>.' },
    { key: 'category', required: true, options: RISK_CATEGORIES },
    { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
    { key: 'threat_scenario', wide: true },
    scoreField('likelihood', model.likelihood, 'Inherent likelihood', true),
    scoreField('impact', model.impact, 'Inherent impact', true),
    { key: 'existing_controls', wide: true },
    scoreField('residual_likelihood', model.likelihood, 'Residual likelihood'),
    scoreField('residual_impact', model.impact, 'Residual impact'),
    impactField('safety_impact', 'Safety impact'),
    impactField('production_impact', 'Production impact'),
    impactField('environmental_impact', 'Environmental impact'),
    impactField('business_impact', 'Business impact'),
    { key: 'owner_id', label: 'Risk owner' },
    { key: 'review_date' },
    { key: 'treatment', options: ['undecided', 'mitigate', 'transfer', 'avoid'], help: 'Acceptance is requested from the risk page and requires multi-stage approval.' },
    ...(withAssets ? [{
      key: 'asset_ids', label: 'Related assets', wide: true, kind: 'custom' as const,
      render: (v: any, set: (x: any) => void) => <RefSelect id="f-risks-asset_ids" resource="assets" multiple value={v ?? []} onChange={set} placeholder="Select affected assets" />,
    }] : []),
  ];
}

const RISK_SECTIONS: FormSectionSpec[] = [
  { title: 'Risk identification', description: 'What could happen, to which process or assets, and why.', fields: ['title', 'statement', 'category', 'site_id', 'threat_scenario', 'asset_ids'] },
  { title: 'Inherent risk', description: 'Likelihood and impact before existing controls, on the organisation’s configured scales.', fields: ['likelihood', 'impact'] },
  { title: 'Existing controls & residual risk', description: 'Residual risk is unknown until existing controls are assessed.', fields: ['existing_controls', 'residual_likelihood', 'residual_impact'] },
  { title: 'Operational impact', description: '0 = none, 5 = severe. A safety impact at or above the review threshold requires a qualified safety review.', fields: ['safety_impact', 'production_impact', 'environmental_impact', 'business_impact'] },
  { title: 'Ownership & treatment', fields: ['owner_id', 'review_date', 'treatment'] },
];

/**
 * /risks/new and /risks/:id/edit — create or edit a risk on a full page.
 * Related assets (new risks only) are saved through the risk asset endpoint after the risk is created.
 */
export function RiskFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const model = useRiskModel().data ?? DEFAULT_MODEL;
  const assetsRef = useRef<string[] | undefined>(undefined);
  return (
    <RecordFormPage resource="risks" id={id} fields={riskFormFields(model, !id)} sections={RISK_SECTIONS}
      title={id ? undefined : 'New risk'}
      description="Scores use the organisation’s configured likelihood and impact scales. A safety impact at or above the review threshold requires a qualified safety review."
      initial={id ? undefined : { treatment: 'undecided' }}
      backTo={id ? `/risks/${id}` : '/risks'}
      crumbs={[{ title: id ? 'Edit' : 'New risk' }]}
      submitLabel={id ? 'Save changes' : 'Create risk'}
      transform={(v) => { const { asset_ids, ...rest } = v; assetsRef.current = asset_ids; return rest; }}
      onSaved={async (row) => {
        if (!id && assetsRef.current?.length) {
          try { await put(`/risks/${row.id}/assets`, { assetIds: assetsRef.current }); qc.invalidateQueries({ queryKey: ['r', 'risks'] }); }
          catch (e) { toast.error(`Risk saved, but assets could not be linked: ${errorMessage(e)}`); }
        }
        navigate(`/risks/${row.id}`);
      }} />
  );
}
