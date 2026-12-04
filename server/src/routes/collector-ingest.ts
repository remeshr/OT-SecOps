import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requirePerm } from '../auth/context.js';
import { one, q, tx, type Queryable } from '../db/index.js';
import { audit, notify, usersWithPermission } from '../lib/audit.js';
import { sha256 } from '../lib/crypto.js';
import { badRequest, notFound } from '../lib/errors.js';
import { publish } from '../lib/events.js';
import { nextRef } from '../lib/util.js';
import { getResource, getResourceRow } from '../resources/engine.js';

/**
 * Real-time collector ingest. Plant collectors authenticate with their collector token (Bearer otc_…)
 * and push device observations and flows outbound — the platform never connects into OT networks.
 * Identity is reconciled by MAC address (never by IP alone); new devices land as "unidentified"
 * in the Unknown review queue until a human approves them.
 */

const PORT_PROTOCOLS: Record<number, string> = {
  102: 'S7comm', 502: 'Modbus/TCP', 44818: 'EtherNet/IP', 2222: 'EtherNet/IP I/O', 20000: 'DNP3', 2404: 'IEC 60870-5-104',
  47808: 'BACnet/IP', 4840: 'OPC UA', 1883: 'MQTT', 8883: 'MQTT/TLS', 5683: 'CoAP', 161: 'SNMP', 9600: 'Omron FINS',
  1911: 'Niagara Fox', 34962: 'PROFINET', 34963: 'PROFINET', 34964: 'PROFINET', 80: 'HTTP', 443: 'HTTPS', 8080: 'HTTP',
  8443: 'HTTPS', 22: 'SSH', 23: 'Telnet', 3389: 'RDP', 445: 'SMB', 5900: 'VNC', 554: 'RTSP', 53: 'DNS', 123: 'NTP', 514: 'Syslog',
};
const INDUSTRIAL = new Set([102, 502, 44818, 2222, 20000, 2404, 9600, 34962, 34963, 34964]);

export const DEFAULT_DISCOVERY = {
  passiveListeners: true, lightDiscovery: true, sweepIntervalMinutes: 15, serviceProbe: false, probePorts: [] as number[],
  excludedIps: [] as string[], maxHostsPerSweep: 1024, packetCapture: true,
};
export const SAFE_PROBE_PORTS = [22, 23, 80, 102, 161, 443, 502, 1883, 4840, 5683, 8080, 8443, 20000, 44818, 47808];

const mac = z.string().trim().toLowerCase().regex(/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/).transform((m) => m.replace(/-/g, ':'));
const ipv4 = z.string().trim().regex(/^(\d{1,3}\.){3}\d{1,3}$/);
const deviceSchema = z.object({
  mac,
  ips: z.array(ipv4).max(16).default([]),
  hostname: z.string().trim().max(120).optional(),
  vendor: z.string().trim().max(120).optional(),
  model: z.string().trim().max(120).optional(),
  os: z.string().trim().max(120).optional(),
  deviceClass: z.string().trim().max(40).optional(),
  openPorts: z.array(z.object({ port: z.number().int().min(1).max(65535), transport: z.enum(['tcp', 'udp']).default('tcp'), service: z.string().max(60).optional(), banner: z.string().max(200).optional() })).max(64).default([]),
  sources: z.array(z.string().max(20)).max(12).default([]),
  firstSeen: z.string().datetime().optional(),
  lastSeen: z.string().datetime(),
  details: z.record(z.string(), z.union([z.string().max(300), z.number(), z.boolean()])).optional(),
});
const flowSchema = z.object({
  srcIp: ipv4, dstIp: ipv4, srcMac: mac.optional(), dstMac: mac.optional(),
  transport: z.enum(['tcp', 'udp', 'l2']).default('tcp'), port: z.number().int().min(0).max(65535).optional(), protocol: z.string().max(40).optional(),
  bytes: z.number().int().min(0).default(0), packets: z.number().int().min(0).default(0),
  firstSeen: z.string().datetime(), lastSeen: z.string().datetime(),
});
const ingestSchema = z.object({
  batchKind: z.enum(['delta', 'sweep', 'initial']).default('delta'),
  host: z.object({ hostname: z.string().max(120).optional(), os: z.string().max(120).optional(), interfaces: z.array(z.object({ name: z.string().max(120), ip: z.string().max(60), cidr: z.string().max(60), mac: z.string().max(40).optional() })).max(32).optional(), npcap: z.boolean().optional() }).optional(),
  devices: z.array(deviceSchema).max(2000).default([]),
  flows: z.array(flowSchema).max(5000).default([]),
});

async function collectorFromToken(req: FastifyRequest, reply: FastifyReply) {
  const h = String(req.headers.authorization ?? '');
  if (!h.startsWith('Bearer otc_')) { reply.code(401).send({ error: { code: 'unauthorized', message: 'Collector token required' } }); return null; }
  const c = await one<any>(`SELECT * FROM collectors WHERE enrollment_token_hash = $1`, [sha256(h.slice(7))]);
  if (!c) { reply.code(401).send({ error: { code: 'unauthorized', message: 'Unknown or revoked collector token' } }); return null; }
  if (c.status === 'disabled') { reply.code(403).send({ error: { code: 'disabled', message: 'This collector has been disabled by an administrator' } }); return null; }
  if (!c.site_id) { reply.code(409).send({ error: { code: 'no_site', message: 'Assign this collector to a site in the console first' } }); return null; }
  return c;
}

async function effectiveConfig(c: any) {
  const org = (await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'discovery'`, [c.org_id]))?.value ?? {};
  const d = { ...DEFAULT_DISCOVERY, ...(c.discovery_config ?? {}) };
  // Service probing is only ever allowed for collectors an administrator marked active-capable.
  const probeAllowed = c.mode === 'active_capable' && d.serviceProbe === true;
  return {
    collectorId: c.id, name: c.name, siteId: c.site_id,
    heartbeatSeconds: 60, ingestSeconds: 30, configSeconds: 300,
    passiveListeners: d.passiveListeners !== false,
    lightDiscovery: d.lightDiscovery !== false,
    sweepIntervalMinutes: Math.max(5, Math.min(1440, Number(d.sweepIntervalMinutes) || 15)),
    maxHostsPerSweep: Math.max(16, Math.min(4096, Number(d.maxHostsPerSweep) || 1024)),
    packetCapture: d.packetCapture !== false,
    serviceProbe: probeAllowed,
    probePorts: probeAllowed ? ((d.probePorts?.length ? d.probePorts : SAFE_PROBE_PORTS) as number[]).filter((p) => p > 0 && p < 65536).slice(0, 64) : [],
    probeConcurrency: 8,
    excludedIps: [...(d.excludedIps ?? []), ...(org.excludedRanges ?? [])].slice(0, 500),
    scope: c.scope ?? [],
  };
}

function guessCategory(d: z.infer<typeof deviceSchema>): string {
  const ports = new Set(d.openPorts.map((p) => p.port));
  const v = `${d.vendor ?? ''} ${d.deviceClass ?? ''} ${d.hostname ?? ''}`.toLowerCase();
  if (/plc|controller/.test(d.deviceClass ?? '') || [...ports].some((p) => INDUSTRIAL.has(p))) return ports.has(3389) || ports.has(445) ? 'ews' : 'plc';
  if (/hmi/.test(v)) return 'hmi';
  if (/switch|router|firewall|gateway-net|cisco|hirschmann|moxa|ruggedcom|fortinet|juniper|aruba/.test(v) && !/espressif/.test(v)) return 'network';
  if (ports.has(3389) || ports.has(445) || /windows/.test((d.os ?? '').toLowerCase())) return 'support_server';
  return 'iiot';
}

function protocolsOf(d: z.infer<typeof deviceSchema>) {
  return [...new Set(d.openPorts.map((p) => p.service || PORT_PROTOCOLS[p.port]).filter(Boolean) as string[])];
}

async function ingestDevice(db: Queryable, c: any, d: z.infer<typeof deviceSchema>, categories: Record<string, string>) {
  const fp = `mac:${d.mac}`;
  const existing = (await db.query<any>(
    `SELECT id, ref, ip_addresses, mac_addresses, hostname, vendor, protocols, first_seen FROM assets
     WHERE org_id = $1 AND (fingerprint = $2 OR $3 = ANY(mac_addresses)) ORDER BY created_at LIMIT 1`, [c.org_id, fp, d.mac]))[0];
  const protocols = protocolsOf(d);
  const source = `Collector ${c.name}`;
  if (existing) {
    const ips = [...new Set([...d.ips, ...(existing.ip_addresses ?? [])])].slice(0, 16);
    await db.query(
      `UPDATE assets SET last_seen = greatest(coalesce(last_seen, $2::timestamptz), $2::timestamptz), ip_addresses = $3,
         hostname = coalesce(hostname, $4), vendor = coalesce(vendor, $5), protocols = (SELECT array(SELECT DISTINCT unnest(protocols || $6::text[]))),
         monitoring_coverage = CASE WHEN monitoring_coverage IN ('none','unknown') THEN 'partial' ELSE monitoring_coverage END, updated_at = now()
       WHERE id = $1`,
      [existing.id, d.lastSeen, ips, d.hostname ?? null, d.vendor ?? null, protocols]);
    await db.query(`INSERT INTO asset_observations (org_id, asset_id, source, collector_id, observed_at, attributes) VALUES ($1,$2,$3,$4,$5,$6)`,
      [c.org_id, existing.id, source, c.id, d.lastSeen, JSON.stringify({ ips: d.ips, hostname: d.hostname, vendor: d.vendor, openPorts: d.openPorts, sources: d.sources, details: d.details })]);
    return { id: existing.id, created: false };
  }
  let confidence = 30 + (d.hostname ? 20 : 0) + (d.vendor ? 15 : 0) + (d.openPorts.length ? 20 : 0);
  confidence = Math.min(85, confidence);
  const catKey = guessCategory(d);
  const ref = await nextRef(c.org_id, 'AST', db);
  const name = d.hostname || `${d.vendor ? d.vendor.split(/[ ,]/)[0] : 'Device'} ${d.ips[0] ?? d.mac}`;
  const [row] = await db.query<any>(
    `INSERT INTO assets (org_id, ref, fingerprint, name, hostname, ip_addresses, mac_addresses, category_id, vendor, model, os, site_id,
       criticality, protocols, first_seen, last_seen, discovery_source, id_confidence, management_status, monitoring_coverage, tags, description)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'unknown',$13,$14,$15,$16,$17,'unidentified','partial',$18,$19) RETURNING id`,
    [c.org_id, ref, fp, name.slice(0, 200), d.hostname ?? null, d.ips, [d.mac], categories[catKey] ?? categories.iiot ?? null, d.vendor ?? null,
      d.model ?? null, d.os ?? null, c.site_id, protocols, d.firstSeen ?? d.lastSeen, d.lastSeen, source, confidence, ['auto-discovered'],
      `Automatically discovered by collector ${c.name} via ${d.sources.join(', ') || 'network observation'}. Review, classify and assign an owner.`]);
  await db.query(`INSERT INTO asset_observations (org_id, asset_id, source, collector_id, observed_at, attributes) VALUES ($1,$2,$3,$4,$5,$6)`,
    [c.org_id, row.id, source, c.id, d.lastSeen, JSON.stringify({ ips: d.ips, hostname: d.hostname, vendor: d.vendor, openPorts: d.openPorts, sources: d.sources, details: d.details, firstDiscovery: true })]);
  return { id: row.id, created: true, ref, name };
}

async function ingestFlow(db: Queryable, c: any, f: z.infer<typeof flowSchema>, assetByIp: Map<string, string>) {
  const protocol = f.protocol || (f.port !== undefined ? PORT_PROTOCOLS[f.port] : undefined) || `${f.transport.toUpperCase()}/${f.port ?? 0}`;
  const port = f.port ?? null;
  const existing = (await db.query<any>(
    `SELECT id FROM network_flows WHERE org_id = $1 AND src_ip = $2 AND dst_ip = $3 AND protocol = $4 AND port IS NOT DISTINCT FROM $5 LIMIT 1`,
    [c.org_id, f.srcIp, f.dstIp, protocol, port]))[0];
  if (existing) {
    await db.query(`UPDATE network_flows SET last_seen = greatest(last_seen, $2::timestamptz), bytes_total = coalesce(bytes_total,0) + $3, packets_total = coalesce(packets_total,0) + $4,
      collector_id = $5, updated_at = now() WHERE id = $1`, [existing.id, f.lastSeen, f.bytes, f.packets, c.id]);
    await db.query(`INSERT INTO flow_stats (org_id, flow_id, day, bytes, sessions) VALUES ($1,$2,current_date,$3,1)
      ON CONFLICT (flow_id, day) DO UPDATE SET bytes = flow_stats.bytes + EXCLUDED.bytes, sessions = flow_stats.sessions + 1`, [c.org_id, existing.id, f.bytes]);
    return false;
  }
  const ref = await nextRef(c.org_id, 'FLW', db);
  const [row] = await db.query<any>(
    `INSERT INTO network_flows (org_id, ref, src_asset_id, dst_asset_id, src_ip, dst_ip, protocol, port, transport, site_id, first_seen, last_seen,
       bytes_total, packets_total, approval_status, in_baseline, unusual, origin, collector_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'unreviewed',false,false,'observed',$15) RETURNING id`,
    [c.org_id, ref, assetByIp.get(f.srcIp) ?? null, assetByIp.get(f.dstIp) ?? null, f.srcIp, f.dstIp, protocol, port, f.transport, c.site_id,
      f.firstSeen, f.lastSeen, f.bytes, f.packets, c.id]);
  await db.query(`INSERT INTO flow_stats (org_id, flow_id, day, bytes, sessions) VALUES ($1,$2,current_date,$3,1) ON CONFLICT DO NOTHING`, [c.org_id, row.id, f.bytes]);
  return true;
}

const routes: FastifyPluginAsync = async (app) => {
  const collectorLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: (r: any) => String(r.headers.authorization ?? r.ip).slice(0, 80) } } };

  /** Desired configuration for a collector (polled every few minutes). */
  app.get('/collectors/config', collectorLimit, async (req, reply) => {
    const c = await collectorFromToken(req, reply);
    if (!c) return reply;
    return effectiveConfig(c);
  });

  /** Device and flow observations pushed by a collector. */
  app.post('/collectors/ingest', { ...collectorLimit, bodyLimit: 10 * 1024 * 1024 }, async (req, reply) => {
    const c = await collectorFromToken(req, reply);
    if (!c) return reply;
    const body = ingestSchema.parse(req.body ?? {});
    const cats = Object.fromEntries((await q<any>(`SELECT key, id FROM asset_categories WHERE org_id = $1`, [c.org_id])).map((r) => [r.key, r.id]));
    const result = await tx(async (db) => {
      const created: { id: string; ref: string; name: string }[] = [];
      let updated = 0;
      for (const d of body.devices) {
        const r = await ingestDevice(db, c, d, cats);
        if (r.created) created.push({ id: r.id, ref: r.ref!, name: r.name! }); else updated++;
      }
      let newFlows = 0;
      if (body.flows.length) {
        const ips = [...new Set(body.flows.flatMap((f) => [f.srcIp, f.dstIp]))];
        const rows = await db.query<any>(`SELECT id, unnest(ip_addresses) AS ip FROM assets WHERE org_id = $1 AND site_id = $2 AND ip_addresses && $3::text[]`, [c.org_id, c.site_id, ips]);
        const byIp = new Map(rows.map((r: any) => [r.ip, r.id]));
        for (const f of body.flows) if (await ingestFlow(db, c, f, byIp)) newFlows++;
      }
      const stats = { lastBatch: body.batchKind, devices: body.devices.length, newDevices: created.length, updatedDevices: updated, flows: body.flows.length, newFlows, at: new Date().toISOString() };
      await db.query(`UPDATE collectors SET last_ingest_at = now(), ingest_stats = $2, host_info = coalesce($3, host_info), last_heartbeat = now(),
          status = CASE WHEN status IN ('pending','offline') THEN 'online' ELSE status END, enrolled_at = coalesce(enrolled_at, now()), updated_at = now() WHERE id = $1`,
        [c.id, JSON.stringify(stats), body.host ? JSON.stringify(body.host) : null]);
      if (body.batchKind !== 'delta' || created.length) {
        const ref = await nextRef(c.org_id, 'DSC', db);
        await db.query(`INSERT INTO discovery_jobs (org_id, ref, collector_id, site_id, kind, status, started_at, finished_at, summary)
          VALUES ($1,$2,$3,$4,'passive','completed', now(), now(), $5)`, [c.org_id, ref, c.id, c.site_id, JSON.stringify({ ...stats, newDeviceRefs: created.slice(0, 50).map((x) => x.ref) })]);
      }
      if (created.length) {
        await audit({ orgId: c.org_id, name: `Collector ${c.name}` }, { action: 'collector.devices_discovered', source: 'integration', targetType: 'collectors', targetId: c.id, targetLabel: c.name, changes: { count: created.length, refs: created.slice(0, 20).map((x) => x.ref) } }, db);
        const owners = await usersWithPermission(c.org_id, 'assets:write', c.site_id, db);
        await notify(c.org_id, owners, {
          kind: 'discovery', severity: 'low',
          title: `${created.length} new device${created.length === 1 ? '' : 's'} discovered by ${c.name}`,
          body: created.slice(0, 5).map((x) => `${x.ref} ${x.name}`).join(', ') + (created.length > 5 ? ` and ${created.length - 5} more` : '') + '. Review them in Unknown devices.',
          link: '/assets/discovery?tab=unknown',
        }, db);
      }
      return { ...stats, created };
    });
    publish({ orgId: c.org_id, type: 'record', data: { resource: 'assets' } });
    if (result.flows) publish({ orgId: c.org_id, type: 'record', data: { resource: 'network_flows' } });
    publish({ orgId: c.org_id, type: 'record', data: { resource: 'collectors' } });
    return { ok: true, accepted: { devices: result.devices, flows: result.flows }, newDevices: result.newDevices, newFlows: result.newFlows, config: await effectiveConfig(c) };
  });

  // ------------------------------------------------------------ Console-side management
  app.get('/collectors/:id/discovery', async (req) => {
    const a = requirePerm(req, 'integrations:read');
    const row = await getResourceRow(getResource('collectors'), a, (req.params as any).id);
    const c = await one<any>(`SELECT * FROM collectors WHERE id = $1`, [row.id]);
    return { settings: { ...DEFAULT_DISCOVERY, ...(c.discovery_config ?? {}) }, effective: await effectiveConfig(c), mode: c.mode, safeProbePorts: SAFE_PROBE_PORTS,
      lastIngestAt: c.last_ingest_at, ingestStats: c.ingest_stats, host: c.host_info };
  });

  app.put('/collectors/:id/discovery', async (req) => {
    const a = requirePerm(req, 'integrations:admin');
    const row = await getResourceRow(getResource('collectors'), a, (req.params as any).id);
    const b = z.object({
      passiveListeners: z.boolean(), lightDiscovery: z.boolean(), sweepIntervalMinutes: z.number().int().min(5).max(1440),
      serviceProbe: z.boolean(), probePorts: z.array(z.number().int().min(1).max(65535)).max(64), excludedIps: z.array(z.string().trim().max(60)).max(500),
      maxHostsPerSweep: z.number().int().min(16).max(4096), packetCapture: z.boolean(), activeCapable: z.boolean().optional(),
    }).parse(req.body);
    if (b.serviceProbe && !b.activeCapable && row.mode !== 'active_capable') throw badRequest('Service probing requires the collector to be marked active-capable');
    const mode = b.activeCapable === undefined ? row.mode : b.activeCapable ? 'active_capable' : 'passive';
    const { activeCapable: _ignored, ...settings } = b;
    if (mode !== 'active_capable') settings.serviceProbe = false;
    await q(`UPDATE collectors SET discovery_config = $2, mode = $3, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(settings), mode]);
    await audit(a, { action: 'collector.discovery_settings', targetType: 'collectors', targetId: row.id, targetLabel: row.name, changes: { ...settings, mode } });
    return { ok: true };
  });

  /** Download the Windows collector installer (built into collector/dist). */
  app.get('/collectors/installer', async (req, reply) => {
    requirePerm(req, 'integrations:read');
    const path = await import('node:path');
    const fs = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../collector/dist');
    const file = fs.existsSync(dist) ? fs.readdirSync(dist).filter((f) => /Setup.*\.exe$/i.test(f)).sort().pop() : undefined;
    if (!file) throw notFound('The collector installer has not been built yet. Run "npm run build:collector" on the server.');
    reply.header('Content-Type', 'application/vnd.microsoft.portable-executable');
    reply.header('Content-Disposition', `attachment; filename="${file}"`);
    return reply.send(fs.createReadStream(path.join(dist, file)));
  });
};

export default routes;
