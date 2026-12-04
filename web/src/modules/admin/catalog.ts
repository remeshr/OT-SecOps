import {
  Activity, Bell, Bot, Building2, FileClock, FileText, Fingerprint, GitPullRequestArrow, KeyRound, ListChecks, Mail, MapPin, MonitorDown, Palette, Radar, ReceiptText,
  ScrollText, Scale, Tags, Users, type LucideIcon,
} from 'lucide-react';

/** Searchable index of every administration area and its individual settings (anchors scroll to the setting). */
export interface SettingEntry { title: string; anchor?: string; keywords?: string; description?: string }
export interface AdminArea {
  key: string;
  title: string;
  path: string;
  icon: LucideIcon;
  description: string;
  perm?: string;
  settings: SettingEntry[];
}
export interface AdminGroup { title: string; description: string; areas: AdminArea[] }

export const ADMIN_GROUPS: AdminGroup[] = [
  {
    title: 'Organisation', description: 'Identity of your organisation, locations and report presentation.',
    areas: [
      { key: 'organisation', title: 'Organisation Settings', path: '/admin/organisation', icon: Building2, description: 'Name, logo, product branding, timezone, locale and business contacts.',
        settings: [
          { title: 'Organisation name', anchor: 'org-name' }, { title: 'Logo', anchor: 'org-logo', keywords: 'image svg png upload brand' },
          { title: 'Product name & colours', anchor: 'org-branding', keywords: 'white label brand theme primary accent colour color' },
          { title: 'Timezone', anchor: 'org-timezone', keywords: 'time zone utc' }, { title: 'Locale & date format', anchor: 'org-locale', keywords: 'language date format' },
          { title: 'Business contacts', anchor: 'org-contacts', keywords: 'phone email security officer escalation' },
          { title: 'Default user preferences', anchor: 'org-defaults', keywords: 'theme dark light density dashboard' },
        ] },
      { key: 'sites', title: 'Sites & Locations', path: '/admin/sites', icon: MapPin, description: 'Site, plant and production-area hierarchy used for scoping and reporting.',
        settings: [{ title: 'Add site or plant', keywords: 'location hierarchy area plant' }] },
      { key: 'branding', title: 'Report Branding', path: '/admin/branding', icon: Palette, description: 'Colours, confidentiality marking and footer used on PDF and Excel reports.',
        settings: [{ title: 'Report primary colour', anchor: 'rb-colour' }, { title: 'Confidentiality marking', anchor: 'rb-confidentiality', keywords: 'classification footer' },
          { title: 'Footer note', anchor: 'rb-footer' }, { title: 'Show logo on reports', anchor: 'rb-logo' }, { title: 'Report templates', anchor: 'rb-templates' }] },
    ],
  },
  {
    title: 'Identity & Access', description: 'Who can sign in, what they can do and how machines authenticate.',
    areas: [
      { key: 'users', title: 'Users & Roles', path: '/admin/users', icon: Users, description: 'Invite people, assign roles and site scope, review access and manage custom roles.',
        settings: [{ title: 'Invite user', keywords: 'add member invitation' }, { title: 'Access review', keywords: 'recertification review' },
          { title: 'Roles & permission matrix', keywords: 'custom role rbac permissions' }, { title: 'Pending invitations' }] },
      { key: 'auth', title: 'Authentication & SSO', path: '/admin/auth', icon: Fingerprint, description: 'Local sign-in, MFA policy, sessions, lockout, single sign-on and emergency access.',
        settings: [
          { title: 'Local sign-in', anchor: 'auth-local', keywords: 'password login' }, { title: 'Require MFA', anchor: 'auth-mfa', keywords: 'two factor 2fa totp authenticator' },
          { title: 'Session expiry', anchor: 'auth-session', keywords: 'timeout hours' }, { title: 'Idle timeout', anchor: 'auth-idle', keywords: 'inactivity' },
          { title: 'Lockout threshold', anchor: 'auth-lockout', keywords: 'failed attempts brute force' },
          { title: 'Identity provider (OIDC)', anchor: 'auth-sso', keywords: 'sso saml oidc azure entra okta issuer client' },
          { title: 'Account recovery', anchor: 'auth-recovery', keywords: 'password reset forgot' },
          { title: 'Emergency access accounts', anchor: 'auth-emergency', keywords: 'break glass' },
        ] },
      { key: 'api-keys', title: 'API Keys & Service Accounts', path: '/admin/api-keys', icon: KeyRound, description: 'Scoped, expiring credentials for automation and integrations.',
        settings: [{ title: 'Create API key', keywords: 'token automation service account' }, { title: 'Revoke key' }] },
    ],
  },
  {
    title: 'Communication', description: 'Outbound email and who is told about what.',
    areas: [
      { key: 'smtp', title: 'SMTP & Email', path: '/admin/smtp', icon: Mail, description: 'Mail server, sender identity, templates, delivery logs and recipient policy.',
        settings: [{ title: 'SMTP server', anchor: 'smtp-server', keywords: 'host port tls starttls' }, { title: 'Sender identity', anchor: 'smtp-sender', keywords: 'from address reply-to' },
          { title: 'SMTP password', anchor: 'smtp-auth', keywords: 'username credentials' }, { title: 'Test connection & send test email', anchor: 'smtp-test' },
          { title: 'Email templates', anchor: 'smtp-templates', keywords: 'invitation reset alert approval report subject body' },
          { title: 'Retry settings', anchor: 'smtp-retry' }, { title: 'Allowed recipient domains', anchor: 'smtp-domains', keywords: 'recipient policy' },
          { title: 'Delivery log', anchor: 'smtp-log', keywords: 'bounce failed sent' }] },
      { key: 'notifications', title: 'Notifications', path: '/admin/notifications', icon: Bell, description: 'Route events to roles and channels; mark mandatory organisational notifications.',
        settings: [{ title: 'Event routing', anchor: 'notif-routing', keywords: 'roles alert email' }, { title: 'Mandatory notifications', anchor: 'notif-mandatory' }, { title: 'Digest frequency', anchor: 'notif-digest' }] },
    ],
  },
  {
    title: 'Operations & Safety', description: 'How the platform behaves around production systems.',
    areas: [
      { key: 'discovery', title: 'Discovery & Assessment', path: '/admin/discovery', icon: Radar, description: 'Passive-by-default discovery, approval for active checks, exclusions and stale thresholds.',
        settings: [{ title: 'Default discovery mode', anchor: 'disc-mode', keywords: 'passive active scan' }, { title: 'Approval for active assessment', anchor: 'disc-approval' },
          { title: 'Excluded asset categories', anchor: 'disc-categories', keywords: 'sis safety' }, { title: 'Excluded network ranges', anchor: 'disc-ranges', keywords: 'cidr subnet' },
          { title: 'Respect blackout windows', anchor: 'disc-blackouts', keywords: 'maintenance freeze' }, { title: 'Stale asset threshold', anchor: 'disc-stale' }] },
      { key: 'workflows', title: 'Approval Workflows', path: '/admin/workflows', icon: GitPullRequestArrow, description: 'Stages, approver permissions and expiry for every approval-gated action.',
        settings: [{ title: 'Change request approvals' }, { title: 'Patch deployment approvals' }, { title: 'Active assessment approvals' }, { title: 'Risk acceptance approvals' }, { title: 'Response action approvals' }] },
      { key: 'risk', title: 'Risk & Severity', path: '/admin/risk', icon: Scale, description: 'Risk matrix scales, rating thresholds, remediation SLAs and vulnerability priority weights.',
        settings: [{ title: 'Likelihood & impact scales', anchor: 'risk-scales', keywords: 'matrix' }, { title: 'Rating thresholds', anchor: 'risk-thresholds' },
          { title: 'Remediation SLA days', anchor: 'risk-sla', keywords: 'due date service level' }, { title: 'Vulnerability priority weights', anchor: 'risk-weights', keywords: 'scoring exploit kev' },
          { title: 'Safety review threshold', anchor: 'risk-safety' }] },
      { key: 'custom-fields', title: 'Custom Fields & Tags', path: '/admin/custom-fields', icon: Tags, description: 'Additional fields per record type and the shared tag catalogue.',
        settings: [{ title: 'Custom fields', anchor: 'cf-fields' }, { title: 'Tag catalogue', anchor: 'cf-tags', keywords: 'labels' }] },
    ],
  },
  {
    title: 'AI Assistant', description: 'Model, data boundaries, cost and governance for the AI assistant.',
    areas: [
      { key: 'ai', title: 'AI Configuration', path: '/admin/ai', icon: Bot, description: 'Provider, model, API key, data categories, redaction, budgets, tools and prompt versions.',
        settings: [{ title: 'Provider & model', anchor: 'ai-model', keywords: 'claude anthropic opus sonnet haiku' }, { title: 'AI API key', anchor: 'ai-key', keywords: 'secret token' },
          { title: 'Connection test', anchor: 'ai-test' }, { title: 'Permitted data categories', anchor: 'ai-data' }, { title: 'Redaction', anchor: 'ai-redaction', keywords: 'privacy mask ip hostname' },
          { title: 'Usage limits & budget', anchor: 'ai-budget', keywords: 'cost spend monthly' }, { title: 'Role access', anchor: 'ai-roles' }, { title: 'Enabled tools', anchor: 'ai-tools' },
          { title: 'Action approval', anchor: 'ai-approval' }, { title: 'Prompt templates', anchor: 'ai-prompts', keywords: 'system prompt version' },
          { title: 'Usage & cost report', anchor: 'ai-usage' }, { title: 'AI audit history', anchor: 'ai-audit' }] },
    ],
  },
  {
    title: 'Data & Compliance', description: 'How long data is kept and the immutable record of activity.',
    areas: [
      { key: 'retention', title: 'Data Retention & Privacy', path: '/admin/retention', icon: FileClock, description: 'Retention periods per data category, legal hold and the retention job.',
        settings: [{ title: 'Retention periods', anchor: 'ret-periods', keywords: 'days delete purge' }, { title: 'Legal hold', anchor: 'ret-hold' }, { title: 'Audit log purge', anchor: 'ret-audit' }, { title: 'Run retention now', anchor: 'ret-run' }] },
      { key: 'audit-logs', title: 'Audit Logs', path: '/admin/audit-logs', icon: ScrollText, perm: 'audit:read', description: 'Immutable record of sign-ins, changes, approvals, exports and AI actions.',
        settings: [{ title: 'Search audit events', keywords: 'who changed history' }, { title: 'Export audit log' }] },
    ],
  },
  {
    title: 'Platform', description: 'Health of the service and your subscription.',
    areas: [
      { key: 'health', title: 'Platform Health', path: '/admin/health', icon: Activity, description: 'Database, job queue, collectors, integrations, storage and recent errors.',
        settings: [{ title: 'Job queue', keywords: 'worker background' }, { title: 'Storage usage' }, { title: 'Collector status' }] },
      { key: 'collector-client', title: 'Collector Client', path: '/admin/collector-client', icon: MonitorDown, description: 'Download the Windows collector installer, requirements, silent install and registered collectors.',
        settings: [{ title: 'Download Windows installer', anchor: 'cc-download', keywords: 'collector client setup exe agent sensor download msi' },
          { title: 'Console URL for collectors', anchor: 'cc-console', keywords: 'server address heartbeat' },
          { title: 'Silent install command', anchor: 'cc-silent', keywords: 'scripted deployment verysilent gpo sccm intune' },
          { title: 'Collector requirements', anchor: 'cc-requirements', keywords: 'windows server npcap span port x64 administrator' },
          { title: 'Registered collectors', anchor: 'cc-collectors', keywords: 'status online offline' }] },
      { key: 'licensing', title: 'Subscription & Licensing', path: '/admin/licensing', icon: ReceiptText, description: 'Plan, seats, asset and site limits, features and expiry.',
        settings: [{ title: 'Seats and usage', keywords: 'license plan limit' }] },
    ],
  },
];

export const ALL_AREAS = ADMIN_GROUPS.flatMap((g) => g.areas.map((a) => ({ ...a, group: g.title })));

export interface SearchHit { area: AdminArea & { group: string }; setting?: SettingEntry; score: number }

export function searchSettings(term: string): SearchHit[] {
  const words = term.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: SearchHit[] = [];
  const score = (hay: string, title: string) => {
    let s = 0;
    for (const w of words) {
      if (!hay.includes(w)) return 0;
      s += title.toLowerCase().startsWith(w) ? 3 : title.toLowerCase().includes(w) ? 2 : 1;
    }
    return s;
  };
  for (const area of ALL_AREAS) {
    const s = score(`${area.title} ${area.description} ${area.group}`.toLowerCase(), area.title);
    if (s) hits.push({ area, score: s + 1 });
    for (const st of area.settings) {
      const ss = score(`${st.title} ${st.keywords ?? ''} ${st.description ?? ''} ${area.title}`.toLowerCase(), st.title);
      if (ss) hits.push({ area, setting: st, score: ss });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 30);
}

export { FileText, ListChecks };
