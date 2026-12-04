import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth, siteClause } from '../auth/context.js';
import { config } from '../config.js';
import { one, q } from '../db/index.js';
import { audit, notify, usersWithPermission } from '../lib/audit.js';
import { getSetting, NOTIFICATION_EVENTS } from '../services/settings.js';

const EVENT_LABELS: Record<string, string> = {
  critical_alert: 'Critical alerts', high_alert: 'High-severity alerts', incident_opened: 'Incident opened or escalated',
  approval_required: 'Approval required from me', approval_decided: 'Decision on my requests', task_assigned: 'Task assigned to me',
  task_overdue: 'My tasks overdue', vulnerability_kev: 'Known-exploited vulnerability on my assets', backup_failure: 'Backup failures',
  restore_test_overdue: 'Restore tests overdue', collector_offline: 'Collector offline', integration_error: 'Integration errors',
  report_ready: 'Scheduled report delivered', export_ready: 'Export ready to download', security_account: 'Account security (sign-in, MFA, password)',
  access_review_due: 'Access review due',
};

const routes: FastifyPluginAsync = async (app) => {
  /** Personal work: tasks assigned to me, approvals awaiting my decision, and requests I raised. */
  app.get('/me/work', async (req) => {
    const a = requireAuth(req);
    const tasks = a.permissions.has('tasks:read') ? await q(`SELECT id, ref, title, type, priority, status, due_date, site_id, updated_at FROM tasks
      WHERE org_id = $1 AND owner_id = $2 AND status NOT IN ('done','cancelled') ORDER BY due_date NULLS LAST, priority LIMIT 200`, [a.orgId, a.userId]) : [];
    const p: unknown[] = [a.orgId, a.userId];
    const pending = await q<any>(`SELECT t.id, t.ref, t.subject_type, t.subject_id, t.subject_ref, t.title, t.summary, t.stages, t.current_stage, t.expires_at, t.created_at,
      t.site_id, u.name AS requested_by_name FROM approvals t LEFT JOIN users u ON u.id = t.requested_by
      WHERE t.org_id = $1 AND t.status = 'pending' AND t.requested_by IS DISTINCT FROM $2 AND ${siteClause(a, 't.site_id', p)} ORDER BY t.expires_at NULLS LAST LIMIT 300`, p);
    const awaiting = pending.filter((ap) => {
      const s = ap.stages?.[ap.current_stage];
      if (!s || s.status !== 'pending') return false;
      if (s.delegatedTo) return s.delegatedTo === a.userId;
      if (s.approverId) return s.approverId === a.userId;
      if (s.role && s.role !== a.roleKey) return false;
      return a.permissions.has(s.permission);
    }).map(({ stages, current_stage, ...r }) => ({ ...r, stage_name: stages?.[current_stage]?.name, stage_number: current_stage + 1, stage_count: stages?.length ?? 0 }));
    const requests = await q(`SELECT t.id, t.ref, t.subject_type, t.subject_id, t.title, t.status, t.current_stage, jsonb_array_length(t.stages) AS stage_count,
      (t.stages -> t.current_stage ->> 'name') AS stage_name, t.created_at, t.decided_at, t.expires_at FROM approvals t WHERE t.org_id = $1 AND t.requested_by = $2 ORDER BY t.created_at DESC LIMIT 100`, [a.orgId, a.userId]);
    const mentions = await q(`SELECT id, kind, title, body, link, severity, read_at, created_at FROM notifications WHERE org_id = $1 AND user_id = $2
      AND (kind ILIKE '%mention%' OR kind ILIKE '%comment%' OR kind ILIKE '%assign%') ORDER BY created_at DESC LIMIT 50`, [a.orgId, a.userId]);
    return { tasks, awaiting, requests, mentions, canReadTasks: a.permissions.has('tasks:read') };
  });

  /** Notification catalogue for personal preferences, including organisation-mandated events (locked). */
  app.get('/me/notification-policy', async (req) => {
    const a = requireAuth(req);
    const s = await getSetting<any>(a.orgId, 'notifications');
    const mandatory: string[] = s.mandatory ?? [];
    return {
      events: NOTIFICATION_EVENTS.map((k) => ({
        key: k, label: EVENT_LABELS[k] ?? k, mandatory: mandatory.includes(k),
        routedToMyRole: Object.prototype.hasOwnProperty.call(s.routing ?? {}, k) ? (s.routing[k] as string[]).includes(a.roleKey) : null,
        orgChannels: s.channels?.[k] ?? ['in_app'],
      })),
      digest: s.digest ?? 'daily',
    };
  });

  /** Raise a support request: notifies organisation administrators and records an audit event. */
  app.post('/help/support', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) => {
    const a = requireAuth(req);
    const b = z.object({
      category: z.enum(['access', 'bug', 'data', 'integration', 'question', 'other']),
      subject: z.string().trim().min(4).max(160),
      message: z.string().trim().min(10).max(5000),
      urgency: z.enum(['low', 'normal', 'high']).default('normal'),
      diagnostics: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).optional(),
      page: z.string().max(300).optional(),
    }).parse(req.body);
    const admins = (await usersWithPermission(a.orgId, 'admin:admin')).filter((id) => id !== a.userId);
    const targets = admins.length ? admins : [a.userId];
    await notify(a.orgId, targets, {
      kind: 'support_request', title: `Support request from ${a.name}: ${b.subject}`,
      body: `${b.category} · ${b.urgency} urgency\n\n${b.message}`.slice(0, 2000), link: `/admin/users/${a.userId}`,
      severity: b.urgency === 'high' ? 'high' : b.urgency === 'low' ? 'low' : 'medium',
    });
    await audit(a, { action: 'support.request', targetType: 'support_request', targetLabel: b.subject, changes: { category: b.category, urgency: b.urgency, page: b.page, diagnostics: b.diagnostics } });
    return { ok: true, notified: admins.length, message: admins.length ? `Sent to ${admins.length} administrator${admins.length === 1 ? '' : 's'} of ${a.orgName}.` : 'No other administrator exists; the request was recorded in the audit log.' };
  });

  app.get('/help/about', async (req) => {
    const a = requireAuth(req);
    const org = await one<any>(`SELECT setup_completed, created_at FROM organizations WHERE id = $1`, [a.orgId]);
    return { version: config.version, demo: a.isDemo, orgCreatedAt: org?.created_at ?? null, setupCompleted: !!org?.setup_completed };
  });
};

export default routes;
