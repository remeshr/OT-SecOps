import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { assertSiteAccess, requirePerm, siteClause } from '../auth/context.js';
import { config } from '../config.js';
import { one, q, tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { getSecretById, putSecret, randomToken, sha256 } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { allResources, getResource, getResourceRow } from '../resources/engine.js';
import { assertSafeUrl, probe } from '../services/outbound.js';
import { deliver, emitWebhookEvent, WEBHOOK_EVENTS } from '../services/webhooks.js';

/** Latest collector release published by this platform version (collectors report their version in heartbeats). */
export const LATEST_COLLECTOR_VERSION = config.version;

const CATEGORY = ['ot_sensor', 'siem', 'firewall', 'vendor', 'backup', 'itsm', 'webhook', 'threat_intel', 'identity', 'remote_access'] as const;
const httpsUrl = z.string().trim().url().refine((u) => u.startsWith('https://'), 'Only HTTPS endpoints are supported');

async function loadIntegration(orgId: string, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw notFound('Integration not found');
  const row = await one<any>(`SELECT i.*, s.hint AS secret_hint, coalesce(s.rotated_at, s.created_at) AS secret_updated_at,
    (SELECT row_to_json(x) FROM (SELECT level, kind, message, at FROM integration_events e WHERE e.integration_id = i.id AND e.kind = 'test' ORDER BY at DESC LIMIT 1) x) AS last_test
    FROM integrations i LEFT JOIN secrets s ON s.id = i.secret_id WHERE i.id = $1 AND i.org_id = $2`, [id, orgId]);
  if (!row) throw notFound('Integration not found');
  return row;
}

function publicIntegration(r: any) {
  const { secret_id, secret_hint, secret_updated_at, ...rest } = r;
  return { ...rest, credentials: secret_id ? { configured: true, hint: secret_hint, updatedAt: secret_updated_at } : { configured: false } };
}

async function event(orgId: string, integrationId: string, level: 'info' | 'warning' | 'error', kind: string, message: string) {
  await q(`INSERT INTO integration_events (org_id, integration_id, level, kind, message) VALUES ($1,$2,$3,$4,$5)`, [orgId, integrationId, level, kind, message.slice(0, 1000)]);
}

async function storeCredentials(orgId: string, integrationId: string, fields: Record<string, string>) {
  const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim()]));
  if (!Object.keys(clean).length) throw unprocessable('Enter at least one credential value');
  const primary = clean.apiKey ?? clean.token ?? clean.password ?? clean.clientSecret ?? Object.values(clean)[0];
  const id = await putSecret(orgId, `integration:${integrationId}`, JSON.stringify(clean));
  await q(`UPDATE secrets SET hint = $2 WHERE id = $1`, [id, primary.length <= 4 ? '••••' : `••••${primary.slice(-4)}`]);
  return id;
}

const credentialFields = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/), z.string().max(4000)).refine((o) => Object.keys(o).length <= 10, 'Too many fields');

const routes: FastifyPluginAsync = async (app) => {
  // ------------------------------------------------------------------ Catalogue & detail
  app.get('/integrations', async (req) => {
    const a = requirePerm(req, 'integrations:read');
    const { category } = req.query as { category?: string };
    if (category && !CATEGORY.includes(category as any)) throw badRequest('Unknown category');
    const rows = await q<any>(`SELECT i.*, s.hint AS secret_hint, coalesce(s.rotated_at, s.created_at) AS secret_updated_at,
      (SELECT count(*) FROM integration_events e WHERE e.integration_id = i.id AND e.level = 'error' AND e.at > now() - interval '7 days')::int AS errors_7d,
      (SELECT row_to_json(x) FROM (SELECT level, kind, message, at FROM integration_events e WHERE e.integration_id = i.id AND e.kind = 'test' ORDER BY at DESC LIMIT 1) x) AS last_test
      FROM integrations i LEFT JOIN secrets s ON s.id = i.secret_id WHERE i.org_id = $1 ${category ? 'AND i.category = $2' : ''}
      ORDER BY CASE i.support_level WHEN 'supported' THEN 0 WHEN 'beta' THEN 1 WHEN 'demo' THEN 2 ELSE 3 END, i.name`, category ? [a.orgId, category] : [a.orgId]);
    return rows.map(publicIntegration);
  });

  app.get('/integrations/summary', async (req) => {
    const a = requirePerm(req, 'integrations:read');
    const byCat = await q(`SELECT category, count(*)::int AS total, count(*) FILTER (WHERE status = 'connected')::int AS connected,
      count(*) FILTER (WHERE status IN ('error','degraded'))::int AS failing FROM integrations WHERE org_id = $1 GROUP BY category`, [a.orgId]);
    const p: unknown[] = [a.orgId];
    const col = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'online')::int AS online, count(*) FILTER (WHERE status IN ('offline','degraded'))::int AS attention,
      count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*) FILTER (WHERE update_status = 'available')::int AS updates FROM collectors t WHERE org_id = $1 AND ${siteClause(a, 't.site_id', p)}`, p);
    const hooks = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'failing')::int AS failing FROM webhooks WHERE org_id = $1`, [a.orgId]);
    return { categories: byCat, collectors: col, webhooks: hooks };
  });

  // ------------------------------------------------------------------ API catalogue (documentation page)
  app.get('/integrations/api-catalog', async (req) => {
    const a = requirePerm(req, 'integrations:read');
    return {
      base: '/api/v1',
      version: config.version,
      resources: allResources().filter((d) => a.permissions.has(`${d.module}:read`)).map((d) => ({
        name: d.name, plural: d.plural, module: d.module, create: !!d.create, update: !!d.update, remove: !!d.remove,
        fields: Object.entries(d.fields).filter(([, f]) => !f.sensitive).map(([k, f]) => ({ key: k, label: f.label, type: f.type, filter: !!f.filter, sort: f.sort !== false, write: !!f.write })),
      })),
      webhookEvents: WEBHOOK_EVENTS,
    };
  });

  // ------------------------------------------------------------------ Webhooks (before /:id so static paths win)
  app.get('/integrations/webhooks', async (req) => {
    const a = requirePerm(req, 'integrations:read');
    const rows = await q<any>(`SELECT w.id, w.name, w.description, w.url, w.events, w.status, w.last_delivery_at, w.last_status, w.last_status_code, w.last_error, w.failure_count,
      w.created_at, w.updated_at, (w.secret_id IS NOT NULL) AS signed, s.hint AS secret_hint, u.name AS created_by_name
      FROM webhooks w LEFT JOIN secrets s ON s.id = w.secret_id LEFT JOIN users u ON u.id = w.created_by WHERE w.org_id = $1 ORDER BY w.name`, [a.orgId]);
    return { data: rows, events: WEBHOOK_EVENTS };
  });

  const hookBody = z.object({
    name: z.string().trim().min(2).max(80),
    url: httpsUrl,
    events: z.array(z.string()).min(1).max(WEBHOOK_EVENTS.length),
    description: z.string().trim().max(300).optional(),
  });
  const checkEvents = (events: string[]) => {
    const bad = events.filter((e) => !WEBHOOK_EVENTS.some((w) => w.key === e));
    if (bad.length) throw unprocessable(`Unknown events: ${bad.join(', ')}`);
  };
  const checkUrl = async (url: string) => {
    try { await assertSafeUrl(url); } catch (e: any) { throw unprocessable(e.message, { fields: { url: e.message } }); }
  };

  app.post('/integrations/webhooks', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const b = hookBody.parse(req.body);
    checkEvents(b.events);
    await checkUrl(b.url);
    const secret = `whsec_${randomToken(24)}`;
    const id = await tx(async (db) => {
      const row = (await db.query<any>(`INSERT INTO webhooks (org_id, name, description, url, events, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [a.orgId, b.name, b.description ?? null, b.url, [...new Set(b.events)], a.userId]))[0];
      const sid = await putSecret(a.orgId, `webhook:${row.id}`, secret, db);
      await db.query(`UPDATE webhooks SET secret_id = $2 WHERE id = $1`, [row.id, sid]);
      await audit(a, { action: 'webhook.create', targetType: 'webhook', targetId: row.id, targetLabel: b.name, changes: { url: b.url, events: b.events } }, db);
      return row.id as string;
    });
    return { id, secret };
  });

  app.patch('/integrations/webhooks/:id', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const b = hookBody.partial().extend({ status: z.enum(['active', 'disabled']).optional() }).parse(req.body);
    const w = await one<any>(`SELECT * FROM webhooks WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!w) throw notFound('Webhook not found');
    if (b.events) checkEvents(b.events);
    if (b.url) await checkUrl(b.url);
    await q(`UPDATE webhooks SET name = $3, description = $4, url = $5, events = $6, status = $7, failure_count = CASE WHEN $7 = 'active' THEN 0 ELSE failure_count END, updated_at = now() WHERE id = $1 AND org_id = $2`,
      [id, a.orgId, b.name ?? w.name, b.description ?? w.description, b.url ?? w.url, b.events ? [...new Set(b.events)] : w.events, b.status ?? (w.status === 'failing' ? 'failing' : w.status)]);
    await audit(a, { action: 'webhook.update', targetType: 'webhook', targetId: id, targetLabel: b.name ?? w.name, changes: b });
    return { ok: true };
  });

  app.delete('/integrations/webhooks/:id', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const w = await one<any>(`DELETE FROM webhooks WHERE id = $1 AND org_id = $2 RETURNING name, secret_id`, [id, a.orgId]);
    if (!w) throw notFound('Webhook not found');
    if (w.secret_id) await q(`DELETE FROM secrets WHERE id = $1 AND org_id = $2`, [w.secret_id, a.orgId]);
    await audit(a, { action: 'webhook.delete', targetType: 'webhook', targetId: id, targetLabel: w.name });
    return { ok: true };
  });

  app.post('/integrations/webhooks/:id/rotate-secret', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const w = await one<any>(`SELECT * FROM webhooks WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!w) throw notFound('Webhook not found');
    const secret = `whsec_${randomToken(24)}`;
    const sid = await putSecret(a.orgId, `webhook:${id}`, secret);
    await q(`UPDATE webhooks SET secret_id = $2, updated_at = now() WHERE id = $1`, [id, sid]);
    await audit(a, { action: 'webhook.rotate_secret', targetType: 'webhook', targetId: id, targetLabel: w.name });
    return { secret };
  });

  app.post('/integrations/webhooks/:id/test', async (req) => {
    const a = requirePerm(req, 'integrations:write');
    const { id } = req.params as { id: string };
    const w = await one<any>(`SELECT id, org_id, url, secret_id, name FROM webhooks WHERE id = $1 AND org_id = $2`, [id, a.orgId]);
    if (!w) throw notFound('Webhook not found');
    const r = await deliver(w, 'webhook.test', { message: 'Test delivery from OT Security Operations', requestedBy: a.name });
    await audit(a, { action: 'webhook.test', targetType: 'webhook', targetId: id, targetLabel: w.name, outcome: r.ok ? 'success' : 'failure', changes: { status: r.status } });
    return { ok: r.ok, status: r.status ?? null, ms: r.ms, message: r.ok ? `Delivered — the receiver answered HTTP ${r.status} in ${r.ms} ms.` : r.message };
  });

  // ------------------------------------------------------------------ Integration detail & lifecycle
  app.get('/integrations/:id', async (req) => {
    const a = requirePerm(req, 'integrations:read');
    const { id } = req.params as { id: string };
    const row = await loadIntegration(a.orgId, id);
    const events = await q(`SELECT id, level, kind, message, at FROM integration_events WHERE integration_id = $1 AND org_id = $2 ORDER BY at DESC LIMIT 100`, [id, a.orgId]);
    const history = await q(`SELECT id, action, actor_label, outcome, at, changes FROM audit_events WHERE org_id = $1 AND target_id = $2 ORDER BY at DESC LIMIT 50`, [a.orgId, id]);
    return { data: publicIntegration(row), events, history };
  });

  app.patch('/integrations/:id', async (req) => {
    const a = requirePerm(req, 'integrations:write');
    const { id } = req.params as { id: string };
    const row = await loadIntegration(a.orgId, id);
    if (row.support_level === 'unsupported') throw forbidden('This integration is not available in this release');
    const b = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      config: z.object({ url: z.union([httpsUrl, z.literal('')]).optional() }).catchall(z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).optional(),
      scope: z.record(z.string(), z.any()).optional(),
      data_mapping: z.record(z.string(), z.any()).optional(),
      sync_frequency_minutes: z.number().int().min(5).max(10_080).nullable().optional(),
    }).parse(req.body);
    if (JSON.stringify(b.scope ?? {}).length > 20_000 || JSON.stringify(b.data_mapping ?? {}).length > 50_000) throw badRequest('Scope or mapping is too large');
    for (const k of Object.keys(b.config ?? {})) if (/(pass|secret|token|key|credential)/i.test(k)) throw unprocessable(`"${k}" looks like a credential. Store credentials in the Credentials step; they are encrypted and never shown again.`);
    if (b.config?.url) await assertSafeUrl(b.config.url).catch((e) => { throw unprocessable(e.message, { fields: { url: e.message } }); });
    await q(`UPDATE integrations SET name = coalesce($3, name), config = coalesce($4, config), scope = coalesce($5, scope), data_mapping = coalesce($6, data_mapping),
      sync_frequency_minutes = CASE WHEN $7::boolean THEN $8 ELSE sync_frequency_minutes END, updated_at = now() WHERE id = $1 AND org_id = $2`,
      [id, a.orgId, b.name ?? null, b.config ? JSON.stringify(b.config) : null, b.scope ? JSON.stringify(b.scope) : null, b.data_mapping ? JSON.stringify(b.data_mapping) : null,
        'sync_frequency_minutes' in b, b.sync_frequency_minutes ?? null]);
    await event(a.orgId, id, 'info', 'config_change', `Configuration updated by ${a.name}: ${Object.keys(b).join(', ')}`);
    await audit(a, { action: 'integration.configure', targetType: 'integrations', targetId: id, targetLabel: row.name, changes: b });
    return publicIntegration(await loadIntegration(a.orgId, id));
  });

  app.put('/integrations/:id/credentials', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const row = await loadIntegration(a.orgId, id);
    if (row.support_level === 'unsupported') throw forbidden('This integration is not available in this release');
    const { fields } = z.object({ fields: credentialFields }).parse(req.body);
    const sid = await storeCredentials(a.orgId, id, fields);
    await q(`UPDATE integrations SET secret_id = $3, credential_rotated_at = coalesce(credential_rotated_at, now()), updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId, sid]);
    await event(a.orgId, id, 'info', 'credential_rotation', `Credentials stored by ${a.name} (${Object.keys(fields).join(', ')})`);
    await audit(a, { action: 'integration.credentials_set', targetType: 'integrations', targetId: id, targetLabel: row.name, changes: { fields: Object.keys(fields) } });
    return publicIntegration(await loadIntegration(a.orgId, id));
  });

  app.post('/integrations/:id/rotate', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const row = await loadIntegration(a.orgId, id);
    if (!row.secret_id) throw badRequest('No credentials are stored yet. Configure credentials first.');
    const { fields, reason } = z.object({ fields: credentialFields, reason: z.string().max(300).optional() }).parse(req.body);
    const sid = await storeCredentials(a.orgId, id, fields);
    await q(`UPDATE integrations SET secret_id = $3, credential_rotated_at = now(), updated_at = now() WHERE id = $1 AND org_id = $2`, [id, a.orgId, sid]);
    await event(a.orgId, id, 'info', 'credential_rotation', `Credentials rotated by ${a.name}${reason ? `: ${reason}` : ''}`);
    await audit(a, { action: 'integration.credentials_rotate', targetType: 'integrations', targetId: id, targetLabel: row.name, changes: { fields: Object.keys(fields), reason } });
    return publicIntegration(await loadIntegration(a.orgId, id));
  });

  async function runTest(a: any, row: any) {
    if (row.support_level === 'unsupported') throw forbidden('This integration is not available in this release, so it cannot be tested.');
    const url = String(row.config?.url ?? '').trim();
    let result: { ok: boolean; simulated: boolean; message: string; status?: number; ms?: number };
    if (!url) {
      if (a.isDemo || row.support_level === 'demo') result = { ok: true, simulated: true, message: 'Simulated test — demonstration connector, no live system was contacted.' };
      else result = { ok: false, simulated: false, message: 'No endpoint URL is configured. Add the connection URL first.' };
    } else {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (row.secret_id) {
        try {
          const creds = JSON.parse((await getSecretById(row.secret_id)) ?? '{}');
          const tokenValue = creds.token ?? creds.apiKey;
          if (tokenValue) headers.Authorization = `Bearer ${tokenValue}`;
          else if (creds.username && creds.password) headers.Authorization = `Basic ${Buffer.from(`${creds.username}:${creds.password}`).toString('base64')}`;
        } catch { /* unreadable credentials: test reachability only */ }
      }
      const r = await probe(url, { headers });
      if (r.ok) result = { ok: true, simulated: false, status: r.status, ms: r.ms, message: `Connected: ${url} answered HTTP ${r.status} in ${r.ms} ms.` };
      else if (r.reachable && (r.status === 401 || r.status === 403)) result = { ok: false, simulated: false, status: r.status, ms: r.ms, message: `Reachable, but the endpoint rejected the credentials (HTTP ${r.status}).` };
      else result = { ok: false, simulated: false, status: r.status, ms: r.ms, message: r.message };
    }
    await event(a.orgId, row.id, result.ok ? 'info' : 'error', 'test', `${result.simulated ? '[Simulated] ' : ''}${result.message}`);
    if (['connected', 'degraded', 'error'].includes(row.status)) {
      await q(`UPDATE integrations SET status = $3, error_count = CASE WHEN $4::boolean THEN 0 ELSE error_count + 1 END, updated_at = now() WHERE id = $1 AND org_id = $2`,
        [row.id, a.orgId, result.ok ? 'connected' : 'error', result.ok]);
    } else if (!result.ok) {
      await q(`UPDATE integrations SET error_count = error_count + 1 WHERE id = $1`, [row.id]);
    }
    if (!result.ok) emitWebhookEvent(a.orgId, 'integration.test_failed', { integrationId: row.id, name: row.name, message: result.message }).catch(() => {});
    await audit(a, { action: 'integration.test', targetType: 'integrations', targetId: row.id, targetLabel: row.name, outcome: result.ok ? 'success' : 'failure', changes: { simulated: result.simulated, status: result.status } });
    return { ...result, at: new Date().toISOString() };
  }

  app.post('/integrations/:id/test', async (req) => {
    const a = requirePerm(req, 'integrations:write');
    const { id } = req.params as { id: string };
    return runTest(a, await loadIntegration(a.orgId, id));
  });

  app.post('/integrations/:id/retry', async (req) => {
    const a = requirePerm(req, 'integrations:write');
    const { id } = req.params as { id: string };
    const row = await loadIntegration(a.orgId, id);
    if (row.status === 'disabled' || row.status === 'not_configured') throw badRequest('Enable the integration before retrying');
    const r = await runTest(a, row);
    return { ...r, status: r.ok ? 'connected' : 'error' };
  });

  app.post('/integrations/:id/enable', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const row = await loadIntegration(a.orgId, id);
    if (row.support_level === 'unsupported') throw forbidden('This integration is not available in this release');
    const okTest = await one<any>(`SELECT message FROM integration_events WHERE integration_id = $1 AND kind = 'test' AND level = 'info' AND at > now() - interval '24 hours' ORDER BY at DESC LIMIT 1`, [id]);
    if (!okTest) throw conflict('Run a successful connection test (within the last 24 hours) before enabling.');
    const simulated = String(okTest.message).startsWith('[Simulated]');
    if (simulated && !a.isDemo && row.support_level !== 'demo') throw conflict('A real connection test is required before enabling a live integration.');
    await q(`UPDATE integrations SET status = 'connected', error_count = 0, updated_at = now() WHERE id = $1`, [id]);
    await event(a.orgId, id, 'info', 'config_change', `Enabled by ${a.name}${simulated ? ' (demonstration — not live)' : ''}`);
    await audit(a, { action: 'integration.enable', targetType: 'integrations', targetId: id, targetLabel: row.name, changes: { simulated } });
    return publicIntegration(await loadIntegration(a.orgId, id));
  });

  app.post('/integrations/:id/disable', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const row = await loadIntegration(a.orgId, id);
    const { reason } = z.object({ reason: z.string().max(300).optional() }).parse(req.body ?? {});
    await q(`UPDATE integrations SET status = 'disabled', updated_at = now() WHERE id = $1`, [id]);
    await event(a.orgId, id, 'warning', 'config_change', `Disabled by ${a.name}${reason ? `: ${reason}` : ''}`);
    await audit(a, { action: 'integration.disable', targetType: 'integrations', targetId: id, targetLabel: row.name, changes: { reason } });
    return publicIntegration(await loadIntegration(a.orgId, id));
  });

  // ------------------------------------------------------------------ Collectors
  app.post('/collectors', async (req) => {
    const a = requirePerm(req, 'integrations:write');
    const b = z.object({
      name: z.string().trim().min(2).max(120),
      site_id: z.string().uuid(),
      mode: z.enum(['passive', 'active_capable']).default('passive'),
      protocols: z.array(z.string().trim().min(1).max(40)).max(40).default([]),
      scope: z.array(z.string().trim().min(1).max(80)).max(200).default([]),
      connectivity: z.enum(['outbound', 'offline_import']).default('outbound'),
    }).parse(req.body);
    if (!(await one(`SELECT 1 FROM sites WHERE id = $1 AND org_id = $2`, [b.site_id, a.orgId]))) throw unprocessable('Site not found', { fields: { site_id: 'Unknown site' } });
    assertSiteAccess(a, b.site_id);
    const token = `otc_${randomToken(32)}`;
    const row = await one<any>(`INSERT INTO collectors (org_id, site_id, name, mode, protocols, scope, connectivity, status, latest_version, enrollment_token_hash, token_issued_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9, now()) RETURNING id, name`,
      [a.orgId, b.site_id, b.name, b.mode, b.protocols, b.scope, b.connectivity, LATEST_COLLECTOR_VERSION, sha256(token)]);
    await audit(a, { action: 'collector.register', targetType: 'collectors', targetId: row.id, targetLabel: b.name, changes: { ...b } });
    return { id: row.id, name: row.name, token, heartbeatUrl: `${config.appOrigin.replace(/\/+$/, '')}/api/v1/collectors/heartbeat` };
  });

  app.get('/collectors/:id', async (req) => {
    const a = requirePerm(req, 'integrations:read');
    const { id } = req.params as { id: string };
    const row = await getResourceRow(getResource('collectors'), a, id);
    const extra = await one<any>(`SELECT token_issued_at, last_heartbeat_ip, heartbeat_stats, (enrollment_token_hash IS NOT NULL) AS has_token FROM collectors WHERE id = $1`, [id]);
    const jobs = await q(`SELECT id, ref, kind, status, started_at, finished_at, summary FROM discovery_jobs WHERE org_id = $1 AND collector_id = $2 ORDER BY created_at DESC LIMIT 20`, [a.orgId, id]);
    const obs = await one(`SELECT count(*)::int AS n7d, count(DISTINCT asset_id)::int AS assets7d FROM asset_observations WHERE org_id = $1 AND collector_id = $2 AND observed_at > now() - interval '7 days'`, [a.orgId, id]);
    const history = await q(`SELECT id, action, actor_label, outcome, source, at, changes FROM audit_events WHERE org_id = $1 AND target_id = $2 ORDER BY at DESC LIMIT 50`, [a.orgId, id]);
    return { data: { ...row, ...extra }, jobs, observations: obs, history, latestVersion: LATEST_COLLECTOR_VERSION };
  });

  const collectorAction = async (req: any, apply: (a: any, row: any) => Promise<string>) => {
    const a = requirePerm(req, 'integrations:write');
    const row = await getResourceRow(getResource('collectors'), a, req.params.id);
    const action = await apply(a, row);
    await audit(a, { action, targetType: 'collectors', targetId: row.id, targetLabel: row.name });
    return getResourceRow(getResource('collectors'), a, row.id);
  };

  app.post('/collectors/:id/token', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const { id } = req.params as { id: string };
    const row = await getResourceRow(getResource('collectors'), a, id);
    if (row.is_demo) throw badRequest('Demonstration collectors do not use enrollment tokens');
    const token = `otc_${randomToken(32)}`;
    await q(`UPDATE collectors SET enrollment_token_hash = $2, token_issued_at = now(), updated_at = now() WHERE id = $1`, [id, sha256(token)]);
    await audit(a, { action: 'collector.token_rotate', targetType: 'collectors', targetId: id, targetLabel: row.name });
    return { token, heartbeatUrl: `${config.appOrigin.replace(/\/+$/, '')}/api/v1/collectors/heartbeat` };
  });

  app.post('/collectors/:id/disable', (req) => collectorAction(req, async (_a, row) => {
    await q(`UPDATE collectors SET status = 'disabled', updated_at = now() WHERE id = $1`, [row.id]);
    return 'collector.disable';
  }));
  app.post('/collectors/:id/enable', (req) => collectorAction(req, async (_a, row) => {
    if (row.status !== 'disabled') throw badRequest('The collector is not disabled');
    await q(`UPDATE collectors SET status = CASE WHEN last_heartbeat IS NULL THEN 'pending' WHEN last_heartbeat > now() - interval '15 minutes' THEN 'online' ELSE 'offline' END, updated_at = now() WHERE id = $1`, [row.id]);
    return 'collector.enable';
  }));
  app.post('/collectors/:id/request-update', (req) => collectorAction(req, async (_a, row) => {
    if (row.is_demo) throw badRequest('Demonstration collectors cannot be updated');
    if (row.version && row.version === LATEST_COLLECTOR_VERSION) throw badRequest('The collector already runs the latest version');
    await q(`UPDATE collectors SET update_status = 'updating', updated_at = now() WHERE id = $1`, [row.id]);
    return 'collector.update_requested';
  }));

  /**
   * Collector heartbeat. Authenticated by the collector token (Bearer otc_…), not a user session.
   * Collectors connect outbound over TLS; the platform never initiates connections into OT networks.
   */
  app.post('/collectors/heartbeat', { config: { rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: (r: any) => String(r.headers.authorization ?? r.ip).slice(0, 80) } } }, async (req, reply) => {
    const h = String(req.headers.authorization ?? '');
    if (!h.startsWith('Bearer otc_')) return reply.code(401).send({ error: { code: 'unauthorized', message: 'Collector token required' } });
    const c = await one<any>(`SELECT * FROM collectors WHERE enrollment_token_hash = $1`, [sha256(h.slice(7))]);
    if (!c) return reply.code(401).send({ error: { code: 'unauthorized', message: 'Unknown or revoked collector token' } });
    if (c.status === 'disabled') return reply.code(403).send({ error: { code: 'disabled', message: 'This collector has been disabled by an administrator' } });
    const b = z.object({
      version: z.string().trim().max(40).optional(),
      status: z.enum(['online', 'degraded']).default('online'),
      protocols: z.array(z.string().max(40)).max(40).optional(),
      message: z.string().max(500).optional(),
      stats: z.record(z.string(), z.union([z.number(), z.string().max(200), z.boolean()])).optional(),
    }).parse(req.body ?? {});
    const version = b.version ?? c.version;
    const updateStatus = version && version === LATEST_COLLECTOR_VERSION ? 'current' : c.update_status === 'updating' ? 'updating' : version ? 'available' : c.update_status;
    await q(`UPDATE collectors SET status = $2, last_heartbeat = now(), version = $3, latest_version = $4, update_status = $5, protocols = coalesce($6, protocols),
      enrolled_at = coalesce(enrolled_at, now()), last_heartbeat_ip = $7, heartbeat_stats = $8, updated_at = now() WHERE id = $1`,
      [c.id, b.status, version ?? null, LATEST_COLLECTOR_VERSION, updateStatus, b.protocols ?? null, req.ip, JSON.stringify({ ...(b.stats ?? {}), message: b.message ?? null })]);
    if (!c.enrolled_at) {
      await audit({ orgId: c.org_id, name: `Collector ${c.name}`, ip: req.ip }, { action: 'collector.enrolled', source: 'integration', targetType: 'collectors', targetId: c.id, targetLabel: c.name, changes: { version } });
      emitWebhookEvent(c.org_id, 'collector.enrolled', { collectorId: c.id, name: c.name, version }).catch(() => {});
    }
    if (b.status === 'degraded' && c.status !== 'degraded') emitWebhookEvent(c.org_id, 'collector.degraded', { collectorId: c.id, name: c.name, message: b.message ?? null }).catch(() => {});
    return {
      ok: true, collectorId: c.id, serverTime: new Date().toISOString(),
      desired: { mode: c.mode, scope: c.scope, update: { available: updateStatus !== 'current', requested: c.update_status === 'updating', targetVersion: LATEST_COLLECTOR_VERSION } },
    };
  });
};

export default routes;
