import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { getResource, getResourceRow } from '../resources/engine.js';

const routes: FastifyPluginAsync = async (app) => {
  /** Site/plant/area overview: descendants, asset posture, zones, collectors and the maintenance calendar. */
  app.get('/sites/:id/summary', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const site = await getResourceRow(getResource('sites'), a, id);
    const tree = await q<any>(`WITH RECURSIVE t AS (SELECT id FROM sites WHERE id = $2 AND org_id = $1 UNION ALL SELECT s.id FROM sites s JOIN t ON s.parent_id = t.id) SELECT id FROM t`, [a.orgId, id]);
    const ids = tree.map((r) => r.id);
    const top = site.kind === 'site' ? site.id : (await one<any>(`WITH RECURSIVE up AS (SELECT id, parent_id FROM sites WHERE id = $1 UNION ALL SELECT s.id, s.parent_id FROM sites s JOIN up ON s.id = up.parent_id) SELECT id FROM up WHERE parent_id IS NULL`, [id]))?.id;
    const assetWhere = `org_id = $1 AND (site_id = ANY($2::uuid[]) OR plant_id = ANY($2::uuid[]) OR area_id = ANY($2::uuid[]))`;
    const [posture, byCategory, zones, collectors, windows] = await Promise.all([
      one<any>(`SELECT count(*) FILTER (WHERE lifecycle_status <> 'retired')::int AS total,
          count(*) FILTER (WHERE lifecycle_status <> 'retired' AND criticality = 'critical')::int AS critical,
          count(*) FILTER (WHERE lifecycle_status <> 'retired' AND criticality = 'high')::int AS high,
          count(*) FILTER (WHERE lifecycle_status <> 'retired' AND safety_relevant)::int AS safety,
          count(*) FILTER (WHERE lifecycle_status <> 'retired' AND management_status <> 'managed')::int AS unmanaged,
          count(*) FILTER (WHERE lifecycle_status <> 'retired' AND owner_id IS NULL)::int AS no_owner,
          count(*) FILTER (WHERE lifecycle_status <> 'retired' AND (support_status = 'unsupported' OR lifecycle_status = 'end_of_life'))::int AS unsupported,
          max(last_seen) AS last_seen
        FROM assets WHERE ${assetWhere}`, [a.orgId, ids]),
      q(`SELECT coalesce(c.name, 'Uncategorised') AS name, count(*)::int AS count FROM assets t LEFT JOIN asset_categories c ON c.id = t.category_id
         WHERE t.org_id = $1 AND t.lifecycle_status <> 'retired' AND (t.site_id = ANY($2::uuid[]) OR t.plant_id = ANY($2::uuid[]) OR t.area_id = ANY($2::uuid[])) GROUP BY 1 ORDER BY 2 DESC`, [a.orgId, ids]),
      top ? q(`SELECT id, name, purdue_level, asset_count, owner_name FROM v_zones WHERE org_id = $1 AND site_id = $2 ORDER BY purdue_level, name`, [a.orgId, top]) : [],
      top ? q(`SELECT id, name, status, version, last_heartbeat, is_demo, mode FROM collectors WHERE org_id = $1 AND site_id = $2 ORDER BY name`, [a.orgId, top]) : [],
      a.permissions.has('patches:read') || a.permissions.has('tasks:read')
        ? q(`SELECT id, ref, title, kind, starts_at, ends_at, status, production_constraints FROM maintenance_windows
             WHERE org_id = $1 AND site_id = ANY($2::uuid[]) AND ends_at >= now() - interval '1 day' AND status <> 'cancelled' ORDER BY starts_at LIMIT 12`, [a.orgId, [...ids, top].filter(Boolean)])
        : null,
    ]);
    return { site, posture, byCategory, zones, collectors, windows, topSiteId: top ?? null, refreshedAt: new Date().toISOString() };
  });
};

export default routes;
