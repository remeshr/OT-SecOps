import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import type { FormField } from '@/components/app/record-form';
import { Notice } from '@/modules/threats/common';

/** Shown on every Access Management page: OT system access ≠ OT Security Operations application access. */
export function OtAccessNotice({ extra }: { extra?: React.ReactNode }) {
  const { can } = useAuth();
  return (
    <Notice tone="neutral" icon={<KeyRound />} title="OT system access — not OT Security Operations users">
      This area governs accounts and access on plant systems (PLCs, HMIs, historians, OT domains, remote-access gateways). OT Security Operations records the inventory, reviews and authorisation decisions;
      provisioning and removal are done in the target system or a connected PAM platform.{' '}
      {can('admin:read') ? <>Access to OT Security Operations itself is managed in <Link className="underline" to="/admin/users">Administration › Users</Link>.</> : 'Access to OT Security Operations itself is managed by your administrators.'}
      {extra}
    </Notice>
  );
}

export interface AccessOverview {
  accounts: { accounts: number; dormant: number; privileged_without_mfa: number; recert_overdue: number; shared_default: number; unowned: number; pending_revocation: number };
  requests: { pending: number; active_elevations: number; active_vendor: number; expiring_soon: number };
  vendors: { active: number; expiring: number; expired_still_active: number; no_mfa: number };
  mfa: { label: string; value: number }[];
  sessions: { total: number; recorded: number; platforms: number; flagged: number; latest?: string };
}
export const useAccessOverview = () => useQuery({ queryKey: ['r', 'access_requests', 'overview'], queryFn: () => get<AccessOverview>('/access/overview'), refetchInterval: 120_000 });

export const ACCOUNT_FORM: FormField[] = [
  { key: 'username', required: true }, { key: 'display_name' },
  { key: 'account_type', required: true }, { key: 'privilege', required: true },
  { key: 'system', placeholder: 'e.g. ASH-HMI-01, OT.LOCAL domain, Historian' }, { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
  { key: 'owner_id', label: 'Accountable owner' }, { key: 'mfa_status' },
  { key: 'asset_ids', label: 'Linked assets', kind: 'multiref', resource: 'assets', wide: true },
  { key: 'last_used_at' }, { key: 'password_last_changed' },
  { key: 'next_recertification' }, { key: 'source', placeholder: 'e.g. AD export, manual inventory' },
];

export const REQUEST_FORM = (type?: string): FormField[] => [
  { key: 'request_type', required: true },
  { key: 'requester_name', label: 'Person needing access', required: true },
  { key: 'privilege' },
  { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
  { key: 'vendor_identity_id', label: 'Vendor identity', hidden: (v) => (v.request_type ?? type) !== 'vendor_remote' },
  { key: 'ot_account_id', label: 'OT account', hidden: (v) => (v.request_type ?? type) === 'vendor_remote' },
  { key: 'asset_ids', label: 'Assets in scope', kind: 'multiref', resource: 'assets', wide: true },
  { key: 'starts_at', label: 'Access starts', help: 'Privileged and vendor access must be time-limited.' },
  { key: 'ends_at', label: 'Access ends', help: 'Maximum 30 days after the start.' },
  { key: 'justification', kind: 'textarea', required: true, wide: true, help: 'Why the access is needed and what will be done (reference the change or work order).' },
];

export const VENDOR_FORM: FormField[] = [
  { key: 'vendor', required: true }, { key: 'name', label: 'Person', required: true }, { key: 'email' },
  { key: 'sponsor_id', label: 'Internal sponsor', required: true, help: 'Accountable for the vendor’s access and its periodic review.' },
  { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } }, { key: 'access_method', placeholder: 'e.g. Secure remote-access gateway with MFA' },
  { key: 'mfa_status' }, { key: 'access_expires', required: true, help: 'Re-approval at least yearly.' }, { key: 'nda_on_file', label: 'NDA / contract on file' },
  { key: 'asset_ids', label: 'Assets in approved scope', kind: 'multiref', resource: 'assets', wide: true },
  { key: 'approved_scope', kind: 'textarea', wide: true, help: 'What the vendor may do, on which systems, and under which conditions (e.g. supervised sessions only).' },
];
export const ROLE_FORM: FormField[] = [
  { key: 'name', required: true }, { key: 'system', required: true, placeholder: 'e.g. Siemens WinCC (ASH-HMI-01)' }, { key: 'privilege', required: true },
  { key: 'member_count', label: 'Members (as recorded in the system)' }, { key: 'owner_id', label: 'Role owner' },
  { key: 'permissions', kind: 'tags', wide: true, placeholder: 'Change setpoints, Acknowledge alarms, Download program' }, { key: 'description', wide: true },
];
export const isoIn = (days: number, from = new Date()) => new Date(from.getTime() + days * 86400_000).toISOString();
