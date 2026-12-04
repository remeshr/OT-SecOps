import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { requirePerm, siteClause, type AuthCtx } from '../auth/context.js';
import { q, tx } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { publish } from '../lib/events.js';
import { badRequest, conflict, forbidden } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';
import { enqueue } from '../jobs/queue.js';
import { getResource, getResourceRow } from '../resources/engine.js';
import { assertApproved, requestApproval } from '../services/approvals.js';
import { addTimeline, INCIDENT_FLOW, isBackward, responseActionPayload } from '../services/secops.js';

/**
 * Incident response workflow: guarded status transitions, timeline, record links, playbooks → tasks,
 * recovery milestones, escalation contacts, report export, investigation workspace context and
 * response-action authorisation. Response actions are never executed by OT Security Operations: once approved
 * they are performed manually (or by a connected platform) and the execution and verification are recorded here.
 */

const uuid = z.string().uuid();
const incDef = () => getResource('incidents');
const actDef = () => getResource('response_actions');
const changed = (a: AuthCtx, resource: string) => publish({ orgId: a.orgId, type: 'record', data: { resource } });

const LINK_TABLES: Record<string, { table: string; label: string; perm: string; site?: string }> = {
  asset: { table: 'assets', label: 'name', perm: 'assets:read', site: 'site_id' },
  alert: { table: 'alerts', label: 'title', perm: 'threats:read', site: 'site_id' },
  vulnerability: { table: 'vulnerabilities', label: 'title', perm: 'vulns:read', site: 'site_id' },
  risk: { table: 'risks', label: 'title', perm: 'risks:read' },
};

async function loadIncident(a: AuthCtx, id: string, writable = true) {
  const row = await getResourceRow(incDef(), a, id);
  if (writable && row.status === 'closed') throw conflict('This incident is closed. Re-open it (move back to recovery) before changing it.');
  return row;
}

const milestoneSchema = z.object({ title: z.string().trim().min(3).max(300), ownerId: uuid.optional().nullable(), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable() });

const routes: FastifyPluginAsync = async (app) => {
  app.get('/incidents/summary', async (req) => {
    const a = requirePerm(req, 'incidents:read');
    const p: unknown[] = [a.orgId];
    const site = siteClause(a, 'site_id', p);
    const [r] = await q<any>(`SELECT
        count(*) FILTER (WHERE status <> 'closed')::int AS open,
        count(*) FILTER (WHERE status <> 'closed' AND severity = 'critical')::int AS open_critical,
        count(*) FILTER (WHERE status <> 'closed' AND safety_impact IN ('potential','actual'))::int AS safety_impact,
        count(*) FILTER (WHERE status <> 'closed' AND operational_impact IN ('partial_outage','full_outage'))::int AS outage,
        count(*) FILTER (WHERE status <> 'closed' AND owner_id IS NULL)::int AS unowned,
        count(*) FILTER (WHERE status = 'closed' AND closed_at > now() - interval '30 days')::int AS closed_30d,
        round(avg(extract(epoch FROM (contained_at - detected_at)) / 3600) FILTER (WHERE contained_at IS NOT NULL AND detected_at > now() - interval '180 days'))::int AS mttc_hours
      FROM incidents WHERE org_id = $1 AND ${site}`, p);
    const byStatus = await q(`SELECT status AS label, count(*)::int AS value FROM incidents WHERE org_id = $1 AND ${site} GROUP BY status`, p);
    const pa: unknown[] = [a.orgId];
    const siteA = siteClause(a, 'site_id', pa);
    const [act] = await q<any>(`SELECT count(*) FILTER (WHERE status = 'pending_approval')::int AS pending_approval,
        count(*) FILTER (WHERE status = 'approved')::int AS awaiting_execution, count(*) FILTER (WHERE status = 'executed_manually')::int AS awaiting_verification
      FROM v_response_actions WHERE org_id = $1 AND ${siteA}`, pa);
    return { ...r, byStatus, actions: act };
  });

  // ------------------------------------------------------------- Status workflow
  app.post('/incidents/:id/transition', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      to: z.enum(['open', 'triage', 'investigating', 'containment', 'eradication', 'recovery', 'closed']),
      note: z.string().max(4000).optional(),
      lessonsLearned: z.string().max(20_000).optional(),
      closureReview: z.string().max(20_000).optional(),
    }).parse(req.body);
    const inc = await loadIncident(a, id, false);
    const allowed = INCIDENT_FLOW[inc.status] ?? [];
    if (!allowed.includes(b.to)) throw conflict(`An incident cannot move from ${inc.status} to ${b.to}. Allowed next steps: ${allowed.join(', ') || 'none'}.`);
    const back = isBackward(inc.status, b.to);
    if (back && (!b.note || b.note.trim().length < 5)) throw badRequest('Explain why the incident is moving back a stage');
    if (b.to === 'containment' && !inc.owner_id) throw badRequest('Assign an incident owner before containment');
    if (b.to === 'closed') {
      const lessons = (b.lessonsLearned ?? inc.lessons_learned ?? '').trim();
      const review = (b.closureReview ?? inc.closure_review ?? '').trim();
      if (lessons.length < 20) throw badRequest('Document lessons learned (at least a few sentences) before closing');
      if (review.length < 20) throw badRequest('Complete the closure review before closing');
      const [open] = await q<any>(`SELECT
          (SELECT count(*) FROM response_actions WHERE incident_id = $1 AND status IN ('proposed','pending_approval','approved','executed_manually'))::int AS actions,
          (SELECT count(*) FROM tasks WHERE org_id = $2 AND links @> $3::jsonb AND status NOT IN ('done','cancelled'))::int AS tasks`,
        [id, a.orgId, JSON.stringify([{ type: 'incident', id }])]);
      const ms = ((inc.recovery_milestones ?? []) as any[]).filter((m) => m.status !== 'done' && m.status !== 'cancelled');
      const problems = [
        open.actions && `${open.actions} response action(s) are not yet executed and verified, rejected or cancelled`,
        open.tasks && `${open.tasks} incident task(s) are still open`,
        ms.length && `${ms.length} recovery milestone(s) are incomplete`,
        inc.safety_impact === 'unknown' && 'safety impact is still “unknown”',
        inc.operational_impact === 'unknown' && 'operational impact is still “unknown”',
      ].filter(Boolean);
      if (problems.length) throw conflict(`Closure review failed: ${problems.join('; ')}.`, { problems });
    }
    await tx(async (db) => {
      const sets = ['status = $3', 'updated_at = now()'];
      const params: unknown[] = [a.orgId, id, b.to];
      if (b.to === 'eradication' && !inc.contained_at) sets.push('contained_at = now()');
      if (b.to === 'closed') {
        params.push((b.lessonsLearned ?? inc.lessons_learned).trim(), (b.closureReview ?? inc.closure_review).trim());
        sets.push(`lessons_learned = $${params.length - 1}`, `closure_review = $${params.length}`, 'closed_at = now()');
      }
      if (inc.status === 'closed') sets.push('closed_at = NULL');
      await db.query(`UPDATE incidents SET ${sets.join(', ')} WHERE org_id = $1 AND id = $2`, params);
      await addTimeline(db, a.orgId, id, {
        kind: 'status_change', title: `Status ${back ? 'returned' : 'advanced'}: ${inc.status.replace(/_/g, ' ')} → ${b.to.replace(/_/g, ' ')}`,
        detail: b.note?.trim() || null, actorId: a.userId,
      });
      await audit(a, { action: 'incidents.transition', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { status: { from: inc.status, to: b.to }, note: b.note } }, db);
    });
    if (inc.owner_id && inc.owner_id !== a.userId) {
      await notify(a.orgId, [inc.owner_id], { kind: 'incident', title: `${inc.ref} moved to ${b.to}`, body: inc.title, link: `/incidents/${id}`, severity: inc.severity === 'critical' ? 'high' : 'medium' });
    }
    changed(a, 'incidents');
    return { data: await getResourceRow(incDef(), a, id) };
  });

  app.post('/incidents/:id/timeline', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      kind: z.enum(['detection', 'observation', 'action', 'decision', 'communication', 'evidence', 'milestone']),
      title: z.string().trim().min(3).max(300), detail: z.string().max(10_000).optional(), at: z.string().datetime({ offset: true }).optional(),
    }).parse(req.body);
    const inc = await loadIncident(a, id);
    if (b.at && new Date(b.at) > new Date(Date.now() + 5 * 60_000)) throw badRequest('Timeline entries cannot be in the future');
    const row = await tx(async (db) => {
      const r = await addTimeline(db, a.orgId, id, { kind: b.kind, title: b.title, detail: b.detail, at: b.at, actorId: a.userId });
      await audit(a, { action: 'incidents.timeline_add', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { kind: b.kind, title: b.title } }, db);
      return r;
    });
    changed(a, 'incidents');
    return row;
  });

  // ------------------------------------------------------------- Links
  app.post('/incidents/:id/links', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({ recordType: z.enum(['asset', 'alert', 'vulnerability', 'risk']), recordIds: z.array(uuid).min(1).max(100) }).parse(req.body);
    const inc = await loadIncident(a, id);
    const t = LINK_TABLES[b.recordType];
    if (!a.permissions.has(t.perm)) throw forbidden(`Linking ${b.recordType}s requires ${t.perm}`);
    const p: unknown[] = [a.orgId, b.recordIds];
    const site = t.site ? ` AND ${siteClause(a, t.site, p)}` : '';
    const found = await q<any>(`SELECT id, ${t.label} AS label FROM ${t.table} WHERE org_id = $1 AND id = ANY($2::uuid[])${site}`, p);
    if (found.length !== new Set(b.recordIds).size) throw badRequest('One or more records were not found in your access scope');
    await tx(async (db) => {
      for (const r of found) {
        await db.query(`INSERT INTO incident_links (org_id, incident_id, record_type, record_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [a.orgId, id, b.recordType, r.id]);
        if (b.recordType === 'alert') {
          await db.query(`UPDATE alerts SET incident_id = $3, status = CASE WHEN status IN ('closed','suppressed') THEN status ELSE 'escalated' END, updated_at = now()
            WHERE org_id = $1 AND id = $2 AND (incident_id IS NULL OR incident_id = $3)`, [a.orgId, r.id, id]);
        }
      }
      await addTimeline(db, a.orgId, id, { kind: 'evidence', title: `Linked ${found.length} ${b.recordType}${found.length === 1 ? '' : 's'}`, detail: found.map((r) => r.label).join(', ').slice(0, 1000), actorId: a.userId });
      await audit(a, { action: 'incidents.link', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { recordType: b.recordType, count: found.length } }, db);
    });
    changed(a, 'incidents');
    return { linked: found.length };
  });

  app.post('/incidents/:id/unlink', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({ recordType: z.enum(['asset', 'alert', 'vulnerability', 'risk']), recordId: uuid, reason: z.string().max(1000).optional() }).parse(req.body);
    const inc = await loadIncident(a, id);
    await tx(async (db) => {
      await db.query(`DELETE FROM incident_links WHERE org_id = $1 AND incident_id = $2 AND record_type = $3 AND record_id = $4`, [a.orgId, id, b.recordType, b.recordId]);
      if (b.recordType === 'alert') {
        await db.query(`UPDATE alerts SET incident_id = NULL, status = CASE WHEN status = 'escalated' THEN 'investigating' ELSE status END, updated_at = now()
          WHERE org_id = $1 AND id = $2 AND incident_id = $3`, [a.orgId, b.recordId, id]);
      }
      await addTimeline(db, a.orgId, id, { kind: 'evidence', title: `Unlinked ${b.recordType}`, detail: b.reason ?? null, actorId: a.userId });
      await audit(a, { action: 'incidents.unlink', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { recordType: b.recordType, recordId: b.recordId } }, db);
    });
    changed(a, 'incidents');
    return { ok: true };
  });

  // ------------------------------------------------------------- Playbooks & tasks
  app.post('/incidents/:id/apply-playbook', async (req) => {
    const a = requirePerm(req, 'incidents:write', 'tasks:write');
    const { id } = req.params as { id: string };
    const b = z.object({ playbookId: uuid, defaultOwnerId: uuid.optional() }).parse(req.body);
    const inc = await loadIncident(a, id);
    const pb = await getResourceRow(getResource('playbooks'), a, b.playbookId);
    if (pb.status !== 'active') throw conflict('Only active playbooks can be applied');
    const steps: any[] = pb.steps ?? [];
    if (!steps.length) throw badRequest('This playbook has no steps');
    const marker = `playbook:${pb.id}:v${pb.version}`;
    const [dup] = await q<any>(`SELECT count(*)::int AS n FROM tasks WHERE org_id = $1 AND links @> $2::jsonb`, [a.orgId, JSON.stringify([{ type: 'incident', id }, { type: 'playbook', id: pb.id, version: pb.version }])]);
    if (dup.n) throw conflict(`Version ${pb.version} of this playbook has already been applied to ${inc.ref}`);
    const created = await tx(async (db) => {
      const out: any[] = [];
      for (const [i, s] of steps.entries()) {
        const ref = await nextRef(a.orgId, 'TSK', db);
        const flags = [s.kind === 'decision' && 'Decision point', (s.kind === 'approval' || s.approvalRequired) && 'Approval required', s.evidenceRequired && 'Evidence required', s.productionImpact && 'Affects production — propose a response action for authorisation'].filter(Boolean);
        const description = [`Playbook ${pb.ref} “${pb.name}” v${pb.version}, step ${i + 1} of ${steps.length}.`, s.role && `Responsible role: ${s.role}.`, flags.length && `${flags.join(' · ')}.`, s.guidance].filter(Boolean).join('\n');
        const [t] = await db.query<any>(
          `INSERT INTO tasks (org_id, ref, title, description, type, priority, status, owner_id, site_id, links, requires_retest, created_by, checklist)
           VALUES ($1,$2,$3,$4,'investigation',$5,'todo',$6,$7,$8,false,$9,$10) RETURNING id, ref, title`,
          [a.orgId, ref, `${String(i + 1).padStart(2, '0')}. ${s.title}`.slice(0, 300), description, inc.severity === 'critical' ? 'critical' : inc.severity === 'high' ? 'high' : 'medium',
            b.defaultOwnerId ?? inc.owner_id ?? null, inc.site_id, JSON.stringify([{ type: 'incident', id, label: inc.ref }, { type: 'playbook', id: pb.id, version: pb.version, label: `${pb.ref} v${pb.version}`, step: s.id, role: s.role, kind: s.kind, approvalRequired: !!(s.approvalRequired || s.kind === 'approval'), evidenceRequired: !!s.evidenceRequired, productionImpact: !!s.productionImpact }]),
            a.userId, JSON.stringify(s.evidenceRequired ? [{ id: crypto.randomUUID(), text: 'Evidence attached to the incident', done: false }] : [])],
        );
        out.push(t);
      }
      await db.query(`UPDATE incidents SET playbook_id = $3, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, pb.id]);
      await addTimeline(db, a.orgId, id, { kind: 'decision', title: `Playbook applied: ${pb.name} v${pb.version}`, detail: `${out.length} tasks created (${marker})`, actorId: a.userId });
      await audit(a, { action: 'incidents.apply_playbook', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { playbook: pb.ref, version: pb.version, tasks: out.length } }, db);
      return out;
    });
    changed(a, 'incidents'); changed(a, 'tasks');
    return { tasks: created };
  });

  app.post('/incidents/:id/tasks', async (req) => {
    const a = requirePerm(req, 'incidents:write', 'tasks:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      title: z.string().trim().min(3).max(300), description: z.string().max(10_000).optional(), ownerId: uuid.optional().nullable(),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(), priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
    }).parse(req.body);
    const inc = await loadIncident(a, id);
    const task = await tx(async (db) => {
      const ref = await nextRef(a.orgId, 'TSK', db);
      const [t] = await db.query<any>(`INSERT INTO tasks (org_id, ref, title, description, type, priority, status, owner_id, site_id, due_date, links, created_by)
        VALUES ($1,$2,$3,$4,'investigation',$5,'todo',$6,$7,$8,$9,$10) RETURNING id, ref, title`,
        [a.orgId, ref, b.title, b.description ?? null, b.priority, b.ownerId ?? null, inc.site_id, b.dueDate ?? null, JSON.stringify([{ type: 'incident', id, label: inc.ref }]), a.userId]);
      await audit(a, { action: 'tasks.create', targetType: 'tasks', targetId: t.id, targetLabel: t.title, changes: { incident: inc.ref } }, db);
      return t;
    });
    if (b.ownerId && b.ownerId !== a.userId) await notify(a.orgId, [b.ownerId], { kind: 'assignment', title: `Incident task assigned: ${task.ref}`, body: `${inc.ref} · ${task.title}`, link: `/tasks/${task.id}`, severity: 'medium' });
    changed(a, 'incidents'); changed(a, 'tasks');
    return task;
  });

  // ------------------------------------------------------------- Recovery milestones & contacts
  app.post('/incidents/:id/milestones', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = milestoneSchema.parse(req.body);
    const inc = await loadIncident(a, id);
    let ownerName: string | null = null;
    if (b.ownerId) {
      const [u] = await q<any>(`SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.user_id = $2`, [a.orgId, b.ownerId]);
      if (!u) throw badRequest('Owner not found');
      ownerName = u.name;
    }
    const m = { id: crypto.randomUUID(), title: b.title, ownerId: b.ownerId ?? null, ownerName, due: b.due ?? null, status: 'pending', createdAt: new Date().toISOString(), completedAt: null };
    await tx(async (db) => {
      await db.query(`UPDATE incidents SET recovery_milestones = recovery_milestones || $3::jsonb, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, JSON.stringify([m])]);
      await addTimeline(db, a.orgId, id, { kind: 'milestone', title: `Recovery milestone planned: ${b.title}`, detail: [ownerName && `Owner ${ownerName}`, b.due && `due ${b.due}`].filter(Boolean).join(' · ') || null, actorId: a.userId });
      await audit(a, { action: 'incidents.milestone_add', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { title: b.title } }, db);
    });
    changed(a, 'incidents');
    return m;
  });

  app.post('/incidents/:id/milestones/:mid', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id, mid } = req.params as { id: string; mid: string };
    const b = z.object({ status: z.enum(['pending', 'in_progress', 'done', 'cancelled']), note: z.string().max(2000).optional() }).parse(req.body);
    const inc = await loadIncident(a, id);
    const list: any[] = inc.recovery_milestones ?? [];
    const m = list.find((x) => x.id === mid);
    if (!m) throw badRequest('Milestone not found');
    if (b.status === 'cancelled' && !b.note?.trim()) throw badRequest('Give a reason for cancelling the milestone');
    m.status = b.status;
    m.completedAt = b.status === 'done' ? new Date().toISOString() : null;
    if (b.note) m.note = b.note;
    await tx(async (db) => {
      await db.query(`UPDATE incidents SET recovery_milestones = $3::jsonb, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, JSON.stringify(list)]);
      await addTimeline(db, a.orgId, id, { kind: 'milestone', title: `Recovery milestone ${b.status.replace('_', ' ')}: ${m.title}`, detail: b.note ?? null, actorId: a.userId });
      await audit(a, { action: 'incidents.milestone_update', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { milestone: m.title, status: b.status } }, db);
    });
    changed(a, 'incidents');
    return m;
  });

  app.post('/incidents/:id/contacts', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({ contacts: z.array(z.object({
      name: z.string().trim().min(2).max(200), role: z.string().trim().max(200).optional().nullable(), organisation: z.string().trim().max(200).optional().nullable(),
      phone: z.string().trim().max(60).optional().nullable(), email: z.string().trim().email().max(200).optional().nullable().or(z.literal('')),
      notifiedAt: z.string().datetime({ offset: true }).optional().nullable(),
    })).max(40) }).parse(req.body);
    const inc = await loadIncident(a, id);
    await tx(async (db) => {
      await db.query(`UPDATE incidents SET escalation_contacts = $3::jsonb, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, JSON.stringify(b.contacts)]);
      await audit(a, { action: 'incidents.contacts_update', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { contacts: b.contacts.length } }, db);
    });
    changed(a, 'incidents');
    return { contacts: b.contacts };
  });

  // ------------------------------------------------------------- Report export
  app.post('/incidents/:id/report', async (req) => {
    const a = requirePerm(req, 'incidents:read', 'incidents:export');
    const { id } = req.params as { id: string };
    const b = z.object({ formats: z.array(z.enum(['pdf', 'xlsx'])).min(1).max(2) }).parse(req.body);
    const inc = await loadIncident(a, id, false);
    const job = await enqueue({
      orgId: a.orgId, userId: a.userId, type: 'incident_report', title: `Incident report ${inc.ref} (${b.formats.join(' + ').toUpperCase()})`,
      payload: { incidentId: id, formats: b.formats, siteScope: a.siteScope, resource: 'incidents' },
    });
    await audit(a, { action: 'incidents.report_request', targetType: 'incidents', targetId: id, targetLabel: inc.title, changes: { formats: b.formats } });
    return { job };
  });

  // ------------------------------------------------------------- Investigation workspace
  app.get('/incidents/:id/workspace', async (req) => {
    const a = requirePerm(req, 'incidents:read');
    const { id } = req.params as { id: string };
    const inc = await loadIncident(a, id, false);
    const p: unknown[] = [a.orgId, id];
    const site = siteClause(a, 'a.site_id', p);
    const assets = await q<any>(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.zone_name, a.purdue_level, a.category_name, a.vendor, a.model,
        a.firmware, a.primary_ip, a.owner_name, a.operational_role, a.vuln_count, a.critical_vuln_count, a.backup_status, a.last_seen
      FROM incident_links l JOIN v_assets a ON a.id = l.record_id WHERE l.org_id = $1 AND l.incident_id = $2 AND l.record_type = 'asset' AND ${site}
      ORDER BY CASE a.criticality WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, a.name`, p);
    const ids = assets.map((x) => x.id);
    const dependencies = ids.length ? await q(`SELECT r.id, r.kind, r.origin, r.source_asset_id, r.target_asset_id, s.name AS source_name, s.ref AS source_ref, t.name AS target_name, t.ref AS target_ref,
        t.criticality AS target_criticality, s.criticality AS source_criticality
      FROM asset_relationships r JOIN assets s ON s.id = r.source_asset_id JOIN assets t ON t.id = r.target_asset_id
      WHERE r.org_id = $1 AND (r.source_asset_id = ANY($2::uuid[]) OR r.target_asset_id = ANY($2::uuid[])) LIMIT 60`, [a.orgId, ids]) : [];
    const vulns = ids.length && a.permissions.has('vulns:read') ? await q(`SELECT v.id, v.ref, v.title, v.severity, v.cve, v.status, v.exploit_status, va.asset_id
      FROM vulnerability_assets va JOIN vulnerabilities v ON v.id = va.vulnerability_id
      WHERE va.org_id = $1 AND va.asset_id = ANY($2::uuid[]) AND va.status = 'affected' AND v.status NOT IN ('remediated','false_positive')
      ORDER BY CASE v.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END LIMIT 60`, [a.orgId, ids]) : null;
    const alerts = ids.length && a.permissions.has('threats:read') ? await q(`SELECT DISTINCT ON (al.id) al.id, al.ref, al.title, al.severity, al.status, al.last_seen, al.incident_id, aa.asset_id
      FROM alert_assets aa JOIN alerts al ON al.id = aa.alert_id
      WHERE aa.org_id = $1 AND aa.asset_id = ANY($2::uuid[]) AND al.last_seen > now() - interval '30 days' ORDER BY al.id, al.last_seen DESC LIMIT 60`, [a.orgId, ids]) : null;
    const evidence = await q(`SELECT id, ref, title, kind, filename, size_bytes, sha256, created_at, uploaded_by_name FROM v_evidence
      WHERE org_id = $1 AND record_type = 'incidents' AND record_id = $2 ORDER BY created_at DESC`, [a.orgId, id]);
    return { assets, dependencies, vulnerabilities: vulns, alerts, evidence, permissions: { vulns: a.permissions.has('vulns:read'), threats: a.permissions.has('threats:read') } };
  });

  // ------------------------------------------------------------- Recovery tracking
  app.get('/incidents/recovery', async (req) => {
    const a = requirePerm(req, 'incidents:read');
    const p: unknown[] = [a.orgId];
    const site = siteClause(a, 'site_id', p);
    const rows = await q<any>(`SELECT id, ref, title, severity, status, site_name, owner_name, operational_impact, safety_impact, detected_at, recovery_milestones
      FROM v_incidents WHERE org_id = $1 AND ${site} AND (status <> 'closed' OR closed_at > now() - interval '30 days') AND jsonb_array_length(recovery_milestones) > 0
      OR (org_id = $1 AND ${site} AND status IN ('recovery','eradication'))
      ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, detected_at`, p);
    const today = new Date().toISOString().slice(0, 10);
    return rows.map((r) => {
      const ms: any[] = (r.recovery_milestones ?? []).filter((m: any) => m.status !== 'cancelled');
      const done = ms.filter((m) => m.status === 'done').length;
      return {
        ...r, recovery_milestones: undefined,
        milestones: ms.map((m) => ({ ...m, overdue: m.status !== 'done' && !!m.due && m.due < today })),
        total: ms.length, done, progress: ms.length ? Math.round((done / ms.length) * 100) : null,
        overdue: ms.filter((m) => m.status !== 'done' && m.due && m.due < today).length,
      };
    });
  });

  // ------------------------------------------------------------- Response actions
  app.post('/response-actions/:id/submit', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({ summary: z.string().max(4000).optional() }).parse(req.body ?? {});
    const act = await getResourceRow(actDef(), a, id);
    if (!['proposed', 'rejected'].includes(act.status)) throw conflict(`A response action that is ${act.status.replace(/_/g, ' ')} cannot be submitted`);
    if (act.incident_status === 'closed') throw conflict('The incident is closed');
    if (!act.scope || act.scope.trim().length < 10) throw badRequest('Describe the scope of the action (what exactly will be changed, where and for how long)');
    if (['isolate', 'block', 'restart', 'restore', 'disable_account'].includes(act.action_type) && !act.asset_ids?.length) throw badRequest('Select the affected assets');
    if (act.affects_production && (!act.operational_impact || act.operational_impact.trim().length < 10)) throw badRequest('Describe the expected operational impact for the safety review');
    const ap = await tx(async (db) => {
      const r = await requestApproval(a, {
        subjectType: 'response_action', subjectId: id, subjectRef: act.ref,
        title: `${act.affects_production ? 'Production-affecting response' : 'Response'} action ${act.ref}: ${act.title}`,
        summary: b.summary ?? `${act.incident_ref} · ${act.action_type.replace(/_/g, ' ')} · ${act.asset_count} asset(s). Scope: ${act.scope}`.slice(0, 2000),
        siteId: act.site_id, payload: responseActionPayload(act),
      }, db);
      await db.query(`UPDATE response_actions SET status = 'pending_approval', approval_id = $3, safety_review = CASE WHEN affects_production THEN 'pending' ELSE safety_review END, updated_at = now()
        WHERE org_id = $1 AND id = $2`, [a.orgId, id, r.id]);
      await addTimeline(db, a.orgId, act.incident_id, { kind: 'decision', title: `Authorisation requested for ${act.ref}: ${act.title}`, detail: `Approval ${r.ref} (incident commander, then operational safety review)`, actorId: a.userId });
      await audit(a, { action: 'response_actions.submit', targetType: 'response_actions', targetId: id, targetLabel: act.title, changes: { approval: r.ref } }, db);
      return r;
    });
    changed(a, 'response_actions'); changed(a, 'incidents');
    return { approval: ap, data: await getResourceRow(actDef(), a, id) };
  });

  app.post('/response-actions/:id/record-execution', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({ executedAt: z.string().datetime({ offset: true }), notes: z.string().trim().min(10, 'Describe what was done, by whom and on which system').max(10_000) }).parse(req.body);
    const act = await getResourceRow(actDef(), a, id);
    if (act.status !== 'approved') throw conflict('Only approved actions can have an execution recorded');
    const at = new Date(b.executedAt);
    if (at > new Date(Date.now() + 5 * 60_000)) throw badRequest('Execution time cannot be in the future');
    await tx(async (db) => {
      const ap = await assertApproved(a.orgId, 'response_action', id, responseActionPayload(act), db);
      if (ap.decided_at && at < new Date(new Date(ap.decided_at).getTime() - 60_000)) throw badRequest('Execution cannot be recorded as happening before the approval was granted');
      await db.query(`UPDATE response_actions SET status = 'executed_manually', executed_by = $3, executed_at = $4, execution_notes = $5, updated_at = now() WHERE org_id = $1 AND id = $2`,
        [a.orgId, id, a.userId, at.toISOString(), b.notes]);
      await addTimeline(db, a.orgId, act.incident_id, { kind: 'action', at, title: `Manual execution recorded for ${act.ref}: ${act.title}`, detail: b.notes, actorId: a.userId });
      await audit(a, { action: 'response_actions.record_execution', targetType: 'response_actions', targetId: id, targetLabel: act.title, changes: { executedAt: at.toISOString(), approval: ap.ref } }, db);
    });
    changed(a, 'response_actions'); changed(a, 'incidents');
    return { data: await getResourceRow(actDef(), a, id) };
  });

  app.post('/response-actions/:id/verify', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({ verification: z.string().trim().min(10, 'Describe how the result was verified').max(10_000), effective: z.enum(['effective', 'partially_effective', 'ineffective']) }).parse(req.body);
    const act = await getResourceRow(actDef(), a, id);
    if (act.status !== 'executed_manually') throw conflict('Record the manual execution before verifying the action');
    const text = `[${b.effective.replace('_', ' ')}] ${b.verification}`;
    await tx(async (db) => {
      await db.query(`UPDATE response_actions SET status = 'verified', verification = $3, verified_by = $4, verified_at = now(), updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, text, a.userId]);
      await addTimeline(db, a.orgId, act.incident_id, { kind: 'action', title: `Response action ${act.ref} verified (${b.effective.replace('_', ' ')})`, detail: b.verification, actorId: a.userId });
      await audit(a, { action: 'response_actions.verify', targetType: 'response_actions', targetId: id, targetLabel: act.title, changes: { effective: b.effective, sameAsExecutor: act.executed_by === a.userId } }, db);
    });
    changed(a, 'response_actions'); changed(a, 'incidents');
    return { data: await getResourceRow(actDef(), a, id) };
  });

  app.post('/response-actions/:id/cancel', async (req) => {
    const a = requirePerm(req, 'incidents:write');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().min(5).max(2000) }).parse(req.body);
    const act = await getResourceRow(actDef(), a, id);
    if (!['proposed', 'rejected', 'approved'].includes(act.status)) {
      throw conflict(act.status === 'pending_approval' ? 'Withdraw the approval request first' : `A ${act.status.replace(/_/g, ' ')} action cannot be cancelled`);
    }
    await tx(async (db) => {
      await db.query(`UPDATE response_actions SET status = 'cancelled', updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id]);
      await addTimeline(db, a.orgId, act.incident_id, { kind: 'decision', title: `Response action ${act.ref} cancelled`, detail: b.reason, actorId: a.userId });
      await audit(a, { action: 'response_actions.cancel', targetType: 'response_actions', targetId: id, targetLabel: act.title, changes: { from: act.status, reason: b.reason } }, db);
    });
    changed(a, 'response_actions'); changed(a, 'incidents');
    return { data: await getResourceRow(actDef(), a, id) };
  });
};

export default routes;
