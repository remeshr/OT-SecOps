import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm } from '../auth/context.js';
import { ALL_PERMISSIONS } from '../auth/permissions.js';
import { one, q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { badRequest, forbidden, notFound, unprocessable } from '../lib/errors.js';

/**
 * API keys & service accounts. The full key (`ots_…`) is shown exactly once at creation; only its SHA-256 hash
 * and a short prefix are stored. Scopes must be a subset of the creator's own permissions and every key expires
 * (≤ 1 year). Keys authenticate as `Authorization: Bearer ots_…` (see auth/context.ts).
 */
const MAX_DAYS = 366;

const routes: FastifyPluginAsync = async (app) => {
  app.get('/api-keys', async (req) => {
    const a = requirePerm(req, 'admin:read');
    return q(`SELECT k.id, k.name, k.prefix, k.scopes, k.service_account, k.expires_at, k.last_used_at, k.revoked_at, k.created_at, u.name AS created_by_name,
      CASE WHEN k.revoked_at IS NOT NULL THEN 'revoked' WHEN k.expires_at IS NOT NULL AND k.expires_at < now() THEN 'expired' ELSE 'active' END AS status
      FROM api_keys k LEFT JOIN users u ON u.id = k.created_by WHERE k.org_id = $1 ORDER BY k.revoked_at NULLS FIRST, k.created_at DESC`, [a.orgId]);
  });

  app.post('/api-keys', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    if (a.apiKeyId) throw forbidden('API keys cannot create other API keys');
    const b = z.object({
      name: z.string().trim().min(3).max(80),
      scopes: z.array(z.string()).min(1).max(ALL_PERMISSIONS.length),
      serviceAccount: z.boolean().default(false),
      expiresAt: z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), 'Invalid date'),
      description: z.string().max(300).optional(),
    }).parse(req.body);
    const unknown = b.scopes.filter((s) => !ALL_PERMISSIONS.includes(s));
    if (unknown.length) throw unprocessable(`Unknown scopes: ${unknown.join(', ')}`);
    const missing = b.scopes.filter((s) => !a.permissions.has(s));
    if (missing.length) throw forbidden(`Scopes must be within your own permissions. You do not hold: ${missing.join(', ')}`);
    const expires = new Date(b.expiresAt);
    const days = (expires.getTime() - Date.now()) / 86_400_000;
    if (days <= 0) throw unprocessable('The expiry must be in the future', { fields: { expiresAt: 'Must be in the future' } });
    if (days > MAX_DAYS) throw unprocessable('Keys and service accounts must expire within one year', { fields: { expiresAt: 'Maximum one year' } });
    if (await one(`SELECT 1 FROM api_keys WHERE org_id = $1 AND lower(name) = lower($2) AND revoked_at IS NULL`, [a.orgId, b.name])) throw badRequest('An active key with this name already exists');
    const secret = randomToken(32);
    const key = `ots_${secret}`;
    const prefix = key.slice(0, 12);
    const row = await one<any>(`INSERT INTO api_keys (org_id, name, prefix, key_hash, scopes, service_account, created_by, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, name, prefix, scopes, service_account, expires_at, created_at`,
      [a.orgId, b.name, prefix, sha256(key), [...new Set(b.scopes)].sort(), b.serviceAccount, a.userId, expires.toISOString()]);
    await audit(a, { action: 'api_key.create', targetType: 'api_key', targetId: row.id, targetLabel: b.name, changes: { scopes: row.scopes, serviceAccount: b.serviceAccount, expiresAt: row.expires_at } });
    return { ...row, key };
  });

  app.post('/api-keys/:id/revoke', async (req) => {
    const a = requirePerm(req, 'admin:admin');
    const { id } = req.params as { id: string };
    const row = await one<any>(`UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND org_id = $2 AND revoked_at IS NULL RETURNING name`, [id, a.orgId]);
    if (!row) throw notFound('Active key not found');
    await audit(a, { action: 'api_key.revoke', targetType: 'api_key', targetId: id, targetLabel: row.name });
    return { ok: true };
  });

  app.get('/api-keys/:id/usage', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const { id } = req.params as { id: string };
    const k = await one<any>(`SELECT prefix FROM api_keys WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!k) throw notFound();
    return q(`SELECT action, target_type, target_label, outcome, ip, at FROM audit_events WHERE org_id = $1 AND source = 'api' AND actor_label = $2 ORDER BY at DESC LIMIT 50`,
      [a.orgId, `API key ${(await one<any>(`SELECT name FROM api_keys WHERE id = $1`, [id]))?.name ?? ''}`]);
  });
};

export default routes;
