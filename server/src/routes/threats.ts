import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, siteClause, type AuthCtx } from '../auth/context.js';
import { q, tx, type Queryable } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { publish } from '../lib/events.js';
import { badRequest, conflict } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';
import { getResource, getResourceRow, updateResource } from '../resources/engine.js';
import { requestApproval } from '../services/approvals.js';
import { addTimeline, detectionRulePayload } from '../services/secops.js';

/**
 * Threat monitoring workflow endpoints: alert triage (acknowledge, assign, evidence, linking, suppression, closure,
 * escalation to incidents), detection rule testing / approval, and the threat-intelligence overview.
 * Every state change is validated, site-scoped and audited. Nothing here sends commands to OT systems.
 */

const uuid = z.string().uuid();
const OUTCOMES = ['true_positive', 'benign', 'false_positive', 'duplicate', 'inconclusive'] as const;
const EVIDENCE_KINDS = ['observation', 'network', 'host', 'log', 'analyst_note', 'threat_intel', 'external'] as const;
const SEV_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
const DEFAULT_STEPS: Record<string, string[]> = {
  suspicious_activity: [
    'Confirm whether the activity matches an approved change, maintenance window or vendor session.',
    'Identify the user or engineering workstation that initiated the activity.',
    'Review the asset’s recent configuration changes and program downloads.',
    'Check for the same source communicating with other assets in the zone.',
  ],
  protocol_anomaly: [
    'Compare the observed function codes / services with the asset’s communication baseline.',
    'Check whether the source is an authorised engineering or HMI host for this asset.',
    'Review unusual network flows to and from the affected assets.',
    'Confirm with operations whether the process state changed at the time of the anomaly.',
  ],
  policy_violation: [
    'Identify the conduit or segmentation policy that was bypassed.',
    'Determine whether the connection is documented and approved.',
    'Engage the asset owner to confirm business need or remove the path.',
  ],
  threat_intel: [
    'Validate the indicator match against raw evidence (avoid acting on stale intelligence).',
    'Determine the first and last time the indicator was observed in the environment.',
    'Search for related indicators from the same threat report.',
  ],
  asset_change: [
    'Confirm whether the change is linked to an approved change request.',
    'Compare the current configuration with the last approved baseline.',
    'Verify the change with the asset owner before any corrective action.',
  ],
};

const alertsDef = () => getResource('alerts');
const rulesDef = () => getResource('detection_rules');

function changed(a: AuthCtx, resource: string) {
  publish({ orgId: a.orgId, type: 'record', data: { resource } });
}

async function addComment(a: AuthCtx, type: string, id: string, body: string, db: Queryable = { query: q }) {
  await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,$2,$3,$4,$5)`, [a.orgId, type, id, a.userId, body.slice(0, 5000)]);
}

function assertOpen(row: any, verb: string) {
  if (row.status === 'closed') throw conflict(`This alert is closed. Re-open it before you ${verb}.`);
}

/** Apply one triage action to an alert (shared by single and bulk endpoints). */
async function applyAlertAction(a: AuthCtx, id: string, action: 'acknowledge' | 'assign' | 'close', opts: { ownerId?: string; outcome?: string; notes?: string; note?: string }) {
  const def = alertsDef();
  const row = await getResourceRow(def, a, id);
  if (action === 'acknowledge') {
    if (!['new'].includes(row.status)) throw conflict(`Only new alerts can be acknowledged (this alert is ${row.status})`);
    const out = await updateResource(def, a, id, { status: 'acknowledged', ...(row.owner_id ? {} : { owner_id: a.userId }) });
    if (opts.note?.trim()) await addComment(a, 'alerts', id, `Acknowledged: ${opts.note.trim()}`);
    return out;
  }
  if (action === 'assign') {
    if (!opts.ownerId) throw badRequest('Choose an owner');
    assertOpen(row, 'assign it');
    const out = await updateResource(def, a, id, { owner_id: opts.ownerId });
    if (opts.ownerId !== a.userId) {
      await notify(a.orgId, [opts.ownerId], { kind: 'assignment', title: `Alert assigned to you: ${row.ref}`, body: row.title, link: `/threats/alerts/${id}`, severity: ['critical', 'high'].includes(row.severity) ? 'high' : 'medium' });
    }
    return out;
  }
  // close
  if (row.status === 'closed') throw conflict('This alert is already closed');
  if (!opts.outcome || !OUTCOMES.includes(opts.outcome as any)) throw badRequest('Choose a documented outcome');
  if (!opts.notes || opts.notes.trim().length < 5) throw badRequest('Describe the outcome (at least a short sentence) so the decision is auditable');
  return updateResource(def, a, id, { status: 'closed', outcome: opts.outcome, outcome_notes: opts.notes.trim(), owner_id: row.owner_id ?? a.userId });
}

const routes: FastifyPluginAsync = async (app) => {
  // ---------------------------------------------------------------- Alert triage
  app.get('/alerts/summary', async (req) => {
    const a = requirePerm(req, 'threats:read');
    const { category } = z.object({ category: z.enum(['suspicious_activity', 'protocol_anomaly', 'policy_violation', 'threat_intel', 'asset_change']).optional() }).parse(req.query ?? {});
    const p: unknown[] = [a.orgId];
    const site = siteClause(a, 'site_id', p);
    let cat = 'TRUE';
    if (category) { p.push(category); cat = `category = $${p.length}`; }
    const [r] = await q<any>(`SELECT
        count(*) FILTER (WHERE status NOT IN ('closed','suppressed'))::int AS open,
        count(*) FILTER (WHERE status = 'new')::int AS new,
        count(*) FILTER (WHERE status = 'new' AND severity = 'critical')::int AS new_critical,
        count(*) FILTER (WHERE status NOT IN ('closed','suppressed') AND severity IN ('critical','high'))::int AS open_high,
        count(*) FILTER (WHERE status NOT IN ('closed','suppressed') AND owner_id IS NULL)::int AS unassigned,
        count(*) FILTER (WHERE status = 'escalated')::int AS escalated,
        count(*) FILTER (WHERE status = 'suppressed')::int AS suppressed,
        count(*) FILTER (WHERE last_seen > now() - interval '24 hours')::int AS active_24h,
        count(*) FILTER (WHERE status = 'closed' AND updated_at > now() - interval '7 days')::int AS closed_7d,
        max(last_seen) AS latest
      FROM alerts WHERE org_id = $1 AND ${site} AND ${cat}`, p);
    const bySeverity = await q(`SELECT severity AS label, count(*)::int AS value FROM alerts WHERE org_id = $1 AND ${site} AND ${cat} AND status NOT IN ('closed','suppressed') GROUP BY severity`, p);
    return { ...r, bySeverity };
  });

  app.get('/alerts/:id/context', async (req) => {
    const a = requirePerm(req, 'threats:read');
    const { id } = req.params as { id: string };
    const row = await getResourceRow(alertsDef(), a, id);
    const p: unknown[] = [a.orgId, id];
    const siteA = siteClause(a, 'a.site_id', p);
    const assets = await q<any>(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.zone_name, a.purdue_level, a.category_name,
        a.vendor, a.model, a.firmware, a.primary_ip, a.owner_name, a.vuln_count, a.critical_vuln_count, a.monitoring_coverage, a.last_seen
      FROM alert_assets aa JOIN v_assets a ON a.id = aa.asset_id WHERE aa.org_id = $1 AND aa.alert_id = $2 AND ${siteA}`, p);
    const assetIds = assets.map((x) => x.id);
    const p2: unknown[] = [a.orgId, assetIds, id];
    const siteR = siteClause(a, 'al.site_id', p2);
    const relatedActivity = assetIds.length ? await q(`SELECT al.id, al.ref, al.title, al.severity, al.status, al.category, al.last_seen, al.incident_id,
        array_agg(DISTINCT a.name) AS shared_assets
      FROM alert_assets aa JOIN alerts al ON al.id = aa.alert_id JOIN assets a ON a.id = aa.asset_id
      WHERE aa.org_id = $1 AND aa.asset_id = ANY($2::uuid[]) AND al.id <> $3 AND al.last_seen > now() - interval '90 days' AND ${siteR}
      GROUP BY al.id ORDER BY al.last_seen DESC LIMIT 20`, p2) : [];
    const auditRows = await q<any>(`SELECT id, actor_label, action, changes, at FROM audit_events WHERE org_id = $1 AND target_type = 'alerts' AND target_id::text = $2 ORDER BY at`, [a.orgId, id]);
    const timeline = [
      { id: 'first', at: row.first_seen, kind: 'detection', title: 'First observed', detail: `${row.source}${row.rule_name ? ` · ${row.rule_name}` : ''}` },
      ...((row.evidence ?? []) as any[]).map((e, i) => ({ id: `ev${i}`, at: e.at ?? e.addedAt ?? row.first_seen, kind: 'evidence', title: e.kind ? `Evidence: ${String(e.kind).replace(/_/g, ' ')}` : 'Evidence', detail: e.detail, actor: e.addedByName ?? e.source })),
      ...(row.occurrence_count > 1 ? [{ id: 'last', at: row.last_seen, kind: 'detection', title: `Last observed (${row.occurrence_count} occurrences)`, detail: null }] : []),
      ...auditRows.filter((e) => e.action !== 'alerts.update' || e.changes).map((e) => ({
        id: e.id, at: e.at, kind: 'audit', title: `${e.actor_label} — ${String(e.action).split('.').slice(1).join(' ').replace(/_/g, ' ') || e.action}`,
        detail: e.changes ? Object.entries(e.changes).filter(([k]) => !['updated_at'].includes(k)).slice(0, 4).map(([k, v]: any) => `${k.replace(/_/g, ' ')}: ${v && typeof v === 'object' && 'to' in v ? `${v.from ?? '∅'} → ${v.to ?? '∅'}` : typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : v}`).join(' · ') : null,
      })),
    ].sort((x, y) => new Date(x.at).getTime() - new Date(y.at).getTime());

    let flows: any[] = [];
    if (assetIds.length && a.permissions.has('network:read')) {
      const p3: unknown[] = [a.orgId, assetIds];
      const siteF = siteClause(a, 'site_id', p3);
      flows = await q(`SELECT id, ref, src_name, dst_name, src_ip, dst_ip, protocol, port, unusual, unusual_reason, approval_status, last_seen, sessions_24h
        FROM v_network_flows WHERE org_id = $1 AND (src_asset_id = ANY($2::uuid[]) OR dst_asset_id = ANY($2::uuid[])) AND ${siteF}
        ORDER BY unusual DESC, last_seen DESC LIMIT 15`, p3);
    }
    const steps = row.recommended_steps?.length ? row.recommended_steps : DEFAULT_STEPS[row.category] ?? [];
    return { assets, relatedActivity, timeline, flows, steps, stepsSource: row.recommended_steps?.length ? 'detection' : 'default' };
  });

  app.post('/alerts/:id/acknowledge', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ note: z.string().max(2000).optional() }).parse(req.body ?? {});
    const out = await applyAlertAction(a, id, 'acknowledge', b);
    changed(a, 'alerts');
    return { data: out };
  });

  app.post('/alerts/:id/investigate', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const row = await getResourceRow(alertsDef(), a, id);
    if (!['new', 'acknowledged'].includes(row.status)) throw conflict(`An alert that is ${row.status} cannot move to investigating`);
    const out = await updateResource(alertsDef(), a, id, { status: 'investigating', ...(row.owner_id ? {} : { owner_id: a.userId }) });
    changed(a, 'alerts');
    return { data: out };
  });

  app.post('/alerts/:id/assign', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ ownerId: uuid }).parse(req.body);
    const out = await applyAlertAction(a, id, 'assign', b);
    changed(a, 'alerts');
    return { data: out };
  });

  app.post('/alerts/:id/evidence', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      kind: z.enum(EVIDENCE_KINDS), detail: z.string().trim().min(3).max(4000), source: z.string().trim().max(200).optional(),
      observedAt: z.string().datetime({ offset: true }).optional(),
    }).parse(req.body);
    const row = await getResourceRow(alertsDef(), a, id);
    if (b.observedAt && new Date(b.observedAt) > new Date(Date.now() + 5 * 60_000)) throw badRequest('Observation time cannot be in the future');
    const entry = { at: b.observedAt ?? new Date().toISOString(), kind: b.kind, detail: b.detail, source: b.source ?? 'Analyst', addedBy: a.userId, addedByName: a.name, addedAt: new Date().toISOString() };
    await tx(async (db) => {
      await db.query(`UPDATE alerts SET evidence = evidence || $3::jsonb, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, JSON.stringify([entry])]);
      await audit(a, { action: 'alerts.add_evidence', targetType: 'alerts', targetId: id, targetLabel: row.title, changes: { kind: b.kind, source: entry.source } }, db);
    });
    changed(a, 'alerts');
    return { data: await getResourceRow(alertsDef(), a, id) };
  });

  app.post('/alerts/:id/link', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ alertIds: z.array(uuid).min(1).max(50) }).parse(req.body);
    const row = await getResourceRow(alertsDef(), a, id);
    const others = b.alertIds.filter((x) => x !== id);
    if (!others.length) throw badRequest('An alert cannot be linked to itself');
    for (const o of others) await getResourceRow(alertsDef(), a, o); // tenant + site scope
    await tx(async (db) => {
      await db.query(`UPDATE alerts SET related_alert_ids = (SELECT array_agg(DISTINCT x) FROM unnest(related_alert_ids || $3::uuid[]) x), updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, others]);
      await db.query(`UPDATE alerts SET related_alert_ids = (SELECT array_agg(DISTINCT x) FROM unnest(related_alert_ids || ARRAY[$2::uuid]) x), updated_at = now() WHERE org_id = $1 AND id = ANY($3::uuid[])`, [a.orgId, id, others]);
      await audit(a, { action: 'alerts.link', targetType: 'alerts', targetId: id, targetLabel: row.title, changes: { linked: others.length } }, db);
    });
    changed(a, 'alerts');
    return { data: await getResourceRow(alertsDef(), a, id) };
  });

  app.post('/alerts/:id/unlink', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ alertId: uuid }).parse(req.body);
    const row = await getResourceRow(alertsDef(), a, id);
    await tx(async (db) => {
      await db.query(`UPDATE alerts SET related_alert_ids = array_remove(related_alert_ids, $3::uuid), updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, b.alertId]);
      await db.query(`UPDATE alerts SET related_alert_ids = array_remove(related_alert_ids, $3::uuid), updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, b.alertId, id]);
      await audit(a, { action: 'alerts.unlink', targetType: 'alerts', targetId: id, targetLabel: row.title }, db);
    });
    changed(a, 'alerts');
    return { ok: true };
  });

  app.post('/alerts/:id/suppress', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().min(10, 'Give a reason of at least 10 characters').max(2000), until: z.string().datetime({ offset: true }) }).parse(req.body);
    const until = new Date(b.until);
    if (until <= new Date()) throw badRequest('Suppression expiry must be in the future');
    if (until.getTime() - Date.now() > 30 * 86400_000) throw badRequest('Suppression cannot exceed 30 days. Tune the detection rule for longer-term changes.');
    const row = await getResourceRow(alertsDef(), a, id);
    if (['closed', 'escalated'].includes(row.status)) throw conflict(`An ${row.status} alert cannot be suppressed`);
    const out = await updateResource(alertsDef(), a, id, { status: 'suppressed', suppression_reason: b.reason, suppressed_until: until.toISOString() });
    changed(a, 'alerts');
    return { data: out };
  });

  app.post('/alerts/:id/close', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ outcome: z.enum(OUTCOMES), notes: z.string().max(4000) }).parse(req.body);
    const out = await applyAlertAction(a, id, 'close', b);
    changed(a, 'alerts');
    return { data: out };
  });

  app.post('/alerts/:id/reopen', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().min(5).max(2000) }).parse(req.body);
    const row = await getResourceRow(alertsDef(), a, id);
    if (!['closed', 'suppressed'].includes(row.status)) throw conflict('Only closed or suppressed alerts can be re-opened');
    const out = await updateResource(alertsDef(), a, id, { status: 'investigating', suppressed_until: null, owner_id: row.owner_id ?? a.userId });
    await addComment(a, 'alerts', id, `Re-opened: ${b.reason}`);
    changed(a, 'alerts');
    return { data: out };
  });

  app.post('/alerts/bulk', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const b = z.object({
      ids: z.array(uuid).min(1).max(500), action: z.enum(['acknowledge', 'assign', 'close']),
      ownerId: uuid.optional(), outcome: z.enum(OUTCOMES).optional(), notes: z.string().max(4000).optional(),
    }).parse(req.body);
    let updated = 0;
    const failed: { id: string; error: string }[] = [];
    for (const id of b.ids) {
      try { await applyAlertAction(a, id, b.action, b); updated++; } catch (e: any) { failed.push({ id, error: e.message }); }
    }
    await audit(a, { action: `alerts.bulk_${b.action}`, targetType: 'alerts', changes: { requested: b.ids.length, updated, failed: failed.length } });
    changed(a, 'alerts');
    return { updated, failed };
  });

  /** Create an incident from one or many alerts (or attach them to an existing incident). */
  app.post('/alerts/escalate', async (req) => {
    const a = requirePerm(req, 'threats:write', 'incidents:write');
    const b = z.object({
      alertIds: z.array(uuid).min(1).max(100),
      incidentId: uuid.optional(),
      title: z.string().trim().min(3).max(300).optional(),
      severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      summary: z.string().max(10_000).optional(),
      ownerId: uuid.optional(),
    }).parse(req.body);
    const alerts: any[] = [];
    for (const id of [...new Set(b.alertIds)]) alerts.push(await getResourceRow(alertsDef(), a, id));
    const blocked = alerts.filter((x) => x.status === 'closed' || (x.incident_id && x.incident_id !== b.incidentId));
    if (blocked.length) throw conflict(`${blocked.map((x) => x.ref).join(', ')} ${blocked.length === 1 ? 'is' : 'are'} already closed or linked to another incident`);
    if (!b.incidentId && !b.title) throw badRequest('Give the new incident a title');
    const incDef = getResource('incidents');
    const result = await tx(async (db) => {
      let incident: any;
      if (b.incidentId) {
        incident = await getResourceRow(incDef, a, b.incidentId, db);
        if (incident.status === 'closed') throw conflict('Alerts cannot be added to a closed incident');
      } else {
        const maxSev = alerts.reduce((m, x) => (SEV_RANK[x.severity] > SEV_RANK[m] ? x.severity : m), 'info');
        const severity = b.severity ?? (maxSev === 'info' ? 'low' : maxSev);
        const sites = [...new Set(alerts.map((x) => x.site_id).filter(Boolean))];
        const detected = alerts.reduce((m, x) => (new Date(x.first_seen) < new Date(m) ? x.first_seen : m), alerts[0].first_seen);
        const ref = await nextRef(a.orgId, 'INC', db);
        const [ins] = await db.query<any>(
          `INSERT INTO incidents (org_id, ref, title, summary, severity, status, category, owner_id, site_id, site_ids, detected_at)
           VALUES ($1,$2,$3,$4,$5,'open',$6,$7,$8,$9,$10) RETURNING id`,
          [a.orgId, ref, b.title, b.summary ?? null, severity, alerts[0].category?.replace(/_/g, ' ') ?? null, b.ownerId ?? a.userId, sites[0] ?? null, sites, new Date(detected).toISOString()],
        );
        incident = await getResourceRow(incDef, a, ins.id, db);
        await audit(a, { action: 'incidents.create', targetType: 'incidents', targetId: incident.id, targetLabel: incident.title, changes: { fromAlerts: alerts.map((x) => x.ref), severity } }, db);
        await addTimeline(db, a.orgId, incident.id, { kind: 'status_change', title: `Incident opened from ${alerts.length} alert${alerts.length === 1 ? '' : 's'}`, detail: alerts.map((x) => x.ref).join(', '), actorId: a.userId });
      }
      for (const al of alerts) {
        await db.query(`INSERT INTO incident_links (org_id, incident_id, record_type, record_id) VALUES ($1,$2,'alert',$3) ON CONFLICT DO NOTHING`, [a.orgId, incident.id, al.id]);
        await db.query(`INSERT INTO incident_links (org_id, incident_id, record_type, record_id)
          SELECT $1, $2, 'asset', asset_id FROM alert_assets WHERE alert_id = $3 ON CONFLICT DO NOTHING`, [a.orgId, incident.id, al.id]);
        await db.query(`UPDATE alerts SET status = 'escalated', incident_id = $3, owner_id = coalesce(owner_id, $4), updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, al.id, incident.id, a.userId]);
        await addTimeline(db, a.orgId, incident.id, { kind: 'detection', at: al.first_seen, title: `${al.ref}: ${al.title}`, detail: `${al.severity} severity · ${al.source}${al.asset_names ? ` · ${al.asset_names}` : ''}`, actorId: null });
        await audit(a, { action: 'alerts.escalate', targetType: 'alerts', targetId: al.id, targetLabel: al.title, changes: { incident: incident.ref } }, db);
      }
      return incident;
    });
    const owner = b.ownerId ?? a.userId;
    if (owner !== a.userId) await notify(a.orgId, [owner], { kind: 'assignment', title: `Incident assigned to you: ${result.ref}`, body: result.title, link: `/incidents/${result.id}`, severity: 'high' });
    changed(a, 'alerts'); changed(a, 'incidents');
    return { incident: await getResourceRow(incDef, a, result.id) };
  });

  // ---------------------------------------------------------------- Detection rules
  /**
   * Historical replay estimate: deterministic counts over stored alerts (and unusual flows for protocol anomaly rules)
   * in the last 30 days. It does not execute the rule logic against raw traffic.
   */
  app.post('/detection-rules/:id/test', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const rule = await getResourceRow(rulesDef(), a, id);
    const p: unknown[] = [a.orgId, id, rule.category];
    const site = siteClause(a, 'site_id', p);
    const [m] = await q<any>(`SELECT
        count(*) FILTER (WHERE rule_id = $2)::int AS rule_matches,
        count(*) FILTER (WHERE category = $3)::int AS category_matches,
        count(*) FILTER (WHERE rule_id = $2 AND status = 'closed')::int AS rule_closed,
        count(*) FILTER (WHERE rule_id = $2 AND outcome IN ('false_positive','benign'))::int AS rule_fp,
        count(*) FILTER (WHERE category = $3 AND status = 'closed')::int AS category_closed,
        count(*) FILTER (WHERE category = $3 AND outcome IN ('false_positive','benign'))::int AS category_fp,
        count(DISTINCT site_id) FILTER (WHERE rule_id = $2 OR category = $3)::int AS sites
      FROM alerts WHERE org_id = $1 AND first_seen > now() - interval '30 days' AND ${site}`, p);
    const daily = await q<any>(`SELECT d::date AS day,
        (SELECT count(*) FROM alerts x WHERE x.org_id = $1 AND x.category = $3 AND x.first_seen::date = d::date AND ${site.replace(/site_id/g, 'x.site_id')})::int AS category,
        (SELECT count(*) FROM alerts x WHERE x.org_id = $1 AND x.rule_id = $2 AND x.first_seen::date = d::date AND ${site.replace(/site_id/g, 'x.site_id')})::int AS rule
      FROM generate_series(current_date - 29, current_date, interval '1 day') d ORDER BY d`, p);
    const pa: unknown[] = [a.orgId, id, rule.category];
    const siteAl = siteClause(a, 'al.site_id', pa);
    const [assets] = await q<any>(`SELECT count(DISTINCT aa.asset_id)::int AS n FROM alerts al JOIN alert_assets aa ON aa.alert_id = al.id
      WHERE al.org_id = $1 AND (al.rule_id = $2 OR (al.rule_id IS NULL AND al.category = $3)) AND al.first_seen > now() - interval '30 days' AND ${siteAl}`, pa);
    const ps: unknown[] = [a.orgId];
    const siteS = siteClause(a, 'site_id', ps);
    const sources = (await q<any>(`SELECT DISTINCT source FROM alerts WHERE org_id = $1 AND first_seen > now() - interval '30 days' AND ${siteS}`, ps)).map((r) => String(r.source));
    let unusualFlows: number | null = null;
    if (rule.category === 'protocol_anomaly' || rule.category === 'policy_violation') {
      const pf: unknown[] = [a.orgId];
      const siteF = siteClause(a, 'site_id', pf);
      unusualFlows = (await q<any>(`SELECT count(*)::int AS n FROM network_flows WHERE org_id = $1 AND unusual AND last_seen > now() - interval '30 days' AND ${siteF}`, pf))[0].n;
    }
    const missingSources = (rule.data_sources ?? []).filter((ds: string) => !sources.some((s) => s.toLowerCase().includes(ds.toLowerCase()) || ds.toLowerCase().includes(s.toLowerCase())));
    const basis = m.rule_matches > 0 ? 'rule' : 'category';
    const estimate = basis === 'rule' ? m.rule_matches : m.category_matches;
    const closed = basis === 'rule' ? m.rule_closed : m.category_closed;
    const fp = basis === 'rule' ? m.rule_fp : m.category_fp;
    const result = {
      version: rule.version, testedAt: new Date().toISOString(), testedBy: a.name, windowDays: 30, basis,
      estimatedMatches: estimate, ruleMatches: m.rule_matches, categoryMatches: m.category_matches, affectedAssets: assets.n, sites: m.sites,
      unusualFlows, observedFalsePositiveRate: closed ? Math.round((fp / closed) * 1000) / 10 : null, closedSample: closed,
      dataSourcesSeen: sources, missingSources, daily: daily.map((d) => ({ day: d.day, category: d.category, rule: d.rule })),
      label: 'Historical replay estimate',
      note: basis === 'rule'
        ? 'Counts alerts previously raised by this rule in the last 30 days. Logic changes in this version are not re-executed against raw traffic.'
        : 'This rule has no alerts of its own yet; the estimate counts stored alerts of the same category in the last 30 days.',
    };
    await tx(async (db) => {
      await db.query(`UPDATE detection_rules SET last_test = $3, status = CASE WHEN status = 'draft' THEN 'testing' ELSE status END, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, JSON.stringify(result)]);
      await audit(a, { action: 'detection_rules.test', targetType: 'detection_rules', targetId: id, targetLabel: rule.name, changes: { version: rule.version, estimate, basis } }, db);
    });
    changed(a, 'detection_rules');
    return result;
  });

  app.post('/detection-rules/:id/tune', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ logic: z.string().trim().min(5).max(50_000), note: z.string().trim().min(3, 'Describe what was tuned and why').max(2000), severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).optional() }).parse(req.body);
    const rule = await getResourceRow(rulesDef(), a, id);
    if (rule.status === 'retired') throw conflict('Retired rules cannot be tuned');
    if (b.logic === rule.logic) throw badRequest('The detection logic is unchanged');
    await updateResource(rulesDef(), a, id, { logic: b.logic, ...(b.severity ? { severity: b.severity } : {}) });
    await q(`UPDATE detection_rules SET history = jsonb_set(history, ARRAY[(jsonb_array_length(history) - 1)::text, 'note'], to_jsonb($3::text)) WHERE org_id = $1 AND id = $2 AND jsonb_array_length(history) > 0`, [a.orgId, id, b.note]);
    changed(a, 'detection_rules');
    return { data: await getResourceRow(rulesDef(), a, id) };
  });

  app.post('/detection-rules/:id/submit', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ summary: z.string().max(2000).optional() }).parse(req.body ?? {});
    const rule = await getResourceRow(rulesDef(), a, id);
    if (['active', 'retired'].includes(rule.status)) throw conflict(`An ${rule.status} rule cannot be submitted. Tune it first to create a new version.`);
    if (!rule.data_sources?.length) throw badRequest('List the required data sources before submitting');
    if (!rule.last_test || rule.last_test.version !== rule.version) throw badRequest(`Run a historical replay test for version ${rule.version} before submitting it for approval`);
    const result = await tx(async (db) => {
      const ap = await requestApproval(a, {
        subjectType: 'detection_rule', subjectId: id, subjectRef: rule.ref, title: `Activate detection rule ${rule.ref} v${rule.version}: ${rule.name}`,
        summary: b.summary ?? `Historical replay estimate: ${rule.last_test.estimatedMatches} matches in 30 days (${rule.last_test.basis} basis).`,
        payload: detectionRulePayload(rule),
      }, db);
      await db.query(`UPDATE detection_rules SET status = 'pending_approval', updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id]);
      await audit(a, { action: 'detection_rules.submit', targetType: 'detection_rules', targetId: id, targetLabel: rule.name, changes: { version: rule.version, approval: ap.ref } }, db);
      return ap;
    });
    changed(a, 'detection_rules');
    return { approval: result, data: await getResourceRow(rulesDef(), a, id) };
  });

  app.post('/detection-rules/:id/disable', async (req) => {
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().min(5).max(2000), retire: z.boolean().optional() }).parse(req.body);
    const rule = await getResourceRow(rulesDef(), a, id);
    if (rule.status === 'pending_approval') throw conflict('Withdraw the pending approval request first');
    const status = b.retire ? 'retired' : 'disabled';
    await tx(async (db) => {
      await db.query(`UPDATE detection_rules SET status = $3, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, status]);
      await audit(a, { action: `detection_rules.${status === 'retired' ? 'retire' : 'disable'}`, targetType: 'detection_rules', targetId: id, targetLabel: rule.name, changes: { from: rule.status, reason: b.reason } }, db);
    });
    await addComment(a, 'detection_rules', id, `${status === 'retired' ? 'Retired' : 'Disabled'}: ${b.reason}`);
    changed(a, 'detection_rules');
    return { data: await getResourceRow(rulesDef(), a, id) };
  });

  // ---------------------------------------------------------------- Threat intelligence
  app.get('/threat-intel/overview', async (req) => {
    const a = requirePerm(req, 'threats:read');
    const feeds = await q<any>(`SELECT * FROM v_threat_feeds WHERE org_id = $1 ORDER BY name`, [a.orgId]);
    const p: unknown[] = [a.orgId];
    const siteA = siteClause(a, 'a.site_id', p);
    const [stats] = await q<any>(`SELECT
        (SELECT count(*) FROM indicators WHERE org_id = $1)::int AS indicators,
        (SELECT count(*) FROM indicators WHERE org_id = $1 AND cardinality(matched_asset_ids) > 0)::int AS matched_indicators,
        (SELECT count(DISTINCT x) FROM indicators i, unnest(i.matched_asset_ids) x JOIN assets a ON a.id = x WHERE i.org_id = $1 AND ${siteA})::int AS matched_assets,
        (SELECT count(*) FROM indicators WHERE org_id = $1 AND confidence = 'high' AND cardinality(matched_asset_ids) > 0)::int AS high_conf_matches`, p);
    const byType = await q(`SELECT ioc_type AS label, count(*)::int AS value FROM indicators WHERE org_id = $1 GROUP BY ioc_type ORDER BY value DESC`, [a.orgId]);
    let advisories: any[] | null = null;
    if (a.permissions.has('vulns:read') || a.permissions.has('patches:read')) {
      advisories = await q(`SELECT id, ref, advisory_id, vendor, title, severity, published_at, matched_asset_count, review_status, source, url, cves
        FROM vendor_advisories WHERE org_id = $1 ORDER BY (matched_asset_count > 0) DESC, (review_status = 'new') DESC, published_at DESC LIMIT 12`, [a.orgId]);
    }
    return {
      feeds, stats: { ...stats, feeds: feeds.length, staleFeeds: feeds.filter((f) => f.is_stale).length, demoFeeds: feeds.filter((f) => f.status === 'demo').length },
      byType, advisories, refreshedAt: new Date().toISOString(),
    };
  });

  app.post('/threat-intel/feeds/:id/review', async (req) => {
    // Records that an analyst reviewed a stale/errored feed (acknowledgement only — refreshing is done by the integration).
    const a = requirePerm(req, 'threats:write');
    const { id } = req.params as { id: string };
    const b = z.object({ note: z.string().trim().min(3).max(2000) }).parse(req.body);
    const feed = await getResourceRow(getResource('threat_feeds'), a, id);
    await addComment(a, 'threat_feeds', id, b.note);
    await audit(a, { action: 'threat_feeds.review', targetType: 'threat_feeds', targetId: id, targetLabel: feed.name });
    return { ok: true };
  });

};

export default routes;
