import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { EXPORT_FORMATS } from '../exports/index.js';
import { enqueue } from '../jobs/queue.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { createResource, getResource, updateResource } from '../resources/engine.js';
import { applyTemplate, buildReport, canUseReport, catalogFor, getReportDef, InputSchema, reportPermission } from '../services/reports/index.js';
import {
  assertCustomAccess, CustomDefinitionSchema, customSources, loadCustomTemplate, previewCustom, reportsOverview, validateCustomDefinition,
} from '../services/reports/custom.js';

const Formats = z.array(z.enum(EXPORT_FORMATS)).min(1).max(EXPORT_FORMATS.length).transform((f) => [...new Set(f)]);
const GenerateSchema = InputSchema.extend({ formats: Formats });
const uuid = z.string().uuid();
const label = (formats: string[]) => formats.map((f) => (f === 'xlsx' ? 'Excel' : f === 'docx' ? 'Word' : f.toUpperCase())).join(' + ');

const routes: FastifyPluginAsync = async (app) => {
  /** Report types with supported filters, sections, columns and whether the caller may use/export them. */
  app.get('/reports/catalog', async (req) => {
    const a = requirePerm(req, 'reports:read');
    return { types: catalogFor(a), formats: EXPORT_FORMATS };
  });

  /** Reports dashboard: live breakdowns (only sources the caller can read) + reporting activity counts. */
  app.get('/reports/overview', async (req) => {
    const a = requirePerm(req, 'reports:read');
    return reportsOverview(a);
  });

  /** Preview: the same request/builder as generation, with tables capped for display. */
  app.post('/reports/preview', async (req) => {
    const a = requirePerm(req, 'reports:read');
    const body = await applyTemplate(a.orgId, InputSchema.parse(req.body));
    const { doc, rowCount } = await buildReport(a, body, { preview: true });
    return { doc, rowCount, request: body };
  });

  app.post('/reports/generate', async (req) => {
    const a = requirePerm(req, 'reports:read', 'reports:export');
    const raw = GenerateSchema.parse(req.body);
    const { formats, ...request } = raw;
    const def = getReportDef(request.reportType);
    if (!canUseReport(a, def)) throw forbidden(`You need the “${reportPermission(def)}” permission to generate this report`);
    // Validate the request (template, filters, site scope) now so errors surface immediately; the job rebuilds with fresh data.
    const merged = await applyTemplate(a.orgId, request);
    const title = merged.title ?? def.name;
    const job = await enqueue({
      orgId: a.orgId, userId: a.userId, type: 'report',
      title: `${title} (${label(formats)})`,
      payload: { kind: 'standard', request: merged, formats, siteScope: a.siteScope, resource: def.key },
    });
    await audit(a, { action: 'report.request', targetType: 'report', targetLabel: title, changes: { reportType: def.key, formats, filters: merged.filters } });
    return { job };
  });

  // ---- Custom reports ------------------------------------------------------------------------

  /** Data sources the caller can report on, with whitelisted columns / filters / group-by / measures. */
  app.get('/reports/custom/sources', async (req) => {
    const a = requirePerm(req, 'reports:read');
    return { sources: customSources(a) };
  });

  /** Live preview of a definition. `drill` restricts the detail rows to one group (chart slice click). */
  app.post('/reports/custom/preview', async (req) => {
    const a = requirePerm(req, 'reports:read');
    const body = z.object({ definition: z.unknown(), drill: z.object({ value: z.string().max(300).nullable() }).nullable().optional() }).parse(req.body);
    return previewCustom(a, body.definition, body.drill ?? undefined);
  });

  app.post('/reports/custom/generate', async (req) => {
    const a = requirePerm(req, 'reports:read', 'reports:export');
    const body = z.object({ definition: z.unknown().optional(), templateId: uuid.optional(), formats: Formats })
      .refine((b) => b.definition || b.templateId, 'Provide a definition or a saved custom report').parse(req.body);
    const def = body.templateId && !body.definition ? (await loadCustomTemplate(a.orgId, body.templateId)).definition : validateCustomDefinition(a, body.definition, 'export');
    assertCustomAccess(a, def.source, 'export');
    const job = await enqueue({
      orgId: a.orgId, userId: a.userId, type: 'report',
      title: `${def.title} (${label(body.formats)})`,
      payload: { kind: 'custom', custom: def, templateId: body.definition ? null : body.templateId ?? null, formats: body.formats, siteScope: a.siteScope, resource: 'custom' },
    });
    await audit(a, { action: 'report.request', targetType: 'report', targetLabel: def.title, changes: { reportType: 'custom', source: def.source, formats: body.formats } });
    return { job };
  });

  /** Save a custom report (report_templates row, report_type 'custom', definition in `filters`). */
  const TemplateBody = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(1000).nullable().optional(), definition: z.unknown() });
  app.post('/reports/custom/templates', async (req) => {
    const a = requirePerm(req, 'reports:read', 'reports:write');
    const body = TemplateBody.parse(req.body);
    const def = validateCustomDefinition(a, body.definition, 'read');
    const row = await createResource(getResource('report_templates'), a, {
      name: body.name ?? def.title, report_type: 'custom', description: body.description ?? def.description ?? null, filters: def, sections: [], columns: def.columns,
    });
    return { data: row };
  });

  app.patch('/reports/custom/templates/:id', async (req) => {
    const a = requirePerm(req, 'reports:read', 'reports:write');
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) throw notFound('Custom report not found');
    const body = TemplateBody.parse(req.body);
    const existing = await one<any>(`SELECT id, report_type, is_system, created_by FROM report_templates WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!existing || existing.report_type !== 'custom') throw notFound('Custom report not found');
    if (existing.created_by !== a.userId && !a.permissions.has('reports:admin')) throw forbidden('Only the author or a reports administrator can change this custom report');
    const def = validateCustomDefinition(a, body.definition, 'read');
    const row = await updateResource(getResource('report_templates'), a, id, {
      name: body.name ?? def.title, description: body.description ?? def.description ?? null, filters: def, columns: def.columns,
    });
    return { data: row };
  });

  /** A saved custom report (definition + whether the caller can still read / export its source). */
  app.get('/reports/custom/templates/:id', async (req) => {
    const a = requirePerm(req, 'reports:read');
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) throw notFound('Custom report not found');
    const { template, definition } = await loadCustomTemplate(a.orgId, id);
    let allowed = true, canExport = true;
    try { assertCustomAccess(a, definition.source, 'read'); } catch { allowed = false; }
    try { assertCustomAccess(a, definition.source, 'export'); } catch { canExport = false; }
    const author = template.created_by ? await one<any>(`SELECT name FROM users WHERE id = $1`, [template.created_by]) : null;
    return { data: { id: template.id, ref: template.ref, name: template.name, description: template.description, created_by: template.created_by, created_by_name: author?.name ?? null,
      updated_at: template.updated_at, definition: allowed ? definition : CustomDefinitionSchema.parse({ ...definition, filters: {} }), allowed, canExport } };
  });

  // ---- Schedules & history -------------------------------------------------------------------

  /** Run a schedule now (owner or reports:admin). The job revalidates the OWNER's permissions. */
  app.post('/reports/schedules/:id/run', async (req) => {
    const a = requirePerm(req, 'reports:read');
    const { id } = req.params as { id: string };
    const s = await one<any>(`SELECT id, name, owner_id, status FROM report_schedules WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!s) throw notFound('Schedule not found');
    if (s.owner_id !== a.userId && !a.permissions.has('reports:admin')) throw forbidden('Only the schedule owner or a reports administrator can run it now');
    const running = await one<any>(`SELECT id FROM jobs WHERE org_id = $1 AND type = 'scheduled_report' AND status IN ('queued','running') AND payload->>'scheduleId' = $2`, [a.orgId, id]);
    if (running) throw badRequest('This schedule is already queued or running');
    const job = await enqueue({ orgId: a.orgId, userId: a.userId, type: 'scheduled_report', title: `Scheduled report: ${s.name} (run now)`, payload: { scheduleId: id, manual: true } });
    await audit(a, { action: 'report_schedule.run_now', targetType: 'report_schedule', targetId: id, targetLabel: s.name });
    return { job };
  });

  /** Report jobs and files for the caller (export history). */
  app.get('/reports/history', async (req) => {
    const a = requirePerm(req, 'reports:read');
    const { types, limit } = req.query as { types?: string; limit?: string };
    const list = types ? types.split(',').filter((t) => /^[a-z_]+$/.test(t)).slice(0, 20) : null;
    const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const jobs = await q<any>(`SELECT j.id, j.type, j.title, j.status, j.progress, j.error, j.result, j.attempts, j.max_attempts, j.created_at, j.started_at, j.finished_at,
        coalesce(j.payload->'request'->>'reportType', j.payload->>'resource', j.result->>'reportType', (SELECT rs.report_type FROM report_schedules rs WHERE rs.org_id = j.org_id AND rs.id::text = j.payload->>'scheduleId')) AS report_type
      FROM jobs j WHERE j.org_id = $1 AND j.user_id = $2 AND j.type IN ('report','export','scheduled_report')
        ${list ? `AND coalesce(j.payload->'request'->>'reportType', j.payload->>'resource', j.result->>'reportType', (SELECT rs.report_type FROM report_schedules rs WHERE rs.org_id = j.org_id AND rs.id::text = j.payload->>'scheduleId')) = ANY($4::text[])` : ''}
      ORDER BY j.created_at DESC LIMIT $3`, list ? [a.orgId, a.userId, n, list] : [a.orgId, a.userId, n]);
    const ids = jobs.map((j) => j.id);
    const files = ids.length ? await q<any>(`SELECT id, job_id, kind, filename, mime_type, size_bytes, resource, expires_at, download_count, created_at
      FROM files WHERE org_id = $1 AND job_id = ANY($2::uuid[]) AND deleted_at IS NULL`, [a.orgId, ids]) : [];
    return { data: jobs.map((j) => ({ ...j, files: files.filter((f) => f.job_id === j.id).map((f) => ({ ...f, size_bytes: Number(f.size_bytes), expired: !!f.expires_at && new Date(f.expires_at) < new Date() })) })) };
  });
};

export default routes;
