import type { LayoutItem } from './types';

export interface Preset { key: string; name: string; description: string; layout: LayoutItem[] }

export const PRESETS: Preset[] = [
  {
    key: 'executive', name: 'Executive / CISO', description: 'Posture, risk, compliance and business-level exposure.',
    layout: [
      { widget: 'posture', size: 'lg' }, { widget: 'compliance', size: 'sm' },
      { widget: 'risk_heatmap', size: 'md' }, { widget: 'top_exposed', size: 'md' },
      { widget: 'vuln_ageing', size: 'md' }, { widget: 'backups', size: 'md' },
      { widget: 'alerts_trend', size: 'lg' }, { widget: 'approvals', size: 'sm' },
      { widget: 'ai_summary', size: 'xl' },
    ],
  },
  {
    key: 'secops', name: 'OT Security Operations', description: 'Detection, triage, network behaviour and exposure.',
    layout: [
      { widget: 'alerts_trend', size: 'lg' }, { widget: 'activity', size: 'sm' },
      { widget: 'network', size: 'md' }, { widget: 'top_exposed', size: 'md' },
      { widget: 'config_changes', size: 'md' }, { widget: 'advisories', size: 'md' },
      { widget: 'vuln_ageing', size: 'md' }, { widget: 'approvals', size: 'md' },
      { widget: 'ai_summary', size: 'xl' },
    ],
  },
  {
    key: 'plant', name: 'Plant Operations', description: 'Maintenance, backups, configuration and change at your sites.',
    layout: [
      { widget: 'maintenance', size: 'md' }, { widget: 'backups', size: 'md' },
      { widget: 'config_changes', size: 'md' }, { widget: 'patch_status', size: 'md' },
      { widget: 'alerts_trend', size: 'lg' }, { widget: 'approvals', size: 'sm' },
      { widget: 'asset_distribution', size: 'md' }, { widget: 'activity', size: 'md' },
    ],
  },
  {
    key: 'vuln', name: 'Vulnerability & Patch Management', description: 'Findings, ageing, advisories and the update pipeline.',
    layout: [
      { widget: 'vuln_ageing', size: 'lg' }, { widget: 'advisories', size: 'sm' },
      { widget: 'patch_status', size: 'md' }, { widget: 'top_exposed', size: 'md' },
      { widget: 'maintenance', size: 'md' }, { widget: 'approvals', size: 'md' },
      { widget: 'risk_heatmap', size: 'md' }, { widget: 'asset_distribution', size: 'md' },
    ],
  },
  {
    key: 'compliance', name: 'Compliance & Risk', description: 'Control assessment progress, risk and recovery assurance.',
    layout: [
      { widget: 'compliance', size: 'lg' }, { widget: 'approvals', size: 'sm' },
      { widget: 'risk_heatmap', size: 'md' }, { widget: 'backups', size: 'md' },
      { widget: 'posture', size: 'xl' },
      { widget: 'config_changes', size: 'md' }, { widget: 'activity', size: 'md' },
    ],
  },
];

const ROLE_PRESET: Record<string, string> = { ciso: 'executive', org_admin: 'executive', analyst: 'secops', plant_engineer: 'plant', vuln_manager: 'vuln', auditor: 'compliance', change_approver: 'plant', viewer: 'plant' };
export const presetForRole = (role?: string) => PRESETS.find((p) => p.key === ROLE_PRESET[role ?? '']) ?? PRESETS[0];
export const getPreset = (key?: string | null) => PRESETS.find((p) => p.key === key);
