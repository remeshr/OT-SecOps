import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { assertSiteAccess, requirePerm, siteClause, type AuthCtx } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict } from '../lib/errors.js';
import { getResource, getResourceRow } from '../resources/engine.js';
import { assertApproved, DEFAULT_WORKFLOWS, requestApproval } from '../services/approvals.js';

/** The exact plan an approval of a change request is bound to (all material fields). */
export function changePayload(cr: any) {
  return {
    changeId: cr.id, ref: cr.ref, title: cr.title, category: cr.category, change_type: cr.change_type, scope: cr.scope ?? null, reason: cr.reason ?? null,
    impact: cr.impact ?? null, implementation_plan: cr.implementation_plan ?? null, validation_plan: cr.validation_plan ?? null,
    recovery_plan: cr.recovery_plan ?? null, window_id: cr.window_id ?? null, site_id: cr.site_id ?? null,
    asset_ids: [...(cr.asset_ids ?? [])].sort(), risk_level: cr.risk_level, safety_review: cr.safety_review,
  };
}

const TRANSITIONS: Record<string, string[]> = {
  scheduled: ['approved'],
  implementing: ['approved', 'scheduled'],
  completed: ['implementing'],
  failed: ['implementing'],
  cancelled: ['draft', 'submitted', 'rejected', 'approved', 'scheduled'],
};

async function workflow(orgId: string, subjectType: string) {
  const s = await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'approval_workflows'`, [orgId]);
  const wf = s?.value?.[subjectType] ?? DEFAULT_WORKFLOWS[subjectType];
  return wf ? { subjectType, label: wf.label ?? subjectType, expiresHours: wf.expiresHours, stages: wf.stages.map((st: any) => ({ key: st.key, name: st.name, permission: st.permission, role: st.role ?? null })), customised: !!s?.value?.[subjectType] } : null;
}

const routes: FastifyPluginAsync = async (app) => {
  // ---- Change requests ---------------------------------------------------------------------------
  app.post('/change-requests/:id/submit', async (req) => {
    const a = requirePerm(req, 'tasks:write');
    const { id } = req.params as { id: string };
    const def = getResource('change_requests');
    const cr = await getResourceRow(def, a, id);
    if (!['draft', 'rejected'].includes(cr.status)) throw conflict(`Only draft or rejected changes can be submitted (current status: ${cr.status})`);
    const missing: Record<string, string> = {};
    for (const [k, label] of [['scope', 'Scope'], ['reason', 'Reason'], ['impact', 'Impact'], ['implementation_plan', 'Implementation plan'], ['validation_plan', 'Validation'], ['recovery_plan', 'Recovery plan']] as const) {
      if (!cr[k] || String(cr[k]).trim().length < 5) missing[k] = `${label} is required before submission`;
    }
    if (!cr.asset_ids?.length) missing.asset_ids = 'Select the affected assets';
    if (Object.keys(missing).length) throw badRequest('Complete the change request before submitting it', { fields: missing });
    if (cr.window_id) {
      const w = await one<any>(`SELECT kind, status, ends_at FROM maintenance_windows WHERE id = $1 AND org_id = $2`, [cr.window_id, a.orgId]);
      if (w?.kind === 'blackout') throw badRequest('The selected window is a blackout period; choose a maintenance window');
      if (w && new Date(w.ends_at) < new Date()) throw badRequest('The selected maintenance window has already ended');
    }
    const payload = changePayload(cr);
    const ap = await requestApproval(a, {
      subjectType: 'change_request', subjectId: id, subjectRef: cr.ref, siteId: cr.site_id,
      title: `Change ${cr.ref}: ${cr.title}`, summary: `${cr.category} ${cr.change_type} change · ${cr.asset_count} asset(s) · risk ${cr.risk_level}${cr.window_title ? ` · window ${cr.window_title}` : ''}`,
      payload,
    }, { query: q });
    await q(`UPDATE change_requests SET status = 'submitted', payload_hash = NULL, updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    await audit(a, { action: 'change_requests.submit', targetType: 'change_requests', targetId: id, targetLabel: cr.title, changes: { approval: ap.ref } });
    return { approval: ap };
  });

  app.post('/change-requests/:id/transition', async (req) => {
    const a = requirePerm(req, 'tasks:write');
    const { id } = req.params as { id: string };
    const b = z.object({ to: z.enum(['scheduled', 'implementing', 'completed', 'failed', 'cancelled']), note: z.string().trim().max(5000).optional() }).parse(req.body);
    const def = getResource('change_requests');
    const cr = await getResourceRow(def, a, id);
    if (!TRANSITIONS[b.to].includes(cr.status)) throw conflict(`A ${cr.status} change cannot move to ${b.to}`);
    if (b.to === 'scheduled' && !cr.window_id) throw badRequest('Select a maintenance window before scheduling');
    if (b.to === 'implementing') {
      // The approval must still be bound to the current plan; a material change since approval invalidates it.
      await assertApproved(a.orgId, 'change_request', id, changePayload(cr), { query: q });
    }
    if (['completed', 'failed', 'cancelled'].includes(b.to) && (!b.note || b.note.length < 5)) throw badRequest('Record an outcome note');
    await q(`UPDATE change_requests SET status = $3, updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId, b.to]);
    if (b.note) await q(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'change_requests',$2,$3,$4)`, [a.orgId, id, a.userId, `Status → ${b.to}: ${b.note}`]);
    await audit(a, { action: `change_requests.${b.to}`, targetType: 'change_requests', targetId: id, targetLabel: cr.title, changes: { status: { from: cr.status, to: b.to }, note: b.note } });
    return getResourceRow(def, a, id);
  });

  // ---- Approvals queue ---------------------------------------------------------------------------
  /** Workflow stages that a new request of this type would go through (approver preview). */
  app.get('/approvals-queue/workflow/:subjectType', async (req) => {
    const a = requirePerm(req, 'tasks:read');
    const { subjectType } = req.params as { subjectType: string };
    const wf = await workflow(a.orgId, subjectType);
    if (!wf) throw badRequest(`No workflow configured for ${subjectType}`);
    const stages = [];
    for (const st of wf.stages) {
      const people = await q<any>(`SELECT u.id, u.name, r.name AS role_name FROM memberships m JOIN roles r ON r.id = m.role_id JOIN users u ON u.id = m.user_id
        WHERE m.org_id = $1 AND m.status = 'active' AND u.status = 'active' AND $2 = ANY(r.permissions) AND ($3::text IS NULL OR r.key = $3 OR r.key = 'org_admin') AND u.id <> $4
        ORDER BY u.name LIMIT 12`, [a.orgId, st.permission, st.role, a.userId]);
      stages.push({ ...st, eligible: people });
    }
    return { ...wf, stages };
  });

  /** Pending approvals the current user can decide now (permission, role, assignment and separation of duties). */
  app.get('/approvals-queue/mine', async (req) => {
    const a = requirePerm(req, 'tasks:read');
    const params: unknown[] = [a.orgId, a.userId];
    const sc = siteClause(a, 't.site_id', params);
    const rows = await q<any>(`SELECT t.id, t.ref, t.title, t.summary, t.subject_type, t.subject_id, t.subject_ref, t.site_name, t.status, t.current_stage, t.current_stage_name,
        t.stage_count, t.stages, t.site_id, t.requested_by, t.requested_by_name, t.expires_at, t.created_at
      FROM v_approvals t WHERE t.org_id = $1 AND t.status = 'pending' AND t.requested_by IS DISTINCT FROM $2 AND ${sc} ORDER BY t.expires_at NULLS LAST, t.created_at`, params);
    return rows.filter((ap) => canDecide(a, ap)).map(({ stages, ...rest }) => ({ ...rest, expired: rest.expires_at && new Date(rest.expires_at) < new Date() }));
  });

  // ---- Scheduled activities ------------------------------------------------------------------------
  app.get('/tasks/scheduled', async (req) => {
    const a = requirePerm(req, 'tasks:read');
    const b = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
    if ((new Date(b.to).getTime() - new Date(b.from).getTime()) / 86_400_000 > 400) throw badRequest('Choose a range of at most 400 days');
    const can = (p: string) => a.permissions.has(p);
    const items: any[] = [];
    const run = async (perm: string, sql: string, siteCol: string | null, map: (r: any) => any) => {
      if (!can(perm)) return;
      const params: unknown[] = [a.orgId, b.from, b.to];
      const sc = siteCol ? siteClause(a, siteCol, params) : 'TRUE';
      const rows = await q<any>(sql.replace('{SITE}', sc), params);
      items.push(...rows.map(map));
    };
    await run('tasks:read', `SELECT t.id, t.ref, t.title, t.status, t.priority, t.type, t.site_name, t.owner_name, coalesce(t.scheduled_for, t.due_date::timestamptz) AS at, t.scheduled_for IS NOT NULL AS scheduled
      FROM v_tasks t WHERE t.org_id = $1 AND t.status NOT IN ('done','cancelled') AND coalesce(t.scheduled_for::date, t.due_date) BETWEEN $2::date AND $3::date AND {SITE}`, 't.site_id',
    (r) => ({ kind: 'task', id: r.id, ref: r.ref, title: r.title, start: r.at, allDay: !r.scheduled, status: r.status, site: r.site_name, owner: r.owner_name, severity: r.priority, href: `/tasks/${r.id}`, detail: r.scheduled ? 'Scheduled task' : 'Task due' }));
    await run('patches:read', `SELECT t.id, t.ref, t.title, t.kind, t.status, t.starts_at, t.ends_at, t.site_name, t.owner_name FROM v_maintenance_windows t
      WHERE t.org_id = $1 AND t.status <> 'cancelled' AND t.starts_at::date <= $3::date AND t.ends_at::date >= $2::date AND {SITE}`, 't.site_id',
    (r) => ({ kind: r.kind === 'blackout' ? 'blackout' : 'maintenance_window', id: r.id, ref: r.ref, title: r.title, start: r.starts_at, end: r.ends_at, status: r.status, site: r.site_name, owner: r.owner_name, href: `/patches/windows?q=${encodeURIComponent(r.ref)}`, detail: r.kind === 'blackout' ? 'Blackout — no changes' : `${r.kind === 'shutdown' ? 'Planned shutdown' : 'Maintenance window'}` }));
    await run('backups:read', `SELECT t.id, t.ref, t.asset_name, t.scheduled_for, t.result, t.site_name, t.tester_name FROM v_restore_tests t
      WHERE t.org_id = $1 AND t.result = 'scheduled' AND t.scheduled_for BETWEEN $2::date AND $3::date AND {SITE}`, 't.site_id',
    (r) => ({ kind: 'restore_test', id: r.id, ref: r.ref, title: `Restore test: ${r.asset_name}`, start: r.scheduled_for, allDay: true, status: r.result, site: r.site_name, owner: r.tester_name, href: `/backups/restore-tests?q=${encodeURIComponent(r.ref)}`, detail: 'Restore test' }));
    await run('access:read', `SELECT t.id, t.ref, t.username, t.system, t.next_recertification, t.site_name, t.owner_name FROM v_ot_accounts t
      WHERE t.org_id = $1 AND t.status NOT IN ('revoked','disabled') AND t.next_recertification BETWEEN $2::date AND $3::date AND {SITE}`, 't.site_id',
    (r) => ({ kind: 'recertification', id: r.id, ref: r.ref, title: `Recertify ${r.username}${r.system ? ` (${r.system})` : ''}`, start: r.next_recertification, allDay: true, status: 'scheduled', site: r.site_name, owner: r.owner_name, href: `/access/accounts?q=${encodeURIComponent(r.ref)}`, detail: 'Access recertification' }));
    await run('reports:read', `SELECT t.id, t.ref, t.name, t.next_run_at, t.status, t.frequency, t.owner_name FROM v_report_schedules t
      WHERE t.org_id = $1 AND t.status <> 'paused' AND t.next_run_at::date BETWEEN $2::date AND $3::date`, null,
    (r) => ({ kind: 'report', id: r.id, ref: r.ref, title: `Report: ${r.name}`, start: r.next_run_at, status: r.status, owner: r.owner_name, href: '/reports/scheduled', detail: `${r.frequency} scheduled report (next run only)` }));
    await run('compliance:read', `SELECT t.id, t.ref, t.name, t.scheduled_start, t.scheduled_end, t.status, t.site_name, t.owner_name FROM v_audits t
      WHERE t.org_id = $1 AND t.status NOT IN ('completed','cancelled') AND t.scheduled_start <= $3::date AND coalesce(t.scheduled_end, t.scheduled_start) >= $2::date AND {SITE}`, 't.site_id',
    (r) => ({ kind: 'audit', id: r.id, ref: r.ref, title: `Audit: ${r.name}`, start: r.scheduled_start, end: r.scheduled_end, allDay: true, status: r.status, site: r.site_name, owner: r.owner_name, href: `/compliance/audits/${r.id}`, detail: 'Audit assessment' }));
    await run('risks:read', `SELECT t.id, t.ref, t.title, t.review_date, t.status, t.site_name, t.owner_name FROM v_risks t
      WHERE t.org_id = $1 AND t.status <> 'closed' AND t.review_date BETWEEN $2::date AND $3::date AND {SITE}`, 't.site_id',
    (r) => ({ kind: 'risk_review', id: r.id, ref: r.ref, title: `Risk review: ${r.title}`, start: r.review_date, allDay: true, status: r.status, site: r.site_name, owner: r.owner_name, href: `/risks/${r.id}`, detail: 'Risk review due' }));
    await run('compliance:read', `SELECT t.id, t.ref, t.title, t.review_date, t.status, t.owner_name FROM v_policies t
      WHERE t.org_id = $1 AND t.status <> 'retired' AND t.review_date BETWEEN $2::date AND $3::date`, null,
    (r) => ({ kind: 'policy_review', id: r.id, ref: r.ref, title: `Policy review: ${r.title}`, start: r.review_date, allDay: true, status: r.status, owner: r.owner_name, href: `/compliance/policies/${r.id}`, detail: 'Policy review due' }));
    items.sort((x, y) => new Date(x.start).getTime() - new Date(y.start).getTime());
    return { items, from: b.from, to: b.to, sources: {
      tasks: can('tasks:read'), maintenance: can('patches:read'), restoreTests: can('backups:read'), recertifications: can('access:read'),
      reports: can('reports:read'), audits: can('compliance:read'), riskReviews: can('risks:read'),
    } };
  });

  /** Ensure the caller can see the site of a record they are linking (used by the task link picker). */
  app.get('/tasks/link-targets', async (req) => {
    const a = requirePerm(req, 'tasks:read');
    const { type, q: term = '' } = z.object({ type: z.enum(['asset', 'vulnerability', 'risk', 'incident', 'patch', 'change_request', 'audit_finding']), q: z.string().max(100).optional() }).parse(req.query);
    const map: Record<string, { res: string; perm: string }> = {
      asset: { res: 'assets', perm: 'assets:read' }, vulnerability: { res: 'vulnerabilities', perm: 'vulns:read' }, risk: { res: 'risks', perm: 'risks:read' },
      incident: { res: 'incidents', perm: 'incidents:read' }, patch: { res: 'patches', perm: 'patches:read' }, change_request: { res: 'change_requests', perm: 'tasks:read' },
      audit_finding: { res: 'audit_findings', perm: 'compliance:read' },
    };
    const m = map[type];
    if (!a.permissions.has(m.perm)) return [];
    let def;
    try { def = getResource(m.res); } catch { return []; }
    const params: unknown[] = [a.orgId, `%${term.replace(/[%_\\]/g, (x) => '\\' + x)}%`];
    const sc = def.siteColumn ? siteClause(a, `t.${def.siteColumn}`, params) : 'TRUE';
    const hasRef = !!def.fields.ref;
    return q(`SELECT t.id, ${hasRef ? 't.ref' : 'NULL'} AS ref, t.${def.titleField} AS label FROM ${def.view} t
      WHERE t.org_id = $1 AND ${sc} AND (t.${def.titleField}::text ILIKE $2 ${hasRef ? 'OR t.ref ILIKE $2' : ''}) ORDER BY 3 LIMIT 20`, params);
  });
};

function canDecide(a: AuthCtx, ap: any) {
  const stages: any[] = ap.stages ?? [];
  const st = stages[ap.current_stage];
  if (!st || !a.permissions.has(st.permission)) return false;
  if (stages.some((s, i) => i < ap.current_stage && s.decidedBy === a.userId)) return false;
  const assignee = st.delegatedTo || st.approverId;
  if (assignee && assignee !== a.userId) return false;
  if (st.role && st.role !== a.roleKey && a.roleKey !== 'org_admin') return false;
  try { assertSiteAccess(a, ap.site_id); } catch { return false; }
  return true;
}

export default routes;
