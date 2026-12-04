import { q, tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { deleteObject } from '../lib/storage.js';
import { enqueue, JobCancelled, registerJob } from './queue.js';
import { periodicTasks } from '../services/periodic.js';
import { getSetting } from '../services/settings.js';

/**
 * Data retention. Deletes, per organisation settings (Administration › Data Retention & Privacy):
 *  - expired export/report files and their stored objects
 *  - finished background jobs past the job history period
 *  - AI conversations past the AI retention period
 *  - raw asset observations, email delivery log and read notifications past their periods
 *  - audit events only when explicitly allowed (never below 365 days), using the trigger bypass inside a transaction
 * A legal hold suspends every deletion.
 */
export interface RetentionCounts { [k: string]: number }

export async function retentionPreview(orgId: string): Promise<{ settings: any; counts: RetentionCounts }> {
  const r = await getSetting<any>(orgId, 'retention');
  const n = async (sql: string, days: number) => (await q<{ n: number }>(sql, [orgId, String(days)]))[0]?.n ?? 0;
  const counts: RetentionCounts = {
    exportFiles: await n(`SELECT count(*)::int AS n FROM files WHERE org_id = $1 AND deleted_at IS NULL AND kind IN ('export','report')
      AND (created_at < now() - ($2 || ' days')::interval OR (expires_at IS NOT NULL AND expires_at < now()))`, r.exportDays),
    jobs: await n(`SELECT count(*)::int AS n FROM jobs WHERE org_id = $1 AND status IN ('completed','failed','cancelled') AND created_at < now() - ($2 || ' days')::interval`, r.jobHistoryDays),
    aiConversations: await n(`SELECT count(*)::int AS n FROM ai_conversations WHERE org_id = $1 AND updated_at < now() - ($2 || ' days')::interval`, r.aiConversationDays),
    observations: await n(`SELECT count(*)::int AS n FROM asset_observations WHERE org_id = $1 AND observed_at < now() - ($2 || ' days')::interval`, r.observationDays),
    emailLog: await n(`SELECT count(*)::int AS n FROM email_log WHERE org_id = $1 AND created_at < now() - ($2 || ' days')::interval`, r.emailLogDays ?? 365),
    notifications: await n(`SELECT count(*)::int AS n FROM notifications WHERE org_id = $1 AND read_at IS NOT NULL AND created_at < now() - ($2 || ' days')::interval`, r.notificationDays ?? 180),
    auditEvents: r.allowAuditPurge ? await n(`SELECT count(*)::int AS n FROM audit_events WHERE org_id = $1 AND at < now() - ($2 || ' days')::interval`, Math.max(365, r.auditLogDays)) : 0,
  };
  return { settings: r, counts };
}

export async function runRetention(orgId: string, isCancelled: () => Promise<boolean> = async () => false, progress: (p: number) => Promise<void> = async () => {}) {
  const r = await getSetting<any>(orgId, 'retention');
  if (r.legalHold) {
    await audit({ orgId, name: 'Retention job' }, { action: 'retention.skipped', source: 'worker', changes: { reason: 'legal_hold' } });
    return { skipped: 'legal_hold', reason: r.legalHoldReason ?? null, deleted: {} };
  }
  const deleted: RetentionCounts = {};
  const files = await q<{ id: string; object_key: string }>(
    `SELECT id, object_key FROM files WHERE org_id = $1 AND deleted_at IS NULL AND kind IN ('export','report')
     AND (created_at < now() - ($2 || ' days')::interval OR (expires_at IS NOT NULL AND expires_at < now())) LIMIT 5000`, [orgId, String(r.exportDays)]);
  for (const f of files) {
    await deleteObject(orgId, f.object_key).catch(() => {});
    await q(`UPDATE files SET deleted_at = now() WHERE id = $1`, [f.id]);
  }
  deleted.exportFiles = files.length;
  await progress(20);
  if (await isCancelled()) throw new JobCancelled();
  const del = async (sql: string, days: number) => (await q<{ id: string }>(sql, [orgId, String(days)])).length;
  deleted.jobs = await del(`DELETE FROM jobs WHERE org_id = $1 AND status IN ('completed','failed','cancelled') AND created_at < now() - ($2 || ' days')::interval RETURNING id`, r.jobHistoryDays);
  await progress(40);
  deleted.aiConversations = await del(`DELETE FROM ai_conversations WHERE org_id = $1 AND updated_at < now() - ($2 || ' days')::interval RETURNING id`, r.aiConversationDays);
  deleted.observations = await del(`DELETE FROM asset_observations WHERE org_id = $1 AND observed_at < now() - ($2 || ' days')::interval RETURNING id`, r.observationDays);
  await progress(60);
  if (await isCancelled()) throw new JobCancelled();
  deleted.emailLog = await del(`DELETE FROM email_log WHERE org_id = $1 AND created_at < now() - ($2 || ' days')::interval RETURNING id`, r.emailLogDays ?? 365);
  deleted.notifications = await del(`DELETE FROM notifications WHERE org_id = $1 AND read_at IS NOT NULL AND created_at < now() - ($2 || ' days')::interval RETURNING id`, r.notificationDays ?? 180);
  await progress(80);
  deleted.auditEvents = 0;
  if (r.allowAuditPurge) {
    const days = Math.max(365, Number(r.auditLogDays) || 2555);
    deleted.auditEvents = await tx(async (db) => {
      await db.query(`SET LOCAL ot.allow_audit_purge = 'on'`);
      return (await db.query<{ id: string }>(`DELETE FROM audit_events WHERE org_id = $1 AND at < now() - ($2 || ' days')::interval RETURNING id`, [orgId, String(days)])).length;
    });
  }
  await audit({ orgId, name: 'Retention job' }, { action: 'retention.run', source: 'worker', changes: { deleted } });
  return { deleted };
}

registerJob('retention', async ({ job, progress, isCancelled }) => {
  if (!job.org_id) throw Object.assign(new Error('Retention jobs are organisation scoped'), { permanent: true });
  return runRetention(job.org_id, isCancelled, progress);
});

// Daily scheduling: one retention job per active organisation per day (UTC).
let lastDay = '';
periodicTasks.push(async () => {
  const day = new Date().toISOString().slice(0, 10);
  if (day === lastDay || new Date().getUTCHours() < 2) return;
  lastDay = day;
  const orgs = await q<{ id: string }>(`SELECT o.id FROM organizations o WHERE o.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.org_id = o.id AND j.type = 'retention' AND j.created_at > now() - interval '20 hours')`);
  for (const o of orgs) await enqueue({ orgId: o.id, userId: null, type: 'retention', title: 'Scheduled data retention', payload: { scheduled: true } });
});
