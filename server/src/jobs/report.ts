import type { AuthCtx } from '../auth/context.js';
import { loadPrincipal } from '../auth/principal.js';
import { config } from '../config.js';
import { one, q } from '../db/index.js';
import type { ReportDoc } from '../exports/doc.js';
import { EXPORT_FORMATS, FORMAT_INFO, renderFormat, type ExportFormat } from '../exports/index.js';
import { audit, notify, usersWithPermission } from '../lib/audit.js';
import { putObject } from '../lib/storage.js';
import { sendEmail } from '../services/email.js';
import { applyTemplate, buildReport, canUseReport, getReportDef, InputSchema, reportPermission, type ReportRequest } from '../services/reports/index.js';
import { assertCustomAccess, buildCustomDoc, loadCustomTemplate, type CustomDefinition } from '../services/reports/custom.js';
import { formatInZone, nextRunAt } from '../services/schedule.js';
import { JobCancelled, registerJob, type JobCtx } from './queue.js';

export interface ReportJobPayload {
  /** 'custom' = user-defined custom report; otherwise a standard report type. */
  kind?: 'standard' | 'custom';
  request?: ReportRequest;
  custom?: CustomDefinition;
  templateId?: string | null;
  formats: ExportFormat[];
  siteScope?: string[] | null;
}

/** Attach files to scheduled emails only when small; larger reports are delivered as an expiring link. */
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;

const permanent = (msg: string) => Object.assign(new Error(msg), { permanent: true });
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'report';
const validFormats = (f: unknown): ExportFormat[] => {
  const list = (Array.isArray(f) ? f : []).filter((x): x is ExportFormat => (EXPORT_FORMATS as readonly string[]).includes(x));
  return list.length ? [...new Set(list)] : ['pdf'];
};

interface Built { doc: ReportDoc; rowCount: number; resource: string; permission: string }

/** Standard report: built with the given principal (permissions revalidated by buildReport). */
async function buildStandard(auth: AuthCtx, request: ReportRequest): Promise<Built> {
  const { doc, rowCount, def } = await buildReport(auth, request);
  return { doc, rowCount, resource: def.key, permission: reportPermission(def) };
}

/** Custom report: re-checks reports:export + <module>:read/export for this principal. */
async function buildCustom(auth: AuthCtx, def: CustomDefinition): Promise<Built> {
  const { doc, rowCount, module } = await buildCustomDoc(auth, def, { mode: 'export' });
  return { doc, rowCount, resource: 'custom', permission: `${module}:read` };
}

/** Render the requested formats and store them as files rows bound to the data's read permission. */
async function renderAndStore(ctx: JobCtx, orgId: string, userId: string, built: Built, formats: ExportFormat[], expiryDays: number, from: number, to: number) {
  const { doc } = built;
  if (await ctx.isCancelled()) throw new JobCancelled();
  await ctx.progress(from + (to - from) * 0.4);
  const outputs: { id: string; filename: string; size_bytes: number; format: string; buffer: Buffer }[] = [];
  for (const fmt of formats) {
    if (await ctx.isCancelled()) throw new JobCancelled();
    const info = FORMAT_INFO[fmt];
    const buf = await renderFormat(fmt, doc);
    const filename = `${slug(doc.title)}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.${info.ext}`;
    const obj = await putObject(orgId, 'reports', filename, buf);
    const file = await one<any>(
      `INSERT INTO files (org_id, job_id, kind, object_key, filename, mime_type, size_bytes, resource, permission, created_by, expires_at)
       VALUES ($1,$2,'report',$3,$4,$5,$6,$7,$8,$9, now() + ($10 || ' days')::interval) RETURNING id, filename, size_bytes`,
      [orgId, ctx.job.id, obj.key, filename, info.mime, obj.size, built.resource, built.permission, userId, String(expiryDays)]);
    outputs.push({ ...file, size_bytes: Number(file.size_bytes), format: fmt, buffer: buf });
    await ctx.progress(from + (to - from) * (0.4 + (0.6 * outputs.length) / formats.length));
  }
  return outputs;
}

registerJob('report', async (ctx) => {
  const { job } = ctx;
  const p: ReportJobPayload = job.payload;
  const auth = await loadPrincipal(job.org_id, job.user_id, p.siteScope);
  if (!auth) throw permanent('The requesting user no longer has access to this organisation');
  const formats = validFormats(p.formats);
  await ctx.progress(5);

  if (p.kind === 'custom') {
    // Permission is revalidated at execution time; revoked access is never exercised by a queued job.
    let def = p.custom;
    if (p.templateId) def = (await loadCustomTemplate(auth.orgId, p.templateId)).definition;
    if (!def) throw permanent('The custom report definition is missing');
    try { assertCustomAccess(auth, def.source, 'export'); } catch (e: any) { throw permanent(e?.message ?? 'Permission to generate this report was revoked before it ran'); }
    const built = await buildCustom(auth, def);
    const outputs = await renderAndStore(ctx, job.org_id, auth.userId, built, formats, 7, 10, 95);
    await audit(auth, { action: 'report.generate', targetType: 'report', targetLabel: built.doc.title, source: 'worker', changes: { reportType: 'custom', source: def.source, formats, rows: built.rowCount } });
    return { files: outputs.map(({ buffer, ...f }) => f), rows: built.rowCount, reportType: 'custom', title: built.doc.title };
  }

  const def = getReportDef(p.request!.reportType);
  if (!canUseReport(auth, def) || !auth.permissions.has('reports:export')) throw permanent('Permission to generate this report was revoked before it ran');
  const request = await applyTemplate(auth.orgId, InputSchema.parse(p.request));
  const built = await buildStandard(auth, request);
  const outputs = await renderAndStore(ctx, job.org_id, auth.userId, built, formats, 7, 10, 95);
  await audit(auth, { action: 'report.generate', targetType: 'report', targetLabel: built.doc.title, source: 'worker', changes: { reportType: def.key, formats, rows: built.rowCount, filters: request.filters } });
  return { files: outputs.map(({ buffer, ...f }) => f), rows: built.rowCount, reportType: def.key, title: built.doc.title };
});

registerJob('scheduled_report', async (ctx) => {
  const { job } = ctx;
  const { scheduleId, manual } = job.payload as { scheduleId: string; manual?: boolean };
  const s = await one<any>(`SELECT * FROM report_schedules WHERE id = $1 AND org_id = $2`, [scheduleId, job.org_id]);
  if (!s) throw permanent('The schedule no longer exists');
  // Always compute the next run first so a failure never leaves the schedule without one.
  const next = nextRunAt(s.frequency, s.time_of_day, s.timezone, s.day_of_week, s.day_of_month);
  if (!manual || !s.next_run_at) await q(`UPDATE report_schedules SET next_run_at = $2 WHERE id = $1`, [s.id, next.toISOString()]);

  const fail = async (msg: string, notifyOwner = true) => {
    await q(`UPDATE report_schedules SET status = CASE WHEN status = 'paused' THEN status ELSE 'failing' END, last_run_at = now(), last_status = $2, updated_at = now() WHERE id = $1`, [s.id, msg.slice(0, 300)]);
    if (notifyOwner) {
      const admins = await usersWithPermission(job.org_id, 'admin:admin');
      await notify(job.org_id, [s.owner_id, ...admins].filter(Boolean), { kind: 'report_schedule_failed', severity: 'medium', title: `Scheduled report “${s.name}” failed`, body: msg, link: '/reports/scheduled' });
    }
  };
  const denied = async (msg: string) => {
    await fail(msg);
    await audit(null, { action: 'report_schedule.permission_lost', targetType: 'report_schedule', targetId: s.id, targetLabel: s.name, outcome: 'denied', source: 'worker' });
    throw permanent(msg);
  };

  // Build with the OWNER's principal, revalidated now (never the scheduler's or an admin's).
  const owner = s.owner_id ? await loadPrincipal(job.org_id, s.owner_id, null) : null;
  if (!owner) return denied('The schedule owner no longer has an active account in this organisation.');
  const isCustom = s.report_type === 'custom';
  let customDef: CustomDefinition | null = null;
  if (isCustom) {
    if (!s.template_id) { await fail('Custom report schedules need a saved custom report'); throw permanent('Missing custom report'); }
    try { customDef = (await loadCustomTemplate(job.org_id, s.template_id)).definition; }
    catch (e: any) { await fail(`The custom report could not be loaded: ${e?.message ?? e}`); throw permanent('Invalid custom report'); }
    try { assertCustomAccess(owner, customDef.source, 'export'); }
    catch { return denied(`The schedule owner no longer has permission to export “${customDef.title}”.`); }
  } else {
    let def;
    try { def = getReportDef(s.report_type); } catch { await fail(`Unknown report type “${s.report_type}”`); throw permanent('Unknown report type'); }
    if (!canUseReport(owner, def) || !owner.permissions.has('reports:export')) return denied(`The schedule owner no longer has permission to generate “${def.name}”.`);
  }

  try {
    await ctx.progress(5);
    const formats = validFormats(s.formats);
    const built = isCustom
      ? await buildCustom(owner, customDef!)
      : await buildStandard(owner, await applyTemplate(job.org_id, InputSchema.parse({ reportType: s.report_type, filters: s.filters ?? {}, templateId: s.template_id ?? undefined, title: s.template_id ? undefined : s.name })));
    const { doc, rowCount } = built;
    const outputs = await renderAndStore(ctx, job.org_id, owner.userId, built, formats, Math.max(1, Math.min(30, s.link_expiry_days ?? 7)), 5, 80);

    const tz = s.timezone || 'UTC';
    const expires = formatInZone(new Date(Date.now() + (s.link_expiry_days ?? 7) * 86400_000), tz);
    const total = outputs.reduce((a, f) => a + f.size_bytes, 0);
    const attach = total <= MAX_ATTACHMENT_BYTES;
    const links = outputs.map((f) => `• ${f.filename} (${FORMAT_INFO[f.format as ExportFormat]?.label ?? f.format.toUpperCase()}, ${Math.max(1, Math.round(f.size_bytes / 1024))} KB): ${config.appOrigin}/reports/exports?file=${f.id}`).join('\n');
    const results: { to: string; status: string; error?: string }[] = [];
    for (const to of (s.recipients ?? []) as string[]) {
      if (await ctx.isCancelled()) throw new JobCancelled();
      const r = await sendEmail(job.org_id, {
        to, template: 'scheduled_report',
        subject: `${doc.title} — ${formatInZone(new Date(), tz, false)}`,
        text: [
          `${doc.title}`, `Organisation: ${doc.orgName}`, `Generated: ${formatInZone(doc.generatedAt, tz)} for ${owner.name} (schedule “${s.name}”).`, '',
          attach ? 'The report is attached. It is also available in OT Security Operations:' : 'The report is too large to attach. Download it from OT Security Operations (sign-in required, permission is re-checked):',
          links, '', `Download links expire on ${expires}.`, doc.isDemo ? '\nDEMONSTRATION DATA — generated from synthetic records.' : '',
          `\n${doc.confidentiality}`,
        ].join('\n'),
        attachments: attach ? outputs.map((f) => ({ filename: f.filename, content: f.buffer })) : undefined,
      });
      results.push({ to, status: r.status, error: r.error });
    }
    await ctx.progress(95);
    const count = (st: string) => results.filter((r) => r.status === st).length;
    const sent = count('sent'), simulated = count('simulated'), failed = count('failed'), suppressed = count('suppressed');
    const parts = [
      results.length === 0 ? 'Generated; no recipients configured' : null,
      sent ? `Emailed to ${sent} recipient(s)` : null,
      simulated ? `Email simulated for ${simulated} recipient(s) (${owner.isDemo ? 'demo mode' : 'SMTP not configured'}) — not delivered` : null,
      failed ? `Delivery failed for ${failed}` : null,
      suppressed ? `${suppressed} suppressed by recipient policy` : null,
    ].filter(Boolean);
    const allFailed = results.length > 0 && failed + suppressed === results.length;
    await q(`UPDATE report_schedules SET last_run_at = now(), last_status = $2,
        status = CASE WHEN status = 'paused' THEN 'paused' WHEN $3 THEN 'failing' ELSE 'active' END, updated_at = now() WHERE id = $1`,
      [s.id, `${allFailed ? 'Failed' : 'Succeeded'}: ${parts.join('; ')}`.slice(0, 300), allFailed]);
    if (allFailed) await notify(job.org_id, [s.owner_id], { kind: 'report_schedule_failed', severity: 'medium', title: `Scheduled report “${s.name}” could not be delivered`, body: results.map((r) => `${r.to}: ${r.error ?? r.status}`).join('; '), link: '/reports/scheduled' });
    await audit(owner, { action: 'report_schedule.run', targetType: 'report_schedule', targetId: s.id, targetLabel: s.name, source: 'worker', outcome: allFailed ? 'failure' : 'success',
      changes: { manual: !!manual, rows: rowCount, formats, recipients: results.map((r) => ({ to: r.to, status: r.status })) } });
    return { files: outputs.map(({ buffer, ...f }) => f), rows: rowCount, delivery: results, reportType: s.report_type, title: doc.title };
  } catch (e: any) {
    if (e instanceof JobCancelled) throw e;
    const final = job.attempts >= job.max_attempts || e?.permanent;
    await fail(`Run failed${final ? '' : ' (will retry)'}: ${String(e?.message ?? e)}`, final);
    throw e;
  }
});
