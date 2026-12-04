import { q } from '../db/index.js';
import { enqueue } from '../jobs/queue.js';
import { expireApprovals } from './approvals.js';
import { snapshotOrg } from './metrics.js';

let lastSnapshotDay = '';
let lastSweep = 0;

/** Periodic housekeeping invoked by the worker loop (every ~5s; each task self-throttles). */
export const periodicTasks: (() => Promise<unknown>)[] = [
  // Daily KPI snapshots
  async () => {
    const day = new Date().toISOString().slice(0, 10);
    if (day === lastSnapshotDay) return;
    lastSnapshotDay = day;
    for (const o of await q<{ id: string }>(`SELECT id FROM organizations WHERE status = 'active'`)) await snapshotOrg(o.id).catch((e) => console.error('[snapshot]', e.message));
  },
  // Every minute: approval expiry, scheduled reports, link expiry, stale collectors, exception & suppression expiry
  async () => {
    if (Date.now() - lastSweep < 60_000) return;
    lastSweep = Date.now();
    await expireApprovals();
    const due = await q<any>(`SELECT * FROM report_schedules WHERE status IN ('active','failing') AND next_run_at <= now()`);
    for (const s of due) {
      await q(`UPDATE report_schedules SET next_run_at = NULL WHERE id = $1`, [s.id]); // re-computed by the job
      await enqueue({ orgId: s.org_id, userId: s.owner_id, type: 'scheduled_report', title: `Scheduled report: ${s.name}`, payload: { scheduleId: s.id } });
    }
    await q(`UPDATE alerts SET status = 'acknowledged', suppressed_until = NULL WHERE status = 'suppressed' AND suppressed_until < now()`);
    await q(`UPDATE vuln_exceptions SET status = 'expired' WHERE status = 'approved' AND expires_at < current_date`);
    await q(`UPDATE vulnerabilities v SET status = 'open' WHERE status = 'risk_accepted' AND NOT EXISTS (SELECT 1 FROM vuln_exceptions e WHERE e.vulnerability_id = v.id AND e.status = 'approved')`);
    await q(`UPDATE access_requests SET status = 'expired' WHERE status IN ('approved','active') AND ends_at < now()`);
    await q(`UPDATE collectors SET status = 'offline' WHERE status IN ('online','degraded') AND NOT is_demo AND last_heartbeat < now() - interval '15 minutes'`);
    await q(`UPDATE evidence SET status = 'expired' WHERE status IN ('current','expiring') AND valid_until < current_date`);
    await q(`UPDATE evidence SET status = 'expiring' WHERE status = 'current' AND valid_until < current_date + 30`);
  },
];
