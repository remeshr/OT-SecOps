/**
 * End-to-end use-case flows (real HTTP routes) for the operations modules:
 * threat monitoring, incident management, access management, risk management, backup & recovery.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { one, q } from '../src/db/index.js';
import { createAsset, createOrg, createUser, login, setup, type TestOrg } from './helpers.js';

let org: TestOrg;
let other: TestOrg;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await setup();
  org = await createOrg('Ops Flow Utilities');
  other = await createOrg('Ops Flow Other Tenant');
  ids.admin = await createUser(org, 'admin@opsflow.test', 'org_admin');
  ids.analyst = await createUser(org, 'analyst@opsflow.test', 'analyst');
  ids.approver1 = await createUser(org, 'approver1@opsflow.test', 'change_approver');
  ids.approver2 = await createUser(org, 'approver2@opsflow.test', 'change_approver');
  ids.ciso = await createUser(org, 'ciso@opsflow.test', 'ciso');
  ids.engineer = await createUser(org, 'engineer@opsflow.test', 'plant_engineer');
  ids.viewer = await createUser(org, 'viewer@opsflow.test', 'viewer');
  ids.otherAdmin = await createUser(other, 'admin@opsflow-other.test', 'org_admin');
});

let alertN = 0;
async function newAlert(o: TestOrg, severity = 'high', siteId = o.siteA) {
  alertN++;
  const row = await one<any>(
    `INSERT INTO alerts (org_id, ref, title, category, severity, confidence, source, first_seen, last_seen, site_id)
     VALUES ($1,$2,$3,'protocol_anomaly',$4,'high','Test sensor', now() - interval '1 hour', now(), $5) RETURNING id`,
    [o.orgId, `ALR-T${alertN}`, `Unexpected Modbus write ${alertN}`, severity, siteId]);
  return row!.id as string;
}

const decide = async (email: string, approvalId: string, action: 'approve' | 'reject' = 'approve', comment = 'Reviewed and agreed') =>
  (await login(email)).post(`/approvals/${approvalId}/decide`, { action, comment });

// ------------------------------------------------------------------------------------------ Threat monitoring
describe('threat monitoring: alert triage → escalation', () => {
  it('acknowledges, investigates, assigns and adds evidence to an alert', async () => {
    const an = await login('analyst@opsflow.test');
    const id = await newAlert(org);
    const ack = await an.post(`/alerts/${id}/acknowledge`, { note: 'Looking at it' });
    expect(ack.status).toBe(200);
    expect(ack.body.data.status).toBe('acknowledged');
    expect(ack.body.data.owner_id).toBe(ids.analyst);
    // only new alerts can be acknowledged
    expect((await an.post(`/alerts/${id}/acknowledge`, {})).status).toBe(409);

    const inv = await an.post(`/alerts/${id}/investigate`, {});
    expect(inv.status).toBe(200);
    expect(inv.body.data.status).toBe('investigating');

    const asg = await an.post(`/alerts/${id}/assign`, { ownerId: ids.admin });
    expect(asg.status).toBe(200);
    expect(asg.body.data.owner_id).toBe(ids.admin);
    const notif = await one<any>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'assignment'`, [ids.admin]);
    expect(notif!.n).toBeGreaterThan(0);

    const ev = await an.post(`/alerts/${id}/evidence`, { kind: 'network', detail: 'PCAP shows function code 16 from 10.1.1.9' });
    expect(ev.status).toBe(200);
    expect(ev.body.data.evidence.length).toBe(1);
    // future-dated evidence is refused
    expect((await an.post(`/alerts/${id}/evidence`, { kind: 'log', detail: 'later', observedAt: new Date(Date.now() + 86400_000).toISOString() })).status).toBe(400);
  });

  it('viewers cannot triage alerts', async () => {
    const id = await newAlert(org);
    const v = await login('viewer@opsflow.test');
    expect((await v.post(`/alerts/${id}/acknowledge`, {})).status).toBe(403);
  });

  it('links related alerts (both directions) and unlinks them', async () => {
    const an = await login('analyst@opsflow.test');
    const a1 = await newAlert(org), a2 = await newAlert(org);
    expect((await an.post(`/alerts/${a1}/link`, { alertIds: [a1] })).status).toBe(400);
    const l = await an.post(`/alerts/${a1}/link`, { alertIds: [a2] });
    expect(l.status).toBe(200);
    const r2 = await one<any>(`SELECT related_alert_ids FROM alerts WHERE id = $1`, [a2]);
    expect(r2!.related_alert_ids).toContain(a1);
    expect((await an.post(`/alerts/${a1}/unlink`, { alertId: a2 })).status).toBe(200);
    const r1 = await one<any>(`SELECT related_alert_ids FROM alerts WHERE id = $1`, [a1]);
    expect(r1!.related_alert_ids ?? []).not.toContain(a2);
  });

  it('cannot link to an alert of another tenant', async () => {
    const an = await login('analyst@opsflow.test');
    const mine = await newAlert(org);
    const theirs = await newAlert(other);
    expect((await an.post(`/alerts/${mine}/link`, { alertIds: [theirs] })).status).toBe(404);
  });

  it('suppression requires a reason and a bounded expiry; reopen restores investigation', async () => {
    const an = await login('analyst@opsflow.test');
    const id = await newAlert(org, 'medium');
    const until = new Date(Date.now() + 2 * 86400_000).toISOString();
    expect((await an.post(`/alerts/${id}/suppress`, { reason: 'short', until })).status).toBe(422);
    expect((await an.post(`/alerts/${id}/suppress`, { reason: 'Approved maintenance window traffic', until: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    expect((await an.post(`/alerts/${id}/suppress`, { reason: 'Approved maintenance window traffic', until: new Date(Date.now() + 40 * 86400_000).toISOString() })).status).toBe(400);
    const s = await an.post(`/alerts/${id}/suppress`, { reason: 'Approved maintenance window traffic', until });
    expect(s.status).toBe(200);
    expect(s.body.data.status).toBe('suppressed');
    const r = await an.post(`/alerts/${id}/reopen`, { reason: 'Activity continued after window' });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('investigating');
    expect(r.body.data.suppressed_until).toBeNull();
  });

  it('closing requires a documented outcome; closed alerts can be reopened but not re-closed or assigned', async () => {
    const an = await login('analyst@opsflow.test');
    const id = await newAlert(org, 'low');
    expect((await an.post(`/alerts/${id}/close`, { outcome: 'benign', notes: 'ok' })).status).toBe(400);
    const c = await an.post(`/alerts/${id}/close`, { outcome: 'benign', notes: 'Confirmed scheduled engineering download.' });
    expect(c.status).toBe(200);
    expect(c.body.data.status).toBe('closed');
    expect(c.body.data.outcome).toBe('benign');
    expect((await an.post(`/alerts/${id}/close`, { outcome: 'benign', notes: 'Confirmed again, still benign.' })).status).toBe(409);
    expect((await an.post(`/alerts/${id}/assign`, { ownerId: ids.admin })).status).toBe(409);
    expect((await an.post(`/alerts/${id}/suppress`, { reason: 'Approved maintenance window traffic', until: new Date(Date.now() + 86400_000).toISOString() })).status).toBe(409);
    expect((await an.post(`/alerts/${id}/reopen`, { reason: 'New evidence arrived' })).status).toBe(200);
  });

  it('bulk acknowledge reports per-record failures', async () => {
    const an = await login('analyst@opsflow.test');
    const a1 = await newAlert(org), a2 = await newAlert(org);
    await an.post(`/alerts/${a2}/acknowledge`, {});
    const r = await an.post('/alerts/bulk', { ids: [a1, a2], action: 'acknowledge' });
    expect(r.status).toBe(200);
    expect(r.body.updated).toBe(1);
    expect(r.body.failed.map((f: any) => f.id)).toEqual([a2]);
  });

  it('escalates alerts to a new incident, then attaches another alert to it', async () => {
    const an = await login('analyst@opsflow.test');
    const a1 = await newAlert(org, 'critical'), a2 = await newAlert(org, 'medium'), a3 = await newAlert(org, 'low');
    expect((await an.post('/alerts/escalate', { alertIds: [a1] })).status).toBe(400); // needs a title
    const e = await an.post('/alerts/escalate', { alertIds: [a1, a2], title: 'Unauthorised PLC writes' });
    expect(e.status).toBe(200);
    const inc = e.body.incident;
    expect(inc.severity).toBe('critical');
    expect(inc.status).toBe('open');
    const rows = await q<any>(`SELECT status, incident_id FROM alerts WHERE id = ANY($1::uuid[])`, [[a1, a2]]);
    expect(rows.every((r) => r.status === 'escalated' && r.incident_id === inc.id)).toBe(true);
    const links = await one<any>(`SELECT count(*)::int AS n FROM incident_links WHERE incident_id = $1 AND record_type = 'alert'`, [inc.id]);
    expect(links!.n).toBe(2);
    const tl = await one<any>(`SELECT count(*)::int AS n FROM incident_timeline WHERE incident_id = $1`, [inc.id]).catch(() => null);
    if (tl) expect(tl.n).toBeGreaterThan(0);

    // re-escalating an already linked alert to another incident is refused
    expect((await an.post('/alerts/escalate', { alertIds: [a1], title: 'Duplicate incident' })).status).toBe(409);
    // attach a3 to the existing incident
    const att = await an.post('/alerts/escalate', { alertIds: [a3], incidentId: inc.id });
    expect(att.status).toBe(200);
    expect((await one<any>(`SELECT incident_id FROM alerts WHERE id = $1`, [a3]))!.incident_id).toBe(inc.id);
    // escalated alerts cannot be suppressed
    expect((await an.post(`/alerts/${a3}/suppress`, { reason: 'Approved maintenance window traffic', until: new Date(Date.now() + 86400_000).toISOString() })).status).toBe(409);
  });

  it('escalation needs incidents:write as well as threats:write', async () => {
    const id = await newAlert(org);
    const v = await login('viewer@opsflow.test');
    expect((await v.post('/alerts/escalate', { alertIds: [id], title: 'Should fail' })).status).toBe(403);
  });
});

// ------------------------------------------------------------------------------------------ Incident management
describe('incident management: transitions, response actions and closure', () => {
  let incidentId: string;
  let assetId: string;

  it('creates an incident and enforces the guarded transition graph', async () => {
    const an = await login('analyst@opsflow.test');
    assetId = await createAsset(org, org.siteA, 'Incident PLC');
    const c = await an.post('/r/incidents', { title: 'Ransomware on EWS', severity: 'high', detected_at: new Date(Date.now() - 3600_000).toISOString(), site_id: org.siteA });
    expect(c.status).toBe(200);
    incidentId = c.body.data.id;
    expect(c.body.data.status).toBe('open');
    // status cannot be edited directly
    await an.patch(`/r/incidents/${incidentId}`, { status: 'closed' });
    expect((await one<any>(`SELECT status FROM incidents WHERE id = $1`, [incidentId]))!.status).toBe('open');

    // invalid jump
    const bad = await an.post(`/incidents/${incidentId}/transition`, { to: 'recovery' });
    expect(bad.status).toBe(409);
    expect(bad.body.error.message).toMatch(/cannot move from open to recovery/);

    expect((await an.post(`/incidents/${incidentId}/transition`, { to: 'triage' })).status).toBe(200);
    // moving back requires a reason
    expect((await an.post(`/incidents/${incidentId}/transition`, { to: 'open' })).status).toBe(400);
    expect((await an.post(`/incidents/${incidentId}/transition`, { to: 'investigating' })).status).toBe(200);
    // containment needs an owner
    expect((await an.post(`/incidents/${incidentId}/transition`, { to: 'containment' })).status).toBe(400);
    expect((await an.patch(`/r/incidents/${incidentId}`, { owner_id: ids.analyst })).status).toBe(200);
    const cont = await an.post(`/incidents/${incidentId}/transition`, { to: 'containment', note: 'Isolating the EWS' });
    expect(cont.status).toBe(200);
    expect(cont.body.data.status).toBe('containment');
  });

  it('adds timeline entries (not in the future)', async () => {
    const an = await login('analyst@opsflow.test');
    const ok = await an.post(`/incidents/${incidentId}/timeline`, { kind: 'observation', title: 'Encrypted files found on EWS-01', detail: 'Ransom note at C:\\' });
    expect(ok.status).toBe(200);
    expect((await an.post(`/incidents/${incidentId}/timeline`, { kind: 'observation', title: 'Future entry', at: new Date(Date.now() + 86400_000).toISOString() })).status).toBe(400);
  });

  let actionId: string;
  it('response action: propose → submit → two-stage approval with separation of duties', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/response_actions', { incident_id: incidentId, title: 'Isolate EWS from L2 network', action_type: 'isolate', affects_production: true, scope: 'short' });
    expect(c.status).toBe(200);
    actionId = c.body.data.id;
    expect(c.body.data.status).toBe('proposed');
    expect(c.body.data.safety_review).toBe('pending');

    // preconditions for submission
    expect((await an.post(`/response-actions/${actionId}/submit`, {})).status).toBe(400); // scope too short
    await an.patch(`/r/response_actions/${actionId}`, { scope: 'Disable switch port Gi1/0/12 for EWS-01 for 4 hours' });
    expect((await an.post(`/response-actions/${actionId}/submit`, {})).status).toBe(400); // assets required
    await an.patch(`/r/response_actions/${actionId}`, { asset_ids: [assetId] });
    expect((await an.post(`/response-actions/${actionId}/submit`, {})).status).toBe(400); // operational impact required
    await an.patch(`/r/response_actions/${actionId}`, { operational_impact: 'Engineering changes paused; process unaffected' });

    // execution cannot be recorded before approval
    expect((await an.post(`/response-actions/${actionId}/record-execution`, { executedAt: new Date().toISOString(), notes: 'Port shut by J. Smith' })).status).toBe(409);

    const s = await an.post(`/response-actions/${actionId}/submit`, {});
    expect(s.status).toBe(200);
    expect(s.body.data.status).toBe('pending_approval');
    const apId = s.body.approval.id;
    // a pending action cannot be edited
    expect((await an.patch(`/r/response_actions/${actionId}`, { scope: 'Something completely different here' })).status).toBe(400);
    // requester cannot approve; analyst also lacks incidents:approve
    expect((await an.post(`/approvals/${apId}/decide`, { action: 'approve' })).status).toBe(403);

    expect((await decide('approver1@opsflow.test', apId)).status).toBe(200);
    // same approver cannot approve stage 2
    expect((await decide('approver1@opsflow.test', apId)).status).toBe(403);
    const s2 = await decide('approver2@opsflow.test', apId);
    expect(s2.status).toBe(200);
    expect(s2.body.status).toBe('approved');
    const act = await one<any>(`SELECT status, safety_review FROM response_actions WHERE id = $1`, [actionId]);
    expect(act).toMatchObject({ status: 'approved', safety_review: 'approved' });
  });

  it('records manual execution (never executed by the platform) and verification', async () => {
    const an = await login('analyst@opsflow.test');
    expect((await an.post(`/response-actions/${actionId}/verify`, { verification: 'Ping from EWS fails', effective: 'effective' })).status).toBe(409);
    expect((await an.post(`/response-actions/${actionId}/record-execution`, { executedAt: new Date(Date.now() + 3600_000).toISOString(), notes: 'Port shut by J. Smith on SW-02' })).status).toBe(400);
    expect((await an.post(`/response-actions/${actionId}/record-execution`, { executedAt: new Date(Date.now() - 86400_000).toISOString(), notes: 'Port shut by J. Smith on SW-02' })).status).toBe(400);
    const ex = await an.post(`/response-actions/${actionId}/record-execution`, { executedAt: new Date().toISOString(), notes: 'Port shut by J. Smith on SW-02' });
    expect(ex.status).toBe(200);
    expect(ex.body.data.status).toBe('executed_manually');
    const v = await an.post(`/response-actions/${actionId}/verify`, { verification: 'EWS no longer reachable from L2', effective: 'effective' });
    expect(v.status).toBe(200);
    expect(v.body.data.status).toBe('verified');
    // executed / verified actions are immutable
    expect((await an.patch(`/r/response_actions/${actionId}`, { title: 'Rewrite history' })).status).toBe(400);
  });

  it('material edits after approval invalidate the approval and block execution', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/response_actions', { incident_id: incidentId, title: 'Block SMB at firewall', action_type: 'block', affects_production: false, scope: 'Block TCP/445 between L3 and L2 zones', asset_ids: [assetId] });
    const id = c.body.data.id;
    expect(c.body.data.safety_review).toBe('not_required');
    const s = await an.post(`/response-actions/${id}/submit`, {});
    expect(s.status).toBe(200);
    await decide('approver1@opsflow.test', s.body.approval.id);
    await decide('approver2@opsflow.test', s.body.approval.id);
    expect((await one<any>(`SELECT status FROM response_actions WHERE id = $1`, [id]))!.status).toBe('approved');
    const upd = await an.patch(`/r/response_actions/${id}`, { scope: 'Block TCP/445 AND TCP/3389 between all zones' });
    expect(upd.status).toBe(200);
    expect((await one<any>(`SELECT status FROM approvals WHERE id = $1`, [s.body.approval.id]))!.status).toBe('invalidated');
    expect((await one<any>(`SELECT status FROM response_actions WHERE id = $1`, [id]))!.status).toBe('proposed');
    expect((await an.post(`/response-actions/${id}/record-execution`, { executedAt: new Date().toISOString(), notes: 'Rule added on FW-01 by ops' })).status).toBe(409);
    // cancel it so the incident can close later
    expect((await an.post(`/response-actions/${id}/cancel`, { reason: 'Superseded by isolation' })).status).toBe(200);
  });

  it('rejection requires a reason and returns the action to rejected', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/response_actions', { incident_id: incidentId, title: 'Restart HMI', action_type: 'notify', affects_production: false, scope: 'Notify operators about the HMI restart plan' });
    const s = await an.post(`/response-actions/${c.body.data.id}/submit`, {});
    expect((await (await login('approver1@opsflow.test')).post(`/approvals/${s.body.approval.id}/decide`, { action: 'reject' })).status).toBe(400);
    expect((await decide('approver1@opsflow.test', s.body.approval.id, 'reject', 'Not needed')).status).toBe(200);
    expect((await one<any>(`SELECT status FROM response_actions WHERE id = $1`, [c.body.data.id]))!.status).toBe('rejected');
  });

  it('closure review: blocks closing with unknown impact / missing lessons, then closes', async () => {
    const an = await login('analyst@opsflow.test');
    for (const to of ['eradication', 'recovery']) expect((await an.post(`/incidents/${incidentId}/transition`, { to })).status).toBe(200);
    expect((await one<any>(`SELECT contained_at FROM incidents WHERE id = $1`, [incidentId]))!.contained_at).not.toBeNull();
    // missing lessons learned
    expect((await an.post(`/incidents/${incidentId}/transition`, { to: 'closed' })).status).toBe(400);
    const lessons = { lessonsLearned: 'EWS lacked application allow-listing; add to hardening baseline.', closureReview: 'All actions verified; plant returned to normal operations.' };
    const blocked = await an.post(`/incidents/${incidentId}/transition`, { to: 'closed', ...lessons });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.problems.join(' ')).toMatch(/impact/);
    expect((await an.patch(`/r/incidents/${incidentId}`, { safety_impact: 'none', operational_impact: 'degraded' })).status).toBe(200);
    const closed = await an.post(`/incidents/${incidentId}/transition`, { to: 'closed', ...lessons });
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('closed');
    expect(closed.body.data.closed_at).toBeTruthy();
    // closed incidents are read-only for timeline and response actions
    expect((await an.post(`/incidents/${incidentId}/timeline`, { kind: 'observation', title: 'Late note' })).status).toBe(409);
    expect((await an.post('/r/response_actions', { incident_id: incidentId, title: 'Late action', action_type: 'monitor' })).status).toBe(400);
    // re-open only back to recovery, with a reason
    expect((await an.post(`/incidents/${incidentId}/transition`, { to: 'recovery' })).status).toBe(400);
    expect((await an.post(`/incidents/${incidentId}/transition`, { to: 'recovery', note: 'Reinfection observed' })).status).toBe(200);
  });

  it('an open response action blocks closure', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/incidents', { title: 'Minor incident', severity: 'low', detected_at: new Date().toISOString(), site_id: org.siteA, safety_impact: 'none', operational_impact: 'none', owner_id: ids.analyst });
    const id = c.body.data.id;
    await an.post('/r/response_actions', { incident_id: id, title: 'Monitor host', action_type: 'monitor', affects_production: false, scope: 'Monitor host for 7 days' });
    for (const to of ['investigating', 'containment', 'eradication', 'recovery']) expect((await an.post(`/incidents/${id}/transition`, { to })).status).toBe(200);
    const r = await an.post(`/incidents/${id}/transition`, { to: 'closed', lessonsLearned: 'Lessons learned are documented here.', closureReview: 'Closure review is documented here.' });
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/response action/);
  });

  it('other tenants cannot see or act on the incident or its actions', async () => {
    const o = await login('admin@opsflow-other.test');
    expect((await o.get(`/r/incidents/${incidentId}`)).status).toBe(404);
    expect((await o.post(`/incidents/${incidentId}/transition`, { to: 'eradication', note: 'hijack attempt' })).status).toBe(404);
    expect((await o.post(`/response-actions/${actionId}/verify`, { verification: 'cross tenant attempt', effective: 'effective' })).status).toBe(404);
    expect((await o.post('/r/response_actions', { incident_id: incidentId, title: 'x', action_type: 'monitor' })).status).toBe(422);
  });
});

// ------------------------------------------------------------------------------------------ Access management
describe('access management: request → approve → revoke', () => {
  const window = () => ({ starts_at: new Date(Date.now() + 3600_000).toISOString(), ends_at: new Date(Date.now() + 2 * 86400_000).toISOString() });

  it('validates time-limited privileged access on create', async () => {
    const an = await login('analyst@opsflow.test');
    const r = await an.post('/r/access_requests', { request_type: 'privileged', requester_name: 'Jane Engineer', justification: 'Firmware upgrade', site_id: org.siteA });
    expect(r.status).toBe(400);
    const tooLong = await an.post('/r/access_requests', { request_type: 'privileged', requester_name: 'Jane Engineer', justification: 'Firmware upgrade', site_id: org.siteA,
      starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 40 * 86400_000).toISOString() });
    expect(tooLong.status).toBe(400);
  });

  it('submits, is approved by a sponsor (not the requester) and can then be revoked', async () => {
    const an = await login('analyst@opsflow.test');
    const assetId = await createAsset(org, org.siteA, 'Access PLC');
    const c = await an.post('/r/access_requests', { request_type: 'privileged', requester_name: 'Jane Engineer', justification: 'Firmware upgrade on PLC', site_id: org.siteA, privilege: 'administrator', ...window() });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const id = c.body.data.id;
    expect(c.body.data.status).toBe('draft');
    expect((await an.post(`/access/requests/${id}/submit`, {})).status).toBe(400); // assets required
    await an.patch(`/r/access_requests/${id}`, { asset_ids: [assetId] });
    // revoke is only for approved access
    expect((await an.post(`/access/requests/${id}/revoke`, { reason: 'Not needed anymore' })).status).toBe(409);
    const s = await an.post(`/access/requests/${id}/submit`, {});
    expect(s.status).toBe(200);
    expect(s.body.data.status).toBe('pending');
    expect((await an.post(`/approvals/${s.body.approval.id}/decide`, { action: 'approve' })).status).toBe(403);
    const d = await decide('approver1@opsflow.test', s.body.approval.id);
    expect(d.status).toBe(200);
    expect(d.body.status).toBe('approved');
    expect((await one<any>(`SELECT status FROM access_requests WHERE id = $1`, [id]))!.status).toBe('approved');
    // approved requests are immutable and cannot be cancelled
    expect((await an.patch(`/r/access_requests/${id}`, { privilege: 'viewer' })).status).toBe(400);
    expect((await an.post(`/access/requests/${id}/cancel`, {})).status).toBe(409);
    expect((await an.post(`/access/requests/${id}/revoke`, { reason: 'no' })).status).toBe(422);
    const rv = await an.post(`/access/requests/${id}/revoke`, { reason: 'Work completed early' });
    expect(rv.status).toBe(200);
    expect(rv.body.data.status).toBe('revoked');
    expect(rv.body.data.revocation_reason).toBe('Work completed early');
  });

  it('cancelling a pending request withdraws its approval', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/access_requests', { request_type: 'new_account', requester_name: 'New Operator', justification: 'Shift operator onboarding', site_id: org.siteA });
    const id = c.body.data.id;
    const s = await an.post(`/access/requests/${id}/submit`, {});
    expect(s.status).toBe(200);
    const cn = await an.post(`/access/requests/${id}/cancel`, {});
    expect(cn.status).toBe(200);
    expect(cn.body.data.status).toBe('cancelled');
    expect((await one<any>(`SELECT status FROM approvals WHERE id = $1`, [s.body.approval.id]))!.status).toBe('withdrawn');
    expect((await decide('approver1@opsflow.test', s.body.approval.id)).status).toBe(409);
  });

  it('a rejected request returns to rejected and can be resubmitted', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/access_requests', { request_type: 'role_change', requester_name: 'Bob Tech', justification: 'Needs engineer role', site_id: org.siteA });
    const id = c.body.data.id;
    const s = await an.post(`/access/requests/${id}/submit`, {});
    await decide('approver1@opsflow.test', s.body.approval.id, 'reject', 'Insufficient justification');
    expect((await one<any>(`SELECT status FROM access_requests WHERE id = $1`, [id]))!.status).toBe('rejected');
    expect((await an.post(`/access/requests/${id}/submit`, {})).status).toBe(200);
  });
});

// ------------------------------------------------------------------------------------------ Risk management
describe('risk management: safety review → 2-stage acceptance', () => {
  let riskId: string;

  it('safety-relevant risks require a qualified safety review (not by owner) before acceptance', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/risks', {
      title: 'Unpatched SIS controller', statement: 'Exploitation could trip the safety system', category: (await firstRiskCategory()), site_id: org.siteA,
      likelihood: 4, impact: 5, residual_likelihood: 2, residual_impact: 4, safety_impact: 4, owner_id: ids.approver1,
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    riskId = c.body.data.id;
    expect(c.body.data.safety_review_status).toBe('pending');
    // cannot be marked completed or accepted through a plain edit
    expect((await an.patch(`/r/risks/${riskId}`, { safety_review_status: 'completed' })).status).toBe(400);
    expect((await an.patch(`/r/risks/${riskId}`, { status: 'accepted' })).status).toBe(400);

    const req = { rationale: 'Compensating controls reduce exposure to an acceptable level.', expiry: futureDate(90) };
    expect((await an.post(`/risks/${riskId}/request-acceptance`, req)).status).toBe(409); // safety review pending

    // analyst lacks risks:approve; the owner may not review their own risk
    expect((await an.post(`/risks/${riskId}/safety-review`, { notes: 'Looks fine to me overall' })).status).toBe(403);
    expect((await (await login('approver1@opsflow.test')).post(`/risks/${riskId}/safety-review`, { notes: 'Owner reviewing own risk' })).status).toBe(403);
    const sr = await (await login('approver2@opsflow.test')).post(`/risks/${riskId}/safety-review`, { notes: 'SIS bypass analysed with process safety team', outcome: 'confirmed' });
    expect(sr.status).toBe(200);
    expect(sr.body.safety_review_status).toBe('completed');
    expect((await (await login('approver2@opsflow.test')).post(`/risks/${riskId}/safety-review`, { notes: 'Second review attempt here' })).status).toBe(409);
  });

  it('validates acceptance expiry (future, ≤ 12 months)', async () => {
    const an = await login('analyst@opsflow.test');
    const rationale = 'Compensating controls reduce exposure to an acceptable level.';
    expect((await an.post(`/risks/${riskId}/request-acceptance`, { rationale, expiry: futureDate(-1) })).status).toBe(400);
    expect((await an.post(`/risks/${riskId}/request-acceptance`, { rationale, expiry: futureDate(400) })).status).toBe(400);
    expect((await an.post(`/risks/${riskId}/request-acceptance`, { rationale: 'too short', expiry: futureDate(30) })).status).toBe(422);
  });

  it('acceptance needs risk owner + executive (CISO) approval; requester cannot self-approve', async () => {
    const an = await login('analyst@opsflow.test');
    const r = await an.post(`/risks/${riskId}/request-acceptance`, { rationale: 'Compensating controls reduce exposure to an acceptable level.', expiry: futureDate(180), compensatingControls: 'Network isolation' });
    expect(r.status).toBe(200);
    const apId = r.body.approval.id;
    expect(r.body.approval.stages.length).toBe(2);
    expect((await an.post(`/approvals/${apId}/decide`, { action: 'approve' })).status).toBe(403);

    expect((await decide('approver1@opsflow.test', apId)).status).toBe(200);
    // the executive stage requires the CISO role; a change approver is refused
    expect((await decide('approver2@opsflow.test', apId)).status).toBe(403);
    const fin = await decide('ciso@opsflow.test', apId);
    expect(fin.status).toBe(200);
    expect(fin.body.status).toBe('approved');
    const risk = await one<any>(`SELECT status, treatment, accepted_by, acceptance_expiry, acceptance_approval_id FROM risks WHERE id = $1`, [riskId]);
    expect(risk).toMatchObject({ status: 'accepted', treatment: 'accept', accepted_by: ids.ciso, acceptance_approval_id: apId });
    expect(risk!.acceptance_expiry).toBeTruthy();
  });

  it('rejected acceptance returns the risk to open', async () => {
    const an = await login('analyst@opsflow.test');
    const c = await an.post('/r/risks', { title: 'Shared engineering password', statement: 'Shared credentials on HMI', category: (await firstRiskCategory()), site_id: org.siteA, likelihood: 3, impact: 3, residual_likelihood: 2, residual_impact: 2 });
    const id = c.body.data.id;
    const r = await an.post(`/risks/${id}/request-acceptance`, { rationale: 'Low residual risk after monitoring is in place.', expiry: futureDate(60) });
    expect(r.status).toBe(200);
    await decide('approver1@opsflow.test', r.body.approval.id, 'reject', 'Mitigate instead');
    const risk = await one<any>(`SELECT status, treatment FROM risks WHERE id = $1`, [id]);
    expect(risk).toMatchObject({ status: 'open', treatment: 'undecided' });
  });
});

async function firstRiskCategory() {
  const { RISK_CATEGORIES } = await import('../src/resources/defs/governance.js').catch(() => ({} as any));
  if (Array.isArray(RISK_CATEGORIES)) return RISK_CATEGORIES[0];
  const meta = await (await login('analyst@opsflow.test')).get('/meta/resources');
  return meta.body.find((d: any) => d.name === 'risks').fields.category.enum[0];
}
function futureDate(days: number) { return new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10); }

// ------------------------------------------------------------------------------------------ Backup & recovery
describe('backup & recovery: restore test result → restore verified', () => {
  async function backupAndTest(name: string) {
    const eng = await login('engineer@opsflow.test');
    const assetId = await createAsset(org, org.siteA, name);
    const b = await eng.post('/r/backup_records', { asset_id: assetId, backup_type: 'configuration', source: 'Manual export', status: 'succeeded', last_success_at: new Date().toISOString() });
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(b.body.data.restore_status).toBe('not_tested');
    const t = await eng.post('/r/restore_tests', { asset_id: assetId, backup_record_id: b.body.data.id, scheduled_for: futureDate(0) });
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    expect(t.body.data.result).toBe('scheduled');
    return { backupId: b.body.data.id as string, testId: t.body.data.id as string };
  }

  it('a passed restore test (with evidence) marks the backup restore-verified', async () => {
    const eng = await login('engineer@opsflow.test');
    const { backupId, testId } = await backupAndTest('Backup PLC pass');
    expect((await eng.post(`/restore-tests/${testId}/result`, { result: 'passed' })).status).toBe(400); // findings required
    expect((await eng.post(`/restore-tests/${testId}/result`, { result: 'passed', findings: 'Restored to test bench', performed_at: new Date(Date.now() + 86400_000).toISOString() })).status).toBe(400);
    const r = await eng.post(`/restore-tests/${testId}/result`, { result: 'passed', findings: 'Restored to test bench; checksum matched', actual_restore_minutes: 25, environment: 'Test bench' });
    expect(r.status).toBe(200);
    expect(r.body.result).toBe('passed');
    expect(r.body.tester_id).toBe(ids.engineer);
    const rec = await one<any>(`SELECT restore_status, restore_verified_at FROM backup_records WHERE id = $1`, [backupId]);
    expect(rec!.restore_status).toBe('verified');
    expect(rec!.restore_verified_at).toBeTruthy();
    // results are recorded once
    expect((await eng.post(`/restore-tests/${testId}/result`, { result: 'failed', findings: 'Trying to overwrite result' })).status).toBe(409);
  });

  it('a failed restore test marks the backup restore failed and notifies the owner', async () => {
    const eng = await login('engineer@opsflow.test');
    const { backupId, testId } = await backupAndTest('Backup PLC fail');
    await q(`UPDATE backup_records SET owner_id = $2 WHERE id = $1`, [backupId, ids.admin]);
    const r = await eng.post(`/restore-tests/${testId}/result`, { result: 'failed', findings: 'Image corrupt, restore aborted at 40%' });
    expect(r.status).toBe(200);
    expect((await one<any>(`SELECT restore_status FROM backup_records WHERE id = $1`, [backupId]))!.restore_status).toBe('failed');
    const n = await one<any>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'backup'`, [ids.admin]);
    expect(n!.n).toBeGreaterThan(0);
  });

  it('a cancelled test does not verify the backup; viewers cannot record results', async () => {
    const eng = await login('engineer@opsflow.test');
    const { backupId, testId } = await backupAndTest('Backup PLC cancel');
    expect((await (await login('viewer@opsflow.test')).post(`/restore-tests/${testId}/result`, { result: 'passed', findings: 'Viewer attempting result' })).status).toBe(403);
    const r = await eng.post(`/restore-tests/${testId}/result`, { result: 'cancelled' });
    expect(r.status).toBe(200);
    expect((await one<any>(`SELECT restore_status FROM backup_records WHERE id = $1`, [backupId]))!.restore_status).toBe('not_tested');
  });

  it('restore verification cannot be set by a plain edit of a scheduled test without findings', async () => {
    const eng = await login('engineer@opsflow.test');
    const { testId } = await backupAndTest('Backup PLC edit');
    expect((await eng.patch(`/r/restore_tests/${testId}`, { result: 'passed' })).status).toBe(400);
  });
});
