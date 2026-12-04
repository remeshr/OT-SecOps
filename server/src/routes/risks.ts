import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { assertSiteAccess, requirePerm, siteClause, type AuthCtx } from '../auth/context.js';
import { one, q, tx } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { badRequest, conflict, forbidden } from '../lib/errors.js';
import { getResource, getResourceRow, updateResource } from '../resources/engine.js';
import { requestApproval } from '../services/approvals.js';

export const DEFAULT_RISK_MODEL = {
  likelihood: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'],
  impact: ['Negligible', 'Minor', 'Moderate', 'Major', 'Severe'],
  thresholds: { critical: 15, high: 10, medium: 5 },
  safetyReviewThreshold: 3,
};

export async function riskModel(orgId: string) {
  const s = await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'risk'`, [orgId]);
  const v = s?.value ?? {};
  const five = (a: unknown, d: string[]) => (Array.isArray(a) && a.length === 5 ? a.map(String) : d);
  return {
    likelihood: five(v.likelihood, DEFAULT_RISK_MODEL.likelihood),
    impact: five(v.impact, DEFAULT_RISK_MODEL.impact),
    thresholds: { ...DEFAULT_RISK_MODEL.thresholds, ...(v.thresholds ?? {}) } as { critical: number; high: number; medium: number },
    safetyReviewThreshold: Number(v.safetyReviewThreshold ?? DEFAULT_RISK_MODEL.safetyReviewThreshold),
    configured: !!s,
  };
}

/** Site-scope helper: $1 = org, optional $2 = scope. */
function scoped(a: AuthCtx) {
  const params: unknown[] = [a.orgId];
  const clause = (col: string) => siteClause(a, col, params);
  return { params, clause };
}

const addMonths = (d: Date, m: number) => { const x = new Date(d); x.setMonth(x.getMonth() + m); return x; };

const routes: FastifyPluginAsync = async (app) => {
  /** Configurable scoring criteria (Administration → Risk & Severity). */
  app.get('/risks/model', async (req) => {
    const a = requirePerm(req, 'risks:read');
    return riskModel(a.orgId);
  });

  /** Register analytics: 5×5 heatmaps (inherent & residual), distributions, trend and attention counts. */
  app.get('/risks/summary', async (req) => {
    const a = requirePerm(req, 'risks:read');
    const { params, clause } = scoped(a);
    const sc = clause('t.site_id');
    const open = `t.status <> 'closed'`;
    const [heatInherent, heatResidual, byRating, byStatus, byTreatment, byCategory, counts, trend, impacts] = await Promise.all([
      q(`SELECT likelihood AS l, impact AS i, count(*)::int AS n FROM v_risks t WHERE t.org_id = $1 AND ${sc} AND ${open} GROUP BY 1, 2`, params),
      q(`SELECT residual_likelihood AS l, residual_impact AS i, count(*)::int AS n FROM v_risks t WHERE t.org_id = $1 AND ${sc} AND ${open} AND residual_likelihood IS NOT NULL AND residual_impact IS NOT NULL GROUP BY 1, 2`, params),
      q(`SELECT rating AS key, count(*)::int AS n FROM v_risks t WHERE t.org_id = $1 AND ${sc} AND ${open} GROUP BY 1`, params),
      q(`SELECT status AS key, count(*)::int AS n FROM v_risks t WHERE t.org_id = $1 AND ${sc} GROUP BY 1`, params),
      q(`SELECT treatment AS key, count(*)::int AS n FROM v_risks t WHERE t.org_id = $1 AND ${sc} AND ${open} GROUP BY 1`, params),
      q(`SELECT category AS key, count(*)::int AS n, round(avg(coalesce(residual_score, inherent_score)), 1)::float AS avg_score FROM v_risks t WHERE t.org_id = $1 AND ${sc} AND ${open} GROUP BY 1 ORDER BY 2 DESC`, params),
      one<any>(`SELECT
          count(*) FILTER (WHERE ${open})::int AS open,
          count(*) FILTER (WHERE ${open} AND residual_score IS NULL)::int AS residual_unscored,
          count(*) FILTER (WHERE ${open} AND review_overdue)::int AS review_overdue,
          count(*) FILTER (WHERE ${open} AND review_date IS NULL)::int AS review_unscheduled,
          count(*) FILTER (WHERE ${open} AND safety_review_status = 'pending')::int AS safety_pending,
          count(*) FILTER (WHERE ${open} AND owner_id IS NULL)::int AS unowned,
          count(*) FILTER (WHERE ${open} AND treatment = 'undecided')::int AS untreated,
          count(*) FILTER (WHERE status = 'accepted' AND acceptance_expiry >= current_date AND acceptance_expiry <= current_date + 30)::int AS acceptance_expiring,
          count(*) FILTER (WHERE status = 'accepted' AND acceptance_expiry < current_date)::int AS acceptance_expired,
          count(*) FILTER (WHERE status = 'accepted')::int AS accepted
        FROM v_risks t WHERE t.org_id = $1 AND ${sc}`, params),
      q(`SELECT to_char(h.month, 'YYYY-MM') AS month, count(*)::int AS risks, round(avg(h.inherent_score), 1)::float AS inherent_avg,
          round(avg(coalesce(h.residual_score, h.inherent_score)), 1)::float AS residual_avg,
          sum(h.inherent_score)::int AS inherent_total, sum(coalesce(h.residual_score, h.inherent_score))::int AS residual_total
        FROM risk_history h JOIN risks t ON t.id = h.risk_id WHERE h.org_id = $1 AND ${sc} AND h.month >= date_trunc('month', now()) - interval '11 months'
        GROUP BY 1 ORDER BY 1`, params),
      q(`SELECT d.dim, d.v AS level, count(*)::int AS n FROM v_risks t,
          LATERAL (VALUES ('safety', t.safety_impact), ('production', t.production_impact), ('environmental', t.environmental_impact), ('business', t.business_impact)) d(dim, v)
        WHERE t.org_id = $1 AND ${sc} AND ${open} GROUP BY 1, 2`, params),
    ]);
    const pendingAcceptance = await one<any>(`SELECT count(*)::int AS n FROM approvals t WHERE t.org_id = $1 AND t.subject_type = 'risk_acceptance' AND t.status = 'pending' AND ${sc}`, params);
    return {
      model: await riskModel(a.orgId),
      heatmap: { inherent: heatInherent, residual: heatResidual },
      byRating, byStatus, byTreatment, byCategory, impacts, trend,
      counts: { ...counts, acceptance_pending: pendingAcceptance?.n ?? 0 },
      refreshedAt: new Date().toISOString(),
    };
  });

  /** Replace the assets linked to a risk. */
  app.put('/risks/:id/assets', async (req) => {
    const a = requirePerm(req, 'risks:write');
    const { id } = req.params as { id: string };
    const { assetIds } = z.object({ assetIds: z.array(z.string().uuid()).max(500) }).parse(req.body);
    const def = getResource('risks');
    const risk = await getResourceRow(def, a, id);
    return tx(async (db) => {
      const ids = [...new Set(assetIds)];
      if (ids.length) {
        const rows = await db.query<any>(`SELECT id, site_id FROM assets WHERE org_id = $1 AND id = ANY($2::uuid[])`, [a.orgId, ids]);
        if (rows.length !== ids.length) throw badRequest('One or more assets were not found');
        for (const r of rows) assertSiteAccess(a, r.site_id);
      }
      const before = (await db.query<any>(`SELECT asset_id FROM risk_assets WHERE risk_id = $1`, [id])).map((r) => r.asset_id);
      await db.query(`DELETE FROM risk_assets WHERE risk_id = $1`, [id]);
      for (const aid of ids) await db.query(`INSERT INTO risk_assets (org_id, risk_id, asset_id) VALUES ($1,$2,$3)`, [a.orgId, id, aid]);
      await db.query(`UPDATE risks SET updated_at = now() WHERE id = $1`, [id]);
      await audit(a, { action: 'risks.assets', targetType: 'risks', targetId: id, targetLabel: risk.title, changes: { assets: { from: before.length, to: ids.length } } }, db);
      return { ok: true, count: ids.length };
    });
  });

  /** Qualified human safety review. AI or analyst ratings never replace an engineering safety decision. */
  app.post('/risks/:id/safety-review', async (req) => {
    const a = requirePerm(req, 'risks:approve');
    const { id } = req.params as { id: string };
    const b = z.object({
      notes: z.string().trim().min(10, 'Record the basis of the safety decision (at least 10 characters)').max(5000),
      outcome: z.enum(['confirmed', 'adjusted', 'escalated']).default('confirmed'),
    }).parse(req.body);
    const def = getResource('risks');
    const risk = await getResourceRow(def, a, id);
    const raw = await one<any>(`SELECT owner_id, safety_review_status FROM risks WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (raw.owner_id && raw.owner_id === a.userId) throw forbidden('Separation of duties: the risk owner cannot perform the safety review');
    if (raw.safety_review_status === 'completed') throw conflict('The safety review for this risk is already completed');
    const notes = `[${b.outcome.toUpperCase()}] ${b.notes}`;
    await q(`UPDATE risks SET safety_review_status = 'completed', safety_reviewer_id = $3, safety_review_notes = $4, updated_at = now() WHERE id = $1 AND org_id = $2`,
      [id, a.orgId, a.userId, notes]);
    await audit(a, { action: 'risks.safety_review', targetType: 'risks', targetId: id, targetLabel: risk.title, changes: { outcome: b.outcome, reviewer: a.name } });
    if (raw.owner_id) await notify(a.orgId, [raw.owner_id], { kind: 'risk', title: `Safety review completed: ${risk.title}`, body: `${risk.ref} · ${b.outcome} by ${a.name}`, link: `/risks/${id}`, severity: 'info' });
    return getResourceRow(def, a, id);
  });

  /** Request formal risk acceptance (≤ 12 months) through the multi-stage risk_acceptance workflow. */
  app.post('/risks/:id/request-acceptance', async (req) => {
    const a = requirePerm(req, 'risks:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      rationale: z.string().trim().min(20, 'Explain why the residual risk is acceptable (at least 20 characters)').max(5000),
      expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expiry must be a date'),
      compensatingControls: z.string().trim().max(5000).optional(),
    }).parse(req.body);
    const def = getResource('risks');
    const risk = await getResourceRow(def, a, id);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const exp = new Date(`${b.expiry}T00:00:00Z`);
    if (exp <= today) throw badRequest('Acceptance expiry must be in the future');
    if (exp > addMonths(today, 12)) throw badRequest('Risk acceptance cannot exceed 12 months; schedule a re-assessment instead');
    if (risk.status === 'closed') throw conflict('Closed risks cannot be accepted');
    if (risk.residual_likelihood == null || risk.residual_impact == null) throw badRequest('Score the residual likelihood and impact before requesting acceptance');
    if (risk.safety_review_status === 'pending') throw conflict('A qualified safety review must be completed before this risk can be accepted');
    // requestApproval looks up approvers with the global pool, so it is not wrapped in a PGlite transaction (single connection).
    const db = { query: q };
    {
      const ap = await requestApproval(a, {
        subjectType: 'risk_acceptance', subjectId: id, subjectRef: risk.ref, siteId: risk.site_id,
        title: `Accept risk ${risk.ref}: ${risk.title}`,
        summary: `Residual ${risk.residual_score} (${risk.rating}) accepted until ${b.expiry}. ${b.rationale.slice(0, 300)}`,
        payload: {
          riskId: id, ref: risk.ref, title: risk.title, residual_likelihood: risk.residual_likelihood, residual_impact: risk.residual_impact,
          residual_score: risk.residual_score, rating: risk.rating, treatment: 'accept', expiry: b.expiry, rationale: b.rationale,
          compensatingControls: b.compensatingControls ?? null, safety_review_status: risk.safety_review_status,
        },
      }, db);
      // Treatment is set directly (not via the engine) so the new request is not immediately invalidated as a material change.
      await db.query(`UPDATE risks SET treatment = 'accept', updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
      await audit(a, { action: 'risks.request_acceptance', targetType: 'risks', targetId: id, targetLabel: risk.title, changes: { expiry: b.expiry } }, db);
      return { approval: ap };
    }
  });

  /** Asset criticality matrix with dependency and risk counts per asset. */
  app.get('/risks/criticality', async (req) => {
    const a = requirePerm(req, 'risks:read', 'assets:read');
    const { params, clause } = scoped(a);
    const sc = clause('t.site_id');
    const matrix = await q(`SELECT t.criticality, t.safety_relevant, count(*)::int AS n FROM assets t
      WHERE t.org_id = $1 AND t.lifecycle_status <> 'retired' AND ${sc} GROUP BY 1, 2`, params);
    const byCategory = await q(`SELECT coalesce(c.name, 'Uncategorised') AS category, t.criticality, count(*)::int AS n FROM assets t
      LEFT JOIN asset_categories c ON c.id = t.category_id WHERE t.org_id = $1 AND t.lifecycle_status <> 'retired' AND ${sc} GROUP BY 1, 2`, params);
    const perAsset = await q<any>(`SELECT t.id,
        (SELECT count(*) FROM asset_relationships r WHERE r.source_asset_id = t.id)::int AS depends_on,
        (SELECT count(*) FROM asset_relationships r WHERE r.target_asset_id = t.id)::int AS dependents,
        (SELECT count(*) FROM risk_assets ra JOIN risks rk ON rk.id = ra.risk_id WHERE ra.asset_id = t.id AND rk.status <> 'closed')::int AS risks
      FROM assets t WHERE t.org_id = $1 AND t.lifecycle_status <> 'retired' AND ${sc}`, params);
    const counts = Object.fromEntries(perAsset.map((r) => [r.id, { dependsOn: r.depends_on, dependents: r.dependents, risks: r.risks }]));
    return { matrix, byCategory, counts, refreshedAt: new Date().toISOString() };
  });

  /** Bulk criticality / safety-relevance assessment with a recorded rationale. */
  app.post('/risks/criticality/assess', async (req) => {
    const a = requirePerm(req, 'risks:read', 'assets:write');
    const b = z.object({
      ids: z.array(z.string().uuid()).min(1).max(500),
      criticality: z.enum(['critical', 'high', 'medium', 'low', 'unknown']).optional(),
      safety_relevant: z.boolean().optional(),
      rationale: z.string().trim().min(10, 'Record the rationale for this assessment (at least 10 characters)').max(2000),
    }).parse(req.body);
    if (b.criticality === undefined && b.safety_relevant === undefined) throw badRequest('Choose a criticality or safety relevance to apply');
    const def = getResource('assets');
    const patch: Record<string, unknown> = {};
    if (b.criticality !== undefined) patch.criticality = b.criticality;
    if (b.safety_relevant !== undefined) patch.safety_relevant = b.safety_relevant;
    let updated = 0;
    const failed: { id: string; error: string }[] = [];
    for (const id of b.ids) {
      try {
        const row = await updateResource(def, a, id, patch);
        await q(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'assets',$2,$3,$4)`,
          [a.orgId, id, a.userId, `Criticality assessment: ${Object.entries(patch).map(([k, v]) => `${k.replace('_', ' ')} → ${v}`).join(', ')}. Rationale: ${b.rationale}`]);
        await audit(a, { action: 'assets.criticality_assessment', targetType: 'assets', targetId: id, targetLabel: row.name, changes: { ...patch, rationale: b.rationale } });
        updated++;
      } catch (e: any) { failed.push({ id, error: e.message }); }
    }
    return { updated, failed };
  });

  /** Assets ranked by the worst safety / production / environmental impact of their open risks. */
  app.get('/risks/impact-assets', async (req) => {
    const a = requirePerm(req, 'risks:read', 'assets:read');
    const { params, clause } = scoped(a);
    const sc = clause('t.site_id');
    return q(`SELECT t.id, t.ref, t.name, t.criticality, t.safety_relevant, t.site_name, t.category_name,
        max(r.safety_impact)::int AS safety, max(r.production_impact)::int AS production, max(r.environmental_impact)::int AS environmental,
        max(r.business_impact)::int AS business, count(r.id)::int AS risk_count,
        count(*) FILTER (WHERE r.safety_review_status = 'pending')::int AS safety_pending,
        max(coalesce(r.residual_score, r.inherent_score))::int AS worst_score
      FROM v_assets t JOIN risk_assets ra ON ra.asset_id = t.id JOIN risks r ON r.id = ra.risk_id AND r.status <> 'closed'
      WHERE t.org_id = $1 AND ${sc}
      GROUP BY t.id, t.ref, t.name, t.criticality, t.safety_relevant, t.site_name, t.category_name
      ORDER BY max(coalesce(r.safety_impact, -1)) DESC, max(coalesce(r.production_impact, -1)) DESC, max(coalesce(r.environmental_impact, -1)) DESC, worst_score DESC NULLS LAST
      LIMIT 100`, params);
  });

  /** Mitigation plans: mitigation tasks grouped by risk, with progress; risks set to "mitigate" without tasks are gaps. */
  app.get('/risks/mitigation', async (req) => {
    const a = requirePerm(req, 'risks:read', 'tasks:read');
    const { params, clause } = scoped(a);
    const risks = await q<any>(`SELECT t.id, t.ref, t.title, t.rating, t.inherent_score, t.residual_score, t.treatment, t.status, t.owner_name, t.site_name, t.review_date
      FROM v_risks t WHERE t.org_id = $1 AND ${clause('t.site_id')} AND t.status <> 'closed'
        AND (t.treatment = 'mitigate' OR EXISTS (SELECT 1 FROM tasks k WHERE k.org_id = t.org_id AND k.type = 'mitigation' AND k.links @> jsonb_build_array(jsonb_build_object('type','risk','id',t.id::text))))
      ORDER BY coalesce(t.residual_score, t.inherent_score) DESC`, params);
    const tasks = await q<any>(`SELECT k.id, k.ref, k.title, k.status, k.priority, k.due_date, k.owner_name, k.overdue, k.checklist_total, k.checklist_done, l->>'id' AS risk_id
      FROM v_tasks k, jsonb_array_elements(k.links) l WHERE k.org_id = $1 AND k.type = 'mitigation' AND l->>'type' = 'risk'
      ORDER BY k.due_date NULLS LAST`, [a.orgId]);
    const byRisk = new Map<string, any[]>();
    for (const t of tasks) { const arr = byRisk.get(t.risk_id) ?? []; arr.push(t); byRisk.set(t.risk_id, arr); }
    return risks.map((r) => {
      const ts = byRisk.get(r.id) ?? [];
      const active = ts.filter((t) => t.status !== 'cancelled');
      return { ...r, tasks: ts, total: active.length, done: active.filter((t) => t.status === 'done').length, overdue: active.filter((t) => t.overdue).length };
    });
  });
};

export default routes;
