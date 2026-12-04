/**
 * Permission catalogue. Format: `<module>:<action>`.
 * Enforced on the server for every route; the browser only uses them to hide unavailable actions.
 */
export const MODULES = {
  dashboard: 'Dashboard',
  assets: 'OT Asset Management',
  network: 'Network Visibility',
  vulns: 'Vulnerability Management',
  patches: 'Patch & Update Management',
  config: 'Configuration Management',
  threats: 'Threat Monitoring',
  incidents: 'Incident Management',
  access: 'Access Management',
  risks: 'Risk Management',
  backups: 'Backup & Recovery',
  compliance: 'Compliance & Audit',
  tasks: 'Tasks & Approvals',
  reports: 'Reports',
  integrations: 'Integrations',
  admin: 'Administration',
  audit: 'Audit Logs',
  ai: 'AI Assistant',
} as const;
export type ModuleKey = keyof typeof MODULES;

export const ACTIONS = {
  read: 'View',
  write: 'Create & edit',
  approve: 'Approve',
  export: 'Export',
  execute: 'Execute operational actions',
  admin: 'Administer',
} as const;
export type ActionKey = keyof typeof ACTIONS;

export const ALL_PERMISSIONS: string[] = Object.keys(MODULES).flatMap((m) => Object.keys(ACTIONS).map((a) => `${m}:${a}`));

const all = (actions: ActionKey[], modules: ModuleKey[] = Object.keys(MODULES) as ModuleKey[]) =>
  modules.flatMap((m) => actions.map((a) => `${m}:${a}`));

const OPERATIONAL: ModuleKey[] = ['dashboard', 'assets', 'network', 'vulns', 'patches', 'config', 'threats', 'incidents', 'access', 'risks', 'backups', 'compliance', 'tasks', 'reports'];

export const SYSTEM_ROLES: { key: string; name: string; description: string; permissions: string[] }[] = [
  {
    key: 'org_admin',
    name: 'Organisation Administrator',
    description: 'Full administration of the organisation, users, integrations and settings.',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: 'ciso',
    name: 'CISO / Executive Viewer',
    description: 'Read-only visibility of posture, risk and compliance with report export and risk acceptance.',
    permissions: [...all(['read', 'export'], OPERATIONAL), 'risks:approve', 'ai:read', 'ai:write', 'audit:read', 'integrations:read'],
  },
  {
    key: 'analyst',
    name: 'OT Security Analyst',
    description: 'Triage alerts, investigate incidents, manage vulnerabilities and network findings.',
    permissions: [
      ...all(['read', 'export'], OPERATIONAL),
      ...all(['write'], ['assets', 'network', 'vulns', 'threats', 'incidents', 'risks', 'tasks', 'config', 'compliance', 'reports', 'access']),
      'ai:read', 'ai:write', 'integrations:read',
    ],
  },
  {
    key: 'plant_engineer',
    name: 'Plant Engineer',
    description: 'Maintains assets, configurations, backups and executes approved changes at assigned sites.',
    permissions: [
      ...all(['read'], OPERATIONAL),
      ...all(['write'], ['assets', 'config', 'backups', 'patches', 'tasks']),
      'patches:execute', 'config:execute', 'backups:execute', 'incidents:read', 'reports:export', 'ai:read', 'ai:write',
    ],
  },
  {
    key: 'vuln_manager',
    name: 'Vulnerability Manager',
    description: 'Owns vulnerability prioritisation, remediation tracking, exceptions and patch readiness.',
    permissions: [
      ...all(['read', 'export'], OPERATIONAL),
      ...all(['write'], ['vulns', 'patches', 'tasks', 'reports', 'assets']),
      'ai:read', 'ai:write', 'integrations:read',
    ],
  },
  {
    key: 'change_approver',
    name: 'Change Approver',
    description: 'Reviews and approves change requests, deployments, exceptions and risk acceptance.',
    permissions: [...all(['read'], OPERATIONAL), ...all(['approve'], OPERATIONAL), 'reports:export', 'ai:read'],
  },
  {
    key: 'auditor',
    name: 'Auditor',
    description: 'Read-only access to evidence, controls, findings and immutable audit logs.',
    permissions: [...all(['read', 'export'], OPERATIONAL), 'audit:read', 'audit:export', 'compliance:write'],
  },
  {
    key: 'viewer',
    name: 'Read-only Viewer',
    description: 'Read-only access to operational data within assigned sites.',
    permissions: [...all(['read'], OPERATIONAL)],
  },
];

export function hasPermission(perms: Set<string> | string[], perm: string) {
  const s = perms instanceof Set ? perms : new Set(perms);
  return s.has(perm);
}
