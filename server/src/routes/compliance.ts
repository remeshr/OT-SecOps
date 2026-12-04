import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, siteClause } from '../auth/context.js';
import { one, q, tx } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';
import { getResource, getResourceRow } from '../resources/engine.js';
import { requestApproval } from '../services/approvals.js';

const RESULTS = ['not_assessed', 'effective', 'partially_effective', 'ineffective'] as const;

const routes: FastifyPluginAsync = async (app) => {
  /** Compliance overview counts. Coverage is not certification. */
  app.get('/compliance/summary', async (req) => {
    const a = requirePerm(req, 'compliance:read');
    const fp: unknown[] = [a.orgId];
    const fsc = siteClause(a, 't.site_id', fp);
    const [controls, evidence, findings, policies, audits] = await Promise.all([
      one<any>(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE applicability = 'applicable')::int AS applicable,
          count(*) FILTER (WHERE applicability = 'not_applicable')::int AS not_applicable,
          count(*) FILTER (WHERE applicability = 'to_be_determined')::int AS undetermined,
          count(*) FILTER (WHERE applicability = 'applicable' AND assessment_status <> 'not_assessed')::int AS assessed,
          count(*) FILTER (WHERE applicability = 'applicable' AND assessment_status = 'not_assessed')::int AS unassessed,
          count(*) FILTER (WHERE applicability = 'applicable' AND assessment_status = 'effective')::int AS effective,
          count(*) FILTER (WHERE applicability = 'applicable' AND assessment_status = 'ineffective')::int AS ineffective,
          count(*) FILTER (WHERE applicability = 'applicable' AND owner_id IS NULL)::int AS unowned,
          count(*) FILTER (WHERE applicability = 'applicable' AND next_review < current_date)::int AS review_overdue,
          count(*) FILTER (WHERE applicability = 'applicable' AND evidence_count = 0)::int AS no_evidence
        FROM v_controls t WHERE t.org_id = $1`, [a.orgId]),
      one<any>(`SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status = 'requested')::int AS requested,
          count(*) FILTER (WHERE status <> 'requested' AND status <> 'rejected' AND valid_until < current_date)::int AS expired,
          count(*) FILTER (WHERE status <> 'requested' AND status <> 'rejected' AND valid_until BETWEEN current_date AND current_date + 30)::int AS expiring,
          count(*) FILTER (WHERE status <> 'requested' AND status <> 'rejected' AND valid_until IS NULL)::int AS no_expiry,
          count(*) FILTER (WHERE review_date < current_date)::int AS review_overdue
        FROM evidence t WHERE t.org_id = $1`, [a.orgId]),
      one<any>(`SELECT count(*) FILTER (WHERE status NOT IN ('closed','risk_accepted'))::int AS open,
          count(*) FILTER (WHERE overdue)::int AS overdue,
          count(*) FILTER (WHERE status = 'pending_verification')::int AS pending_verification,
          count(*) FILTER (WHERE status NOT IN ('closed','risk_accepted') AND severity IN ('critical','high'))::int AS high_open
        FROM v_audit_findings t WHERE t.org_id = $1 AND ${fsc}`, fp),
      one<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'approved')::int AS approved,
          count(*) FILTER (WHERE status = 'in_review')::int AS in_review, count(*) FILTER (WHERE review_overdue AND status <> 'retired')::int AS review_overdue
        FROM v_policies t WHERE t.org_id = $1`, [a.orgId]),
      q(`SELECT t.id, t.ref, t.name, t.status, t.scheduled_start, t.scheduled_end, t.framework_name FROM v_audits t
        WHERE t.org_id = $1 AND ${fsc} AND t.status IN ('planned','fieldwork','reporting') ORDER BY t.scheduled_start NULLS LAST LIMIT 5`, fp),
    ]);
    return { controls, evidence, findings, policies, upcomingAudits: audits, refreshedAt: new Date().toISOString() };
  });

  /** Request evidence from the control owner (creates an evidence_request task). */
  app.post('/compliance/controls/:id/evidence-request', async (req) => {
    const a = requirePerm(req, 'compliance:write', 'tasks:read');
    const { id } = req.params as { id: string };
    const b = z.object({
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      note: z.string().trim().max(2000).optional(),
      owner_id: z.string().uuid().optional(),
    }).parse(req.body);
    const control = await getResourceRow(getResource('controls'), a, id);
    const raw = await one<any>(`SELECT owner_id FROM controls WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    const ownerId = b.owner_id ?? raw?.owner_id;
    if (!ownerId) throw badRequest('Assign a control owner (or choose a recipient) before requesting evidence');
    const member = await one(`SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2 AND status = 'active'`, [a.orgId, ownerId]);
    if (!member) throw badRequest('The recipient is not an active member of this organisation');
    if (new Date(b.due_date) < new Date(new Date().toISOString().slice(0, 10))) throw badRequest('The due date cannot be in the past');
    const ref = await nextRef(a.orgId, 'TSK');
    const label = `${control.control_id} ${control.title}`.slice(0, 200);
    const task = await one<any>(`INSERT INTO tasks (org_id, ref, title, description, type, priority, status, owner_id, due_date, links, created_by)
      VALUES ($1,$2,$3,$4,'evidence_request','medium','todo',$5,$6,$7,$8) RETURNING id, ref, title`,
    [a.orgId, ref, `Provide evidence for ${control.control_id}: ${control.title}`.slice(0, 300),
      `Evidence requested for control ${control.control_id} (${control.framework_name}).${b.note ? `\n\n${b.note}` : ''}\n\nUpload the evidence on the control page; it is linked to the control automatically.`,
      ownerId, b.due_date, JSON.stringify([{ type: 'control', id, label }]), a.userId]);
    await audit(a, { action: 'controls.evidence_request', targetType: 'controls', targetId: id, targetLabel: label, changes: { task: task.ref, due: b.due_date } });
    await notify(a.orgId, [ownerId], { kind: 'task', title: `Evidence requested: ${control.control_id}`, body: `${task.ref} · due ${b.due_date}`, link: `/tasks/${task.id}`, severity: 'medium' });
    return task;
  });

  /** Link existing evidence to a control. */
  app.post('/compliance/controls/:id/evidence', async (req) => {
    const a = requirePerm(req, 'compliance:write');
    const { id } = req.params as { id: string };
    const { evidenceId } = z.object({ evidenceId: z.string().uuid() }).parse(req.body);
    const control = await getResourceRow(getResource('controls'), a, id);
    const ev = await one<any>(`SELECT id, title FROM evidence WHERE id = $1 AND org_id = $2`, [evidenceId, a.orgId]);
    if (!ev) throw notFound('Evidence not found');
    await q(`INSERT INTO control_evidence (control_id, evidence_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, evidenceId]);
    await audit(a, { action: 'controls.link_evidence', targetType: 'controls', targetId: id, targetLabel: control.control_id, changes: { evidence: ev.title } });
    return { ok: true };
  });

  app.delete('/compliance/controls/:id/evidence/:evidenceId', async (req) => {
    const a = requirePerm(req, 'compliance:write');
    const { id, evidenceId } = req.params as { id: string; evidenceId: string };
    const control = await getResourceRow(getResource('controls'), a, id);
    await q(`DELETE FROM control_evidence WHERE control_id = $1 AND evidence_id = $2`, [id, evidenceId]);
    await audit(a, { action: 'controls.unlink_evidence', targetType: 'controls', targetId: id, targetLabel: control.control_id, changes: { evidenceId } });
    return { ok: true };
  });

  /** Submit a policy version for approval (policy workflow). */
  app.post('/policies/:id/submit', async (req) => {
    const a = requirePerm(req, 'compliance:write');
    const { id } = req.params as { id: string };
    const { note } = z.object({ note: z.string().trim().max(2000).optional() }).parse(req.body ?? {});
    const pol = await getResourceRow(getResource('policies'), a, id);
    if (!['draft'].includes(pol.status)) throw conflict(`Only draft policies can be submitted (current status: ${pol.status})`);
    if (!pol.content || String(pol.content).trim().length < 20) throw badRequest('Add the policy content before submitting it for approval');
    if (!pol.owner_id) throw badRequest('Assign a policy owner before submitting');
    const db = { query: q };
    const ap = await requestApproval(a, {
      subjectType: 'policy', subjectId: id, subjectRef: pol.ref, title: `Approve ${pol.doc_type} ${pol.ref} v${pol.version}: ${pol.title}`,
      summary: note ?? pol.summary ?? undefined,
      payload: { policyId: id, ref: pol.ref, title: pol.title, version: pol.version, doc_type: pol.doc_type, content: pol.content, effective_date: pol.effective_date, review_date: pol.review_date },
    }, db);
    await q(`UPDATE policies SET status = 'in_review', updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    await audit(a, { action: 'policies.submit', targetType: 'policies', targetId: id, targetLabel: pol.title, changes: { version: pol.version, approval: ap.ref } });
    return { approval: ap };
  });

  /** Audit worksheet: per-control results. Assessed results update the control's assessment status. */
  app.get('/audits/:id/worksheet', async (req) => {
    const a = requirePerm(req, 'compliance:read');
    const { id } = req.params as { id: string };
    const audit_ = await getResourceRow(getResource('audits'), a, id);
    const controls = audit_.framework_id
      ? await q(`SELECT id, ref, control_id, title, domain, applicability, implementation_status, assessment_status, last_assessed, owner_name, evidence_count
          FROM v_controls WHERE org_id = $1 AND framework_id = $2 ORDER BY control_id`, [a.orgId, audit_.framework_id])
      : [];
    const findings = await q(`SELECT id, ref, title, severity, status, control_id FROM audit_findings WHERE org_id = $1 AND audit_id = $2`, [a.orgId, id]);
    return { worksheet: audit_.worksheet ?? [], controls, findings };
  });

  app.put('/audits/:id/worksheet', async (req) => {
    const a = requirePerm(req, 'compliance:write');
    const { id } = req.params as { id: string };
    const { entries } = z.object({
      entries: z.array(z.object({ controlId: z.string().uuid(), result: z.enum(RESULTS), notes: z.string().max(5000).optional().nullable() })).max(2000),
    }).parse(req.body);
    const audit_ = await getResourceRow(getResource('audits'), a, id);
    if (['completed', 'cancelled'].includes(audit_.status)) throw conflict('The worksheet of a completed or cancelled audit is read-only');
    if (!audit_.framework_id) throw badRequest('Link the audit to a framework before recording results');
    return tx(async (db) => {
      const ids = [...new Set(entries.map((e) => e.controlId))];
      const valid = ids.length ? await db.query<any>(`SELECT id, applicability FROM controls WHERE org_id = $1 AND framework_id = $2 AND id = ANY($3::uuid[])`, [a.orgId, audit_.framework_id, ids]) : [];
      if (valid.length !== ids.length) throw badRequest('Worksheet contains controls outside the audit framework');
      const prev: any[] = Array.isArray(audit_.worksheet) ? audit_.worksheet : [];
      const prevBy = new Map(prev.map((e) => [e.controlId, e]));
      const now = new Date().toISOString();
      const merged = new Map(prev.map((e) => [e.controlId, e]));
      let assessed = 0;
      for (const e of entries) {
        const old = prevBy.get(e.controlId);
        const changed = !old || old.result !== e.result || (old.notes ?? '') !== (e.notes ?? '');
        merged.set(e.controlId, changed ? { controlId: e.controlId, result: e.result, notes: e.notes ?? null, reviewer: a.name, reviewerId: a.userId, at: now } : old);
        if (changed && e.result !== 'not_assessed') {
          await db.query(`UPDATE controls SET assessment_status = $3, last_assessed = current_date, updated_at = now() WHERE id = $1 AND org_id = $2`, [e.controlId, a.orgId, e.result]);
          assessed++;
        }
      }
      const worksheet = [...merged.values()];
      await db.query(`UPDATE audits SET worksheet = $3, status = CASE WHEN status = 'planned' THEN 'fieldwork' ELSE status END, updated_at = now() WHERE id = $1 AND org_id = $2`,
        [id, a.orgId, JSON.stringify(worksheet)]);
      await audit(a, { action: 'audits.worksheet', targetType: 'audits', targetId: id, targetLabel: audit_.name, changes: { entries: entries.length, controlsAssessed: assessed } }, db);
      return { worksheet, assessed };
    });
  });

  /** Reviewer sign-off of an audit (closes it). */
  app.post('/audits/:id/sign-off', async (req) => {
    const a = requirePerm(req, 'compliance:approve');
    const { id } = req.params as { id: string };
    const { comment } = z.object({ comment: z.string().trim().max(2000).optional() }).parse(req.body ?? {});
    const audit_ = await getResourceRow(getResource('audits'), a, id);
    const raw = await one<any>(`SELECT owner_id FROM audits WHERE id = $1`, [id]);
    if (raw?.owner_id === a.userId) throw forbidden('Separation of duties: the audit owner cannot sign off the audit');
    if (audit_.status !== 'reporting') throw conflict('Move the audit to reporting before reviewer sign-off');
    await q(`UPDATE audits SET status = 'completed', signed_off_by = $3, signed_off_at = now(), updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId, a.userId]);
    await audit(a, { action: 'audits.sign_off', targetType: 'audits', targetId: id, targetLabel: audit_.name, changes: { comment } });
    return getResourceRow(getResource('audits'), a, id);
  });

  /** Reviewer sign-off closes a finding after closure evidence was provided. Reviewer ≠ owner. */
  app.post('/findings/:id/sign-off', async (req) => {
    const a = requirePerm(req, 'compliance:approve');
    const { id } = req.params as { id: string };
    const b = z.object({ decision: z.enum(['accept', 'return']).default('accept'), comment: z.string().trim().max(2000).optional() }).parse(req.body ?? {});
    const def = getResource('audit_findings');
    const f = await getResourceRow(def, a, id);
    const raw = await one<any>(`SELECT owner_id FROM audit_findings WHERE id = $1`, [id]);
    if (raw?.owner_id && raw.owner_id === a.userId) throw forbidden('Separation of duties: the finding owner cannot sign off its closure');
    if (f.status !== 'pending_verification') throw conflict('Only findings pending verification can be signed off');
    if (!f.closure_evidence) throw badRequest('Closure evidence is required before sign-off');
    if (b.decision === 'return') {
      if (!b.comment) throw badRequest('Explain why the closure evidence is not sufficient');
      await q(`UPDATE audit_findings SET status = 'in_progress', updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    } else {
      await q(`UPDATE audit_findings SET status = 'closed', reviewer_id = $3, reviewer_signoff_at = now(), updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId, a.userId]);
    }
    await audit(a, { action: b.decision === 'accept' ? 'audit_findings.sign_off' : 'audit_findings.returned', targetType: 'audit_findings', targetId: id, targetLabel: f.title, changes: { comment: b.comment } });
    if (raw?.owner_id) await notify(a.orgId, [raw.owner_id], { kind: 'finding', title: `${b.decision === 'accept' ? 'Finding closed' : 'Closure returned'}: ${f.ref}`, body: b.comment, link: `/compliance/findings`, severity: b.decision === 'accept' ? 'info' : 'medium' });
    return getResourceRow(def, a, id);
  });
};

export default routes;
