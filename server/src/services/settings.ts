import { z } from 'zod';
import type { AuthCtx } from '../auth/context.js';
import { ALL_PERMISSIONS } from '../auth/permissions.js';
import { one, q, type Queryable } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { notFound, unprocessable } from '../lib/errors.js';
import { diffChanges } from '../lib/util.js';
import { DEFAULT_SETTINGS } from '../seed/catalog.js';
import { DEFAULT_WORKFLOWS } from './approvals.js';

/**
 * Organisation settings (org_settings rows). Every key has a zod schema; writes are merged over the
 * stored value and validated as a whole so a partial update can never leave an invalid document.
 * The `ai` document is read by the AI assistant: its shape (catalog.ts DEFAULT_SETTINGS.ai) is kept and only extended.
 */

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour, e.g. #1E4E8C');
const str = (max: number) => z.string().trim().max(max);
const httpsUrl = z.string().trim().url('Enter a valid URL').refine((u) => u.startsWith('https://'), 'Only HTTPS endpoints are allowed');
const optionalHttps = z.union([httpsUrl, z.literal('')]).optional();
const CIDR = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d|[12]\d|3[0-2])$/;
const cidr = z.string().trim().refine((v) => {
  const m = CIDR.exec(v);
  return !!m && m.slice(1, 5).every((o) => Number(o) <= 255);
}, 'Use IPv4 CIDR notation, e.g. 10.20.0.0/16');

export const EMAIL_TEMPLATE_KEYS = ['invitation', 'password_reset', 'report_delivery', 'approval_required', 'critical_alert'] as const;
export const NOTIFICATION_EVENTS = [
  'critical_alert', 'high_alert', 'incident_opened', 'approval_required', 'approval_decided', 'task_assigned', 'task_overdue',
  'vulnerability_kev', 'backup_failure', 'restore_test_overdue', 'collector_offline', 'integration_error', 'report_ready',
  'export_ready', 'security_account', 'access_review_due',
] as const;
export const AI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
/** USD per million tokens (input, output) for the usage & cost report estimate. */
export const AI_PRICING: Record<string, { input: number; output: number }> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};
export const ONBOARDING_STEPS = ['organisation', 'sites', 'users', 'collectors', 'integrations', 'smtp', 'ai', 'assets'] as const;
export const CUSTOM_FIELD_RESOURCES = ['assets', 'vulnerabilities', 'risks', 'incidents', 'tasks'] as const;

const promptTemplate = z.object({
  version: str(20).min(1),
  label: str(120).min(1),
  system: str(20_000).min(1),
  createdAt: z.string(),
  createdBy: str(120).optional(),
});

export const SETTING_SCHEMAS = {
  auth: z.object({
    localAuth: z.boolean(),
    mfaRequired: z.boolean(),
    sessionHours: z.number().int().min(1).max(168),
    idleMinutes: z.number().int().min(5).max(1440),
    lockoutThreshold: z.number().int().min(3).max(20),
    emergencyAccessEnabled: z.boolean(),
    recovery: z.object({
      selfServiceReset: z.boolean(),
      resetLinkMinutes: z.number().int().min(10).max(120),
      adminMfaResetRequiresReason: z.boolean(),
    }).default({ selfServiceReset: true, resetLinkMinutes: 30, adminMfaResetRequiresReason: true }),
    sso: z.object({
      enabled: z.boolean(),
      protocol: z.enum(['oidc']).default('oidc'),
      issuer: optionalHttps,
      clientId: str(200).optional(),
      scopes: str(200).optional(),
      defaultRoleKey: str(80).optional(),
      lastTest: z.object({ ok: z.boolean(), at: z.string(), message: str(500) }).optional(),
    }),
  }),
  smtp: z.object({
    enabled: z.boolean(),
    host: str(255).optional(),
    port: z.number().int().min(1).max(65535),
    tls: z.enum(['starttls', 'tls', 'none']),
    username: str(255).optional(),
    senderName: str(120).optional(),
    senderEmail: z.union([z.string().trim().email('Enter a valid sender address'), z.literal('')]).optional(),
    replyTo: z.union([z.string().trim().email(), z.literal('')]).optional(),
    allowedRecipientDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Use a domain like example.com')).max(50),
    maxRetries: z.number().int().min(0).max(5),
  }).refine((s) => !s.enabled || !!s.host, { message: 'A host is required to enable SMTP', path: ['host'] }),
  ai: z.object({
    enabled: z.boolean(),
    provider: z.enum(['anthropic']),
    model: z.enum(AI_MODELS),
    endpoint: httpsUrl,
    maxContextRecords: z.number().int().min(5).max(200),
    maxOutputTokens: z.number().int().min(256).max(64000).optional(),
    permittedCategories: z.array(str(40)).max(40),
    redaction: z.object({ ipAddresses: z.boolean(), hostnames: z.boolean(), personalNames: z.boolean(), serialNumbers: z.boolean().optional() }).loose(),
    retentionDays: z.number().int().min(1).max(3650),
    monthlyBudgetUsd: z.number().min(0).max(1_000_000),
    dailyRequestLimitPerUser: z.number().int().min(1).max(10_000),
    roles: z.array(str(80)).max(100),
    tools: z.record(z.string(), z.boolean()),
    actionApproval: z.enum(['always', 'state_changing']),
    promptVersion: str(20),
    promptTemplates: z.array(promptTemplate).max(50).optional(),
  }).loose(),
  notifications: z.object({
    routing: z.record(z.string(), z.array(str(80)).max(50)),
    channels: z.record(z.string(), z.array(z.enum(['in_app', 'email']))).default({}),
    mandatory: z.array(str(60)).max(50),
    digest: z.enum(['none', 'daily', 'weekly']),
  }),
  discovery: z.object({
    defaultMode: z.literal('passive'),
    activeAssessmentRequiresApproval: z.literal(true),
    excludedCategories: z.array(str(60)).max(50),
    excludedRanges: z.array(cidr).max(200),
    respectBlackouts: z.boolean(),
    staleAfterHours: z.number().int().min(1).max(720),
  }),
  risk: z.object({
    likelihood: z.array(str(40).min(1)).length(5),
    impact: z.array(str(40).min(1)).length(5),
    thresholds: z.object({ critical: z.number().int().min(2).max(25), high: z.number().int().min(2).max(25), medium: z.number().int().min(1).max(25) }),
    safetyReviewThreshold: z.number().int().min(1).max(5),
    vulnPriorityWeights: z.record(z.string(), z.number().min(0).max(100)),
    slaDays: z.object({ critical: z.number().int().min(1).max(730), high: z.number().int().min(1).max(730), medium: z.number().int().min(1).max(730), low: z.number().int().min(1).max(730) }),
  }).refine((r) => r.thresholds.critical > r.thresholds.high && r.thresholds.high > r.thresholds.medium, { message: 'Thresholds must satisfy critical > high > medium', path: ['thresholds'] })
    .refine((r) => r.slaDays.critical <= r.slaDays.high && r.slaDays.high <= r.slaDays.medium && r.slaDays.medium <= r.slaDays.low, { message: 'SLA days must increase from critical to low', path: ['slaDays'] }),
  retention: z.object({
    auditLogDays: z.number().int().min(365).max(3650),
    exportDays: z.number().int().min(1).max(365),
    aiConversationDays: z.number().int().min(1).max(3650),
    jobHistoryDays: z.number().int().min(7).max(3650),
    observationDays: z.number().int().min(30).max(3650),
    emailLogDays: z.number().int().min(30).max(3650).default(365),
    notificationDays: z.number().int().min(30).max(3650).default(180),
    legalHold: z.boolean(),
    legalHoldReason: str(500).optional(),
    allowAuditPurge: z.boolean().default(false),
  }).refine((r) => !r.legalHold || !!r.legalHoldReason, { message: 'Record the reason for the legal hold', path: ['legalHoldReason'] }),
  report_branding: z.object({ primaryColor: hex, confidentiality: str(200), footerNote: str(300), showLogo: z.boolean() }),
  custom_fields: z.partialRecord(z.enum(CUSTOM_FIELD_RESOURCES), z.array(z.object({
    key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Lower-case letters, digits and underscores'),
    label: str(80).min(1),
    type: z.enum(['text', 'number', 'date', 'enum', 'bool']),
    options: z.array(str(80)).max(50).optional(),
    required: z.boolean().default(false),
    help: str(200).optional(),
  }).refine((f) => f.type !== 'enum' || (f.options?.length ?? 0) > 0, { message: 'Choice fields need at least one option', path: ['options'] })).max(50)),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(40).regex(/^[a-z0-9][a-z0-9 _.-]*$/, 'Tags use letters, digits, spaces, dots, dashes')).max(300),
  email_templates: z.partialRecord(z.enum(EMAIL_TEMPLATE_KEYS), z.object({ subject: str(200).min(1), body: str(10_000).min(1) })),
  approval_workflows: z.record(z.string(), z.object({
    label: str(120).min(1),
    expiresHours: z.number().int().min(1).max(24 * 90),
    stages: z.array(z.object({
      key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
      name: str(120).min(1),
      permission: z.string().refine((p) => ALL_PERMISSIONS.includes(p), 'Unknown permission'),
      role: z.string().max(80).nullable().optional(),
    })).min(1).max(6),
  })),
  onboarding: z.object({
    steps: z.partialRecord(z.enum(ONBOARDING_STEPS), z.enum(['pending', 'done', 'skipped'])),
    dismissed: z.boolean(),
    completedAt: z.string().nullable().optional(),
  }),
  default_preferences: z.object({
    theme: z.enum(['light', 'dark', 'system']),
    density: z.enum(['comfortable', 'compact']),
    reducedMotion: z.enum(['system', 'on', 'off']),
    defaultDashboard: str(40),
  }),
} as const;
export type SettingKey = keyof typeof SETTING_SCHEMAS;
export const SETTING_KEYS = Object.keys(SETTING_SCHEMAS) as SettingKey[];

const T = (subject: string, body: string) => ({ subject, body });
export const DEFAULT_EMAIL_TEMPLATES = {
  invitation: T('You have been invited to {{orgName}} on {{productName}}',
    'Hello,\n\n{{inviterName}} has invited you to join {{orgName}} on {{productName}} as {{roleName}}.\n\nAccept the invitation within 7 days:\n{{link}}\n\nIf you were not expecting this invitation you can ignore this email.'),
  password_reset: T('Reset your {{productName}} password',
    'A password reset was requested for your account.\n\nUse this link within {{minutes}} minutes:\n{{link}}\n\nIf you did not request this, ignore this email — your password has not changed.'),
  report_delivery: T('{{reportName}} — {{orgName}}',
    'The scheduled report "{{reportName}}" is attached.\n\nGenerated {{generatedAt}}. Data is limited to your authorised sites.\n\n{{confidentiality}}'),
  approval_required: T('Approval required: {{title}}',
    '{{requesterName}} requested approval for {{title}} ({{ref}}).\n\nStage: {{stageName}}\nReview it here: {{link}}\n\nNo change is made until all approval stages are complete.'),
  critical_alert: T('[{{severity}}] {{title}} at {{siteName}}',
    'A {{severity}} alert was raised at {{siteName}}.\n\n{{summary}}\n\nInvestigate: {{link}}'),
};

export const EXTRA_DEFAULTS: Record<string, unknown> = {
  email_templates: DEFAULT_EMAIL_TEMPLATES,
  approval_workflows: Object.fromEntries(Object.entries(DEFAULT_WORKFLOWS).map(([k, w]) => [k, { label: w.label, expiresHours: w.expiresHours, stages: w.stages.map((s) => ({ key: s.key, name: s.name, permission: s.permission, role: s.role ?? null })) }])),
  onboarding: { steps: Object.fromEntries(ONBOARDING_STEPS.map((s) => [s, 'pending'])), dismissed: false, completedAt: null },
  default_preferences: { theme: 'system', density: 'comfortable', reducedMotion: 'system', defaultDashboard: 'operations' },
};

export function defaultsFor(key: string): any {
  return structuredClone((DEFAULT_SETTINGS as any)[key] ?? EXTRA_DEFAULTS[key] ?? {});
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Stored value merged over defaults (top level only for objects; arrays replace). */
export async function getSetting<T = any>(orgId: string, key: string, db: Queryable = { query: q }): Promise<T> {
  const row = (await db.query<{ value: any }>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = $2`, [orgId, key]))[0];
  const def = defaultsFor(key);
  if (!row) return def;
  if (isPlainObject(def) && isPlainObject(row.value)) return { ...def, ...row.value } as T;
  return row.value as T;
}

export function validateSetting(key: string, value: unknown) {
  const schema = (SETTING_SCHEMAS as Record<string, z.ZodType>)[key];
  if (!schema) throw notFound(`Unknown setting: ${key}`);
  const r = schema.safeParse(value);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) fields[i.path.join('.') || '_'] = i.message;
    throw unprocessable('Please correct the highlighted settings', { fields });
  }
  return r.data;
}

/** Validate (merge for objects) and persist a setting with an audit record of the masked diff. */
export async function saveSetting(auth: AuthCtx, key: string, patch: unknown, db: Queryable = { query: q }) {
  const before = await getSetting(auth.orgId, key, db);
  const merged = isPlainObject(before) && isPlainObject(patch) ? { ...before, ...patch } : patch;
  const value = validateSetting(key, merged);
  await db.query(
    `INSERT INTO org_settings (org_id, key, value, updated_at, updated_by) VALUES ($1,$2,$3, now(), $4)
     ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [auth.orgId, key, JSON.stringify(value), auth.userId || null],
  );
  const changes = isPlainObject(before) && isPlainObject(value) ? diffChanges(before, value as any) : { value: { from: before, to: value } };
  await audit(auth, { action: 'settings.update', targetType: 'org_setting', targetLabel: key, changes }, db);
  return value;
}

export async function settingMeta(orgId: string, key: string) {
  return one<{ updated_at: string; updated_by_name: string | null }>(
    `SELECT s.updated_at, u.name AS updated_by_name FROM org_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.org_id = $1 AND s.key = $2`, [orgId, key]);
}

/** Replace {{var}} placeholders; unknown variables are left visible so template mistakes are noticed. */
export function renderTemplate(text: string, vars: Record<string, unknown>) {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

export async function emailFromTemplate(orgId: string | null, key: (typeof EMAIL_TEMPLATE_KEYS)[number], vars: Record<string, unknown>) {
  const tpl = orgId ? (await getSetting<any>(orgId, 'email_templates'))?.[key] : null;
  const t = tpl?.subject && tpl?.body ? tpl : DEFAULT_EMAIL_TEMPLATES[key];
  return { subject: renderTemplate(t.subject, vars), text: renderTemplate(t.body, vars) };
}
