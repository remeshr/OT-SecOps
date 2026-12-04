import {
  Activity, ArchiveRestore, Boxes, Building2, ClipboardCheck, FileCog, Gauge, KeyRound, Network, Server, ShieldAlert, Siren, TrendingDown, Wrench, Scale, type LucideIcon,
} from 'lucide-react';

export const TYPE_ICON: Record<string, LucideIcon> = {
  executive_posture: Gauge, site_security: Building2, asset_inventory: Boxes, vulnerability_exposure: ShieldAlert, remediation_progress: TrendingDown,
  patch_readiness: Wrench, segmentation: Network, alerts_incidents: Siren, access_reviews: KeyRound, config_drift: FileCog,
  backup_coverage: ArchiveRestore, risk_register: Scale, compliance_evidence: ClipboardCheck, platform_health: Server, dashboard_snapshot: Activity,
};

export interface CategoryPage { key: string; path: string; title: string; description: string; types: string[] }

/** Category pages filter the report cards; a report may appear in several categories. */
export const CATEGORY_PAGES: CategoryPage[] = [
  { key: 'assets', path: '/reports/assets', title: 'Asset Inventory Reports', description: 'Inventory, lifecycle, site posture, configuration and recovery readiness of OT assets.', types: ['asset_inventory', 'site_security', 'config_drift', 'backup_coverage', 'platform_health'] },
  { key: 'vulnerabilities', path: '/reports/vulnerabilities', title: 'Vulnerability Reports', description: 'Exposure, ageing, remediation progress, segmentation and detection activity.', types: ['vulnerability_exposure', 'remediation_progress', 'segmentation', 'alerts_incidents'] },
  { key: 'patches', path: '/reports/patches', title: 'Patch Reports', description: 'Update readiness, compatibility evidence and confirmed deployment outcomes.', types: ['patch_readiness', 'remediation_progress'] },
  { key: 'risks', path: '/reports/risks', title: 'Risk Reports', description: 'Risk register, treatment, executive posture and privileged access exposure.', types: ['risk_register', 'executive_posture', 'access_reviews'] },
  { key: 'compliance', path: '/reports/compliance', title: 'Compliance Reports', description: 'Control assessment coverage, evidence, audit findings and supporting assurance reports. Not a certification.', types: ['compliance_evidence', 'access_reviews', 'config_drift', 'backup_coverage'] },
];

export const GROUPS: { key: string; title: string; types: string[] }[] = [
  { key: 'executive', title: 'Executive & site', types: ['executive_posture', 'site_security'] },
  { key: 'exposure', title: 'Assets, vulnerabilities & patching', types: ['asset_inventory', 'vulnerability_exposure', 'remediation_progress', 'patch_readiness'] },
  { key: 'operations', title: 'Security operations', types: ['segmentation', 'alerts_incidents', 'access_reviews', 'config_drift', 'backup_coverage'] },
  { key: 'governance', title: 'Risk, compliance & platform', types: ['risk_register', 'compliance_evidence', 'platform_health'] },
];

export const PERIOD_OPTIONS = [
  { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }, { value: '90d', label: 'Last 90 days' }, { value: '12m', label: 'Last 12 months' }, { value: 'all', label: 'All time' },
];

export const MODULE_LABEL: Record<string, string> = {
  dashboard: 'Dashboard', assets: 'Assets', vulns: 'Vulnerabilities', patches: 'Patches', network: 'Network', threats: 'Threats', access: 'Access',
  config: 'Configuration', backups: 'Backups', risks: 'Risks', compliance: 'Compliance', integrations: 'Integrations',
};

export const previewPath = (type: string, filters?: Record<string, any>) =>
  `/reports/preview/${type}${filters && Object.keys(filters).length ? `?f=${encodeURIComponent(JSON.stringify(filters))}` : ''}`;
