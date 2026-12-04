import { siteClause, assertSiteAccess, type AuthCtx } from '../auth/context.js';
import { q, tx, type Queryable } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { diffChanges, nextRef } from '../lib/util.js';
import { invalidateApprovalsFor } from '../services/approvals.js';
import type { Ctx, FieldDef, FilterValue, ListQuery, ResourceDef } from './types.js';

const registry = new Map<string, ResourceDef>();
export const registerResource = (...defs: ResourceDef[]) => defs.forEach((d) => registry.set(d.name, d));
export const getResource = (name: string) => {
  const d = registry.get(name);
  if (!d) throw notFound(`Unknown resource: ${name}`);
  return d;
};
export const allResources = () => [...registry.values()];

const IDENT = /^[a-z_][a-z0-9_]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEV_ORDER: Record<string, number> = { critical: 5, high: 4, medium: 3, low: 2, info: 1, observation: 1, unknown: 0, p1: 5, p2: 4, p3: 3, p4: 2 };

function col(def: ResourceDef, key: string): FieldDef {
  const f = def.fields[key];
  if (!f || !IDENT.test(key)) throw badRequest(`Unknown field "${key}" for ${def.name}`);
  return f;
}

function castFor(f: FieldDef) {
  switch (f.type) {
    case 'number': return '::numeric';
    case 'integer': return '::int';
    case 'date': return '::date';
    case 'datetime': return '::timestamptz';
    case 'bool': return '::boolean';
    case 'ref': case 'uuid': return '::uuid';
    default: return '';
  }
}

/** Build the WHERE clause shared by list, count, export and bulk operations. */
export function buildWhere(def: ResourceDef, auth: AuthCtx, query: ListQuery) {
  const params: unknown[] = [auth.orgId];
  const where: string[] = ['t.org_id = $1'];
  if (def.baseWhere) where.push(def.baseWhere);
  if (def.siteColumn) where.push(siteClause(auth, `t.${def.siteColumn}`, params));
  if (query.ids?.length) {
    const ids = query.ids.filter((i) => UUID.test(i) || /^[0-9a-f-]+:[0-9a-f-]+$/i.test(i));
    params.push(ids);
    where.push(`t.id::text = ANY($${params.length}::text[])`);
  }
  if (query.q && query.q.trim()) {
    const searchFields = Object.entries(def.fields).filter(([, f]) => f.search).map(([k, f]) =>
      f.type === 'array' ? `array_to_string(t.${k}, ' ')` : `t.${k}::text`);
    if (searchFields.length) {
      params.push(`%${query.q.trim().replace(/[%_\\]/g, (m) => '\\' + m)}%`);
      where.push(`(${searchFields.map((s) => `${s} ILIKE $${params.length}`).join(' OR ')})`);
    }
  }
  for (const [key, raw] of Object.entries(query.filters ?? {})) {
    if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) continue;
    const f = col(def, key);
    if (!f.filter && key !== 'id') throw badRequest(`Field "${key}" is not filterable`);
    const c = `t.${key}`;
    const cast = castFor(f);
    const ops: Record<string, unknown> =
      typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : Array.isArray(raw) ? { in: raw } : { eq: raw };
    for (const [op, v] of Object.entries(ops)) {
      if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
      const p = () => { params.push(v); return `$${params.length}`; };
      const isArrayCol = f.type === 'array';
      const arrCast = f.arrayOf === 'uuid' ? '::uuid[]' : f.arrayOf === 'integer' ? '::int[]' : '::text[]';
      switch (op) {
        case 'eq':
          if (isArrayCol) where.push(`${p()}${cast || '::text'} = ANY(${c})`);
          else if (v === '__null__') where.push(`${c} IS NULL`);
          else where.push(`${c} = ${p()}${cast}`);
          break;
        case 'neq': where.push(`${c} IS DISTINCT FROM ${p()}${cast}`); break;
        case 'in': {
          const arr = (Array.isArray(v) ? v : String(v).split(',')).map(String);
          const hasNull = arr.includes('__null__');
          const vals = arr.filter((x) => x !== '__null__');
          params.push(vals);
          const ref = `$${params.length}`;
          const cond = isArrayCol ? `${c} && ${ref}${arrCast}` : `${c}::text = ANY(${ref}::text[])`;
          where.push(hasNull ? `(${cond} OR ${c} IS NULL)` : cond);
          break;
        }
        case 'nin': {
          const arr = (Array.isArray(v) ? v : String(v).split(',')).map(String);
          params.push(arr);
          where.push(`(${c} IS NULL OR NOT (${c}::text = ANY($${params.length}::text[])))`);
          break;
        }
        case 'contains':
          params.push(`%${String(v).replace(/[%_\\]/g, (m) => '\\' + m)}%`);
          where.push(isArrayCol ? `array_to_string(${c}, ' ') ILIKE $${params.length}` : `${c}::text ILIKE $${params.length}`);
          break;
        case 'gte': where.push(`${c} >= ${p()}${cast}`); break;
        case 'lte': where.push(`${c} <= ${p()}${cast}`); break;
        case 'gt': where.push(`${c} > ${p()}${cast}`); break;
        case 'lt': where.push(`${c} < ${p()}${cast}`); break;
        case 'isnull': if (v === true || v === 'true') where.push(`${c} IS NULL`); break;
        case 'notnull': if (v === true || v === 'true') where.push(`${c} IS NOT NULL`); break;
        case 'has': where.push(`${p()}${f.arrayOf === 'uuid' ? '::uuid' : '::text'} = ANY(${c})`); break;
        case 'overlaps': {
          const arr = Array.isArray(v) ? v : String(v).split(',');
          params.push(arr);
          where.push(`${c} && $${params.length}${arrCast}`);
          break;
        }
        default: throw badRequest(`Unsupported filter operator "${op}"`);
      }
    }
  }
  return { where: where.join(' AND '), params };
}

export function buildOrder(def: ResourceDef, sort?: string) {
  const parts = (sort || def.defaultSort || '-updated_at').split(',').filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    const desc = p.startsWith('-');
    const key = desc ? p.slice(1) : p;
    if (key !== 'created_at' && key !== 'updated_at') {
      const f = col(def, key);
      if (f.sort === false) continue;
      if (f.type === 'enum' && f.enum?.some((e) => e in SEV_ORDER)) {
        out.push(`CASE t.${key} ${Object.entries(SEV_ORDER).map(([k, v]) => `WHEN '${k}' THEN ${v}`).join(' ')} ELSE 0 END ${desc ? 'DESC' : 'ASC'}`);
        continue;
      }
    }
    out.push(`t.${key} ${desc ? 'DESC NULLS LAST' : 'ASC NULLS LAST'}`);
  }
  out.push('t.id ASC'); // deterministic pagination
  return out.join(', ');
}

function selectList(def: ResourceDef, columns?: string[]) {
  const keys = new Set(['id', 'org_id', 'created_at', 'updated_at', ...Object.keys(def.fields).filter((k) => !def.fields[k].sensitive)]);
  if (columns?.length) {
    const want = new Set(['id', 'created_at', 'updated_at', def.titleField, ...columns.filter((c) => keys.has(c))]);
    return [...want].map((k) => `t.${k}`).join(', ');
  }
  return [...keys].map((k) => `t.${k}`).join(', ');
}

export async function listResource(def: ResourceDef, auth: AuthCtx, query: ListQuery) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(500, Math.max(1, Number(query.pageSize) || 25));
  const { where, params } = buildWhere(def, auth, query);
  const order = buildOrder(def, query.sort);
  const [{ count }] = await q<{ count: number }>(`SELECT count(*)::int AS count FROM ${def.view} t WHERE ${where}`, params);
  const rows = await q(
    `SELECT ${selectList(def, query.columns)} FROM ${def.view} t WHERE ${where} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params,
  );
  return { data: rows, total: count, page, pageSize };
}

/** Stream all matching rows in batches (exports/reports). Not limited to a visible page. */
export async function* iterateResource(def: ResourceDef, auth: AuthCtx, query: ListQuery, batch = 1000, max = 200_000) {
  const { where, params } = buildWhere(def, auth, query);
  const order = buildOrder(def, query.sort);
  for (let offset = 0; offset < max; offset += batch) {
    const rows = await q(`SELECT ${selectList(def)} FROM ${def.view} t WHERE ${where} ORDER BY ${order} LIMIT ${batch} OFFSET ${offset}`, params);
    if (!rows.length) return;
    yield rows;
    if (rows.length < batch) return;
  }
}

export async function countResource(def: ResourceDef, auth: AuthCtx, query: ListQuery) {
  const { where, params } = buildWhere(def, auth, query);
  const [{ count }] = await q<{ count: number }>(`SELECT count(*)::int AS count FROM ${def.view} t WHERE ${where}`, params);
  return count;
}

export async function getResourceRow(def: ResourceDef, auth: AuthCtx, id: string, db: Queryable = { query: q }) {
  if (!UUID.test(id) && !/^[0-9a-f-]+:[0-9a-f-]+$/i.test(id)) throw notFound();
  const params: unknown[] = [auth.orgId, id];
  const site = def.siteColumn ? ` AND ${siteClause(auth, `t.${def.siteColumn}`, params)}` : '';
  const rows = await db.query(
    `SELECT ${selectList(def)} FROM ${def.view} t WHERE t.org_id = $1 AND t.id::text = $2${def.baseWhere ? ` AND ${def.baseWhere}` : ''}${site}`,
    params,
  );
  if (!rows[0]) throw notFound(`${def.label} not found`);
  return rows[0];
}

// ---------------- Validation ------------------------------------------------------------

const TABLE_FOR_REF: Record<string, string> = {};
export const refTable = (resource: string) => TABLE_FOR_REF[resource] ?? getResource(resource).table;
export const setRefTable = (resource: string, table: string) => { TABLE_FOR_REF[resource] = table; };
setRefTable('users', 'users');

function coerce(key: string, f: FieldDef, v: unknown, errors: Record<string, string>) {
  if (v === null || v === '') return null;
  switch (f.type) {
    case 'text': case 'longtext': {
      const s = String(v);
      if (s.length > (f.type === 'text' ? 500 : 50_000)) errors[key] = 'Too long';
      return s;
    }
    case 'number': { const n = Number(v); if (Number.isNaN(n)) errors[key] = 'Must be a number'; return n; }
    case 'integer': { const n = Number(v); if (!Number.isInteger(n)) errors[key] = 'Must be a whole number'; return n; }
    case 'bool': return v === true || v === 'true';
    case 'date': case 'datetime': {
      const d = new Date(String(v));
      if (Number.isNaN(d.getTime())) errors[key] = 'Invalid date';
      return f.type === 'date' ? String(v).slice(0, 10) : d.toISOString();
    }
    case 'enum': if (!f.enum?.includes(String(v))) errors[key] = `Must be one of: ${f.enum?.join(', ')}`; return String(v);
    case 'ref': case 'uuid': if (!UUID.test(String(v))) errors[key] = 'Invalid reference'; return String(v);
    case 'array': {
      const arr = Array.isArray(v) ? v : String(v).split(',').map((s) => s.trim()).filter(Boolean);
      if (f.arrayOf === 'uuid' && arr.some((x) => !UUID.test(String(x)))) errors[key] = 'Invalid reference in list';
      if (f.arrayOf === 'integer') return arr.map(Number);
      return arr.map(String);
    }
    case 'json': return typeof v === 'string' ? JSON.parse(v) : v;
  }
}

export async function validatePayload(def: ResourceDef, auth: AuthCtx, body: Record<string, unknown>, isCreate: boolean, db: Queryable) {
  const errors: Record<string, string> = {};
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(body ?? {})) {
    const f = def.fields[key];
    if (!f || !f.write) continue; // silently ignore non-writable fields (ids, org, computed)
    out[key] = coerce(key, f, value, errors);
  }
  if (isCreate) {
    for (const [key, f] of Object.entries(def.fields)) {
      if (f.required && (out[key] === undefined || out[key] === null || out[key] === '')) errors[key] = `${f.label} is required`;
    }
  } else {
    for (const [key, f] of Object.entries(def.fields)) {
      if (f.required && key in out && (out[key] === null || out[key] === '')) errors[key] = `${f.label} is required`;
    }
  }
  // Tenant isolation for references: every referenced id must belong to the same organisation.
  for (const [key, v] of Object.entries(out)) {
    const f = def.fields[key];
    if (!f.ref || v == null || errors[key]) continue;
    const ids: string[] = Array.isArray(v) ? v : [v];
    if (!ids.length) continue;
    const rows = f.ref === 'users'
      ? await db.query<{ id: string }>(`SELECT user_id AS id FROM memberships WHERE org_id = $1 AND user_id = ANY($2::uuid[])`, [auth.orgId, ids])
      : await db.query<{ id: string }>(`SELECT id FROM ${refTable(f.ref)} WHERE org_id = $1 AND id = ANY($2::uuid[])`, [auth.orgId, ids]);
    if (rows.length !== new Set(ids).size) errors[key] = 'Referenced record not found';
  }
  if (Object.keys(errors).length) throw unprocessable('Please correct the highlighted fields', { fields: errors });
  return out;
}

// ---------------- Mutations --------------------------------------------------------------

/** Approval subject types bound to a resource (approvals use singular subject names). */
const APPROVAL_SUBJECTS: Record<string, string[]> = {
  change_requests: ['change_request', 'config_restore'],
  risks: ['risk_acceptance'],
  policies: ['policy'],
  audit_findings: ['audit_closure'],
};
export function approvalSubjectsFor(def: ResourceDef): string[] {
  return APPROVAL_SUBJECTS[def.name] ?? [def.name.replace(/s$/, '')];
}

function writePerm(def: ResourceDef) { return def.writePerm ?? `${def.module}:write`; }

export async function createResource(def: ResourceDef, auth: AuthCtx, body: Record<string, unknown>) {
  if (!def.create) throw forbidden(`${def.plural} cannot be created here`);
  if (!auth.permissions.has(writePerm(def))) throw forbidden();
  return tx(async (db) => {
    const ctx: Ctx = { auth, db };
    let data = await validatePayload(def, auth, body, true, db);
    if (def.beforeWrite) data = await def.beforeWrite(data, ctx);
    if (def.siteColumn && data[def.siteColumn] !== undefined) assertSiteAccess(auth, data[def.siteColumn]);
    if (def.refPrefix) data.ref = await nextRef(auth.orgId, def.refPrefix, db);
    data.org_id = auth.orgId;
    const keys = Object.keys(data);
    const rows = await db.query(
      `INSERT INTO ${def.table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      keys.map((k) => (def.fields[k]?.type === 'json' ? JSON.stringify(data[k]) : data[k])),
    );
    const row = await getResourceRow(def, auth, rows[0].id, db);
    await audit(auth, { action: `${def.name}.create`, targetType: def.name, targetId: row.id, targetLabel: row[def.titleField], changes: data }, db);
    if (def.afterWrite) await def.afterWrite(row, ctx);
    return row;
  });
}

export async function updateResource(def: ResourceDef, auth: AuthCtx, id: string, body: Record<string, unknown>) {
  if (!def.update) throw forbidden(`${def.plural} cannot be edited here`);
  if (!auth.permissions.has(writePerm(def))) throw forbidden();
  return tx(async (db) => {
    const ctx: Ctx = { auth, db };
    const existing = await getResourceRow(def, auth, id, db);
    let data = await validatePayload(def, auth, body, false, db);
    if (def.beforeWrite) data = await def.beforeWrite(data, ctx, existing);
    if (def.siteColumn && data[def.siteColumn] !== undefined) assertSiteAccess(auth, data[def.siteColumn]);
    const changed = Object.keys(data).filter((k) => JSON.stringify(existing[k] ?? null) !== JSON.stringify(data[k] ?? null));
    if (!changed.length) return existing;
    const sets = changed.map((k, i) => `${k} = $${i + 3}`);
    await db.query(
      `UPDATE ${def.table} SET ${sets.join(', ')}, updated_at = now() WHERE org_id = $1 AND id = $2`,
      [auth.orgId, id, ...changed.map((k) => (def.fields[k]?.type === 'json' ? JSON.stringify(data[k]) : data[k]))],
    );
    const row = await getResourceRow(def, auth, id, db);
    const changes = diffChanges(existing, Object.fromEntries(changed.map((k) => [k, data[k]])));
    await audit(auth, { action: `${def.name}.update`, targetType: def.name, targetId: id, targetLabel: row[def.titleField], changes }, db);
    if (def.materialFields?.some((k) => changed.includes(k))) {
      const reason = `Material change to ${changed.filter((k) => def.materialFields!.includes(k)).join(', ')}`;
      for (const subject of approvalSubjectsFor(def)) await invalidateApprovalsFor(auth, subject, id, reason, db);
    }
    if (def.afterWrite) await def.afterWrite(row, ctx, existing);
    return row;
  });
}

export async function deleteResource(def: ResourceDef, auth: AuthCtx, id: string) {
  if (!def.remove) throw forbidden(`${def.plural} cannot be deleted. Retire or close the record instead.`);
  if (!auth.permissions.has(writePerm(def))) throw forbidden();
  return tx(async (db) => {
    const existing = await getResourceRow(def, auth, id, db);
    await db.query(`DELETE FROM ${def.table} WHERE org_id = $1 AND id = $2`, [auth.orgId, id]);
    await audit(auth, { action: `${def.name}.delete`, targetType: def.name, targetId: id, targetLabel: existing[def.titleField] }, db);
    return { ok: true };
  });
}

/** Apply the same field update to many records (bulk action). Each record is validated and audited. */
export async function bulkUpdate(def: ResourceDef, auth: AuthCtx, ids: string[], patch: Record<string, unknown>) {
  if (ids.length > 1000) throw badRequest('Bulk updates are limited to 1,000 records');
  let updated = 0;
  const failed: { id: string; error: string }[] = [];
  for (const id of ids) {
    try { await updateResource(def, auth, id, patch); updated++; }
    catch (e: any) { failed.push({ id, error: e.message }); }
  }
  return { updated, failed };
}

/** Distinct values for filter dropdowns (facets), restricted to the caller's scope. */
export async function facetValues(def: ResourceDef, auth: AuthCtx, field: string, query: ListQuery) {
  const f = col(def, field);
  if (!f.filter) throw badRequest('Field not filterable');
  const { where, params } = buildWhere(def, auth, { ...query, filters: { ...(query.filters ?? {}), [field]: undefined as any } });
  if (f.type === 'array') {
    return q(`SELECT v AS value, count(*)::int AS count FROM ${def.view} t, unnest(t.${field}) v WHERE ${where} GROUP BY v ORDER BY count DESC LIMIT 200`, params);
  }
  const labelCol = f.labelField && def.fields[f.labelField] ? `, max(t.${f.labelField}) AS label` : '';
  return q(`SELECT t.${field} AS value${labelCol}, count(*)::int AS count FROM ${def.view} t WHERE ${where} GROUP BY t.${field} ORDER BY count DESC LIMIT 200`, params);
}
