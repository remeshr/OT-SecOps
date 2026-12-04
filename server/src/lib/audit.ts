import type { AuthCtx } from '../auth/context.js';
import { q, type Queryable } from '../db/index.js';
import { maskObject } from './util.js';
import { publish } from './events.js';

export interface AuditInput {
  action: string;
  targetType?: string;
  targetId?: string | null;
  targetLabel?: string | null;
  outcome?: 'success' | 'failure' | 'denied';
  changes?: unknown;
  source?: 'ui' | 'api' | 'ai' | 'system' | 'worker' | 'integration';
}

export async function audit(a: Partial<AuthCtx> | null, e: AuditInput, db: Queryable = { query: q }) {
  await db.query(
    `INSERT INTO audit_events (org_id, actor_id, actor_label, action, target_type, target_id, target_label, source, outcome, ip, changes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      a?.orgId || null, a?.userId || null, a?.name || 'system', e.action, e.targetType ?? null, e.targetId ?? null,
      e.targetLabel ?? null, e.source ?? (a?.apiKeyId ? 'api' : a ? 'ui' : 'system'), e.outcome ?? 'success', a?.ip ?? null,
      e.changes ? JSON.stringify(maskObject(e.changes)) : null,
    ],
  );
}

export async function notify(
  orgId: string,
  userIds: string[],
  n: { kind: string; title: string; body?: string; link?: string; severity?: string; mandatory?: boolean },
  db: Queryable = { query: q },
) {
  for (const uid of [...new Set(userIds.filter(Boolean))]) {
    await db.query(
      `INSERT INTO notifications (org_id, user_id, kind, title, body, link, severity, mandatory) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [orgId, uid, n.kind, n.title, n.body ?? null, n.link ?? null, n.severity ?? 'info', n.mandatory ?? false],
    );
    publish({ orgId, userId: uid, type: 'notification', data: { title: n.title, severity: n.severity ?? 'info' } });
  }
}

/** Users in an org holding a permission (optionally restricted to a site). */
export async function usersWithPermission(orgId: string, perm: string, siteId?: string | null, db: Queryable = { query: q }) {
  const rows = await db.query<{ id: string }>(
    `SELECT u.id FROM memberships m JOIN roles r ON r.id = m.role_id JOIN users u ON u.id = m.user_id
     WHERE m.org_id = $1 AND m.status = 'active' AND u.status = 'active' AND $2 = ANY(r.permissions)
       AND ($3::uuid IS NULL OR m.site_ids IS NULL OR $3::uuid = ANY(m.site_ids))`,
    [orgId, perm, siteId ?? null],
  );
  return rows.map((r) => r.id);
}
