import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, siteClause, type AuthCtx } from '../auth/context.js';
import { one, q, tx } from '../db/index.js';
import { audit, notify, usersWithPermission } from '../lib/audit.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';
import { createResource, getResource, getResourceRow, updateResource } from '../resources/engine.js';

const uuid = z.string().uuid();
const csv = (v?: string) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
const APPROVAL_RANK: Record<string, number> = { approved: 0, unreviewed: 1, unapproved: 2, escalated: 3 };
const CRIT_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 };

/** Expand a site id to itself plus its plants/areas (assets carry site_id, plant_id and area_id). */
async function siteFilterSql(auth: AuthCtx, siteIds: string[], params: unknown[], alias = 't') {
  if (!siteIds.length) return 'TRUE';
  params.push(siteIds);
  const p = `$${params.length}::uuid[]`;
  return `(${alias}.site_id = ANY(${p}) OR ${alias}.plant_id = ANY(${p}) OR ${alias}.area_id = ANY(${p}))`;
}

export async function buildGraph(auth: AuthCtx, f: { site: string[]; zone: string[]; protocol: string[]; criticality: string[]; includeRetired?: boolean }) {
  const params: unknown[] = [auth.orgId];
  const where = [`t.org_id = $1`, siteClause(auth, 't.site_id', params)];
  if (!f.includeRetired) where.push(`t.lifecycle_status <> 'retired'`);
  where.push(await siteFilterSql(auth, f.site, params));
  if (f.zone.length) {
    const hasNone = f.zone.includes('__none__');
    params.push(f.zone.filter((z) => z !== '__none__'));
    where.push(`(t.zone_id = ANY($${params.length}::uuid[])${hasNone ? ' OR t.zone_id IS NULL' : ''})`);
  }
  if (f.criticality.length) { params.push(f.criticality); where.push(`t.criticality = ANY($${params.length}::text[])`); }
  const nodes = await q<any>(`
    SELECT t.id, t.ref, t.name, t.hostname, t.primary_ip, t.ip_addresses, t.category_key, t.category_name, t.vendor, t.model, t.firmware, t.criticality, t.safety_relevant,
      t.zone_id, t.zone_name, coalesce(t.purdue_level, z.purdue_level) AS purdue_level, t.site_id, t.site_name, t.management_status, t.lifecycle_status,
      t.monitoring_coverage, t.vuln_count, t.critical_vuln_count, t.last_seen, t.owner_name, t.operational_role,
      (SELECT count(*) FROM alert_assets aa JOIN alerts al ON al.id = aa.alert_id WHERE aa.asset_id = t.id AND al.status NOT IN ('closed','suppressed'))::int AS open_alerts
    FROM v_assets t LEFT JOIN zones z ON z.id = t.zone_id
    WHERE ${where.join(' AND ')} ORDER BY t.criticality, t.name LIMIT 1500`, params);
  const ids = nodes.map((n) => n.id);
  const nodeIds = new Set(ids);
  // Flows touching any visible node; the other endpoint may be unknown (no asset) or outside the filter.
  const fp: unknown[] = [auth.orgId, ids];
  let protoSql = '';
  if (f.protocol.length) { fp.push(f.protocol); protoSql = ` AND t.protocol = ANY($${fp.length}::text[])`; }
  const flows = ids.length ? await q<any>(`
    SELECT t.id, t.src_asset_id, t.dst_asset_id, t.src_ip, t.dst_ip, t.protocol, t.port, t.approval_status, t.unusual, t.origin, t.in_baseline,
           t.bytes_total, t.last_seen, t.conduit_id
    FROM network_flows t WHERE t.org_id = $1 AND (t.src_asset_id = ANY($2::uuid[]) OR t.dst_asset_id = ANY($2::uuid[])) AND ${siteClause(auth, 't.site_id', fp)}${protoSql}
    LIMIT 6000`, fp) : [];
  const edges = new Map<string, any>();
  const unknownNodes = new Map<string, any>();
  for (const fl of flows) {
    const src = fl.src_asset_id && nodeIds.has(fl.src_asset_id) ? fl.src_asset_id : fl.src_asset_id ? null : `ip:${fl.src_ip}`;
    const dst = fl.dst_asset_id && nodeIds.has(fl.dst_asset_id) ? fl.dst_asset_id : fl.dst_asset_id ? null : `ip:${fl.dst_ip}`;
    if (!src || !dst) continue; // endpoint filtered out
    for (const [k, ip] of [[src, fl.src_ip], [dst, fl.dst_ip]] as const) {
      if (k.startsWith('ip:') && !unknownNodes.has(k)) unknownNodes.set(k, { id: k, ref: null, name: ip, primary_ip: ip, unknown: true, category_key: 'unknown', criticality: 'unknown', management_status: 'unidentified', vuln_count: 0, critical_vuln_count: 0, open_alerts: 0, safety_relevant: false });
    }
    const key = `${src}>${dst}`;
    let e = edges.get(key);
    if (!e) { e = { id: `f:${key}`, source: src, target: dst, type: 'flow', protocols: [], ports: [], flowIds: [], approval: 'approved', unusual: false, origin: 'documented', bytes: 0, last_seen: null, unapproved: 0, unreviewed: 0 }; edges.set(key, e); }
    if (!e.protocols.includes(fl.protocol)) e.protocols.push(fl.protocol);
    if (fl.port !== null && !e.ports.includes(fl.port)) e.ports.push(fl.port);
    e.flowIds.push(fl.id);
    if ((APPROVAL_RANK[fl.approval_status] ?? 0) > (APPROVAL_RANK[e.approval] ?? 0)) e.approval = fl.approval_status;
    if (fl.approval_status === 'unapproved' || fl.approval_status === 'escalated') e.unapproved++;
    if (fl.approval_status === 'unreviewed') e.unreviewed++;
    e.unusual ||= fl.unusual;
    if (fl.origin === 'observed') e.origin = 'observed';
    e.bytes += Number(fl.bytes_total ?? 0);
    if (!e.last_seen || new Date(fl.last_seen) > new Date(e.last_seen)) e.last_seen = fl.last_seen;
  }
  // Documented / observed asset relationships (dependencies) between visible nodes.
  const rels = ids.length && !f.protocol.length ? await q<any>(`SELECT id, source_asset_id, target_asset_id, kind, origin, description FROM asset_relationships
    WHERE org_id = $1 AND source_asset_id = ANY($2::uuid[]) AND target_asset_id = ANY($2::uuid[])`, [auth.orgId, ids]) : [];
  const relEdges = rels.map((r) => ({ id: `r:${r.id}`, source: r.source_asset_id, target: r.target_asset_id, type: 'relationship', kind: r.kind, origin: r.origin, description: r.description }));
  // When filtering by protocol, show only the nodes that participate.
  let outNodes = [...nodes, ...unknownNodes.values()];
  if (f.protocol.length) {
    const used = new Set([...edges.values()].flatMap((e) => [e.source, e.target]));
    outNodes = outNodes.filter((n) => used.has(n.id));
  }
  const unapprovedByNode = new Map<string, number>();
  for (const e of edges.values()) for (const n of [e.source, e.target]) unapprovedByNode.set(n, (unapprovedByNode.get(n) ?? 0) + e.unapproved);
  for (const n of outNodes) n.unapproved_flows = unapprovedByNode.get(n.id) ?? 0;
  const zp: unknown[] = [auth.orgId];
  const siteZ = f.site.length ? (zp.push(f.site), ` AND (t.site_id = ANY($${zp.length}::uuid[]))`) : '';
  const zones = await q<any>(`SELECT t.id, t.name, t.purdue_level, t.site_id, t.site_name, t.security_level_target, t.asset_count FROM v_zones t
    WHERE t.org_id = $1 AND ${siteClause(auth, 't.site_id', zp)}${siteZ} ORDER BY t.purdue_level, t.name`, zp);
  const zoneIds = zones.map((z) => z.id);
  const conduits = zoneIds.length ? await q<any>(`SELECT id, ref, name, from_zone_id, to_zone_id, status, allowed_protocols, allowed_ports, direction FROM conduits
    WHERE org_id = $1 AND from_zone_id = ANY($2::uuid[]) AND to_zone_id = ANY($2::uuid[])`, [auth.orgId, zoneIds]) : [];
  const allEdges = [...edges.values(), ...relEdges];
  return {
    nodes: outNodes, edges: allEdges, zones, conduits,
    stats: {
      nodes: outNodes.length, assets: nodes.length, unknown: unknownNodes.size, flows: flows.length, edges: edges.size, relationships: relEdges.length,
      unapproved: [...edges.values()].reduce((s, e) => s + e.unapproved, 0), unreviewed: [...edges.values()].reduce((s, e) => s + e.unreviewed, 0),
      truncated: nodes.length >= 1500,
    },
    refreshedAt: new Date().toISOString(),
  };
}

const routes: FastifyPluginAsync = async (app) => {
  app.get('/network/graph', async (req) => {
    const a = requirePerm(req, 'network:read', 'assets:read');
    const qs = z.object({ site: z.string().optional(), zone: z.string().optional(), protocol: z.string().optional(), criticality: z.string().optional(), retired: z.string().optional() }).parse(req.query);
    const site = csv(qs.site), zone = csv(qs.zone);
    if ([...site, ...zone.filter((x) => x !== '__none__')].some((x) => !uuid.safeParse(x).success)) throw badRequest('Invalid site or zone filter');
    const crit = csv(qs.criticality);
    if (crit.some((c) => !(c in CRIT_RANK))) throw badRequest('Invalid criticality filter');
    return buildGraph(a, { site, zone, protocol: csv(qs.protocol).slice(0, 30), criticality: crit, includeRetired: qs.retired === '1' });
  });

  app.get('/network/protocols', async (req) => {
    const a = requirePerm(req, 'network:read');
    const p: unknown[] = [a.orgId];
    return q(`SELECT protocol, count(*)::int AS count FROM network_flows t WHERE t.org_id = $1 AND ${siteClause(a, 't.site_id', p)} GROUP BY protocol ORDER BY count DESC LIMIT 100`, p);
  });

  /** Headline counts for flows / unknown connections pages. */
  app.get('/network/summary', async (req) => {
    const a = requirePerm(req, 'network:read');
    const p: unknown[] = [a.orgId];
    const flows = await one<any>(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE approval_status = 'approved')::int AS approved,
        count(*) FILTER (WHERE approval_status = 'unreviewed')::int AS unreviewed,
        count(*) FILTER (WHERE approval_status = 'unapproved')::int AS unapproved,
        count(*) FILTER (WHERE approval_status = 'escalated')::int AS escalated,
        count(*) FILTER (WHERE unusual)::int AS unusual,
        count(*) FILTER (WHERE NOT in_baseline)::int AS outside_baseline,
        count(*) FILTER (WHERE src_asset_id IS NULL OR dst_asset_id IS NULL)::int AS unknown_endpoints,
        count(*) FILTER (WHERE origin = 'documented')::int AS documented,
        max(last_seen) AS last_seen
      FROM network_flows t WHERE t.org_id = $1 AND ${siteClause(a, 't.site_id', p)}`, p);
    const dp: unknown[] = [a.orgId];
    const deviations = await one<any>(`SELECT count(*) FILTER (WHERE status = 'open')::int AS open, count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
        count(*) FILTER (WHERE status = 'exception')::int AS exceptions, count(*) FILTER (WHERE status = 'exception' AND exception_expires < current_date + 30)::int AS exceptions_expiring,
        count(*) FILTER (WHERE status IN ('open','in_progress') AND severity IN ('critical','high'))::int AS high_open
      FROM segmentation_deviations t WHERE t.org_id = $1 AND ${siteClause(a, 't.site_id', dp)}`, dp);
    const ap: unknown[] = [a.orgId];
    const assets = await one<any>(`SELECT count(*) FILTER (WHERE management_status = 'unidentified')::int AS unidentified, count(*) FILTER (WHERE management_status = 'unmanaged')::int AS unmanaged
      FROM assets t WHERE t.org_id = $1 AND t.lifecycle_status <> 'retired' AND ${siteClause(a, 't.site_id', ap)}`, ap);
    return { flows, deviations, assets, refreshedAt: new Date().toISOString() };
  });

  // ---- Saved map layouts ---------------------------------------------------------------------------
  app.get('/network/layouts', async (req) => {
    const a = requirePerm(req, 'network:read');
    return q(`SELECT l.id, l.name, l.site_id, l.positions, l.options, l.created_at, l.user_id, u.name AS owner_name, (l.user_id IS NULL) AS shared
      FROM network_layouts l LEFT JOIN users u ON u.id = l.user_id
      WHERE l.org_id = $1 AND (l.user_id = $2 OR l.user_id IS NULL) ORDER BY l.user_id IS NULL, l.name`, [a.orgId, a.userId]);
  });

  app.post('/network/layouts', async (req) => {
    const a = requirePerm(req, 'network:read');
    const body = z.object({
      id: uuid.optional(),
      name: z.string().trim().min(1).max(80),
      site_id: uuid.nullable().optional(),
      positions: z.record(z.string(), z.object({ x: z.number().finite(), y: z.number().finite() })).refine((p) => Object.keys(p).length <= 5000, 'Too many nodes'),
      options: z.record(z.string(), z.any()).default({}),
      shared: z.boolean().default(false),
    }).parse(req.body);
    if (body.shared && !a.permissions.has('network:write')) throw forbidden('Sharing a layout with the organisation requires network:write');
    if (body.site_id) await getResourceRow(getResource('sites'), a, body.site_id);
    if (JSON.stringify(body.options).length > 20_000) throw badRequest('Layout options are too large');
    if (body.id) {
      const ex = await one<any>(`SELECT * FROM network_layouts WHERE org_id = $1 AND id = $2`, [a.orgId, body.id]);
      if (!ex) throw notFound('Layout not found');
      if (ex.user_id ? ex.user_id !== a.userId : !a.permissions.has('network:write')) throw forbidden('You can only update your own layouts');
      const row = await one(`UPDATE network_layouts SET name = $3, site_id = $4, positions = $5, options = $6, user_id = $7 WHERE org_id = $1 AND id = $2 RETURNING *`,
        [a.orgId, body.id, body.name, body.site_id ?? null, JSON.stringify(body.positions), JSON.stringify(body.options), body.shared ? null : a.userId]);
      await audit(a, { action: 'network_layouts.update', targetType: 'network_layouts', targetId: body.id, targetLabel: body.name });
      return row;
    }
    const row = await one<any>(`INSERT INTO network_layouts (org_id, user_id, name, site_id, positions, options) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [a.orgId, body.shared ? null : a.userId, body.name, body.site_id ?? null, JSON.stringify(body.positions), JSON.stringify(body.options)]);
    await audit(a, { action: 'network_layouts.create', targetType: 'network_layouts', targetId: row!.id, targetLabel: body.name, changes: { shared: body.shared, nodes: Object.keys(body.positions).length } });
    return row;
  });

  app.delete('/network/layouts/:id', async (req) => {
    const a = requirePerm(req, 'network:read');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const ex = await one<any>(`SELECT * FROM network_layouts WHERE org_id = $1 AND id = $2`, [a.orgId, id]);
    if (!ex) throw notFound('Layout not found');
    if (ex.user_id ? ex.user_id !== a.userId && !a.permissions.has('network:admin') : !a.permissions.has('network:write')) throw forbidden('You can only delete your own layouts');
    await q(`DELETE FROM network_layouts WHERE id = $1`, [id]);
    await audit(a, { action: 'network_layouts.delete', targetType: 'network_layouts', targetId: id, targetLabel: ex.name });
    return { ok: true };
  });

  // ---- Flow escalation (creates a SOC alert or a task; flows are marked escalated) --------------------------
  app.post('/network/flows/escalate', async (req) => {
    const a = requirePerm(req, 'network:write');
    const body = z.object({
      ids: z.array(uuid).min(1).max(200),
      target: z.enum(['alert', 'task']),
      note: z.string().trim().min(5, 'Describe why these flows are being escalated').max(4000),
      severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      owner_id: uuid.optional(),
    }).parse(req.body);
    const def = getResource('network_flows');
    const flows = [] as any[];
    for (const id of body.ids) flows.push(await getResourceRow(def, a, id));
    const assetIds = [...new Set(flows.flatMap((f) => [f.src_asset_id, f.dst_asset_id]).filter(Boolean))];
    const maxCrit = flows.reduce((m, f) => Math.max(m, CRIT_RANK[f.max_criticality] ?? 0), 0);
    const severity = body.severity ?? (maxCrit >= 4 ? 'high' : maxCrit >= 3 ? 'medium' : 'low');
    const sites = [...new Set(flows.map((f) => f.site_id).filter(Boolean))];
    const describe = (f: any) => `${f.ref}: ${f.src_name ?? f.src_ip} → ${f.dst_name ?? f.dst_ip} ${f.protocol}${f.port ? `/${f.port}` : ''} (${f.approval_status})`;
    const title = flows.length === 1
      ? `Escalated communication: ${flows[0].src_name ?? flows[0].src_ip} → ${flows[0].dst_name ?? flows[0].dst_ip} (${flows[0].protocol})`
      : `Escalated communications: ${flows.length} flows`;
    let created: { type: string; id: string; ref: string; link: string };
    if (body.target === 'alert') {
      if (!a.permissions.has('threats:read')) throw forbidden('Creating an alert requires access to Threat Monitoring');
      created = await tx(async (db) => {
        const ref = await nextRef(a.orgId, 'ALR', db);
        const first = flows.reduce((m, f) => (new Date(f.first_seen) < m ? new Date(f.first_seen) : m), new Date());
        const last = flows.reduce((m, f) => (new Date(f.last_seen) > m ? new Date(f.last_seen) : m), new Date(0));
        const [al] = await db.query<any>(`INSERT INTO alerts (org_id, ref, title, description, category, severity, confidence, source, site_id, first_seen, last_seen, evidence, baseline_deviation, recommended_steps)
          VALUES ($1,$2,$3,$4,'policy_violation',$5,'medium','Network visibility (analyst escalation)',$6,$7,$8,$9,$10,$11) RETURNING id, ref`,
          [a.orgId, ref, title.slice(0, 300), `${body.note}\n\nEscalated by ${a.name} from Communication Flows.`, severity, sites.length === 1 ? sites[0] : null, first.toISOString(), last.toISOString(),
            JSON.stringify(flows.map((f) => ({ at: f.last_seen, kind: 'network_flow', detail: describe(f), flow_id: f.id }))),
            flows.some((f) => !f.in_baseline) ? 'One or more flows are outside the learned communication baseline.' : null,
            ['Confirm with the asset owner whether the communication is expected', 'Check the conduit policy for the zones involved', 'If unauthorised, raise a change request to block it through the approved workflow']]);
        for (const id of assetIds) await db.query(`INSERT INTO alert_assets (org_id, alert_id, asset_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [a.orgId, al.id, id]);
        await audit(a, { action: 'alerts.create_from_flows', targetType: 'alerts', targetId: al.id, targetLabel: title, changes: { flows: flows.map((f) => f.ref), severity } }, db);
        return { type: 'alert', id: al.id, ref: al.ref, link: `/threats/alerts/${al.id}` };
      });
      const analysts = await usersWithPermission(a.orgId, 'threats:write', sites.length === 1 ? sites[0] : null);
      await notify(a.orgId, analysts.filter((u) => u !== a.userId), { kind: 'alert', title: `New escalated alert: ${title}`, link: created.link, severity: severity === 'critical' || severity === 'high' ? 'high' : 'medium' });
    } else {
      const task = await createResource(getResource('tasks'), a, {
        title: title.slice(0, 300), type: 'investigation', priority: severity, status: 'todo', owner_id: body.owner_id ?? null,
        site_id: sites.length === 1 ? sites[0] : null,
        description: `${body.note}\n\nFlows:\n${flows.map((f) => `• ${describe(f)}`).join('\n')}`,
        due_date: new Date(Date.now() + (severity === 'critical' ? 2 : severity === 'high' ? 7 : 14) * 86400_000).toISOString().slice(0, 10),
        links: [...flows.map((f) => ({ type: 'network_flow', id: f.id, label: f.ref })), ...assetIds.map((id) => ({ type: 'asset', id, label: flows.find((f) => f.src_asset_id === id)?.src_name ?? flows.find((f) => f.dst_asset_id === id)?.dst_name ?? 'Asset' }))],
      });
      created = { type: 'task', id: task.id, ref: task.ref, link: `/tasks/${task.id}` };
    }
    for (const f of flows) await updateResource(def, a, f.id, { approval_status: 'escalated' });
    await audit(a, { action: 'network_flows.escalate', targetType: 'network_flows', changes: { flows: flows.map((f) => f.ref), target: body.target, created: created.ref } });
    return { created, escalated: flows.length };
  });

  // ---- Unknown endpoints (flows whose source or destination has no asset record) --------------------------
  app.get('/network/unknown-endpoints', async (req) => {
    const a = requirePerm(req, 'network:read');
    const qs = z.object({ q: z.string().max(100).optional() }).parse(req.query);
    const p: unknown[] = [a.orgId];
    const scope = siteClause(a, 'f.site_id', p);
    let search = '';
    if (qs.q?.trim()) { p.push(`%${qs.q.trim().replace(/[%_\\]/g, (m) => '\\' + m)}%`); search = `AND x.ip ILIKE $${p.length}`; }
    const rows = await q<any>(`
      WITH x AS (
        SELECT f.src_ip AS ip, f.site_id, f.protocol, f.port, f.first_seen, f.last_seen, f.dst_asset_id AS peer_id, f.approval_status, f.id, 'outbound' AS dir
        FROM network_flows f WHERE f.org_id = $1 AND f.src_asset_id IS NULL AND ${scope}
        UNION ALL
        SELECT f.dst_ip, f.site_id, f.protocol, f.port, f.first_seen, f.last_seen, f.src_asset_id, f.approval_status, f.id, 'inbound'
        FROM network_flows f WHERE f.org_id = $1 AND f.dst_asset_id IS NULL AND ${scope}
      )
      SELECT x.ip, min(s.name) AS site_name, min(x.site_id::text) AS site_id, count(DISTINCT x.id)::int AS flow_count,
        array_agg(DISTINCT x.protocol) AS protocols, min(x.first_seen) AS first_seen, max(x.last_seen) AS last_seen,
        array_remove(array_agg(DISTINCT pa.name), NULL) AS peers, max(pa.criticality) FILTER (WHERE pa.criticality = 'critical') AS critical_peer,
        bool_or(pa.safety_relevant) AS safety_peer,
        count(DISTINCT x.id) FILTER (WHERE x.approval_status = 'unreviewed')::int AS unreviewed,
        bool_or(x.dir = 'outbound') AS initiates,
        (SELECT json_agg(json_build_object('id', c.id, 'ref', c.ref, 'name', c.name)) FROM (SELECT id, ref, name FROM assets WHERE org_id = $1 AND x.ip = ANY(ip_addresses) LIMIT 3) c) AS ip_candidates
      FROM x LEFT JOIN sites s ON s.id = x.site_id LEFT JOIN assets pa ON pa.id = x.peer_id
      WHERE TRUE ${search}
      GROUP BY x.ip ORDER BY max(x.last_seen) DESC LIMIT 500`, p);
    return { data: rows, total: rows.length, refreshedAt: new Date().toISOString() };
  });

  /** Attribute an unknown endpoint's flows to an asset (an analyst decision — IP alone never links automatically). */
  app.post('/network/unknown-endpoints/link', async (req) => {
    const a = requirePerm(req, 'network:write', 'assets:read');
    const body = z.object({ ip: z.string().trim().min(3).max(60), asset_id: uuid, add_ip: z.boolean().default(true), note: z.string().max(1000).optional() }).parse(req.body);
    const asset = await getResourceRow(getResource('assets'), a, body.asset_id);
    const p: unknown[] = [a.orgId, body.ip, asset.id];
    const scope = siteClause(a, 'site_id', p);
    const src = await q<{ n: number }>(`WITH u AS (UPDATE network_flows SET src_asset_id = $3, updated_at = now() WHERE org_id = $1 AND src_ip = $2 AND src_asset_id IS NULL AND ${scope} RETURNING 1) SELECT count(*)::int AS n FROM u`, p);
    const dst = await q<{ n: number }>(`WITH u AS (UPDATE network_flows SET dst_asset_id = $3, updated_at = now() WHERE org_id = $1 AND dst_ip = $2 AND dst_asset_id IS NULL AND ${scope} RETURNING 1) SELECT count(*)::int AS n FROM u`, p);
    const linked = (src[0]?.n ?? 0) + (dst[0]?.n ?? 0);
    if (!linked) throw badRequest('No unattributed flows for this address in your site scope');
    if (body.add_ip && !(asset.ip_addresses ?? []).includes(body.ip)) {
      await updateResource(getResource('assets'), a, asset.id, { ip_addresses: [...(asset.ip_addresses ?? []), body.ip] }).catch(() => {});
    }
    await q(`INSERT INTO asset_observations (org_id, asset_id, source, attributes) VALUES ($1,$2,'analyst',$3)`, [a.orgId, asset.id, JSON.stringify({ linked_ip: body.ip, flows: linked, note: body.note, by: a.name })]);
    await audit(a, { action: 'network_flows.attribute_endpoint', targetType: 'assets', targetId: asset.id, targetLabel: `${asset.ref} ${asset.name}`, changes: { ip: body.ip, flows: linked, note: body.note } });
    return { linked, asset: { id: asset.id, ref: asset.ref, name: asset.name } };
  });

  // ---- Segmentation: create task from deviation, enforcement capability ---------------------------------
  app.post('/network/deviations/:id/task', async (req) => {
    const a = requirePerm(req, 'network:write', 'tasks:write');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = z.object({ title: z.string().trim().max(300).optional(), owner_id: uuid.optional(), due_date: z.string().optional() }).parse(req.body ?? {});
    const def = getResource('segmentation_deviations');
    const d = await getResourceRow(def, a, id);
    const existing = await one<any>(`SELECT id, ref FROM tasks WHERE org_id = $1 AND links @> $2::jsonb AND status NOT IN ('done','cancelled')`, [a.orgId, JSON.stringify([{ type: 'segmentation_deviation', id }])]);
    if (existing) throw badRequest(`An open task already exists for this deviation (${existing.ref})`);
    const days = d.severity === 'critical' ? 7 : d.severity === 'high' ? 14 : d.severity === 'medium' ? 30 : 60;
    const task = await createResource(getResource('tasks'), a, {
      title: body.title || `Resolve segmentation deviation: ${d.title}`.slice(0, 300), type: 'mitigation', priority: d.severity, status: 'todo',
      owner_id: body.owner_id ?? d.owner_id ?? null, site_id: d.site_id ?? null,
      due_date: body.due_date || new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10),
      description: [`Deviation ${d.ref}: ${d.title}`, d.policy_name ? `Violated policy: ${d.policy_name}` : null,
        `Observed: ${d.src_name ?? 'unknown'} → ${d.dst_name ?? 'unknown'} ${d.protocol ?? ''}${d.port ? `/${d.port}` : ''}`,
        d.proposed_action ? `Proposed corrective action: ${d.proposed_action}` : null,
        'Any firewall or switch change must go through an approved change request; OT Security Operations does not push enforcement automatically.'].filter(Boolean).join('\n'),
      links: [{ type: 'segmentation_deviation', id: d.id, label: d.ref }, ...(d.flow_id ? [{ type: 'network_flow', id: d.flow_id, label: 'Flow' }] : []),
        ...[d.src_asset_id, d.dst_asset_id].filter(Boolean).map((x: string, i: number) => ({ type: 'asset', id: x, label: i === 0 ? d.src_name : d.dst_name }))],
    });
    if (d.status === 'open') await updateResource(def, a, id, { status: 'in_progress' });
    await audit(a, { action: 'segmentation_deviations.task', targetType: 'segmentation_deviations', targetId: id, targetLabel: d.title, changes: { task: task.ref } });
    return { task };
  });

  /** Enforcement capability: only available through an explicitly configured integration and an approved workflow. */
  app.get('/network/enforcement', async (req) => {
    const a = requirePerm(req, 'network:read');
    const integ = await one<any>(`SELECT id, name, provider, support_level, status FROM integrations WHERE org_id = $1 AND category = 'firewall' AND 'approved_actions' = ANY(capabilities) ORDER BY support_level = 'supported' DESC LIMIT 1`, [a.orgId]);
    const available = !!integ && integ.support_level !== 'unsupported' && integ.status === 'connected';
    return {
      available,
      integration: integ ?? null,
      reason: !integ ? 'No firewall enforcement integration is configured.'
        : integ.support_level === 'unsupported' ? `${integ.name} is not supported in this release. Segmentation changes must be made by your network team through an approved change request.`
        : integ.status !== 'connected' ? `${integ.name} is not connected.` : null,
    };
  });
};

export default routes;
