import type { AuthCtx } from '../auth/context.js';
import { config } from '../config.js';
import { one, q } from '../db/index.js';
import { getSecret } from '../lib/crypto.js';
import { AppError, forbidden } from '../lib/errors.js';
import { DEFAULT_SETTINGS } from '../seed/catalog.js';

export interface AiSettings {
  enabled: boolean;
  provider: string;
  model: string;
  endpoint: string;
  maxContextRecords: number;
  permittedCategories: string[];
  redaction: { ipAddresses: boolean; hostnames: boolean; personalNames: boolean };
  retentionDays: number;
  monthlyBudgetUsd: number;
  dailyRequestLimitPerUser: number;
  roles: string[];
  tools: Record<string, boolean>;
  actionApproval: string;
  promptVersion: string;
}

const DEFAULTS = DEFAULT_SETTINGS.ai as AiSettings;
export const DEFAULT_ANTHROPIC_ENDPOINT = 'https://api.anthropic.com';

export async function loadAiSettings(orgId: string): Promise<AiSettings> {
  const row = await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'ai'`, [orgId]);
  const v = (row?.value ?? {}) as Partial<AiSettings>;
  return {
    ...DEFAULTS,
    ...v,
    redaction: { ...DEFAULTS.redaction, ...(v.redaction ?? {}) },
    tools: { ...DEFAULTS.tools, ...(v.tools ?? {}) },
    permittedCategories: Array.isArray(v.permittedCategories) ? v.permittedCategories : DEFAULTS.permittedCategories,
    roles: Array.isArray(v.roles) ? v.roles : DEFAULTS.roles,
    model: (v.model || DEFAULTS.model).trim(),
    endpoint: (v.endpoint || DEFAULTS.endpoint).trim().replace(/\/+$/, ''),
  };
}

/** API key from the encrypted org secret, falling back to the server environment. Never returned to the browser. */
export async function resolveApiKey(orgId: string, s: AiSettings): Promise<string | null> {
  if (s.provider && s.provider !== 'anthropic') return null;
  const k = await getSecret(orgId, 'ai_api_key').catch(() => null);
  if (k) return k;
  // The platform-wide key must never be sent to an endpoint chosen by an organisation administrator (cross-tenant secret leak).
  return s.endpoint === DEFAULT_ANTHROPIC_ENDPOINT ? config.anthropicApiKey || null : null;
}

/** Category names used in settings → permission modules. */
const CATEGORY_MODULES: Record<string, string[]> = {
  assets: ['assets'], vulnerabilities: ['vulns'], vulns: ['vulns'], patches: ['patches'], alerts: ['threats'], threats: ['threats'],
  incidents: ['incidents'], risks: ['risks'], tasks: ['tasks'], compliance: ['compliance'], network: ['network'], backups: ['backups'],
  config: ['config'], configuration: ['config'], access: ['access'],
};
export function permittedModules(s: AiSettings) {
  return new Set(s.permittedCategories.flatMap((c) => CATEGORY_MODULES[c] ?? []));
}

/** A module may be read by the assistant only if the org permits the category AND the user holds <module>:read. */
export function canUseModule(auth: AuthCtx, s: AiSettings, module: string) {
  return permittedModules(s).has(module) && auth.permissions.has(`${module}:read`);
}

export interface AccessState { enabled: boolean; permitted: boolean; reason: string | null; code: string | null }

export function accessState(auth: AuthCtx, s: AiSettings): AccessState {
  if (!auth.permissions.has('ai:read')) return { enabled: s.enabled, permitted: false, code: 'ai_permission', reason: 'Your role does not include the AI Assistant permission (ai:read).' };
  if (!s.enabled) return { enabled: false, permitted: false, code: 'ai_disabled', reason: 'The AI assistant has been disabled by an administrator for this organisation.' };
  if (!s.roles.includes(auth.roleKey)) return { enabled: true, permitted: false, code: 'ai_role', reason: `The AI assistant is not enabled for the “${auth.roleName}” role. Ask an administrator to allow it in AI Configuration.` };
  return { enabled: true, permitted: true, code: null, reason: null };
}

export function assertAccess(auth: AuthCtx, s: AiSettings) {
  const st = accessState(auth, s);
  if (!st.permitted) throw new AppError(403, st.code ?? 'forbidden', st.reason ?? 'AI assistant unavailable');
}

export async function usageState(auth: AuthCtx, s: AiSettings) {
  const r = await one<any>(`SELECT
      (SELECT count(*) FROM ai_usage WHERE org_id = $1 AND user_id = $2 AND at >= date_trunc('day', now()))::int AS requests_today,
      (SELECT coalesce(sum(cost_usd), 0) FROM ai_usage WHERE org_id = $1 AND at >= date_trunc('month', now()))::float AS cost_month,
      (SELECT coalesce(sum(tokens_in + tokens_out), 0) FROM ai_usage WHERE org_id = $1 AND at >= date_trunc('month', now()))::float AS tokens_month,
      (SELECT coalesce(sum(cost_usd), 0) FROM ai_usage WHERE org_id = $1 AND user_id = $2 AND at >= date_trunc('day', now()))::float AS cost_today_user`,
    [auth.orgId, auth.userId]);
  const dailyLimit = Number(s.dailyRequestLimitPerUser) || 0;
  const budget = Number(s.monthlyBudgetUsd) || 0;
  const dailyReached = dailyLimit > 0 && r.requests_today >= dailyLimit;
  const budgetReached = budget > 0 && r.cost_month >= budget;
  return {
    today: { requests: r.requests_today, limit: dailyLimit || null, costUsd: round(r.cost_today_user) },
    month: { costUsd: round(r.cost_month), budgetUsd: budget || null, tokens: r.tokens_month },
    dailyReached, budgetReached,
  };
}

export async function assertWithinLimits(auth: AuthCtx, s: AiSettings) {
  const u = await usageState(auth, s);
  if (u.dailyReached) throw new AppError(429, 'ai_daily_limit', `You have reached your daily limit of ${u.today.limit} assistant requests. The limit resets at midnight (server time).`);
  return u;
}

const round = (n: number) => Math.round(n * 10000) / 10000;

/** Per-million-token prices (USD). Unknown models are priced as Opus 5.5 so budgets are not under-counted. */
const PRICES: [RegExp, number, number][] = [
  [/fable|mythos/, 10, 50],
  [/opus-5-5/, 4, 20],
  [/opus/, 5, 25],
  [/sonnet-4-6/, 3, 15],
  [/sonnet/, 2, 10],
  [/haiku-5/, 0.1, 0.5],
  [/haiku/, 1, 5],
];
export function estimateCost(model: string, u: { input: number; output: number; cacheRead: number; cacheWrite: number }) {
  const [, pin, pout] = PRICES.find(([re]) => re.test(model)) ?? [null, 4, 20];
  return (u.input * pin + u.cacheWrite * pin * 1.25 + u.cacheRead * pin * 0.1 + u.output * pout) / 1_000_000;
}

export async function recordUsage(auth: AuthCtx, row: { provider: string; model: string; tokensIn: number; tokensOut: number; costUsd: number; toolCalls: number }) {
  await q(`INSERT INTO ai_usage (org_id, user_id, provider, model, tokens_in, tokens_out, cost_usd, tool_calls) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [auth.orgId, auth.userId, row.provider, row.model, row.tokensIn, row.tokensOut, row.costUsd.toFixed(4), row.toolCalls]);
}

export function ensureRead(auth: AuthCtx) {
  if (!auth.permissions.has('ai:read')) throw forbidden('Missing permission: ai:read');
}
