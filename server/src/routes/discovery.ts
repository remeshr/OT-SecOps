import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { assertSiteAccess, requirePerm, siteClause } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { badRequest } from '../lib/errors.js';
import { getResource, getResourceRow } from '../resources/engine.js';

const CIDR = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}(\/([0-9]|[12]\d|3[0-2]))?$/;

const routes: FastifyPluginAsync = async (app) => {
  /** Discovery health at a glance: collectors, policy, review queues and recent jobs. Passive is the default. */
  app.get('/discovery/overview', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const policy = (await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'discovery'`, [a.orgId]))?.value
      ?? { defaultMode: 'passive', activeAssessmentRequiresApproval: true, excludedCategories: [], excludedRanges: [], respectBlackouts: true, staleAfterHours: 24 };
    const stale = Number(policy.staleAfterHours ?? 24);
    const cp: unknown[] = [a.orgId, String(stale)];
    const collectors = await one<any>(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE status = 'online' AND last_heartbeat > now() - ($2 || ' hours')::interval)::int AS online,
        count(*) FILTER (WHERE status = 'degraded')::int AS degraded,
        count(*) FILTER (WHERE status = 'offline' OR (status IN ('online','degraded') AND (last_heartbeat IS NULL OR last_heartbeat <= now() - ($2 || ' hours')::interval)))::int AS offline,
        count(*) FILTER (WHERE status = 'pending')::int AS pending,
        count(*) FILTER (WHERE status = 'disabled')::int AS disabled,
        count(*) FILTER (WHERE is_demo)::int AS demo,
        count(*) FILTER (WHERE update_status = 'available')::int AS updates,
        max(last_heartbeat) AS last_heartbeat
      FROM collectors t WHERE t.org_id = $1 AND ${siteClause(a, 't.site_id', cp)}`, cp);
    const ap: unknown[] = [a.orgId];
    const assets = await one<any>(`SELECT
        count(*) FILTER (WHERE management_status = 'unidentified' AND lifecycle_status <> 'retired')::int AS unidentified,
        count(*) FILTER (WHERE management_status = 'unmanaged' AND lifecycle_status <> 'retired')::int AS unmanaged,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND (last_seen IS NULL))::int AS never_observed,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND last_seen < now() - interval '7 days')::int AS not_seen_7d,
        count(*) FILTER (WHERE lifecycle_status <> 'retired')::int AS active
      FROM assets t WHERE t.org_id = $1 AND ${siteClause(a, 't.site_id', ap)}`, ap);
    const fp: unknown[] = [a.orgId];
    const flows = await one<any>(`SELECT count(*) FILTER (WHERE approval_status = 'unreviewed')::int AS unreviewed,
        count(*) FILTER (WHERE src_asset_id IS NULL OR dst_asset_id IS NULL)::int AS unknown_endpoints
      FROM network_flows t WHERE t.org_id = $1 AND ${siteClause(a, 't.site_id', fp)}`, fp);
    const jp: unknown[] = [a.orgId];
    const jobs = await q(`SELECT id, ref, kind, status, site_name, collector_name, started_at, finished_at, summary, created_at FROM v_discovery_jobs t
      WHERE t.org_id = $1 AND ${siteClause(a, 't.site_id', jp)} ORDER BY created_at DESC LIMIT 6`, jp);
    const sp: unknown[] = [a.orgId];
    const active = a.permissions.has('vulns:read') ? await one<any>(`SELECT count(*) FILTER (WHERE status IN ('draft','awaiting_approval'))::int AS pending,
        count(*) FILTER (WHERE status IN ('approved','scheduled','running'))::int AS approved
      FROM assessment_jobs t WHERE t.org_id = $1 AND t.method = 'active' AND ${siteClause(a, 't.site_id', sp)}`, sp) : null;
    const sensor = await one<any>(`SELECT name, support_level, status FROM integrations WHERE org_id = $1 AND category = 'ot_sensor' ORDER BY support_level = 'supported' DESC LIMIT 1`, [a.orgId]);
    return { policy, collectors, assets, flows, jobs, activeAssessments: active, sensorIntegration: sensor ?? null, isDemo: a.isDemo, refreshedAt: new Date().toISOString() };
  });

  /**
   * Register a passive plant collector. Returns a one-time enrollment token (only its hash is stored).
   * The collector connects outbound over TLS; no inbound firewall opening into the plant is required.
   */
  app.post('/discovery/collectors', async (req) => {
    const a = requirePerm(req, 'integrations:write');
    const body = z.object({
      name: z.string().trim().min(3).max(120),
      site_id: z.string().uuid(),
      protocols: z.array(z.string().trim().min(1).max(60)).max(40).default([]),
      scope: z.array(z.string().trim()).max(100).default([]),
      connectivity: z.enum(['outbound', 'offline_import']).default('outbound'),
    }).parse(req.body);
    const site = await getResourceRow(getResource('sites'), a, body.site_id);
    assertSiteAccess(a, site.id);
    const bad = body.scope.find((s) => !CIDR.test(s) && !/^span:[\w./-]{1,60}$/.test(s));
    if (bad) throw badRequest(`"${bad}" is not a valid CIDR range or span port (use e.g. 10.10.0.0/16 or span:SW-CORE-01/Gi1/0/24)`);
    const token = `otc_${randomToken(32)}`; // same format the collector ingest/heartbeat endpoints accept
    const row = await one<any>(`INSERT INTO collectors (org_id, site_id, name, mode, status, is_demo, protocols, scope, connectivity, enrollment_token_hash)
      VALUES ($1,$2,$3,'passive','pending',$4,$5,$6,$7,$8) RETURNING id, name, status, mode, is_demo, created_at`,
      [a.orgId, site.id, body.name, a.isDemo, body.protocols, body.scope, body.connectivity, sha256(token)]);
    await audit(a, { action: 'collectors.register', targetType: 'collectors', targetId: row!.id, targetLabel: body.name,
      changes: { site: site.name, scope: body.scope, protocols: body.protocols, connectivity: body.connectivity, mode: 'passive' } });
    return {
      collector: row,
      enrollmentToken: token,
      note: a.isDemo
        ? 'Demonstration organisation: no real collector will connect. The token is shown for illustration only.'
        : 'Copy this token now — it is shown once. Install the collector in the plant DMZ and enrol it with this token; it connects outbound only.',
    };
  });

  /** Replace the enrollment token of a collector that has not enrolled yet (lost token). */
  app.post('/discovery/collectors/:id/token', async (req) => {
    const a = requirePerm(req, 'integrations:write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const c = await getResourceRow(getResource('collectors'), a, id);
    if (c.enrolled_at) throw badRequest('This collector is already enrolled. Disable it and register a new one to re-enrol.');
    const token = `otc_${randomToken(32)}`; // same format the collector ingest/heartbeat endpoints accept
    await q(`UPDATE collectors SET enrollment_token_hash = $3, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, sha256(token)]);
    await audit(a, { action: 'collectors.token_rotate', targetType: 'collectors', targetId: id, targetLabel: c.name });
    return { enrollmentToken: token };
  });
};

export default routes;
