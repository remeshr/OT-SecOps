import { subscribe } from '../lib/events.js';
import { emitWebhookEvent } from '../services/webhooks.js';

/** Bridge background-job lifecycle events from the in-process bus to outbound webhooks. */
const seen = new Map<string, string>();
subscribe((e) => {
  if (e.type !== 'job') return;
  const d = e.data as { id?: string; status?: string; title?: string; type?: string; error?: string };
  if (!d.id || (d.status !== 'completed' && d.status !== 'failed')) return;
  if (seen.get(d.id) === d.status) return; // the bus may repeat the terminal event
  seen.set(d.id, d.status);
  if (seen.size > 5000) seen.delete(seen.keys().next().value!);
  emitWebhookEvent(e.orgId, d.status === 'completed' ? 'job.completed' : 'job.failed', { jobId: d.id, type: d.type, title: d.title, error: d.error ?? null }).catch(() => {});
});
