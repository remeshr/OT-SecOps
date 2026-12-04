import { Cpu, HardDrive, Package, PackageCheck, ShieldAlert, ShieldCheck } from 'lucide-react';
import { humanize } from '@/lib/format';
import { Pill, StatusBadge } from '@/components/app/status';

export const UPDATE_TYPES = [
  { value: 'os_patch', label: 'OS patches', icon: HardDrive },
  { value: 'application_update', label: 'Application updates', icon: Package },
  { value: 'firmware', label: 'Firmware', icon: Cpu },
  { value: 'vendor_package', label: 'Vendor packages', icon: PackageCheck },
] as const;
export const updateTypeLabel = (t?: string | null) => UPDATE_TYPES.find((u) => u.value === t)?.label.replace(/s$/, '') ?? humanize(t);

export interface PatchRow {
  id: string; ref: string; patch_identifier: string; title: string; vendor: string; update_type: string; products: string[]; applicable_versions?: string; target_version?: string;
  severity: string; advisory_id?: string; advisory_code?: string; release_date?: string; package_source?: string; integrity_status: string; checksum?: string; prerequisites?: string;
  reboot_required?: boolean | null; downtime_minutes?: number | null; vendor_guidance?: string; vendor_qualified: string; compatibility_status: string; test_status: string;
  deployment_method: string; approval_status: string; lifecycle: string; owner_id?: string; owner_name?: string; site_id?: string; affected_asset_count: number; installed_count: number; vuln_count: number;
  created_at: string; updated_at: string;
}

/**
 * Deployment readiness. An update is never shown as safe to deploy by default: it is only "validated" once compatibility
 * evidence exists (compatible / compatible with conditions) AND a test passed and was signed off.
 */
export function readiness(compatibility?: string | null, test?: string | null) {
  if (compatibility === 'incompatible' || test === 'failed') return 'blocked' as const;
  if ((compatibility === 'compatible' || compatibility === 'compatible_with_conditions') && test === 'passed') return compatibility === 'compatible' ? 'validated' as const : 'conditional' as const;
  return 'not_validated' as const;
}

export function PatchReadiness({ compatibility, test }: { compatibility?: string | null; test?: string | null }) {
  const r = readiness(compatibility, test);
  if (r === 'validated') return <Pill tone="good" icon={<ShieldCheck aria-hidden />} title="Compatibility evidence recorded and test passed. Deployment still requires an approved change plan.">Validated</Pill>;
  if (r === 'conditional') return <Pill tone="warn" icon={<ShieldCheck aria-hidden />} title="Validated with conditions — read the test findings before planning.">Validated with conditions</Pill>;
  if (r === 'blocked') return <Pill tone="bad" icon={<ShieldAlert aria-hidden />} title="Incompatible or failed testing — do not deploy.">Blocked</Pill>;
  return <Pill tone="neutral" icon={<ShieldAlert aria-hidden />} title="No compatibility evidence and passed test yet. Never assume an update is safe for OT assets.">Not validated</Pill>;
}

export function IntegrityBadge({ value }: { value?: string | null }) {
  if (value === 'verified') return <StatusBadge value="verified" label="Checksum verified" />;
  if (value === 'failed') return <StatusBadge value="failed" label="Integrity failed" />;
  return <StatusBadge value="pending" label="Unverified" tone="warn" />;
}

export const DEP_ACTIVE = ['queued', 'running', 'paused'];
