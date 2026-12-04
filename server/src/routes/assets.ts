import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { assertSiteAccess, requirePerm, siteClause, type AuthCtx } from '../auth/context.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { bulkUpdate, getResource, getResourceRow, listResource, updateResource } from '../resources/engine.js';
import { parseListQuery } from './resources.js';

const uuid = z.string().uuid();
const REL_KINDS = ['depends_on', 'controls', 'supervises', 'hosts', 'engineering_access', 'backs_up'] as const;
const CRIT_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 };

async function addComment(auth: AuthCtx, assetId: string, body: string, db: Queryable) {
  await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'assets',$2,$3,$4)`, [auth.orgId, assetId, auth.userId, body]);
}

/**
 * Dependency & operational impact of an asset.
 * Edges: "A depends_on B" means B is upstream of A; for controls/supervises/hosts/engineering_access/backs_up the source is upstream.
 * Downstream impact is traversed transitively (max 4 hops) so safety-relevant dependents further away are not missed.
 */
export async function assetImpact(auth: AuthCtx, assetId: string) {
  const assets = getResource('assets');
  const asset = await getResourceRow(assets, auth, assetId);
  const edgeSql = `SELECT CASE WHEN kind = 'depends_on' THEN target_asset_id ELSE source_asset_id END AS up,
                          CASE WHEN kind = 'depends_on' THEN source_asset_id ELSE target_asset_id END AS down, kind, origin
                   FROM asset_relationships WHERE org_id = $1`;
  const walk = (dir: 'down' | 'up') => {
    const from = dir === 'down' ? 'up' : 'down';
    const to = dir === 'down' ? 'down' : 'up';
    return q<any>(`WITH RECURSIVE e AS (${edgeSql}),
      d AS (
        SELECT ${to} AS id, 1 AS depth, kind, origin, ARRAY[$2::uuid, ${to}] AS path FROM e WHERE ${from} = $2
        UNION ALL
        SELECT e.${to}, d.depth + 1, e.kind, e.origin, d.path || e.${to} FROM e JOIN d ON e.${from} = d.id
        WHERE d.depth < 4 AND NOT (e.${to} = ANY(d.path))
      )
      SELECT DISTINCT ON (id) id, depth, kind, origin FROM d ORDER BY id, depth`, [auth.orgId, assetId]);
  };
  const [down, up] = await Promise.all([walk('down'), walk('up')]);
  const ids = [...new Set([...down, ...up].map((r) => r.id))];
  const params: unknown[] = [auth.orgId, ids];
  const visible = ids.length
    ? await q<any>(`SELECT t.id, t.ref, t.name, t.criticality, t.safety_relevant, t.category_name, t.site_name, t.zone_name, t.operational_role, t.management_status
                    FROM v_assets t WHERE t.org_id = $1 AND t.id = ANY($2::uuid[]) AND ${siteClause(auth, 't.site_id', params)}`, params)
    : [];
  const byId = new Map(visible.map((v) => [v.id, v]));
  const hiddenIds = ids.filter((i) => !byId.has(i));
  // Counted but not described: dependents outside the caller's site scope still matter for impact.
  const hidden = hiddenIds.length
    ? (await q<any>(`SELECT count(*)::int AS n, count(*) FILTER (WHERE safety_relevant)::int AS safety FROM assets WHERE org_id = $1 AND id = ANY($2::uuid[])`, [auth.orgId, hiddenIds]))[0]
    : { n: 0, safety: 0 };
  const shape = (rows: any[]) => rows.filter((r) => byId.has(r.id)).map((r) => ({ ...byId.get(r.id), depth: r.depth, kind: r.kind, origin: r.origin }))
    .sort((a, b) => a.depth - b.depth || (CRIT_RANK[b.criticality] ?? 0) - (CRIT_RANK[a.criticality] ?? 0));
  const downstream = shape(down);
  const upstream = shape(up);
  const peersParams: unknown[] = [auth.orgId, assetId];
  const peers = await q<any>(`
    SELECT p.id, p.ref, p.name, p.criticality, p.safety_relevant, count(*)::int AS flow_count,
           array_agg(DISTINCT f.protocol) AS protocols,
           count(*) FILTER (WHERE f.approval_status IN ('unapproved','escalated'))::int AS unapproved,
           max(f.last_seen) AS last_seen
    FROM network_flows f
    JOIN v_assets p ON p.id = CASE WHEN f.src_asset_id = $2 THEN f.dst_asset_id ELSE f.src_asset_id END
    WHERE f.org_id = $1 AND (f.src_asset_id = $2 OR f.dst_asset_id = $2) AND f.origin = 'observed' AND ${siteClause(auth, 'p.site_id', peersParams)}
    GROUP BY p.id, p.ref, p.name, p.criticality, p.safety_relevant
    ORDER BY count(*) DESC LIMIT 30`, peersParams);
  const safetyDependents = downstream.filter((d) => d.safety_relevant).length + (hidden.safety ?? 0);
  const criticalDependents = downstream.filter((d) => d.criticality === 'critical').length;
  const maxDown = Math.max(0, ...downstream.map((d) => CRIT_RANK[d.criticality] ?? 0));
  const level = asset.safety_relevant || safetyDependents > 0 ? 'critical'
    : Math.max(CRIT_RANK[asset.criticality] ?? 0, maxDown) >= 4 ? 'critical'
    : Math.max(CRIT_RANK[asset.criticality] ?? 0, maxDown) >= 3 ? 'high'
    : asset.criticality === 'unknown' && !downstream.length ? 'unknown' : Math.max(CRIT_RANK[asset.criticality] ?? 0, maxDown) >= 2 ? 'medium' : 'low';
  const notes: string[] = [];
  if (asset.safety_relevant) notes.push('This asset performs or supports a safety function. Changes require a process-safety review.');
  if (safetyDependents) notes.push(`${safetyDependents} safety-relevant asset(s) depend on this asset directly or indirectly.`);
  if (criticalDependents) notes.push(`${criticalDependents} critical asset(s) are downstream.`);
  if (hidden.n) notes.push(`${hidden.n} related asset(s) are outside your site scope and are counted but not listed.`);
  if (!down.length && !up.length) notes.push('No documented or observed dependencies are recorded. Missing dependency data is not evidence of low impact.');
  if (asset.criticality === 'unknown') notes.push('Criticality has not been assessed.');
  return {
    asset: { id: asset.id, ref: asset.ref, name: asset.name, criticality: asset.criticality, safety_relevant: asset.safety_relevant, operational_role: asset.operational_role },
    level, upstream, downstream, peers, hidden: hidden.n ?? 0, safetyDependents, criticalDependents, notes,
    dependencyDataRecorded: down.length + up.length > 0,
  };
}

// ---- Duplicate detection (fingerprint / serial / MAC / hostname — never IP alone) -----------------
export async function findDuplicateCandidates(auth: AuthCtx, opts: { assetId?: string; limit?: number } = {}) {
  const params: unknown[] = [auth.orgId];
  const scopeA = siteClause(auth, 'a.site_id', params);
  const scopeB = siteClause(auth, 'b.site_id', params);
  let only = '';
  if (opts.assetId) { params.push(opts.assetId); only = `AND (a.id = $${params.length} OR b.id = $${params.length})`; }
  const base = `FROM assets a JOIN assets b ON b.org_id = a.org_id AND a.id < b.id
    WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND b.lifecycle_status <> 'retired' AND ${scopeA} AND ${scopeB} ${only}`;
  const rows = await q<any>(`
    SELECT a_id, b_id, array_agg(DISTINCT reason) AS reasons FROM (
      SELECT a.id AS a_id, b.id AS b_id, 'fingerprint' AS reason ${base} AND a.fingerprint IS NOT NULL AND a.fingerprint = b.fingerprint
      UNION ALL
      SELECT a.id, b.id, 'serial' ${base} AND a.serial_number IS NOT NULL AND length(trim(a.serial_number)) > 3 AND lower(trim(a.serial_number)) = lower(trim(b.serial_number))
      UNION ALL
      SELECT a.id, b.id, 'mac' ${base} AND cardinality(a.mac_addresses) > 0 AND a.mac_addresses && b.mac_addresses
      UNION ALL
      SELECT a.id, b.id, 'hostname' ${base} AND a.hostname IS NOT NULL AND lower(a.hostname) = lower(b.hostname) AND a.site_id = b.site_id
    ) x GROUP BY a_id, b_id LIMIT ${Math.min(opts.limit ?? 200, 500)}`, params);
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap((r) => [r.a_id, r.b_id]))];
  const details = await q<any>(`SELECT id, ref, name, hostname, ip_addresses, mac_addresses, serial_number, vendor, model, firmware, site_name, zone_name, category_name,
      criticality, management_status, discovery_source, id_confidence, first_seen, last_seen, owner_name,
      (SELECT count(*) FROM network_flows f WHERE f.src_asset_id = v.id OR f.dst_asset_id = v.id)::int AS flow_count,
      vuln_count FROM v_assets v WHERE id = ANY($1::uuid[])`, [ids]);
  const byId = new Map(details.map((d) => [d.id, d]));
  const score: Record<string, number> = { fingerprint: 98, serial: 90, mac: 85, hostname: 60 };
  return rows.map((r) => {
    const a = byId.get(r.a_id), b = byId.get(r.b_id);
    const sharedIps = (a?.ip_addresses ?? []).filter((ip: string) => (b?.ip_addresses ?? []).includes(ip));
    const confidence = Math.min(99, Math.max(...r.reasons.map((x: string) => score[x] ?? 50)) + (r.reasons.length - 1) * 3);
    return { key: `${r.a_id}:${r.b_id}`, a, b, reasons: r.reasons, sharedIps, confidence };
  }).sort((x, y) => y.confidence - x.confidence);
}

/** Merge `dupId` into `survivorId`: the survivor keeps its stable reference; all links move; an observation and audit record the merge. */
async function mergeAssets(auth: AuthCtx, survivorId: string, dupId: string, reason: string) {
  if (survivorId === dupId) throw badRequest('Choose two different assets');
  const def = getResource('assets');
  return tx(async (db) => {
    const s = await getResourceRow(def, auth, survivorId, db);
    const d = await getResourceRow(def, auth, dupId, db);
    assertSiteAccess(auth, s.site_id); assertSiteAccess(auth, d.site_id);
    const uniq = (a: string[] = [], b: string[] = []) => [...new Set([...(a ?? []), ...(b ?? [])])];
    const fill = ['hostname', 'serial_number', 'vendor', 'model', 'firmware', 'os', 'category_id', 'plant_id', 'area_id', 'zone_id', 'purdue_level', 'owner_id',
      'backup_owner_id', 'operational_role', 'procurement_date', 'commission_date', 'support_expiry', 'eol_date', 'replacement_plan', 'description', 'fingerprint'];
    const patch: Record<string, unknown> = {};
    for (const k of fill) if ((s[k] === null || s[k] === undefined || s[k] === '') && d[k] !== null && d[k] !== undefined && d[k] !== '') patch[k] = d[k];
    patch.ip_addresses = uniq(s.ip_addresses, d.ip_addresses);
    patch.mac_addresses = uniq(s.mac_addresses, d.mac_addresses);
    patch.protocols = uniq(s.protocols, d.protocols);
    patch.tags = uniq(s.tags, d.tags);
    patch.safety_relevant = !!(s.safety_relevant || d.safety_relevant);
    if ((CRIT_RANK[d.criticality] ?? 0) > (CRIT_RANK[s.criticality] ?? 0)) patch.criticality = d.criticality;
    const times = (k: string, f: (a: number, b: number) => number) => {
      const v = [s[k], d[k]].filter(Boolean).map((x) => new Date(x).getTime());
      return v.length ? new Date(f(v[0], v[1] ?? v[0])).toISOString() : null;
    };
    patch.first_seen = times('first_seen', Math.min);
    patch.last_seen = times('last_seen', Math.max);
    patch.custom = { ...(d.custom ?? {}), ...(s.custom ?? {}) };
    if ((d.id_confidence ?? 0) > (s.id_confidence ?? 0)) patch.id_confidence = d.id_confidence;

    const moved: Record<string, number> = {};
    // 1. Every foreign key that references assets(id) — discovered from the catalogue so links added by other modules move too.
    const fks = await db.query<{ tbl: string; col: string }>(`
      SELECT cl.relname AS tbl, a.attname AS col FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'assets'::regclass AND array_length(c.conkey, 1) = 1 AND n.nspname = current_schema()`);
    for (const { tbl, col } of fks) {
      if (!/^[a-z_][a-z0-9_]*$/.test(tbl) || !/^[a-z_][a-z0-9_]*$/.test(col)) continue;
      await db.query('SAVEPOINT merge_fk');
      try {
        const r = await db.query<{ n: number }>(`WITH u AS (UPDATE ${tbl} SET ${col} = $1 WHERE ${col} = $2 RETURNING 1) SELECT count(*)::int AS n FROM u`, [survivorId, dupId]);
        await db.query('RELEASE SAVEPOINT merge_fk');
        if (r[0]?.n) moved[`${tbl}.${col}`] = r[0].n;
      } catch {
        // A unique link already exists for the survivor (e.g. the same vulnerability on both): move row by row, dropping exact duplicates.
        await db.query('ROLLBACK TO SAVEPOINT merge_fk');
        const rows = await db.query<{ ctid: string }>(`SELECT ctid::text AS ctid FROM ${tbl} WHERE ${col} = $1`, [dupId]);
        let n = 0;
        for (const row of rows) {
          await db.query('SAVEPOINT merge_row');
          try { await db.query(`UPDATE ${tbl} SET ${col} = $1 WHERE ctid = $2::tid`, [survivorId, row.ctid]); n++; await db.query('RELEASE SAVEPOINT merge_row'); }
          catch { await db.query('ROLLBACK TO SAVEPOINT merge_row'); await db.query(`DELETE FROM ${tbl} WHERE ctid = $1::tid`, [row.ctid]); }
        }
        await db.query('RELEASE SAVEPOINT merge_fk');
        if (n) moved[`${tbl}.${col}`] = n;
      }
    }
    // 2. uuid[] membership columns (accounts, playbooks, change requests, indicators…).
    const arrays = await db.query<{ tbl: string; col: string }>(`SELECT table_name AS tbl, column_name AS col FROM information_schema.columns
      WHERE table_schema = current_schema() AND column_name IN ('asset_ids','matched_asset_ids') AND data_type = 'ARRAY'
        AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE')`);
    for (const { tbl, col } of arrays) {
      if (!/^[a-z_][a-z0-9_]*$/.test(tbl) || !/^[a-z_][a-z0-9_]*$/.test(col)) continue;
      const r = await db.query<{ n: number }>(`WITH u AS (UPDATE ${tbl} SET ${col} = (SELECT array_agg(DISTINCT x) FROM unnest(array_replace(${col}, $2::uuid, $1::uuid)) x)
        WHERE org_id = $3 AND $2::uuid = ANY(${col}) RETURNING 1) SELECT count(*)::int AS n FROM u`, [survivorId, dupId, auth.orgId]);
      if (r[0]?.n) moved[`${tbl}.${col}`] = r[0].n;
    }
    // 3. Generic record links: task links, incident links, comments and evidence on the duplicate.
    const t = await db.query<{ n: number }>(`WITH u AS (UPDATE tasks SET links = replace(links::text, $2, $1)::jsonb WHERE org_id = $3 AND links::text LIKE '%' || $2 || '%' RETURNING 1) SELECT count(*)::int AS n FROM u`, [survivorId, dupId, auth.orgId]);
    if (t[0]?.n) moved['tasks.links'] = t[0].n;
    await db.query(`UPDATE incident_links SET record_id = $1 WHERE record_type = 'asset' AND record_id = $2`, [survivorId, dupId]).catch(() => {});
    await db.query(`UPDATE comments SET record_id = $1 WHERE org_id = $3 AND record_type = 'assets' AND record_id = $2`, [survivorId, dupId, auth.orgId]);
    await db.query(`UPDATE evidence SET record_id = $1 WHERE org_id = $3 AND record_type = 'assets' AND record_id = $2`, [survivorId, dupId, auth.orgId]);
    // Self-loops created by the merge are meaningless.
    await db.query(`DELETE FROM asset_relationships WHERE org_id = $1 AND source_asset_id = $2 AND target_asset_id = $2`, [auth.orgId, survivorId]);

    // Apply attribute merge directly (the duplicate still holds the fingerprint until deleted, so bypass the duplicate check).
    await db.query(`DELETE FROM assets WHERE org_id = $1 AND id = $2`, [auth.orgId, dupId]);
    const keys = Object.keys(patch);
    await db.query(`UPDATE assets SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = now() WHERE org_id = $1 AND id = $2`,
      [auth.orgId, survivorId, ...keys.map((k) => (k === 'custom' ? JSON.stringify(patch[k]) : patch[k]))]);
    await db.query(`INSERT INTO asset_observations (org_id, asset_id, source, attributes) VALUES ($1,$2,'reconciliation',$3)`, [auth.orgId, survivorId, JSON.stringify({
      merged_from_ref: d.ref, merged_from_name: d.name, merged_from_source: d.discovery_source, reason, merged_by: auth.name,
      identity: { serial_number: d.serial_number, mac_addresses: d.mac_addresses, ip_addresses: d.ip_addresses, hostname: d.hostname },
      moved,
    })]);
    await addComment(auth, survivorId, `Merged duplicate ${d.ref} (${d.name}) into this asset. Reason: ${reason}`, db);
    await audit(auth, { action: 'assets.merge', targetType: 'assets', targetId: survivorId, targetLabel: `${s.ref} ${s.name}`,
      changes: { merged: { from: `${d.ref} ${d.name}`, to: s.ref }, reason, moved, filled: Object.keys(patch) } }, db);
    await audit(auth, { action: 'assets.merged_into', targetType: 'assets', targetId: dupId, targetLabel: `${d.ref} ${d.name}`, changes: { survivor: s.ref, reason } }, db);
    return { survivor: await getResourceRow(def, auth, survivorId, db), merged: { id: d.id, ref: d.ref, name: d.name }, moved };
  });
}

const routes: FastifyPluginAsync = async (app) => {
  // ---- Dependencies & operational impact -------------------------------------------------------
  app.get('/assets/:id/impact', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const { id } = z.object({ id: uuid }).parse(req.params);
    return assetImpact(a, id);
  });

  // ---- Documented relationships ------------------------------------------------------------------
  app.post('/assets/:id/relationships', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = z.object({ other_asset_id: uuid, kind: z.enum(REL_KINDS), direction: z.enum(['outgoing', 'incoming']), description: z.string().max(500).optional() }).parse(req.body);
    const def = getResource('assets');
    const self = await getResourceRow(def, a, id);
    const other = await getResourceRow(def, a, body.other_asset_id);
    if (self.id === other.id) throw badRequest('An asset cannot depend on itself');
    assertSiteAccess(a, self.site_id);
    const [src, dst] = body.direction === 'outgoing' ? [self, other] : [other, self];
    const dup = await one(`SELECT id FROM asset_relationships WHERE org_id = $1 AND source_asset_id = $2 AND target_asset_id = $3 AND kind = $4`, [a.orgId, src.id, dst.id, body.kind]);
    if (dup) throw conflict('This relationship is already documented');
    const row = await one<any>(`INSERT INTO asset_relationships (org_id, source_asset_id, target_asset_id, kind, origin, description) VALUES ($1,$2,$3,$4,'documented',$5) RETURNING *`,
      [a.orgId, src.id, dst.id, body.kind, body.description ?? null]);
    await audit(a, { action: 'assets.relationship_add', targetType: 'assets', targetId: self.id, targetLabel: `${self.ref} ${self.name}`,
      changes: { relationship: `${src.ref} ${body.kind} ${dst.ref}`, origin: 'documented', description: body.description } });
    return row;
  });

  app.delete('/assets/:id/relationships/:relId', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id, relId } = z.object({ id: uuid, relId: uuid }).parse(req.params);
    const self = await getResourceRow(getResource('assets'), a, id);
    assertSiteAccess(a, self.site_id);
    const rel = await one<any>(`SELECT * FROM asset_relationships WHERE org_id = $1 AND id = $2 AND (source_asset_id = $3 OR target_asset_id = $3)`, [a.orgId, relId, id]);
    if (!rel) throw notFound('Relationship not found');
    if (rel.origin === 'observed') throw badRequest('Observed relationships come from passive discovery and cannot be deleted. Document an exception instead.');
    await q(`DELETE FROM asset_relationships WHERE id = $1`, [relId]);
    await audit(a, { action: 'assets.relationship_remove', targetType: 'assets', targetId: self.id, targetLabel: `${self.ref} ${self.name}`, changes: { kind: rel.kind } });
    return { ok: true };
  });

  // ---- Retire ------------------------------------------------------------------------------------
  app.post('/assets/:id/retire', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = z.object({ reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(2000), retirement_date: z.string().optional(), replacement_plan: z.string().max(5000).optional() }).parse(req.body);
    const def = getResource('assets');
    const existing = await getResourceRow(def, a, id);
    if (existing.lifecycle_status === 'retired') throw conflict('This asset is already retired');
    const row = await updateResource(def, a, id, {
      lifecycle_status: 'retired', retirement_date: body.retirement_date || new Date().toISOString().slice(0, 10),
      ...(body.replacement_plan ? { replacement_plan: body.replacement_plan } : {}),
    });
    await addComment(a, id, `Retired: ${body.reason}`, { query: q });
    await audit(a, { action: 'assets.retire', targetType: 'assets', targetId: id, targetLabel: `${row.ref} ${row.name}`, changes: { reason: body.reason } });
    return { data: row };
  });

  // ---- Unknown asset review (identify / approve as managed / mark as not OT) ------------------------
  app.post('/assets/:id/triage', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = z.object({
      action: z.enum(['approve', 'ignore']),
      reason: z.string().trim().max(2000).optional(),
      category_id: uuid.optional(), owner_id: uuid.optional(), criticality: z.enum(['critical', 'high', 'medium', 'low', 'unknown']).optional(),
    }).parse(req.body);
    const def = getResource('assets');
    const existing = await getResourceRow(def, a, id);
    let row;
    if (body.action === 'approve') {
      const category = body.category_id ?? existing.category_id;
      if (!category) throw badRequest('Assign a category before approving the asset as managed');
      row = await updateResource(def, a, id, {
        management_status: 'managed', category_id: category,
        ...(body.owner_id ? { owner_id: body.owner_id } : {}), ...(body.criticality ? { criticality: body.criticality } : {}),
        id_confidence: Math.max(existing.id_confidence ?? 0, 90),
      });
      await addComment(a, id, `Reviewed and approved as a managed asset${body.reason ? `: ${body.reason}` : '.'}`, { query: q });
    } else {
      if (!body.reason || body.reason.length < 5) throw badRequest('Explain why this device is not an OT asset (at least 5 characters)');
      row = await updateResource(def, a, id, { lifecycle_status: 'retired', tags: [...new Set([...(existing.tags ?? []), 'not-ot'])] });
      await addComment(a, id, `Marked as not an OT asset and removed from the active inventory: ${body.reason}`, { query: q });
    }
    await audit(a, { action: `assets.triage_${body.action}`, targetType: 'assets', targetId: id, targetLabel: `${row.ref} ${row.name}`, changes: { reason: body.reason } });
    return { data: row };
  });

  // ---- Duplicate detection & reconciliation ---------------------------------------------------------
  app.get('/assets/duplicates', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const qs = z.object({ asset: uuid.optional() }).parse(req.query);
    const data = await findDuplicateCandidates(a, { assetId: qs.asset });
    return { data, total: data.length, refreshedAt: new Date().toISOString() };
  });

  app.post('/assets/merge', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const body = z.object({ survivorId: uuid, duplicateId: uuid, reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(2000) }).parse(req.body);
    return mergeAssets(a, body.survivorId, body.duplicateId, body.reason);
  });

  // ---- Lifecycle -----------------------------------------------------------------------------------
  app.get('/assets/lifecycle/summary', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const params: unknown[] = [a.orgId];
    const scope = siteClause(a, 't.site_id', params);
    const k = await one<any>(`SELECT
        count(*) FILTER (WHERE lifecycle_status <> 'retired')::int AS active_total,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND (lifecycle_status = 'end_of_life' OR eol_date <= current_date))::int AS eol,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND support_status = 'unsupported')::int AS unsupported,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND ((support_expiry > current_date AND support_expiry <= current_date + interval '12 months')
                                                             OR (eol_date > current_date AND eol_date <= current_date + interval '12 months')))::int AS expiring_12m,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND (support_status = 'unknown' OR (support_expiry IS NULL AND eol_date IS NULL)))::int AS unknown_support,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND (lifecycle_status IN ('end_of_life','end_of_support') OR support_status = 'unsupported') AND replacement_plan IS NULL)::int AS no_replacement_plan,
        count(*) FILTER (WHERE lifecycle_status = 'retired')::int AS retired,
        count(*) FILTER (WHERE lifecycle_status <> 'retired' AND criticality = 'critical' AND (support_status = 'unsupported' OR lifecycle_status = 'end_of_life'))::int AS critical_unsupported
      FROM assets t WHERE t.org_id = $1 AND ${scope}`, params);
    const byStatus = await q(`SELECT lifecycle_status AS status, count(*)::int AS count FROM assets t WHERE t.org_id = $1 AND ${scope} GROUP BY 1`, params);
    const events = await q(`
      SELECT * FROM (
        SELECT t.id, t.ref, t.name, t.criticality, t.safety_relevant, t.site_name, t.category_name, t.lifecycle_status, t.replacement_plan IS NOT NULL AS has_plan, e.kind, e.date
        FROM v_assets t CROSS JOIN LATERAL (VALUES ('support_expiry', t.support_expiry), ('end_of_life', t.eol_date), ('retirement', t.retirement_date), ('commissioning', t.commission_date)) e(kind, date)
        WHERE t.org_id = $1 AND ${scope} AND e.date IS NOT NULL AND t.lifecycle_status <> 'retired'
          AND e.date BETWEEN current_date - interval '180 days' AND current_date + interval '36 months'
      ) x ORDER BY date LIMIT 600`, params);
    const quarters = await q(`
      SELECT to_char(date_trunc('quarter', e.date), 'YYYY-"Q"Q') AS quarter, e.kind, count(*)::int AS count
      FROM assets t CROSS JOIN LATERAL (VALUES ('support_expiry', t.support_expiry), ('end_of_life', t.eol_date)) e(kind, date)
      WHERE t.org_id = $1 AND ${scope} AND e.date IS NOT NULL AND t.lifecycle_status <> 'retired'
        AND e.date BETWEEN date_trunc('quarter', current_date) AND current_date + interval '36 months'
      GROUP BY 1, 2 ORDER BY 1`, params);
    return { kpis: k, byStatus, events, quarters, refreshedAt: new Date().toISOString() };
  });

  // ---- Owners: bulk reassignment ----------------------------------------------------------------------
  app.post('/assets/owners/reassign', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const body = z.object({
      fromUserId: uuid.nullable(), toUserId: uuid, role: z.enum(['primary', 'backup']),
      assetIds: z.array(uuid).max(1000).optional(), reason: z.string().max(1000).optional(),
    }).parse(req.body);
    if (body.fromUserId === body.toUserId) throw badRequest('Choose a different person to reassign to');
    const col = body.role === 'primary' ? 'owner_id' : 'backup_owner_id';
    const params: unknown[] = [a.orgId];
    let where = `t.org_id = $1 AND ${siteClause(a, 't.site_id', params)}`;
    if (body.fromUserId) { params.push(body.fromUserId); where += ` AND t.${col} = $${params.length}`; } else where += ` AND t.${col} IS NULL`;
    if (body.assetIds?.length) { params.push(body.assetIds); where += ` AND t.id = ANY($${params.length}::uuid[])`; }
    const ids = (await q<{ id: string }>(`SELECT t.id FROM assets t WHERE ${where} LIMIT 1000`, params)).map((r) => r.id);
    if (!ids.length) throw badRequest('No matching assets to reassign');
    const res = await bulkUpdate(getResource('assets'), a, ids, { [col]: body.toUserId });
    await audit(a, { action: 'assets.owner_reassign', targetType: 'assets', changes: { role: body.role, from: body.fromUserId, to: body.toUserId, count: res.updated, reason: body.reason } });
    return res;
  });

  // ---- Groups: static membership, dynamic preview -------------------------------------------------------
  app.get('/assets/groups/:id/members', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const group = await getResourceRow(getResource('asset_groups'), a, id);
    const raw = parseListQuery(req.query as any);
    const def = getResource('assets');
    if (group.kind === 'dynamic') {
      const rule = (group.rule ?? {}) as Record<string, any>;
      const res = await listResource(def, a, { ...raw, filters: { ...rule, ...(raw.filters ?? {}) } });
      return { ...res, kind: 'dynamic', refreshedAt: new Date().toISOString() };
    }
    const ids = (await q<{ asset_id: string }>(`SELECT asset_id FROM asset_group_members WHERE group_id = $1`, [id])).map((r) => r.asset_id);
    if (!ids.length) return { data: [], total: 0, page: 1, pageSize: raw.pageSize, kind: 'static', refreshedAt: new Date().toISOString() };
    const res = await listResource(def, a, { ...raw, ids });
    return { ...res, kind: 'static', refreshedAt: new Date().toISOString() };
  });

  app.post('/assets/groups/:id/members', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { assetIds } = z.object({ assetIds: z.array(uuid).min(1).max(1000) }).parse(req.body);
    const group = await getResourceRow(getResource('asset_groups'), a, id);
    if (group.kind !== 'static') throw badRequest('Members of a dynamic group are computed from its rule');
    const params: unknown[] = [a.orgId, assetIds];
    const ok = await q<{ id: string }>(`SELECT t.id FROM assets t WHERE t.org_id = $1 AND t.id = ANY($2::uuid[]) AND ${siteClause(a, 't.site_id', params)}`, params);
    if (ok.length !== new Set(assetIds).size) throw badRequest('One or more assets were not found in your site scope');
    const r = await q<{ n: number }>(`WITH i AS (INSERT INTO asset_group_members (group_id, asset_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING RETURNING 1)
      SELECT count(*)::int AS n FROM i`, [id, ok.map((x) => x.id)]);
    await q(`UPDATE asset_groups SET updated_at = now() WHERE id = $1`, [id]);
    await audit(a, { action: 'asset_groups.members_add', targetType: 'asset_groups', targetId: id, targetLabel: group.name, changes: { added: r[0]?.n ?? 0 } });
    return { added: r[0]?.n ?? 0 };
  });

  app.post('/assets/groups/:id/members/remove', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { assetIds } = z.object({ assetIds: z.array(uuid).min(1).max(1000) }).parse(req.body);
    const group = await getResourceRow(getResource('asset_groups'), a, id);
    if (group.kind !== 'static') throw badRequest('Members of a dynamic group are computed from its rule');
    const params: unknown[] = [id, assetIds, a.orgId];
    const r = await q<{ n: number }>(`WITH d AS (DELETE FROM asset_group_members m USING assets t WHERE m.group_id = $1 AND m.asset_id = ANY($2::uuid[])
      AND t.id = m.asset_id AND t.org_id = $3 AND ${siteClause(a, 't.site_id', params)} RETURNING 1) SELECT count(*)::int AS n FROM d`, params);
    await q(`UPDATE asset_groups SET updated_at = now() WHERE id = $1`, [id]);
    await audit(a, { action: 'asset_groups.members_remove', targetType: 'asset_groups', targetId: id, targetLabel: group.name, changes: { removed: r[0]?.n ?? 0 } });
    return { removed: r[0]?.n ?? 0 };
  });

  app.post('/assets/groups/preview', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const { rule } = z.object({ rule: z.record(z.string(), z.any()) }).parse(req.body);
    if (!Object.keys(rule).length) throw badRequest('Add at least one rule condition');
    const res = await listResource(getResource('assets'), a, { filters: rule, pageSize: 10, sort: '-criticality' });
    return { total: res.total, sample: res.data.map((r: any) => ({ id: r.id, ref: r.ref, name: r.name, criticality: r.criticality, site_name: r.site_name, category_name: r.category_name })) };
  });
};

export default routes;
