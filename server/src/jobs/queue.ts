import { one, q } from '../db/index.js';
import { publish } from '../lib/events.js';

export interface JobCtx {
  job: any;
  progress: (pct: number, note?: string) => Promise<void>;
  isCancelled: () => Promise<boolean>;
}
type Handler = (ctx: JobCtx) => Promise<Record<string, unknown> | void>;
const handlers = new Map<string, Handler>();
export const registerJob = (type: string, fn: Handler) => handlers.set(type, fn);

export class JobCancelled extends Error { constructor() { super('Cancelled by user'); } }

export async function enqueue(input: { orgId: string | null; userId?: string | null; type: string; title: string; payload: unknown; runAfter?: Date }) {
  const row = await one<any>(
    `INSERT INTO jobs (org_id, user_id, type, title, payload, run_after) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [input.orgId, input.userId ?? null, input.type, input.title, JSON.stringify(input.payload ?? {}), input.runAfter ?? new Date()],
  );
  emit(row);
  kick();
  return row;
}

function emit(job: any) {
  if (!job.org_id) return;
  publish({ orgId: job.org_id, userId: job.user_id ?? undefined, type: 'job', data: { id: job.id, status: job.status, progress: job.progress, title: job.title, type: job.type, error: job.error } });
}

let running = 0;
const CONCURRENCY = 2;
let timer: NodeJS.Timeout | null = null;
let stopped = false;

async function claim() {
  // Atomic claim; SKIP LOCKED makes this safe with multiple worker processes on PostgreSQL.
  return one<any>(
    `UPDATE jobs SET status = 'running', started_at = now(), attempts = attempts + 1
     WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_after <= now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING *`,
  );
}

async function runOne(job: any) {
  const h = handlers.get(job.type);
  const ctx: JobCtx = {
    job,
    progress: async (pct, note) => {
      const row = await one<any>(`UPDATE jobs SET progress = $2 WHERE id = $1 RETURNING *`, [job.id, Math.max(0, Math.min(100, Math.round(pct)))]);
      if (row) emit({ ...row, note });
    },
    isCancelled: async () => !!(await one<any>(`SELECT cancel_requested FROM jobs WHERE id = $1`, [job.id]))?.cancel_requested,
  };
  emit(job);
  try {
    if (!h) throw new Error(`No handler for job type ${job.type}`);
    const result = await h(ctx);
    const row = await one<any>(`UPDATE jobs SET status = 'completed', progress = 100, result = $2, finished_at = now() WHERE id = $1 RETURNING *`,
      [job.id, JSON.stringify(result ?? {})]);
    emit(row);
  } catch (e: any) {
    const cancelled = e instanceof JobCancelled;
    const retry = !cancelled && job.attempts < job.max_attempts && !e?.permanent;
    const row = await one<any>(
      `UPDATE jobs SET status = $2, error = $3, finished_at = CASE WHEN $2 = 'queued' THEN NULL ELSE now() END,
         run_after = now() + ($4 || ' seconds')::interval WHERE id = $1 RETURNING *`,
      [job.id, cancelled ? 'cancelled' : retry ? 'queued' : 'failed', String(e?.message ?? e).slice(0, 2000), String(10 * job.attempts)],
    );
    emit(row);
  }
}

async function tick() {
  if (stopped) return;
  while (running < CONCURRENCY) {
    const job = await claim().catch(() => null);
    if (!job) break;
    running++;
    runOne(job).finally(() => { running--; kick(); });
  }
}

export function kick() { setImmediate(() => tick().catch(() => {})); }

export function startWorker(periodicTasks: (() => Promise<unknown>)[] = []) {
  stopped = false;
  // Recover jobs left running by a crashed process.
  q(`UPDATE jobs SET status = 'queued' WHERE status = 'running' AND started_at < now() - interval '15 minutes'`).catch(() => {});
  timer = setInterval(() => {
    tick().catch(() => {});
    for (const t of periodicTasks) t().catch((e) => console.error('[periodic]', e.message));
  }, 5000);
  kick();
}

export function stopWorker() { stopped = true; if (timer) clearInterval(timer); }

export async function cancelJob(orgId: string, id: string) {
  const row = await one<any>(
    `UPDATE jobs SET cancel_requested = true, status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
       finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
     WHERE id = $1 AND org_id = $2 AND status IN ('queued','running') RETURNING *`, [id, orgId]);
  if (row) emit(row);
  return row;
}

export async function retryJob(orgId: string, id: string) {
  const row = await one<any>(
    `UPDATE jobs SET status = 'queued', attempts = 0, error = NULL, cancel_requested = false, progress = 0, run_after = now(), finished_at = NULL
     WHERE id = $1 AND org_id = $2 AND status IN ('failed','cancelled') RETURNING *`, [id, orgId]);
  if (row) { emit(row); kick(); }
  return row;
}
