import { Navigate, useSearchParams } from 'react-router-dom';
import { Pill, StatusBadge } from '@/components/app/status';
import { GitCompareArrows, ShieldCheck, ShieldX } from 'lucide-react';

export interface ConfigItemRow {
  id: string; ref: string; name: string; asset_id: string; asset_ref: string; asset_name: string; criticality: string; site_id?: string; site_name?: string; config_type: string;
  collection_source: string; current_version: number; last_collected_at?: string; baseline_id?: string; baseline_name?: string; drift_status: string; compliance_score?: number | null;
  backup_available: boolean; restore_procedure?: string; owner_id?: string; owner_name?: string; created_at: string; updated_at: string;
}

export function DriftBadge({ value }: { value?: string | null }) {
  if (value === 'compliant') return <Pill tone="good" icon={<ShieldCheck aria-hidden />}>No drift</Pill>;
  if (value === 'drifted') return <Pill tone="bad" icon={<GitCompareArrows aria-hidden />}>Drifted</Pill>;
  if (value === 'exception') return <Pill tone="warn" icon={<ShieldX aria-hidden />}>Exception</Pill>;
  return <StatusBadge value={null} label="Unknown" />;
}

export function CheckResult({ value }: { value: string }) {
  if (value === 'pass') return <StatusBadge value="passed" label="Pass" />;
  if (value === 'fail') return <StatusBadge value="failed" label="Fail" />;
  if (value === 'exception') return <StatusBadge value="exception" label="Exception" />;
  return <StatusBadge value="unknown" label="Not evaluated" />;
}

export function AuthorisationBadge({ value }: { value?: string }) {
  if (value === 'authorised') return <StatusBadge value="authorised" label="Authorised" />;
  if (value === 'unauthorised') return <StatusBadge value="unauthorised" label="Unauthorised" />;
  return <StatusBadge value="unknown" label="Not determined" />;
}

/**
 * Forwards legacy `?create=1` links (header Create menu, cross-module links) to the dedicated create page,
 * keeping any other query params as prefill. Returns an element to render, or null.
 */
export function useCreateRedirect(to: string) {
  const [params] = useSearchParams();
  if (params.get('create') !== '1') return null;
  const rest = new URLSearchParams(params);
  rest.delete('create');
  const q = rest.toString();
  return <Navigate to={q ? `${to}?${q}` : to} replace />;
}
