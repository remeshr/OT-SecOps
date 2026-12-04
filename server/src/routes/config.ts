import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, siteClause, assertSiteAccess, type AuthCtx } from '../auth/context.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { audit, notify, usersWithPermission } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { maskConfigText, nextRef } from '../lib/util.js';
import { getResource, getResourceRow } from '../resources/engine.js';
import { requestApproval } from '../services/approvals.js';

/* ------------------------------------------------------------------------------------------------
 * Configuration management workflow routes (/config/*)
 *   version content & line diff (masked), restore requests (approval → guided manual task; never executed by
 *   the platform), change review (authorised / unauthorised / investigate), compliance roll-up, backups.
 * ---------------------------------------------------------------------------------------------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = () => z.string().regex(UUID, 'Invalid reference');
const db0: Queryable = { query: q };
const row = (name: string, auth: AuthCtx, id: string, db: Queryable = db0) => getResourceRow(getResource(name), auth, id, db);

// ---------------------------------- line diff (LCS) --------------------------------------------------
export interface DiffLine { type: 'same' | 'add' | 'del'; a: number | null; b: number | null; text: string }

/** Line diff: common prefix/suffix trimmed, LCS on the remainder (bounded), falling back to a block replace for huge inputs. */
export function lineDiff(aText: string, bText: string, maxCells = 6_000_000): DiffLine[] {
  const A = aText.replace(/\r\n/g, '\n').split('\n');
  const B = bText.replace(/\r\n/g, '\n').split('\n');
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a = A.slice(pre, A.length - suf), b = B.slice(pre, B.length - suf);
  const out: DiffLine[] = [];
  for (let i = 0; i < pre; i++) out.push({ type: 'same', a: i + 1, b: i + 1, text: A[i] });
  const n = a.length, m = b.length;
  if (n * m > maxCells) {
    a.forEach((t, i) => out.push({ type: 'del', a: pre + i + 1, b: null, text: t }));
    b.forEach((t, j) => out.push({ type: 'add', a: null, b: pre + j + 1, text: t }));
  } else {
    // dp[i][j] = LCS length of a[i..] and b[j..]
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { out.push({ type: 'same', a: pre + i + 1, b: pre + j + 1, text: a[i] }); i++; j++; }
      else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { out.push({ type: 'del', a: pre + i + 1, b: null, text: a[i] }); i++; }
      else { out.push({ type: 'add', a: null, b: pre + j + 1, text: b[j] }); j++; }
    }
    while (i < n) { out.push({ type: 'del', a: pre + i + 1, b: null, text: a[i] }); i++; }
    while (j < m) { out.push({ type: 'add', a: null, b: pre + j + 1, text: b[j] }); j++; }
  }
  for (let k = 0; k < suf; k++) out.push({ type: 'same', a: A.length - suf + k + 1, b: B.length - suf + k + 1, text: A[A.length - suf + k] });
  return out;
}

async function version(db: Queryable, itemId: string, v: number) {
  return (await db.query<any>(`SELECT id, version, collected_at, source, sha256, change_summary, content FROM config_versions WHERE config_item_id = $1 AND version = $2`, [itemId, v]))[0];
}

const routes: FastifyPluginAsync = async (app) => {
  app.get('/config/summary', async (req) => {
    const a = requirePerm(req, 'config:read');
    const p: unknown[] = [a.orgId];
    const sc = siteClause(a, 'c.site_id', p);
    const items = await one<any>(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE c.drift_status = 'drifted')::int AS drifted,
        count(*) FILTER (WHERE c.drift_status = 'unknown')::int AS unknown,
        count(*) FILTER (WHERE c.baseline_id IS NULL)::int AS no_baseline,
        count(*) FILTER (WHERE NOT c.backup_available)::int AS no_backup,
        count(*) FILTER (WHERE c.last_collected_at IS NULL OR c.last_collected_at < now() - interval '30 days')::int AS stale,
        round(avg(c.compliance_score))::int AS avg_compliance
      FROM v_config_items c WHERE c.org_id = $1 AND ${sc}`, p);
    const p2: unknown[] = [a.orgId];
    const sc2 = siteClause(a, 'c.site_id', p2);
    const changes = await one<any>(`SELECT count(*) FILTER (WHERE c.status = 'unreviewed')::int AS unreviewed,
        count(*) FILTER (WHERE c.authorised = 'unauthorised')::int AS unauthorised,
        count(*) FILTER (WHERE c.status = 'investigating')::int AS investigating
      FROM v_config_changes c WHERE c.org_id = $1 AND ${sc2}`, p2);
    return { ...items, changes };
  });

  app.get('/config/items/:id/versions/:version', async (req) => {
    const a = requirePerm(req, 'config:read');
    const { id, version: vs } = req.params as { id: string; version: string };
    const item = await row('config_items', a, id);
    const v = await version(db0, item.id, Number(vs));
    if (!v) throw notFound('Version not found');
    await audit(a, { action: 'config_items.view_version', targetType: 'config_items', targetId: id, targetLabel: item.name, changes: { version: v.version } });
    return { ...v, content: maskConfigText(v.content) };
  });

  app.get('/config/items/:id/diff', async (req) => {
    const a = requirePerm(req, 'config:read');
    const { id } = req.params as { id: string };
    const item = await row('config_items', a, id);
    const qs = z.object({ from: z.coerce.number().int().min(1).optional(), to: z.coerce.number().int().min(1).optional() }).parse(req.query ?? {});
    const to = qs.to ?? item.current_version;
    const from = qs.from ?? Math.max(1, to - 1);
    const [va, vb] = await Promise.all([version(db0, item.id, from), version(db0, item.id, to)]);
    if (!va || !vb) throw notFound('One of the requested versions does not exist');
    // Contents are masked at collection; mask again on output as defence in depth.
    const lines = lineDiff(maskConfigText(va.content), maskConfigText(vb.content));
    const added = lines.filter((l) => l.type === 'add').length, removed = lines.filter((l) => l.type === 'del').length;
    const strip = ({ content: _c, ...rest }: any) => rest;
    return { item: { id: item.id, ref: item.ref, name: item.name }, from: strip(va), to: strip(vb), identical: va.sha256 === vb.sha256, stats: { added, removed, unchanged: lines.length - added - removed }, lines };
  });

  // ---- restore requests ------------------------------------------------------------------------------
  app.get('/config/items/:id/restore-requests', async (req) => {
    const a = requirePerm(req, 'config:read');
    const { id } = req.params as { id: string };
    await row('config_items', a, id);
    return q(`SELECT r.*, u.name AS requested_by_name, cr.ref AS change_ref, cr.status AS change_status, t.ref AS task_ref, t.status AS task_status, ap.status AS approval_status, w.title AS window_title
      FROM config_restore_requests r LEFT JOIN users u ON u.id = r.requested_by LEFT JOIN change_requests cr ON cr.id = r.change_request_id
      LEFT JOIN tasks t ON t.id = r.task_id LEFT JOIN approvals ap ON ap.id = r.approval_id LEFT JOIN maintenance_windows w ON w.id = r.window_id
      WHERE r.org_id = $1 AND r.config_item_id = $2 ORDER BY r.created_at DESC`, [a.orgId, id]);
  });

  app.post('/config/items/:id/restore-request', async (req) => {
    const a = requirePerm(req, 'config:write');
    const { id } = req.params as { id: string };
    const b = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(10, 'Explain why the restore is needed').max(5000), window_id: uuid().nullable().optional() }).parse(req.body);
    return tx(async (db) => {
      const item = await row('config_items', a, id, db);
      assertSiteAccess(a, item.site_id);
      const v = await version(db, item.id, b.version);
      if (!v) throw badRequest('Version not found');
      if (b.version === item.current_version) throw badRequest('This is already the current collected version');
      const open = await db.query<any>(`SELECT ref FROM config_restore_requests WHERE config_item_id = $1 AND status IN ('pending_approval','approved_manual')`, [id]);
      if (open.length) throw conflict(`Restore request ${open[0].ref} is still open for this configuration`);
      if (b.window_id) {
        const w = (await db.query<any>(`SELECT kind, status, ends_at FROM maintenance_windows WHERE id = $1 AND org_id = $2`, [b.window_id, a.orgId]))[0];
        if (!w) throw badRequest('Maintenance window not found');
        if (w.kind !== 'maintenance' || w.status === 'cancelled' || new Date(w.ends_at) <= new Date()) throw badRequest('Choose an upcoming maintenance window (not a blackout or past window)');
      }
      const crRef = await nextRef(a.orgId, 'CR', db);
      const [cr] = await db.query<any>(`INSERT INTO change_requests (org_id, ref, title, category, change_type, scope, reason, impact, implementation_plan, validation_plan, recovery_plan, window_id, site_id, asset_ids, risk_level, safety_review, status, requested_by)
        VALUES ($1,$2,$3,'normal','restore',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'required','submitted',$14) RETURNING id`,
      [a.orgId, crRef, `Restore ${item.name} to version ${b.version}`.slice(0, 300), `${item.asset_name} — ${item.name} (${item.config_type})`, b.reason,
        `Device configuration will be replaced with version ${b.version} collected ${new Date(v.collected_at).toISOString().slice(0, 16).replace('T', ' ')} UTC. Expect a restart or download depending on device type.`,
        `Manual restore by an authorised engineer using the vendor tool. Reference: ${item.restore_procedure ?? 'vendor procedure (not recorded)'}. OT Security Operations does not write configuration to devices.`,
        `Re-collect configuration and confirm SHA-256 ${v.sha256}`, 'Restore the pre-change backup taken immediately before the restore.',
        b.window_id ?? null, item.site_id, [item.asset_id], ['critical', 'high'].includes(item.criticality) ? 'high' : 'medium', a.userId]);
      const ref = await nextRef(a.orgId, 'CRS', db);
      const [r] = await db.query<any>(`INSERT INTO config_restore_requests (org_id, ref, config_item_id, version, version_sha256, reason, change_request_id, window_id, requested_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [a.orgId, ref, id, b.version, v.sha256, b.reason, cr.id, b.window_id ?? null, a.userId]);
      const ap = await requestApproval(a, {
        subjectType: 'config_restore', subjectId: r.id, subjectRef: ref, title: `Configuration restore: ${item.name} → v${b.version}`.slice(0, 300),
        summary: `${item.asset_name}. ${b.reason}`.slice(0, 2000), siteId: item.site_id,
        payload: { configItemId: id, version: b.version, sha256: v.sha256, changeRequestId: cr.id, assetId: item.asset_id, windowId: b.window_id ?? null },
      }, db);
      await db.query(`UPDATE config_restore_requests SET approval_id = $2 WHERE id = $1`, [r.id, ap.id]);
      await audit(a, { action: 'config_items.restore_request', targetType: 'config_items', targetId: id, targetLabel: item.name, changes: { version: b.version, changeRequest: crRef, approval: ap.ref } }, db);
      return { id: r.id, ref, changeRequestId: cr.id, changeRef: crRef, approvalId: ap.id };
    });
  });

  app.post('/config/restore-requests/:id/complete', async (req) => {
    const a = requirePerm(req, 'config:execute');
    const { id } = req.params as { id: string };
    const b = z.object({ evidence: z.string().trim().min(10, 'Record how the restore was verified').max(5000) }).parse(req.body);
    if (!UUID.test(id)) throw notFound();
    return tx(async (db) => {
      const r = (await db.query<any>(`SELECT r.*, ci.name, a.site_id FROM config_restore_requests r JOIN config_items ci ON ci.id = r.config_item_id JOIN assets a ON a.id = ci.asset_id WHERE r.id = $1 AND r.org_id = $2`, [id, a.orgId]))[0];
      if (!r) throw notFound();
      assertSiteAccess(a, r.site_id);
      if (r.status !== 'approved_manual') throw conflict('Only approved restore requests can be completed');
      if (r.task_id) {
        const t = (await db.query<any>(`SELECT status, checklist FROM tasks WHERE id = $1`, [r.task_id]))[0];
        if (t && (t.checklist ?? []).some((c: any) => !c.done)) throw conflict('Complete every checklist step of the manual restore task first');
        await db.query(`UPDATE tasks SET status = 'done', completion_evidence = $2, completed_at = now(), updated_at = now() WHERE id = $1 AND status <> 'done'`, [r.task_id, b.evidence]);
      }
      await db.query(`UPDATE config_restore_requests SET status = 'completed', updated_at = now() WHERE id = $1`, [id]);
      if (r.change_request_id) await db.query(`UPDATE change_requests SET status = 'completed', updated_at = now() WHERE id = $1`, [r.change_request_id]);
      await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'config_items',$2,$3,$4)`, [a.orgId, r.config_item_id, a.userId, `Manual restore ${r.ref} completed: ${b.evidence}`]);
      await audit(a, { action: 'config_items.restore_complete', targetType: 'config_items', targetId: r.config_item_id, targetLabel: r.name, changes: { request: r.ref, manual: true } }, db);
      return { ok: true };
    });
  });

  // ---- change review -----------------------------------------------------------------------------------
  app.post('/config/changes/:id/review', async (req) => {
    const a = requirePerm(req, 'config:write');
    const { id } = req.params as { id: string };
    const b = z.object({
      authorised: z.enum(['authorised', 'unauthorised', 'unknown']),
      status: z.enum(['accepted', 'investigating', 'reverted', 'unreviewed']),
      change_request_id: uuid().nullable().optional(),
      owner_id: uuid().nullable().optional(),
      note: z.string().trim().max(5000).optional(),
      create_task: z.boolean().default(false),
    }).parse(req.body);
    return tx(async (db) => {
      const c = await row('config_changes', a, id, db);
      if (b.authorised === 'authorised' && !b.change_request_id && (b.note?.length ?? 0) < 10) throw badRequest('Link the authorising change request, or document why the change was authorised.');
      if (b.authorised === 'unauthorised' && b.status === 'accepted' && (b.note?.length ?? 0) < 10) throw badRequest('Accepting an unauthorised change requires a documented justification.');
      if (b.status === 'reverted' && (b.note?.length ?? 0) < 5) throw badRequest('Describe how the change was reverted (manually, outside OT Security Operations).');
      if (b.change_request_id && !(await db.query(`SELECT 1 FROM change_requests WHERE id = $1 AND org_id = $2`, [b.change_request_id, a.orgId])).length) throw badRequest('Change request not found');
      await db.query(`UPDATE config_changes SET authorised = $2, status = $3, change_request_id = coalesce($4, change_request_id), owner_id = coalesce($5, owner_id, $6), updated_at = now() WHERE id = $1`,
        [id, b.authorised, b.status, b.change_request_id ?? null, b.owner_id ?? null, a.userId]);
      let taskRef: string | null = null;
      if (b.create_task && b.status === 'investigating') {
        taskRef = await nextRef(a.orgId, 'TSK', db);
        await db.query(`INSERT INTO tasks (org_id, ref, title, description, type, priority, status, owner_id, site_id, links, created_by)
          VALUES ($1,$2,$3,$4,'investigation','high','todo',$5,$6,$7,$8)`,
        [a.orgId, taskRef, `Investigate configuration change ${c.ref} on ${c.asset_name}`.slice(0, 300), `${c.summary}\n\n${b.note ?? ''}`.trim(), b.owner_id ?? a.userId, c.site_id,
          JSON.stringify([{ type: 'config_change', id: c.id, label: c.ref }, { type: 'config_item', id: c.config_item_id, label: c.config_name }]), a.userId]);
        if (c.authorised === 'unauthorised' || b.authorised === 'unauthorised') {
          const analysts = await usersWithPermission(a.orgId, 'threats:write', c.site_id, db);
          await notify(a.orgId, analysts.filter((u) => u !== a.userId), { kind: 'security', title: `Unauthorised configuration change under investigation: ${c.asset_name}`, body: c.summary, link: `/configuration/changes?q=${encodeURIComponent(c.ref)}`, severity: 'high' }, db);
        }
      }
      if (b.note) await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'config_changes',$2,$3,$4)`, [a.orgId, id, a.userId, `Review: ${b.note}`]);
      await audit(a, { action: 'config_changes.review', targetType: 'config_changes', targetId: id, targetLabel: c.summary, changes: { authorised: { from: c.authorised, to: b.authorised }, status: { from: c.status, to: b.status }, task: taskRef } }, db);
      return { data: await row('config_changes', a, id, db), taskRef };
    });
  });

  // ---- compliance roll-up -------------------------------------------------------------------------------
  app.get('/config/compliance', async (req) => {
    const a = requirePerm(req, 'config:read');
    const p: unknown[] = [a.orgId];
    const sc = siteClause(a, 'c.site_id', p);
    const items = await q<any>(`SELECT c.id, c.ref, c.name, c.asset_name, c.site_name, c.config_type, c.baseline_id, c.baseline_name, c.compliance_score, c.drift_status, c.last_collected_at,
        b.rules, b.version AS baseline_version
      FROM v_config_items c LEFT JOIN baselines b ON b.id = c.baseline_id WHERE c.org_id = $1 AND ${sc} ORDER BY c.name`, p);
    const ids = items.map((i) => i.id);
    const checks = ids.length ? await q<any>(`SELECT DISTINCT ON (config_item_id, rule_id) config_item_id, rule_id, result, evidence, checked_at FROM config_checks
      WHERE org_id = $1 AND config_item_id = ANY($2::uuid[]) ORDER BY config_item_id, rule_id, checked_at DESC`, [a.orgId, ids]) : [];
    const exc = await q<any>(`SELECT baseline_id, config_item_id, rule_id FROM baseline_exceptions WHERE org_id = $1 AND status = 'active' AND (expires_at IS NULL OR expires_at >= current_date)`, [a.orgId]);
    const byItem = new Map<string, Map<string, any>>();
    for (const c of checks) { if (!byItem.has(c.config_item_id)) byItem.set(c.config_item_id, new Map()); byItem.get(c.config_item_id)!.set(c.rule_id, c); }
    const baselines = new Map<string, any>();
    const outItems = items.map((it) => {
      const rules: any[] = Array.isArray(it.rules) ? it.rules : [];
      const counts = { pass: 0, fail: 0, not_evaluated: 0, exception: 0 };
      const results = rules.map((r) => {
        const c = byItem.get(it.id)?.get(r.id);
        const excepted = exc.some((e) => e.baseline_id === it.baseline_id && e.rule_id === r.id && (!e.config_item_id || e.config_item_id === it.id));
        const result = excepted ? 'exception' : c?.result ?? 'not_evaluated';
        counts[result as keyof typeof counts]++;
        return { rule_id: r.id, title: r.title, severity: r.severity, result, evidence: c?.evidence ?? null, checked_at: c?.checked_at ?? null };
      });
      if (it.baseline_id) {
        if (!baselines.has(it.baseline_id)) baselines.set(it.baseline_id, { id: it.baseline_id, name: it.baseline_name, version: it.baseline_version, items: 0, pass: 0, fail: 0, not_evaluated: 0, exception: 0, rules: new Map() });
        const bl = baselines.get(it.baseline_id);
        bl.items++;
        for (const r of results) {
          bl[r.result]++;
          if (!bl.rules.has(r.rule_id)) bl.rules.set(r.rule_id, { rule_id: r.rule_id, title: r.title, severity: r.severity, pass: 0, fail: 0, not_evaluated: 0, exception: 0 });
          bl.rules.get(r.rule_id)[r.result]++;
        }
      }
      const evaluated = counts.pass + counts.fail;
      return { id: it.id, ref: it.ref, name: it.name, asset_name: it.asset_name, site_name: it.site_name, config_type: it.config_type, baseline_id: it.baseline_id, baseline_name: it.baseline_name,
        drift_status: it.drift_status, last_collected_at: it.last_collected_at, ...counts, evaluatedPct: evaluated ? Math.round((counts.pass / evaluated) * 100) : null, results };
    });
    const totals = outItems.reduce((acc, i) => ({ pass: acc.pass + i.pass, fail: acc.fail + i.fail, not_evaluated: acc.not_evaluated + i.not_evaluated, exception: acc.exception + i.exception }), { pass: 0, fail: 0, not_evaluated: 0, exception: 0 });
    return {
      totals, noBaseline: outItems.filter((i) => !i.baseline_id).length,
      baselines: [...baselines.values()].map((b) => ({ ...b, rules: [...b.rules.values()] })),
      items: outItems,
      refreshedAt: new Date().toISOString(),
    };
  });

  // ---- backups ------------------------------------------------------------------------------------------
  app.get('/config/backups', async (req) => {
    const a = requirePerm(req, 'config:read');
    const p: unknown[] = [a.orgId];
    const sc = siteClause(a, 'c.site_id', p);
    const rows = await q<any>(`SELECT c.id, c.ref, c.name, c.asset_id, c.asset_ref, c.asset_name, c.site_name, c.config_type, c.criticality, c.backup_available, c.restore_procedure,
        c.current_version, c.last_collected_at, c.owner_name,
        b.id AS backup_id, b.ref AS backup_ref, b.backup_type, b.status AS backup_status, b.last_success_at, b.integrity_status, b.restore_status, b.restore_verified_at, b.source AS backup_source
      FROM v_config_items c
      LEFT JOIN LATERAL (SELECT * FROM backup_records br WHERE br.org_id = c.org_id AND br.asset_id = c.asset_id AND br.backup_type IN ('configuration','project_file')
                         ORDER BY br.last_success_at DESC NULLS LAST LIMIT 1) b ON true
      WHERE c.org_id = $1 AND ${sc} ORDER BY c.backup_available, c.name`, p);
    return { data: rows, refreshedAt: new Date().toISOString() };
  });
};

export default routes;
