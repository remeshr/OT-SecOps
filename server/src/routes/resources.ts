import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requirePerm } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { putObject } from '../lib/storage.js';
import { nextRef } from '../lib/util.js';
import { enqueue } from '../jobs/queue.js';
import {
  allResources, bulkUpdate, countResource, createResource, deleteResource, facetValues, getResource, getResourceRow, listResource, updateResource,
} from '../resources/engine.js';
import type { ListQuery } from '../resources/types.js';

export function parseListQuery(raw: Record<string, any>): ListQuery {
  let filters: ListQuery['filters'] = {};
  if (raw.filters) {
    try { filters = typeof raw.filters === 'string' ? JSON.parse(raw.filters) : raw.filters; }
    catch { throw badRequest('filters must be JSON'); }
  }
  const ids = raw.ids ? (Array.isArray(raw.ids) ? raw.ids : String(raw.ids).split(',')) : undefined;
  const columns = raw.columns ? (Array.isArray(raw.columns) ? raw.columns : String(raw.columns).split(',')) : undefined;
  return { page: Number(raw.page) || 1, pageSize: Number(raw.pageSize) || 25, sort: raw.sort, q: raw.q, filters, ids, columns };
}

const ALLOWED_UPLOAD = /\.(pdf|png|jpe?g|webp|txt|csv|xlsx|docx|json|log|xml|zip)$/i;
const BLOCKED_MIME = /(javascript|x-msdownload|x-sh|html)/i;

export async function loadRecord(req: FastifyRequest, type: string, id: string) {
  const def = getResource(type);
  const a = requirePerm(req, `${def.module}:read`);
  const row = await getResourceRow(def, a, id);
  return { def, a, row };
}

const routes: FastifyPluginAsync = async (app) => {
  app.get('/meta/resources', async (req) => {
    const a = requirePerm(req, 'dashboard:read');
    return allResources()
      .filter((d) => a.permissions.has(`${d.module}:read`))
      .map((d) => ({
        name: d.name, label: d.label, plural: d.plural, module: d.module, titleField: d.titleField, route: d.route, defaultSort: d.defaultSort,
        create: !!d.create, update: !!d.update, remove: !!d.remove, description: d.description,
        canWrite: a.permissions.has(d.writePerm ?? `${d.module}:write`), canExport: a.permissions.has(`${d.module}:export`),
        fields: Object.fromEntries(Object.entries(d.fields).filter(([, f]) => !f.sensitive).map(([k, f]) => [k, {
          label: f.label, type: f.type, enum: f.enum, ref: f.ref, labelField: f.labelField, filter: !!f.filter, sort: f.sort !== false,
          write: !!f.write, required: !!f.required, arrayOf: f.arrayOf, noExport: !!f.noExport,
        }])),
      }));
  });

  app.get('/r/:resource', async (req) => {
    const { resource } = req.params as { resource: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:read`);
    const query = parseListQuery(req.query as any);
    const res = await listResource(def, a, query);
    return { ...res, refreshedAt: new Date().toISOString() };
  });

  app.get('/r/:resource/count', async (req) => {
    const { resource } = req.params as { resource: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:read`);
    return { total: await countResource(def, a, parseListQuery(req.query as any)) };
  });

  app.get('/r/:resource/facets/:field', async (req) => {
    const { resource, field } = req.params as { resource: string; field: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:read`);
    return facetValues(def, a, field, parseListQuery(req.query as any));
  });

  /** Lightweight options for reference pickers (id + label). */
  app.get('/r/:resource/options', async (req) => {
    const { resource } = req.params as { resource: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:read`);
    const query = parseListQuery({ ...(req.query as any), pageSize: Math.min(Number((req.query as any).pageSize) || 50, 200) });
    const res = await listResource(def, a, { ...query, sort: query.sort ?? def.titleField });
    return res.data.map((r: any) => ({ id: r.id, label: r[def.titleField], ref: r.ref, sub: r.site_name ?? r.category_name ?? r.email ?? null }));
  });

  app.get('/r/:resource/:id', async (req) => {
    const { resource, id } = req.params as { resource: string; id: string };
    const { def, a, row } = await loadRecord(req, resource, id);
    const related = def.related ? await def.related(row, { auth: a, db: { query: q } }) : {};
    // Defence in depth: never return related rows from sites outside the caller's scope.
    if (a.siteScope) {
      const allowed = new Set(a.siteScope);
      for (const [k, v] of Object.entries(related)) {
        if (Array.isArray(v)) related[k] = v.filter((r: any) => !r || typeof r !== 'object' || !('site_id' in r) || r.site_id == null || allowed.has(r.site_id));
      }
    }
    const counts = await one<any>(`SELECT
        (SELECT count(*) FROM comments WHERE org_id = $1 AND record_type = $2 AND record_id::text = $3)::int AS comments,
        (SELECT count(*) FROM evidence WHERE org_id = $1 AND record_type = $2 AND record_id::text = $3)::int AS evidence`, [a.orgId, def.name, id]);
    return { data: row, related, counts, permissions: {
      write: !!def.update && a.permissions.has(def.writePerm ?? `${def.module}:write`),
      approve: a.permissions.has(`${def.module}:approve`), execute: a.permissions.has(`${def.module}:execute`),
      export: a.permissions.has(`${def.module}:export`),
    } };
  });

  app.post('/r/:resource', async (req) => {
    const { resource } = req.params as { resource: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:read`);
    return { data: await createResource(def, a, (req.body ?? {}) as Record<string, unknown>) };
  });

  app.patch('/r/:resource/:id', async (req) => {
    const { resource, id } = req.params as { resource: string; id: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:read`);
    return { data: await updateResource(def, a, id, (req.body ?? {}) as Record<string, unknown>) };
  });

  app.delete('/r/:resource/:id', async (req) => {
    const { resource, id } = req.params as { resource: string; id: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:read`);
    return deleteResource(def, a, id);
  });

  app.post('/r/:resource/bulk', async (req) => {
    const { resource } = req.params as { resource: string };
    const def = getResource(resource);
    const a = requirePerm(req, def.writePerm ?? `${def.module}:write`);
    const body = z.object({ ids: z.array(z.string()).min(1).max(1000), patch: z.record(z.string(), z.any()) }).parse(req.body);
    const res = await bulkUpdate(def, a, body.ids, body.patch);
    await audit(a, { action: `${def.name}.bulk_update`, targetType: def.name, changes: { count: res.updated, fields: Object.keys(body.patch) } });
    return res;
  });

  app.post('/r/:resource/export', async (req) => {
    const { resource } = req.params as { resource: string };
    const def = getResource(resource);
    const a = requirePerm(req, `${def.module}:export`);
    const body = z.object({
      formats: z.array(z.enum(['pdf', 'xlsx', 'docx', 'html'])).min(1).max(4),
      scope: z.enum(['selected', 'filtered']),
      ids: z.array(z.string()).max(10_000).optional(),
      filters: z.record(z.string(), z.any()).optional(),
      q: z.string().max(200).optional(),
      sort: z.string().max(200).optional(),
      columns: z.array(z.string()).max(60).optional(),
      title: z.string().max(160).optional(),
      filterLabels: z.array(z.object({ label: z.string(), value: z.string() })).max(40).optional(),
    }).parse(req.body);
    if (body.scope === 'selected' && !body.ids?.length) throw badRequest('Select at least one row, or choose “All filtered results”');
    const query: ListQuery = { filters: body.filters, q: body.q, sort: body.sort, ids: body.scope === 'selected' ? body.ids : undefined };
    const total = await countResource(def, a, query); // validates filters now so errors surface immediately
    const job = await enqueue({
      orgId: a.orgId, userId: a.userId, type: 'export',
      title: `${def.plural} export (${body.formats.join(' + ').toUpperCase()}, ${total.toLocaleString('en-GB')} rows)`,
      payload: { resource: def.name, formats: body.formats, scope: body.scope, query, columns: body.columns, siteScope: a.siteScope, title: body.title, filterLabels: body.filterLabels },
    });
    await audit(a, { action: 'export.request', targetType: def.name, changes: { total, formats: body.formats, scope: body.scope } });
    return { job, total };
  });

  app.get('/r/:resource/:id/activity', async (req) => {
    const { resource, id } = req.params as { resource: string; id: string };
    const { a, def } = await loadRecord(req, resource, id);
    return q(`SELECT id, actor_label, action, source, outcome, changes, at FROM audit_events WHERE org_id = $1 AND target_type = $2 AND target_id::text = $3 ORDER BY at DESC LIMIT 200`,
      [a.orgId, def.name, id]);
  });

  // ---- Comments ---------------------------------------------------------------------------
  app.get('/records/:type/:id/comments', async (req) => {
    const { type, id } = req.params as { type: string; id: string };
    const { a } = await loadRecord(req, type, id);
    return q(`SELECT c.id, c.body, c.created_at, c.edited_at, c.author_id, u.name AS author_name FROM comments c LEFT JOIN users u ON u.id = c.author_id
      WHERE c.org_id = $1 AND c.record_type = $2 AND c.record_id::text = $3 ORDER BY c.created_at`, [a.orgId, type, id]);
  });

  app.post('/records/:type/:id/comments', async (req) => {
    const { type, id } = req.params as { type: string; id: string };
    const { a, row, def } = await loadRecord(req, type, id);
    const { body } = z.object({ body: z.string().trim().min(1).max(5000) }).parse(req.body);
    const c = await one(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [a.orgId, type, row.id, a.userId, body]);
    await audit(a, { action: 'comment.create', targetType: def.name, targetId: row.id, targetLabel: row[def.titleField] });
    return c;
  });

  // ---- Evidence & attachments ------------------------------------------------------------------
  app.get('/records/:type/:id/evidence', async (req) => {
    const { type, id } = req.params as { type: string; id: string };
    const { a } = await loadRecord(req, type, id);
    const canRestricted = a.permissions.has('compliance:write') || a.permissions.has('admin:admin');
    const rows = await q<any>(`SELECT id, ref, title, kind, description, filename, mime_type, size_bytes, sha256, restricted, valid_until, status, created_at, uploaded_by_name
      FROM v_evidence WHERE org_id = $1 AND record_type = $2 AND record_id::text = $3 ORDER BY created_at DESC`, [a.orgId, type, id]);
    return rows.map((r) => (r.restricted && !canRestricted ? { ...r, filename: null, restrictedHidden: true } : r));
  });

  app.post('/records/:type/:id/evidence', async (req) => {
    const { type, id } = req.params as { type: string; id: string };
    const { a, row, def } = await loadRecord(req, type, id);
    if (!a.permissions.has(`${def.module}:write`) && !a.permissions.has('compliance:write')) throw forbidden();
    const file = await req.file();
    if (!file) throw badRequest('Attach a file');
    const fields = Object.fromEntries(Object.entries(file.fields).map(([k, v]: any) => [k, v?.value]));
    if (!ALLOWED_UPLOAD.test(file.filename) || BLOCKED_MIME.test(file.mimetype)) throw badRequest('This file type is not permitted');
    const buf = await file.toBuffer();
    if (/BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY/.test(buf.subarray(0, 200_000).toString('utf8'))) {
      throw badRequest('This file appears to contain a private key. Do not upload credentials as evidence.');
    }
    const obj = await putObject(a.orgId, 'evidence', file.filename, buf);
    const ref = await nextRef(a.orgId, 'EVD');
    const ev = await one(`INSERT INTO evidence (org_id, ref, title, kind, description, record_type, record_id, object_key, filename, mime_type, size_bytes, sha256, restricted, valid_until, uploaded_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id, ref, title`,
      [a.orgId, ref, fields.title || file.filename, fields.kind || 'document', fields.description || null, type, row.id, obj.key, file.filename, file.mimetype, obj.size, obj.sha256,
        fields.restricted === 'true', fields.valid_until || null, a.userId]);
    await audit(a, { action: 'evidence.upload', targetType: def.name, targetId: row.id, targetLabel: row[def.titleField], changes: { file: file.filename, sha256: obj.sha256 } });
    return ev;
  });
};

export default routes;
