import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { resolveAuth, SESSION_COOKIE } from './auth/context.js';
import { config } from './config.js';
import { AppError } from './lib/errors.js';
import { audit } from './lib/audit.js';

const here = path.dirname(fileURLToPath(import.meta.url));

async function importDir(dir: string) {
  const full = path.join(here, dir);
  if (!fs.existsSync(full)) return [];
  const files = fs.readdirSync(full).filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts') && !f.includes('.test.')).sort();
  const mods = [];
  for (const f of files) mods.push({ name: f, mod: await import(pathToFileURL(path.join(full, f)).href) });
  return mods;
}

/** Load resource definitions and job handlers (side-effect registrations). */
export async function loadModules() {
  await importDir('resources/defs');
  await importDir('jobs');
  await importDir('services/handlers');
}

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  await loadModules();
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: config.trustProxy as any, // see config.ts: X-Forwarded-For is only honoured from trusted proxies
    ajv: { customOptions: { coerceTypes: true, removeAdditional: false } },
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: false, // SPA served separately in dev; set CSP at the reverse proxy in production (see docs)
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  await app.register(rateLimit, {
    max: 600,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.auth?.userId ?? req.ip,
  });
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    await resolveAuth(req);
    // CSRF defence for cookie-authenticated mutations: require the SPA's custom header (cannot be sent cross-site without CORS).
    // Token-authenticated callers (API keys, collector tokens) are exempt, but only when the request is not riding on a
    // session cookie: an arbitrary Authorization header must not switch off the check for a cookie-authenticated call.
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const tokenAuth = !!req.headers.authorization && (!!req.auth?.apiKeyId || !req.cookies?.[SESSION_COOKIE]);
    if (mutating && !tokenAuth && req.headers['x-requested-with'] !== 'ot-sentinel') {
      reply.code(403).send({ error: { code: 'csrf', message: 'Missing anti-forgery header' } });
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      if (req.auth?.isDemo) reply.header('X-Demo-Mode', 'true');
    }
    return payload;
  });

  app.setErrorHandler(async (err: any, req, reply) => {
    if (err instanceof AppError) {
      if (err.status === 403 && req.auth) {
        await audit(req.auth, { action: 'access.denied', targetType: req.routeOptions?.url ?? req.url, outcome: 'denied', changes: { method: req.method, message: err.message } }).catch(() => {});
      }
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      return reply.code(422).send({ error: { code: 'validation_failed', message: 'Invalid request', details: err.issues } });
    }
    if (err.statusCode === 429) return reply.code(429).send({ error: { code: 'rate_limited', message: 'Too many requests. Please slow down.' } });
    if (err.validation) return reply.code(400).send({ error: { code: 'bad_request', message: err.message } });
    // Framework client errors (malformed JSON, forbidden __proto__ keys, oversized or unsupported bodies) are 4xx, not 500s.
    if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
      const message = err.statusCode === 413 ? 'The request body is too large' : err.statusCode === 415 ? 'Unsupported content type' : 'The request body could not be parsed';
      return reply.code(err.statusCode).send({ error: { code: 'bad_request', message } });
    }
    if (err.code === '23505') return reply.code(409).send({ error: { code: 'conflict', message: 'A record with these details already exists' } });
    // 23514 check / 23502 not-null violations and every class-22 data exception (bad uuid, date, number literal…)
    if (err.code === '23514' || err.code === '23502' || (typeof err.code === 'string' && /^22[0-9A-Z]{3}$/.test(err.code))) {
      return reply.code(422).send({ error: { code: 'validation_failed', message: 'The submitted values are not valid for this record' } });
    }
    req.log.error(err);
    if (!config.isTest) console.error(err);
    return reply.code(500).send({ error: { code: 'internal', message: 'An unexpected error occurred. It has been logged.' } });
  });

  app.get('/api/v1/health', async () => ({ status: 'ok', version: config.version, time: new Date().toISOString() }));

  for (const { name, mod } of await importDir('routes')) {
    if (typeof mod.default !== 'function') throw new Error(`routes/${name} must export a default Fastify plugin`);
    await app.register(mod.default, { prefix: '/api/v1' });
  }

  // Serve the built SPA in production when present.
  const webDist = path.resolve(here, '../../web/dist');
  if (fs.existsSync(webDist)) {
    const { default: fastifyStatic } = await import('@fastify/static' as any).catch(() => ({ default: null }));
    if (fastifyStatic) {
      await app.register(fastifyStatic, { root: webDist, wildcard: false });
      app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api/') ? reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } }) : (reply as any).sendFile('index.html')));
    }
  }
  return app;
}
