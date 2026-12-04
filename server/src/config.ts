import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Minimal .env loader (no extra dependency).
const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const dataDir = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(dataDir, { recursive: true });

function masterKey(): Buffer {
  const raw = process.env.SECRETS_MASTER_KEY;
  if (raw && /^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SECRETS_MASTER_KEY (64 hex chars) is required in production');
  }
  // Development: persist a generated key next to the data so secrets survive restarts.
  const keyFile = path.join(dataDir, '.master-key');
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  const v = (raw ?? '').trim();
  if (!v) return 'loopback';
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL || '',
  dataDir,
  storageDir: path.join(dataDir, 'storage'),
  masterKey: masterKey(),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 12),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  /**
   * Which reverse proxies may set X-Forwarded-For (client IPs feed rate limits, login history and audit).
   * Default: loopback only, so remote clients cannot spoof their address to evade login/MFA/reset rate limits.
   * Set TRUST_PROXY to a comma-separated list of proxy IPs/CIDRs, a hop count, or `true` (only behind a proxy that overwrites the header).
   */
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  appOrigin: process.env.APP_ORIGIN || 'http://localhost:5173',
  demoMode: process.env.DEMO_MODE !== 'false',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  version: '1.0.0',
  isTest: process.env.NODE_ENV === 'test',
};
fs.mkdirSync(config.storageDir, { recursive: true });
