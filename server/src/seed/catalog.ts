/** Reference data provisioned for every organisation. */

export const DEFAULT_CATEGORIES = [
  { key: 'plc', name: 'PLCs', icon: 'cpu', default_criticality: 'high', description: 'Programmable logic controllers executing control logic.' },
  { key: 'rtu', name: 'RTUs', icon: 'radio-tower', default_criticality: 'high', description: 'Remote terminal units for telemetry and remote control.' },
  { key: 'hmi', name: 'HMIs', icon: 'monitor', default_criticality: 'high', description: 'Operator human-machine interfaces.' },
  { key: 'scada_server', name: 'SCADA servers', icon: 'server', default_criticality: 'critical', description: 'Supervisory control and data acquisition servers.' },
  { key: 'dcs_controller', name: 'DCS controllers', icon: 'cpu', default_criticality: 'critical', description: 'Distributed control system controllers.' },
  { key: 'sis', name: 'Safety systems', icon: 'shield-alert', default_criticality: 'critical', description: 'Safety instrumented systems and safety PLCs.' },
  { key: 'ews', name: 'Engineering workstations', icon: 'laptop', default_criticality: 'high', description: 'Workstations used to program and configure control devices.' },
  { key: 'historian', name: 'Historians', icon: 'database', default_criticality: 'medium', description: 'Process data historians.' },
  { key: 'iiot', name: 'Industrial IoT devices', icon: 'radar', default_criticality: 'low', description: 'Sensors, gateways and connected field devices.' },
  { key: 'network', name: 'Industrial network equipment', icon: 'network', default_criticality: 'high', description: 'Industrial switches, routers, firewalls and data diodes.' },
  { key: 'support_server', name: 'OT supporting servers', icon: 'server-cog', default_criticality: 'medium', description: 'Domain controllers, patch servers, jump hosts and backup servers in OT.' },
];

export const INTEGRATION_CATALOG: {
  category: string; provider: string; name: string; description: string; capabilities: string[]; support_level: 'supported' | 'demo' | 'unsupported' | 'beta';
}[] = [
  { category: 'ot_sensor', provider: 'OT Security Operations Collector', name: 'OT Security Operations Plant Collector', description: 'Passive network sensor deployed in each plant. Connects outbound over TLS; no inbound exposure required.', capabilities: ['read_only', 'monitoring'], support_level: 'supported' },
  { category: 'ot_sensor', provider: 'Generic OT NDR (REST)', name: 'OT network detection platform', description: 'Imports assets, communications and alerts from a third-party OT NDR via its REST API.', capabilities: ['read_only', 'monitoring'], support_level: 'beta' },
  { category: 'siem', provider: 'Syslog / CEF', name: 'SIEM forwarding (Syslog/CEF)', description: 'Forward alerts and audit events to a SIEM over TLS syslog.', capabilities: ['monitoring'], support_level: 'supported' },
  { category: 'siem', provider: 'Splunk HEC', name: 'Splunk HTTP Event Collector', description: 'Send alerts and incidents to Splunk.', capabilities: ['monitoring'], support_level: 'beta' },
  { category: 'firewall', provider: 'Generic firewall (read-only)', name: 'Firewall rule import', description: 'Read firewall policies to compare against observed flows. No rule changes are pushed.', capabilities: ['read_only'], support_level: 'beta' },
  { category: 'firewall', provider: 'Firewall enforcement', name: 'Firewall enforcement (approved actions)', description: 'Push block rules after an approved change workflow. Not available in this release.', capabilities: ['approved_actions'], support_level: 'unsupported' },
  { category: 'vendor', provider: 'Vendor advisory feeds', name: 'ICS vendor advisory feed', description: 'Imports published ICS advisories and matches affected products against the inventory.', capabilities: ['read_only'], support_level: 'supported' },
  { category: 'vendor', provider: 'Vendor asset management', name: 'Vendor asset management platform', description: 'Imports firmware and lifecycle data from vendor asset management tools.', capabilities: ['read_only'], support_level: 'beta' },
  { category: 'backup', provider: 'OT backup platform (REST)', name: 'OT backup platform', description: 'Imports backup job results and restore verification status.', capabilities: ['read_only', 'monitoring'], support_level: 'beta' },
  { category: 'itsm', provider: 'ITSM (REST)', name: 'ITSM ticketing', description: 'Create and synchronise tickets for tasks and change requests.', capabilities: ['ticketing'], support_level: 'beta' },
  { category: 'webhook', provider: 'Outbound webhooks', name: 'Outbound webhooks', description: 'Signed HTTPS webhooks for alerts, approvals and job completion.', capabilities: ['monitoring'], support_level: 'supported' },
  { category: 'threat_intel', provider: 'STIX/TAXII 2.1', name: 'STIX/TAXII threat intelligence', description: 'Collect indicators from a TAXII 2.1 server.', capabilities: ['read_only'], support_level: 'beta' },
  { category: 'identity', provider: 'OIDC / SAML IdP', name: 'Identity provider (SSO)', description: 'Single sign-on for application users.', capabilities: ['read_only'], support_level: 'beta' },
  { category: 'remote_access', provider: 'Privileged remote access platform', name: 'Secure remote access / PAM', description: 'Imports vendor session metadata and recording links. OT Security Operations does not broker or record sessions itself.', capabilities: ['read_only', 'monitoring'], support_level: 'beta' },
];

export const REPORT_TYPES = [
  { key: 'executive_posture', name: 'Executive OT security posture', module: 'dashboard' },
  { key: 'site_security', name: 'Site or plant security', module: 'assets' },
  { key: 'asset_inventory', name: 'Asset inventory and lifecycle', module: 'assets' },
  { key: 'vulnerability_exposure', name: 'Vulnerability exposure and ageing', module: 'vulns' },
  { key: 'remediation_progress', name: 'Remediation progress', module: 'vulns' },
  { key: 'patch_readiness', name: 'Patch readiness and deployment outcomes', module: 'patches' },
  { key: 'segmentation', name: 'Network segmentation findings', module: 'network' },
  { key: 'alerts_incidents', name: 'Alerts and incidents', module: 'threats' },
  { key: 'access_reviews', name: 'Access reviews and vendor sessions', module: 'access' },
  { key: 'config_drift', name: 'Configuration drift', module: 'config' },
  { key: 'backup_coverage', name: 'Backup coverage and restore testing', module: 'backups' },
  { key: 'risk_register', name: 'Risk register and treatment', module: 'risks' },
  { key: 'compliance_evidence', name: 'Compliance evidence and audit findings', module: 'compliance' },
  { key: 'platform_health', name: 'Platform and collector health', module: 'integrations' },
];

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  auth: { localAuth: true, mfaRequired: false, sessionHours: 12, idleMinutes: 60, lockoutThreshold: 8, emergencyAccessEnabled: true, sso: { enabled: false } },
  smtp: { enabled: false, port: 587, tls: 'starttls', senderName: 'OT Security Operations', maxRetries: 2, allowedRecipientDomains: [] },
  ai: {
    enabled: true, provider: 'anthropic', model: 'claude-opus-5-5', endpoint: 'https://api.anthropic.com', maxContextRecords: 40,
    permittedCategories: ['assets', 'vulnerabilities', 'patches', 'alerts', 'incidents', 'risks', 'tasks', 'compliance', 'network', 'backups', 'config'],
    redaction: { ipAddresses: false, hostnames: false, personalNames: false }, retentionDays: 90, monthlyBudgetUsd: 200, dailyRequestLimitPerUser: 200,
    roles: ['org_admin', 'ciso', 'analyst', 'plant_engineer', 'vuln_manager'],
    tools: { search_records: true, get_record: true, kpis: true, propose_task: true, propose_change_request: true, draft_report: true },
    actionApproval: 'always', promptVersion: 'v3',
  },
  notifications: {
    routing: { critical_alert: ['analyst', 'ciso'], approval_required: ['change_approver'], backup_failure: ['plant_engineer'], collector_offline: ['org_admin'] },
    mandatory: ['critical_alert', 'approval_required', 'security_account'], digest: 'daily',
  },
  discovery: { defaultMode: 'passive', activeAssessmentRequiresApproval: true, excludedCategories: ['sis'], excludedRanges: [], respectBlackouts: true, staleAfterHours: 24 },
  risk: {
    likelihood: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
    impact: ['Negligible', 'Minor', 'Moderate', 'Major', 'Severe'],
    thresholds: { critical: 15, high: 10, medium: 5 },
    safetyReviewThreshold: 3,
    vulnPriorityWeights: { severity: 35, criticality: 25, exposure: 15, exploit: 15, confidence: 10, compensatingControlCredit: 15 },
    slaDays: { critical: 30, high: 60, medium: 120, low: 180 },
  },
  retention: { auditLogDays: 2555, exportDays: 7, aiConversationDays: 90, jobHistoryDays: 90, observationDays: 365, legalHold: false },
  report_branding: { primaryColor: '#1E4E8C', confidentiality: 'CONFIDENTIAL — for authorised recipients only', footerNote: '', showLogo: true },
  custom_fields: { assets: [], vulnerabilities: [], risks: [] },
  tags: ['production', 'safety', 'legacy', 'vendor-managed', 'internet-exposed', 'crown-jewel'],
};
