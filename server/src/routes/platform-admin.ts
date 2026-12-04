import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { requireAuth, requirePerm } from '../auth/context.js';
import { config } from '../config.js';
import { db, one, q } from '../db/index.js';

async function dirUsage(dir: string, limit = 50_000): Promise<{ bytes: number; files: number; truncated: boolean }> {
  let bytes = 0, files = 0, truncated = false;
  const walk = async (d: string) => {
    let entries: import('node:fs').Dirent[] = [];
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files >= limit) { truncated = true; return; }
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) { files++; bytes += (await fs.stat(p).catch(() => ({ size: 0 }))).size; }
    }
  };
  await walk(dir);
  return { bytes, files, truncated };
}

const routes: FastifyPluginAsync = async (app) => {
  /** Platform health for administrators. Unknown or missing signals are reported as unknown, never healthy. */
  app.get('/platform/health', async (req) => {
    const a = requirePerm(req, 'admin:read');
    const t0 = performance.now();
    let dbOk = true, dbError: string | null = null;
    try { await q('SELECT 1'); } catch (e: any) { dbOk = false; dbError = String(e?.message ?? e).slice(0, 200); }
    const dbLatencyMs = Math.round((performance.now() - t0) * 10) / 10;

    const jobs = await q<any>(`SELECT status, count(*)::int AS n FROM jobs WHERE org_id = $1 AND created_at > now() - interval '7 days' GROUP BY status`, [a.orgId]);
    const queue = await one<any>(`SELECT count(*) FILTER (WHERE status = 'queued')::int AS queued, count(*) FILTER (WHERE status = 'running')::int AS running,
      extract(epoch FROM now() - min(created_at) FILTER (WHERE status = 'queued'))::int AS oldest_queued_seconds,
      max(finished_at) AS last_finished_at FROM jobs WHERE org_id = $1`, [a.orgId]);
    const workerLast = await one<any>(`SELECT max(coalesce(finished_at, started_at)) AS at FROM jobs`);
    const failedJobs = await q(`SELECT id, type, title, error, attempts, finished_at FROM jobs WHERE org_id = $1 AND status = 'failed' ORDER BY finished_at DESC NULLS LAST LIMIT 10`, [a.orgId]);
    const integrations = await q(`SELECT status, support_level, count(*)::int AS n FROM integrations WHERE org_id = $1 GROUP BY status, support_level`, [a.orgId]);
    const collectors = await q(`SELECT id, name, status, version, update_status, last_heartbeat, is_demo FROM collectors WHERE org_id = $1 ORDER BY
      CASE status WHEN 'offline' THEN 0 WHEN 'degraded' THEN 1 WHEN 'pending' THEN 2 WHEN 'online' THEN 3 ELSE 4 END, name LIMIT 50`, [a.orgId]);
    const backups = await one<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'succeeded')::int AS succeeded, count(*) FILTER (WHERE status = 'failed')::int AS failed,
      count(*) FILTER (WHERE status IN ('stale','missing'))::int AS stale, count(*) FILTER (WHERE status = 'unknown')::int AS unknown, max(last_success_at) AS latest_success,
      count(*) FILTER (WHERE source ILIKE '%demo%')::int AS demo FROM backup_records WHERE org_id = $1`, [a.orgId]).catch(() => null);
    const integrationErrors = await q(`SELECT e.id, e.message, e.kind, e.at, i.name AS integration, i.id AS integration_id FROM integration_events e JOIN integrations i ON i.id = e.integration_id
      WHERE e.org_id = $1 AND e.level = 'error' ORDER BY e.at DESC LIMIT 10`, [a.orgId]);
    const emailFailures = await one<any>(`SELECT count(*) FILTER (WHERE status = 'failed')::int AS failed, count(*) FILTER (WHERE status = 'sent')::int AS sent,
      count(*) FILTER (WHERE status = 'simulated')::int AS simulated FROM email_log WHERE org_id = $1 AND created_at > now() - interval '7 days'`, [a.orgId]);
    const webhooks = await one<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'failing')::int AS failing FROM webhooks WHERE org_id = $1`, [a.orgId]);
    const storage = /^[0-9a-f-]{36}$/.test(a.orgId) ? await dirUsage(path.join(config.storageDir, a.orgId)) : { bytes: 0, files: 0, truncated: false };
    const files = await one<any>(`SELECT count(*)::int AS n, coalesce(sum(size_bytes), 0)::bigint AS bytes FROM files WHERE org_id = $1 AND deleted_at IS NULL`, [a.orgId]);
    const workerFresh = workerLast?.at ? Date.now() - new Date(workerLast.at).getTime() < 15 * 60_000 : null;
    return {
      checkedAt: new Date().toISOString(),
      version: config.version,
      isDemo: a.isDemo,
      database: { ok: dbOk, error: dbError, latencyMs: dbLatencyMs, driver: db().kind },
      jobs: { byStatus: Object.fromEntries(jobs.map((j) => [j.status, j.n])), queued: queue?.queued ?? 0, running: queue?.running ?? 0,
        oldestQueuedSeconds: queue?.oldest_queued_seconds ?? null, lastFinishedAt: queue?.last_finished_at ?? null, failedRecent: failedJobs,
        worker: { lastActivityAt: workerLast?.at ?? null, recentlyActive: workerFresh } },
      integrations, collectors, backups, webhooks,
      storage: { ...storage, trackedFiles: files?.n ?? 0, trackedBytes: Number(files?.bytes ?? 0) },
      email: emailFailures,
      errors: { integrations: integrationErrors },
    };
  });

  /** Diagnostic information for support requests (no secrets, no personal data beyond the caller). */
  app.get('/platform/diagnostics', async (req) => {
    const a = requireAuth(req);
    return {
      version: config.version, orgId: a.orgId, orgName: a.orgName, isDemo: a.isDemo, role: a.roleName, serverTime: new Date().toISOString(),
      database: db().kind, node: process.version, uptimeSeconds: Math.round(process.uptime()),
    };
  });
};

export default routes;
