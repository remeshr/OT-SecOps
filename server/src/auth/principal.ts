import { one, q } from '../db/index.js';
import type { AuthCtx } from './context.js';

/**
 * Rebuild a principal from the database for background work (exports, scheduled reports, AI tools).
 * Permissions are revalidated at execution time, so revoked access is not exercised via queued jobs.
 */
export async function loadPrincipal(orgId: string, userId: string, siteScope?: string[] | null): Promise<AuthCtx | null> {
  const m = await one<any>(
    `SELECT u.id, u.email, u.name, u.status, m.site_ids, m.status AS m_status, r.key, r.name AS role_name, r.permissions, o.name AS org_name, o.is_demo
     FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id JOIN organizations o ON o.id = m.org_id
     WHERE m.org_id = $1 AND m.user_id = $2`, [orgId, userId]);
  if (!m || m.status !== 'active' || m.m_status !== 'active') return null;
  let allowed: string[] | null = m.site_ids?.length ? m.site_ids : null;
  if (allowed) {
    allowed = (await q<{ id: string }>(
      `WITH RECURSIVE t AS (SELECT id FROM sites WHERE id = ANY($1::uuid[]) AND org_id = $2 UNION ALL SELECT s.id FROM sites s JOIN t ON s.parent_id = t.id) SELECT id FROM t`,
      [allowed, orgId])).map((r) => r.id);
  }
  let scope = allowed;
  if (siteScope?.length) scope = allowed ? siteScope.filter((s) => allowed!.includes(s)) : siteScope;
  return {
    userId: m.id, email: m.email, name: m.name, sessionId: null, apiKeyId: null, orgId, orgName: m.org_name, isDemo: m.is_demo,
    roleKey: m.key, roleName: m.role_name, permissions: new Set(m.permissions), allowedSites: allowed, siteScope: scope,
    mfaVerified: true, ip: 'worker',
  };
}

export async function orgBranding(orgId: string) {
  const o = await one<any>(`SELECT name, branding, timezone, is_demo FROM organizations WHERE id = $1`, [orgId]);
  const rb = (await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'report_branding'`, [orgId]))?.value ?? {};
  return {
    orgName: o?.name ?? '',
    productName: o?.branding?.productName ?? 'OT Security Operations',
    primaryColor: rb.primaryColor ?? o?.branding?.primaryColor ?? '#1E4E8C',
    timezone: o?.timezone ?? 'UTC',
    confidentiality: rb.confidentiality ?? 'CONFIDENTIAL — for authorised recipients only',
    isDemo: !!o?.is_demo,
  };
}
