import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, siteClause, type AuthCtx } from '../auth/context.js';
import { q, tx, type Queryable } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { publish } from '../lib/events.js';
import { badRequest, conflict } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';
import { getResource, getResourceRow } from '../resources/engine.js';
import { requestApproval, withdrawApproval } from '../services/approvals.js';
import { accessRequestPayload } from '../services/secops.js';

/**
 * OT system access governance (accounts on PLCs, HMIs, historians, domains, vendor remote access).
 * This is separate from OT Security Operations application users (Administration › Users). OT Security Operations records
 * inventory, reviews and authorisation decisions; provisioning and revocation happen in the target systems
 * or via a connected PAM / remote-access platform.
 */

const uuid = z.string().uuid();
const accDef = () => getResource('ot_accounts');
const reqDef = () => getResource('access_requests');
const vndDef = () => getResource('vendor_identities');
const changed = (a: AuthCtx, resource: string) => publish({ orgId: a.orgId, type: 'record', data: { resource } });

/** Create a revocation request for an OT account and submit it for approval. */
async function createRevocation(a: AuthCtx, acc: any, justification: string, db: Queryable) {
  const ref = await nextRef(a.orgId, 'ARQ', db);
  const [r] = await db.query<any>(
    `INSERT INTO access_requests (org_id, ref, request_type, requester_name, requested_by, ot_account_id, site_id, asset_ids, justification, privilege, status)
     VALUES ($1,$2,'revocation',$3,$4,$5,$6,$7,$8,$9,'pending') RETURNING *`,
    [a.orgId, ref, a.name, a.userId, acc.id, acc.site_id, acc.asset_ids ?? [], justification, acc.privilege],
  );
  const ap = await requestApproval(a, {
    subjectType: 'access_request', subjectId: r.id, subjectRef: ref, title: `Revoke OT account ${acc.username} (${acc.system ?? acc.account_type})`,
    summary: justification.slice(0, 2000), siteId: acc.site_id, payload: accessRequestPayload(r),
  }, db);
  await db.query(`UPDATE access_requests SET approval_id = $2 WHERE id = $1`, [r.id, ap.id]);
  await db.query(`UPDATE ot_accounts SET status = 'pending_revocation', updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, acc.id]);
  await audit(a, { action: 'access_requests.create', targetType: 'access_requests', targetId: r.id, targetLabel: ref, changes: { type: 'revocation', account: acc.username, approval: ap.ref } }, db);
  return { ...r, approval_ref: ap.ref };
}

const routes: FastifyPluginAsync = async (app) => {
  app.get('/access/overview', async (req) => {
    const a = requirePerm(req, 'access:read');
    const p: unknown[] = [a.orgId];
    const site = siteClause(a, 'site_id', p);
    const [acc] = await q<any>(`SELECT count(*) FILTER (WHERE status NOT IN ('revoked'))::int AS accounts,
        count(*) FILTER (WHERE dormant_candidate AND status IN ('active','dormant'))::int AS dormant,
        count(*) FILTER (WHERE privilege IN ('administrator','engineer') AND mfa_status NOT IN ('enforced','enabled') AND status = 'active')::int AS privileged_without_mfa,
        count(*) FILTER (WHERE recert_overdue AND status NOT IN ('revoked','disabled'))::int AS recert_overdue,
        count(*) FILTER (WHERE account_type IN ('shared','default') AND status = 'active')::int AS shared_default,
        count(*) FILTER (WHERE owner_id IS NULL AND status <> 'revoked')::int AS unowned,
        count(*) FILTER (WHERE status = 'pending_revocation')::int AS pending_revocation
      FROM v_ot_accounts WHERE org_id = $1 AND ${site}`, p);
    const [rq] = await q<any>(`SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
        count(*) FILTER (WHERE active_now AND request_type = 'privileged')::int AS active_elevations,
        count(*) FILTER (WHERE active_now AND request_type = 'vendor_remote')::int AS active_vendor,
        count(*) FILTER (WHERE expiring_soon)::int AS expiring_soon
      FROM v_access_requests WHERE org_id = $1 AND ${site}`, p);
    const [vn] = await q<any>(`SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*) FILTER (WHERE expiring_soon AND status = 'active')::int AS expiring,
        count(*) FILTER (WHERE expired AND status = 'active')::int AS expired_still_active, count(*) FILTER (WHERE mfa_status NOT IN ('enforced','enabled') AND status = 'active')::int AS no_mfa
      FROM v_vendor_identities WHERE org_id = $1 AND ${site}`, p);
    const mfa = await q(`SELECT mfa_status AS label, count(*)::int AS value FROM ot_accounts WHERE org_id = $1 AND ${site} AND status <> 'revoked' GROUP BY mfa_status`, p);
    const [sess] = await q<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE recording_url IS NOT NULL)::int AS recorded, count(DISTINCT source_platform)::int AS platforms,
        count(*) FILTER (WHERE outcome = 'flagged')::int AS flagged, max(started_at) AS latest FROM access_sessions WHERE org_id = $1 AND ${site} AND started_at > now() - interval '30 days'`, p);
    return { accounts: acc, requests: rq, vendors: vn, mfa, sessions: sess };
  });

  // ------------------------------------------------------------- Accounts: dormant review & recertification
  app.post('/access/accounts/mark-dormant', async (req) => {
    const a = requirePerm(req, 'access:write');
    const b = z.object({ ids: z.array(uuid).min(1).max(500) }).parse(req.body);
    let updated = 0;
    const failed: { id: string; error: string }[] = [];
    for (const id of b.ids) {
      try {
        const acc = await getResourceRow(accDef(), a, id);
        if (!acc.dormant_candidate) throw new Error(`${acc.username} was used in the last 90 days`);
        if (acc.status !== 'active') throw new Error(`${acc.username} is ${acc.status}`);
        await q(`UPDATE ot_accounts SET status = 'dormant', updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id]);
        await audit(a, { action: 'ot_accounts.mark_dormant', targetType: 'ot_accounts', targetId: id, targetLabel: acc.username, changes: { lastUsed: acc.last_used_at } });
        updated++;
      } catch (e: any) { failed.push({ id, error: e.message }); }
    }
    changed(a, 'ot_accounts');
    return { updated, failed };
  });

  app.post('/access/accounts/request-disable', async (req) => {
    const a = requirePerm(req, 'access:write');
    const b = z.object({ ids: z.array(uuid).min(1).max(200), justification: z.string().trim().min(10).max(4000) }).parse(req.body);
    const created: any[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const id of b.ids) {
      try {
        const acc = await getResourceRow(accDef(), a, id);
        if (['revoked', 'pending_revocation'].includes(acc.status)) throw new Error(`${acc.username} is already ${acc.status.replace('_', ' ')}`);
        created.push(await tx((db) => createRevocation(a, acc, b.justification, db)));
      } catch (e: any) { failed.push({ id, error: e.message }); }
    }
    changed(a, 'ot_accounts'); changed(a, 'access_requests');
    return { created: created.map((r) => ({ id: r.id, ref: r.ref, approval: r.approval_ref })), failed };
  });

  app.post('/access/accounts/:id/confirm-revoked', async (req) => {
    const a = requirePerm(req, 'access:write');
    const { id } = req.params as { id: string };
    const b = z.object({ notes: z.string().trim().min(10, 'Describe where and how the account was removed').max(4000) }).parse(req.body);
    const acc = await getResourceRow(accDef(), a, id);
    if (acc.status !== 'pending_revocation') throw conflict('Only accounts pending revocation can be confirmed as revoked');
    const [approved] = await q<any>(`SELECT id, ref FROM access_requests WHERE org_id = $1 AND ot_account_id = $2 AND request_type = 'revocation' AND status = 'approved' ORDER BY created_at DESC LIMIT 1`, [a.orgId, id]);
    if (!approved) throw conflict('The revocation request has not been approved yet');
    await tx(async (db) => {
      await db.query(`UPDATE ot_accounts SET status = 'revoked', updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id]);
      await db.query(`UPDATE access_requests SET status = 'revoked', revoked_at = now(), revoked_by = $3, revocation_reason = $4, updated_at = now() WHERE id = $1 AND org_id = $2`, [approved.id, a.orgId, a.userId, b.notes]);
      await db.query(`INSERT INTO comments (org_id, record_type, record_id, author_id, body) VALUES ($1,'ot_accounts',$2,$3,$4)`, [a.orgId, id, a.userId, `Removal confirmed in target system (${approved.ref}): ${b.notes}`]);
      await audit(a, { action: 'ot_accounts.confirm_revoked', targetType: 'ot_accounts', targetId: id, targetLabel: acc.username, changes: { request: approved.ref } }, db);
    });
    changed(a, 'ot_accounts');
    return { data: await getResourceRow(accDef(), a, id) };
  });

  app.post('/access/recertification', async (req) => {
    const a = requirePerm(req, 'access:write');
    const b = z.object({
      campaign: z.string().trim().min(3).max(200),
      decisions: z.array(z.object({ accountId: uuid, decision: z.enum(['retain', 'modify', 'revoke']), comment: z.string().max(2000).optional() })).min(1).max(500),
      nextReviewDays: z.number().int().min(30).max(730).default(180),
    }).parse(req.body);
    const results: any[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const d of b.decisions) {
      try {
        const acc = await getResourceRow(accDef(), a, d.accountId);
        if (acc.status === 'revoked') throw new Error(`${acc.username} is already revoked`);
        if (d.decision !== 'retain' && (!d.comment || d.comment.trim().length < 5)) throw new Error(`${acc.username}: explain the ${d.decision} decision`);
        const out = await tx(async (db) => {
          let requestId: string | null = null, requestRef: string | null = null;
          if (d.decision === 'revoke' && acc.status !== 'pending_revocation') {
            const r = await createRevocation(a, acc, `Recertification “${b.campaign}”: ${d.comment}`, db);
            requestId = r.id; requestRef = r.ref;
          } else if (d.decision === 'modify') {
            requestRef = await nextRef(a.orgId, 'ARQ', db);
            const [r] = await db.query<any>(`INSERT INTO access_requests (org_id, ref, request_type, requester_name, requested_by, ot_account_id, site_id, asset_ids, justification, privilege, status)
              VALUES ($1,$2,'role_change',$3,$4,$5,$6,$7,$8,$9,'draft') RETURNING id`,
              [a.orgId, requestRef, a.name, a.userId, acc.id, acc.site_id, acc.asset_ids ?? [], `Recertification “${b.campaign}”: ${d.comment}`, acc.privilege]);
            requestId = r.id;
          }
          await db.query(`INSERT INTO access_recert_decisions (org_id, campaign, ot_account_id, decision, comment, reviewer_id, access_request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [a.orgId, b.campaign, acc.id, d.decision, d.comment ?? null, a.userId, requestId]);
          await db.query(`UPDATE ot_accounts SET last_recertified = current_date, recert_outcome = $3,
              next_recertification = CASE WHEN $3 = 'revoke' THEN next_recertification ELSE current_date + $4::int END, updated_at = now() WHERE org_id = $1 AND id = $2`,
            [a.orgId, acc.id, d.decision, b.nextReviewDays]);
          await audit(a, { action: 'ot_accounts.recertify', targetType: 'ot_accounts', targetId: acc.id, targetLabel: acc.username, changes: { campaign: b.campaign, decision: d.decision, request: requestRef } }, db);
          return { accountId: acc.id, username: acc.username, decision: d.decision, requestRef };
        });
        results.push(out);
      } catch (e: any) { failed.push({ id: d.accountId, error: e.message }); }
    }
    changed(a, 'ot_accounts'); changed(a, 'access_requests');
    return { recorded: results, failed };
  });

  app.get('/access/recertification', async (req) => {
    const a = requirePerm(req, 'access:read');
    const p: unknown[] = [a.orgId];
    const site = siteClause(a, 'o.site_id', p);
    return q(`SELECT d.id, d.campaign, d.decision, d.comment, d.decided_at, u.name AS reviewer_name, o.id AS account_id, o.username, o.system, o.privilege, r.ref AS request_ref, r.status AS request_status
      FROM access_recert_decisions d JOIN ot_accounts o ON o.id = d.ot_account_id LEFT JOIN users u ON u.id = d.reviewer_id LEFT JOIN access_requests r ON r.id = d.access_request_id
      WHERE d.org_id = $1 AND ${site} ORDER BY d.decided_at DESC LIMIT 300`, p);
  });

  // ------------------------------------------------------------- Access requests
  app.post('/access/requests/:id/submit', async (req) => {
    const a = requirePerm(req, 'access:write');
    const { id } = req.params as { id: string };
    const r = await getResourceRow(reqDef(), a, id);
    if (!['draft', 'rejected'].includes(r.status)) throw conflict(`A ${r.status} request cannot be submitted`);
    if (['privileged', 'vendor_remote'].includes(r.request_type)) {
      if (!r.starts_at || !r.ends_at) throw badRequest('Privileged and vendor access must have a start and end');
      if (new Date(r.ends_at) <= new Date()) throw badRequest('The requested access window has already ended');
      if (!r.asset_ids?.length && !r.ot_account_id) throw badRequest('Select the assets or OT account the access applies to');
    }
    if (r.request_type === 'vendor_remote') {
      if (!r.vendor_identity_id) throw badRequest('Select the vendor identity');
      const v = await getResourceRow(vndDef(), a, r.vendor_identity_id);
      if (['revoked', 'suspended'].includes(v.status)) throw conflict(`Vendor identity ${v.name} is ${v.status}`);
      if (v.access_expires && new Date(r.ends_at) > new Date(`${String(v.access_expires).slice(0, 10)}T23:59:59Z`)) throw badRequest('The access window ends after the vendor’s approved access expiry');
    }
    const ap = await tx(async (db) => {
      const x = await requestApproval(a, {
        subjectType: 'access_request', subjectId: id, subjectRef: r.ref,
        title: `${r.request_type.replace(/_/g, ' ')} access for ${r.requester_name}${r.vendor ? ` (${r.vendor})` : ''}`,
        summary: r.justification.slice(0, 2000), siteId: r.site_id, payload: accessRequestPayload(r),
      }, db);
      await db.query(`UPDATE access_requests SET status = 'pending', approval_id = $3, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, x.id]);
      await audit(a, { action: 'access_requests.submit', targetType: 'access_requests', targetId: id, targetLabel: r.ref, changes: { approval: x.ref } }, db);
      return x;
    });
    changed(a, 'access_requests');
    return { approval: ap, data: await getResourceRow(reqDef(), a, id) };
  });

  app.post('/access/requests/:id/revoke', async (req) => {
    const a = requirePerm(req, 'access:write');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().min(5).max(2000) }).parse(req.body);
    const r = await getResourceRow(reqDef(), a, id);
    if (!['approved', 'active'].includes(r.status)) throw conflict(`Only approved or active access can be revoked (this request is ${r.status})`);
    await tx(async (db) => {
      await db.query(`UPDATE access_requests SET status = 'revoked', revoked_at = now(), revoked_by = $3, revocation_reason = $4, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, a.userId, b.reason]);
      await audit(a, { action: 'access_requests.revoke', targetType: 'access_requests', targetId: id, targetLabel: r.ref, changes: { reason: b.reason } }, db);
      if (r.requested_by && r.requested_by !== a.userId) {
        await notify(a.orgId, [r.requested_by], { kind: 'access', title: `Access ${r.ref} was revoked`, body: `${b.reason} — remove the access in the target system if not already done.`, link: '/access/requests', severity: 'medium' }, db);
      }
    });
    changed(a, 'access_requests');
    return { data: await getResourceRow(reqDef(), a, id) };
  });

  app.post('/access/requests/:id/cancel', async (req) => {
    const a = requirePerm(req, 'access:write');
    const { id } = req.params as { id: string };
    const r = await getResourceRow(reqDef(), a, id);
    if (!['draft', 'pending', 'rejected'].includes(r.status)) throw conflict(`A ${r.status} request cannot be cancelled. Revoke approved access instead.`);
    if (r.status === 'pending' && r.approval_id) await withdrawApproval(a, r.approval_id);
    await tx(async (db) => {
      await db.query(`UPDATE access_requests SET status = 'cancelled', updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id]);
      if (r.request_type === 'revocation' && r.ot_account_id) {
        await db.query(`UPDATE ot_accounts SET status = 'active', updated_at = now() WHERE org_id = $1 AND id = $2 AND status = 'pending_revocation'`, [a.orgId, r.ot_account_id]);
      }
      await audit(a, { action: 'access_requests.cancel', targetType: 'access_requests', targetId: id, targetLabel: r.ref }, db);
    });
    changed(a, 'access_requests');
    return { data: await getResourceRow(reqDef(), a, id) };
  });

  // ------------------------------------------------------------- Vendor identities
  app.post('/access/vendors/:id/revoke', async (req) => {
    const a = requirePerm(req, 'access:write');
    const { id } = req.params as { id: string };
    const b = z.object({ reason: z.string().trim().min(5).max(2000) }).parse(req.body);
    const v = await getResourceRow(vndDef(), a, id);
    if (v.status === 'revoked') throw conflict('This vendor identity is already revoked');
    const res = await tx(async (db) => {
      await db.query(`UPDATE vendor_identities SET status = 'revoked', revoked_at = now(), revocation_reason = $3, updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id, b.reason]);
      const reqs = await db.query<any>(`UPDATE access_requests SET status = 'revoked', revoked_at = now(), revoked_by = $3, revocation_reason = $4, updated_at = now()
        WHERE org_id = $1 AND vendor_identity_id = $2 AND status IN ('approved','active') RETURNING ref`, [a.orgId, id, a.userId, `Vendor identity revoked: ${b.reason}`]);
      const pending = await db.query<any>(`SELECT id, approval_id FROM access_requests WHERE org_id = $1 AND vendor_identity_id = $2 AND status IN ('draft','pending')`, [a.orgId, id]);
      await audit(a, { action: 'vendor_identities.revoke', targetType: 'vendor_identities', targetId: id, targetLabel: v.name, changes: { reason: b.reason, revokedRequests: reqs.map((r) => r.ref) } }, db);
      if (v.sponsor_id && v.sponsor_id !== a.userId) {
        await notify(a.orgId, [v.sponsor_id], { kind: 'access', title: `Vendor access revoked: ${v.name} (${v.vendor})`, body: 'Disable the remote-access account in the remote-access platform if not already done.', link: '/access/vendors', severity: 'medium' }, db);
      }
      return { revokedRequests: reqs.length, pending };
    });
    for (const p of res.pending) {
      if (p.approval_id) await withdrawApproval(a, p.approval_id).catch(() => {});
      await q(`UPDATE access_requests SET status = 'cancelled', updated_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, p.id]);
    }
    changed(a, 'vendor_identities'); changed(a, 'access_requests');
    return { data: await getResourceRow(vndDef(), a, id), revokedRequests: res.revokedRequests, cancelledRequests: res.pending.length };
  });
};

export default routes;
