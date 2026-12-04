import crypto from 'node:crypto';
import { q } from '../db/index.js';
import { getSecretById } from '../lib/crypto.js';
import { probe } from './outbound.js';

/** Events actually emitted by the platform today (the UI only offers these). */
export const WEBHOOK_EVENTS: { key: string; label: string; description: string }[] = [
  { key: 'job.completed', label: 'Background job completed', description: 'An export, report, import or other background job finished successfully.' },
  { key: 'job.failed', label: 'Background job failed', description: 'A background job failed after all retry attempts.' },
  { key: 'integration.test_failed', label: 'Integration test failed', description: 'A connection test for an integration did not succeed.' },
  { key: 'collector.enrolled', label: 'Collector enrolled', description: 'A plant collector sent its first heartbeat.' },
  { key: 'collector.degraded', label: 'Collector degraded', description: 'A collector reported a degraded state in its heartbeat.' },
];

export function sign(secret: string, timestamp: string, body: string) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/** Deliver one signed POST. Records the honest outcome on the webhook row. */
export async function deliver(hook: { id: string; org_id: string; url: string; secret_id: string | null }, event: string, data: unknown) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ id: crypto.randomUUID(), event, createdAt: new Date().toISOString(), orgId: hook.org_id, data });
  const secret = hook.secret_id ? await getSecretById(hook.secret_id) : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-OTS-Event': event, 'X-OTS-Timestamp': timestamp };
  if (secret) headers['X-OTS-Signature'] = sign(secret, timestamp, body);
  const r = await probe(hook.url, { method: 'POST', headers, body, timeoutMs: 5000 });
  await q(`UPDATE webhooks SET last_delivery_at = now(), last_status = $2, last_status_code = $3, last_error = $4,
      failure_count = CASE WHEN $2 = 'delivered' THEN 0 ELSE failure_count + 1 END,
      status = CASE WHEN status = 'disabled' THEN status WHEN $2 = 'delivered' THEN 'active' WHEN failure_count + 1 >= 5 THEN 'failing' ELSE status END
     WHERE id = $1`, [hook.id, r.ok ? 'delivered' : 'failed', r.status ?? null, r.ok ? null : r.message]);
  return r;
}

/** Fan an event out to every active subscribed webhook of the organisation (fire-and-forget). */
export async function emitWebhookEvent(orgId: string, event: string, data: unknown) {
  const hooks = await q<any>(`SELECT id, org_id, url, secret_id FROM webhooks WHERE org_id = $1 AND status <> 'disabled' AND $2 = ANY(events)`, [orgId, event]).catch(() => []);
  for (const h of hooks) deliver(h, event, data).catch(() => {});
}
