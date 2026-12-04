import type { AuthCtx } from '../auth/context.js';
import { ALL_PERMISSIONS } from '../auth/permissions.js';
import { one } from '../db/index.js';

/** Internal principal for scheduled system work (snapshots, sweeps). Never exposed to API callers. */
export async function loadPrincipalForSystem(orgId: string): Promise<AuthCtx> {
  const o = await one<any>(`SELECT name, is_demo FROM organizations WHERE id = $1`, [orgId]);
  return {
    userId: '', email: 'system', name: 'System', sessionId: null, apiKeyId: null, orgId, orgName: o?.name ?? '', isDemo: !!o?.is_demo,
    roleKey: 'system', roleName: 'System', permissions: new Set(ALL_PERMISSIONS), allowedSites: null, siteScope: null, mfaVerified: true, ip: 'system',
  };
}
