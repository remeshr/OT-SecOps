import {
  Activity, Archive, BarChart3, Boxes, Bug, ClipboardCheck, Cpu, DatabaseBackup, FileBarChart2, GitCompareArrows, KeyRound, LayoutDashboard, Network,
  PackageCheck, Plug, Radar, Scale, Settings2, ShieldAlert, Siren, type LucideIcon,
} from 'lucide-react';

export interface NavLeaf {
  title: string;
  path: string;
  /** Additional path prefixes that should mark this item active (e.g. detail pages). */
  match?: string[];
  exact?: boolean;
  description?: string;
  perm?: string;
}
export interface NavModule {
  key: string;
  title: string;
  icon: LucideIcon;
  path: string;
  perm: string;
  badge?: 'approvals' | 'alerts' | 'incidents' | 'my_tasks';
  description: string;
  children: NavLeaf[];
}
export interface NavGroup { title: string; modules: NavModule[] }

export const NAVIGATION: NavGroup[] = [
  {
    title: 'Overview',
    modules: [
      { key: 'dashboard', title: 'Dashboard', icon: LayoutDashboard, path: '/', perm: 'dashboard:read', description: 'Executive and operational security posture', children: [{ title: 'Dashboard', path: '/', exact: true }] },
    ],
  },
  {
    title: 'Assets & Exposure',
    modules: [
      {
        key: 'assets', title: 'OT Asset Management', icon: Cpu, path: '/assets', perm: 'assets:read', description: 'Discover, categorise and own every OT asset',
        children: [
          { title: 'All Assets', path: '/assets', exact: true, match: ['/assets/AST', '/assets/'] },
          { title: 'Asset Discovery', path: '/assets/discovery', match: ['/imports'] },
          { title: 'Sites & Plants', path: '/assets/sites' },
          { title: 'Asset Groups', path: '/assets/groups' },
          { title: 'Asset Categories', path: '/assets/categories' },
          { title: 'Asset Owners', path: '/assets/owners' },
          { title: 'Asset Lifecycle', path: '/assets/lifecycle' },
        ],
      },
      {
        key: 'network', title: 'Network Visibility', icon: Network, path: '/network/map', perm: 'network:read', description: 'Topology, flows, zones and segmentation',
        children: [
          { title: 'Network Map', path: '/network/map' },
          { title: 'Communication Flows', path: '/network/flows' },
          { title: 'Zones & Conduits', path: '/network/zones' },
          { title: 'Network Segmentation', path: '/network/segmentation' },
          { title: 'Unknown Connections', path: '/network/unknown' },
        ],
      },
      {
        key: 'vulns', title: 'Vulnerability Management', icon: Bug, path: '/vulnerabilities', perm: 'vulns:read', description: 'Findings, prioritisation and remediation',
        children: [
          { title: 'All Vulnerabilities', path: '/vulnerabilities', exact: true },
          { title: 'Assessment Jobs', path: '/vulnerabilities/assessments' },
          { title: 'Assessment Policies', path: '/vulnerabilities/policies' },
          { title: 'Affected Assets', path: '/vulnerabilities/affected-assets' },
          { title: 'Risk Prioritisation', path: '/vulnerabilities/prioritisation' },
          { title: 'Remediation Tracking', path: '/vulnerabilities/remediation' },
          { title: 'Exceptions', path: '/vulnerabilities/exceptions' },
        ],
      },
      {
        key: 'patches', title: 'Patch & Update Management', icon: PackageCheck, path: '/patches', perm: 'patches:read', description: 'Validate, approve and deploy updates safely',
        children: [
          { title: 'Patch Inventory', path: '/patches', exact: true },
          { title: 'Available Updates', path: '/patches/available' },
          { title: 'Vendor Advisories', path: '/patches/advisories' },
          { title: 'Compatibility & Testing', path: '/patches/testing' },
          { title: 'Deployment Approvals', path: '/patches/approvals' },
          { title: 'Maintenance Windows', path: '/patches/windows' },
          { title: 'Deployment Status', path: '/patches/deployments' },
          { title: 'Rollback Plans', path: '/patches/rollback' },
        ],
      },
      {
        key: 'config', title: 'Configuration Management', icon: GitCompareArrows, path: '/configuration', perm: 'config:read', description: 'Baselines, drift and configuration backups',
        children: [
          { title: 'Configuration Inventory', path: '/configuration', exact: true },
          { title: 'Secure Baselines', path: '/configuration/baselines' },
          { title: 'Configuration Changes', path: '/configuration/changes' },
          { title: 'Configuration Backups', path: '/configuration/backups' },
          { title: 'Configuration Compliance', path: '/configuration/compliance' },
        ],
      },
    ],
  },
  {
    title: 'Security Operations',
    modules: [
      {
        key: 'threats', title: 'Threat Monitoring', icon: Radar, path: '/threats/alerts', perm: 'threats:read', badge: 'alerts', description: 'Alerts, detections and threat intelligence',
        children: [
          { title: 'Live Alerts', path: '/threats/alerts' },
          { title: 'Detection Rules', path: '/threats/rules' },
          { title: 'Suspicious Activity', path: '/threats/suspicious' },
          { title: 'Protocol Anomalies', path: '/threats/anomalies' },
          { title: 'Threat Intelligence', path: '/threats/intel' },
        ],
      },
      {
        key: 'incidents', title: 'Incident Management', icon: Siren, path: '/incidents', perm: 'incidents:read', badge: 'incidents', description: 'Investigate, respond and recover',
        children: [
          { title: 'All Incidents', path: '/incidents', exact: true },
          { title: 'Investigation Workspace', path: '/incidents/workspace' },
          { title: 'Response Playbooks', path: '/incidents/playbooks' },
          { title: 'Response Approvals', path: '/incidents/approvals' },
          { title: 'Recovery Tracking', path: '/incidents/recovery' },
        ],
      },
      {
        key: 'access', title: 'Access Management', icon: KeyRound, path: '/access/accounts', perm: 'access:read', description: 'OT accounts, privileged and vendor access',
        children: [
          { title: 'OT Accounts', path: '/access/accounts' },
          { title: 'Roles & Permissions', path: '/access/roles' },
          { title: 'Privileged Access', path: '/access/privileged' },
          { title: 'Vendor Remote Access', path: '/access/vendors' },
          { title: 'Access Requests', path: '/access/requests' },
          { title: 'Session Logs', path: '/access/sessions' },
        ],
      },
    ],
  },
  {
    title: 'Governance & Resilience',
    modules: [
      {
        key: 'risks', title: 'Risk Management', icon: Scale, path: '/risks', perm: 'risks:read', description: 'Risk register, impact and treatment',
        children: [
          { title: 'Risk Register', path: '/risks', exact: true },
          { title: 'Asset Criticality', path: '/risks/criticality' },
          { title: 'Safety & Operational Impact', path: '/risks/impact' },
          { title: 'Risk Assessments', path: '/risks/assessments' },
          { title: 'Mitigation Plans', path: '/risks/mitigation' },
          { title: 'Risk Acceptance', path: '/risks/acceptance' },
        ],
      },
      {
        key: 'backups', title: 'Backup & Recovery', icon: DatabaseBackup, path: '/backups/status', perm: 'backups:read', description: 'Backup coverage and verified restores',
        children: [
          { title: 'Backup Policies', path: '/backups/policies' },
          { title: 'Backup Status', path: '/backups/status' },
          { title: 'PLC & Device Backups', path: '/backups/devices' },
          { title: 'Restore Testing', path: '/backups/restore-tests' },
          { title: 'Recovery Plans', path: '/backups/recovery-plans' },
        ],
      },
      {
        key: 'compliance', title: 'Compliance & Audit', icon: ClipboardCheck, path: '/compliance/frameworks', perm: 'compliance:read', description: 'Frameworks, evidence and audits',
        children: [
          { title: 'Frameworks & Controls', path: '/compliance/frameworks', match: ['/compliance/controls'] },
          { title: 'Policies & Procedures', path: '/compliance/policies' },
          { title: 'Evidence', path: '/compliance/evidence' },
          { title: 'Audit Assessments', path: '/compliance/audits' },
          { title: 'Findings & Corrective Actions', path: '/compliance/findings' },
        ],
      },
      {
        key: 'tasks', title: 'Tasks & Approvals', icon: Boxes, path: '/tasks', perm: 'tasks:read', badge: 'approvals', description: 'Work, change requests and approvals',
        children: [
          { title: 'Assigned Tasks', path: '/tasks', exact: true },
          { title: 'Change Requests', path: '/tasks/changes' },
          { title: 'Pending Approvals', path: '/tasks/approvals' },
          { title: 'Scheduled Activities', path: '/tasks/scheduled' },
        ],
      },
    ],
  },
  {
    title: 'Intelligence & Platform',
    modules: [
      {
        key: 'reports', title: 'Reports', icon: FileBarChart2, path: '/reports', perm: 'reports:read', description: 'Reporting centre, schedules and exports',
        children: [
          { title: 'Executive Summary', path: '/reports', exact: true },
          { title: 'Asset Inventory', path: '/reports/assets' },
          { title: 'Vulnerability Reports', path: '/reports/vulnerabilities' },
          { title: 'Patch Reports', path: '/reports/patches' },
          { title: 'Risk Reports', path: '/reports/risks' },
          { title: 'Compliance Reports', path: '/reports/compliance' },
          { title: 'Scheduled Reports', path: '/reports/scheduled' },
          { title: 'Custom Report Builder', path: '/reports/builder' },
          { title: 'Export History', path: '/reports/exports' },
        ],
      },
      {
        key: 'integrations', title: 'Integrations', icon: Plug, path: '/integrations', perm: 'integrations:read', description: 'Collectors, connectors and APIs',
        children: [
          { title: 'OT Sensors & Collectors', path: '/integrations', exact: true, match: ['/integrations/collectors'] },
          { title: 'SIEM / SOC', path: '/integrations/siem' },
          { title: 'Firewalls & Network Tools', path: '/integrations/firewalls' },
          { title: 'Vendor Platforms', path: '/integrations/vendors' },
          { title: 'Backup Systems', path: '/integrations/backup' },
          { title: 'ITSM / Ticketing', path: '/integrations/itsm' },
          { title: 'API & Webhooks', path: '/integrations/api' },
        ],
      },
      {
        key: 'admin', title: 'Administration', icon: Settings2, path: '/admin', perm: 'admin:read', description: 'Organisation, security and platform settings',
        children: [
          { title: 'Overview', path: '/admin', exact: true },
          { title: 'Organisation Settings', path: '/admin/organisation' },
          { title: 'Sites & Locations', path: '/admin/sites' },
          { title: 'Users & Roles', path: '/admin/users' },
          { title: 'Authentication & SSO', path: '/admin/auth' },
          { title: 'AI Configuration', path: '/admin/ai' },
          { title: 'SMTP & Email', path: '/admin/smtp' },
          { title: 'Notifications', path: '/admin/notifications' },
          { title: 'Discovery & Assessment', path: '/admin/discovery' },
          { title: 'Approval Workflows', path: '/admin/workflows' },
          { title: 'Risk & Severity', path: '/admin/risk' },
          { title: 'Custom Fields & Tags', path: '/admin/custom-fields' },
          { title: 'Report Branding', path: '/admin/branding' },
          { title: 'API Keys & Service Accounts', path: '/admin/api-keys' },
          { title: 'Data Retention & Privacy', path: '/admin/retention' },
          { title: 'Audit Logs', path: '/admin/audit-logs', perm: 'audit:read' },
          { title: 'Platform Health', path: '/admin/health' },
          { title: 'Collector Client', path: '/admin/collector-client' },
          { title: 'Subscription & Licensing', path: '/admin/licensing' },
        ],
      },
    ],
  },
];

/** Pages outside the main navigation (for breadcrumbs, titles and recents). */
export const EXTRA_PAGES: NavLeaf[] = [
  { title: 'Notification Centre', path: '/notifications' },
  { title: 'Background Jobs', path: '/jobs' },
  { title: 'Import History', path: '/imports' },
  { title: 'Export History', path: '/exports' },
  { title: 'Saved Views', path: '/saved-views' },
  { title: 'My Inbox', path: '/inbox' },
  { title: 'My Profile', path: '/account/profile' },
  { title: 'Account Security', path: '/account/security' },
  { title: 'Preferences', path: '/account/preferences' },
  { title: 'Notification Preferences', path: '/account/notifications' },
  { title: 'My Tasks & Approvals', path: '/account/tasks' },
  { title: 'Help & Support', path: '/help' },
];

export const ALL_MODULES = NAVIGATION.flatMap((g) => g.modules);

function leafMatches(leaf: NavLeaf, pathname: string) {
  if (leaf.exact) return pathname === leaf.path || (leaf.match ?? []).some((m) => m !== '/assets/' && pathname.startsWith(m));
  return pathname === leaf.path || pathname.startsWith(leaf.path + '/') || (leaf.match ?? []).some((m) => pathname.startsWith(m));
}

export function findModule(pathname: string): NavModule | undefined {
  if (pathname === '/') return ALL_MODULES[0];
  let best: NavModule | undefined;
  let bestLen = 0;
  for (const m of ALL_MODULES.slice(1)) {
    for (const c of m.children) {
      const p = c.path;
      if ((pathname === p || pathname.startsWith(p + '/') || pathname.startsWith(p + '?')) && p.length > bestLen) { best = m; bestLen = p.length; }
      for (const x of c.match ?? []) if (pathname.startsWith(x) && x.length > bestLen) { best = m; bestLen = x.length; }
    }
  }
  return best;
}

export function findLeaf(pathname: string): NavLeaf | undefined {
  const m = findModule(pathname);
  const candidates = m?.children ?? [];
  // Prefer the most specific (longest path) leaf that matches
  return [...candidates].sort((a, b) => b.path.length - a.path.length).find((l) => leafMatches(l, pathname))
    ?? EXTRA_PAGES.find((p) => pathname.startsWith(p.path));
}

export { Activity, Archive, BarChart3, ShieldAlert };
