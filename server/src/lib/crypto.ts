import crypto from 'node:crypto';
import { config } from '../config.js';
import { q, one, type Queryable } from '../db/index.js';

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');

// ---- Secret storage (AES-256-GCM). Plaintext never leaves the server. -------------
export function encrypt(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.masterKey, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return { ciphertext: ct.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64') };
}
export function decrypt(s: { ciphertext: string; iv: string; tag: string }) {
  const d = crypto.createDecipheriv('aes-256-gcm', config.masterKey, Buffer.from(s.iv, 'base64'));
  d.setAuthTag(Buffer.from(s.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(s.ciphertext, 'base64')), d.final()]).toString('utf8');
}
export const hintOf = (v: string) => (v.length <= 4 ? '••••' : `••••${v.slice(-4)}`);

export async function putSecret(orgId: string, name: string, value: string, db: Queryable = { query: q }) {
  const e = encrypt(value);
  const rows = await db.query<{ id: string }>(
    `INSERT INTO secrets (org_id, name, ciphertext, iv, tag, hint) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (org_id, name) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, tag = EXCLUDED.tag, hint = EXCLUDED.hint, rotated_at = now()
     RETURNING id`,
    [orgId, name, e.ciphertext, e.iv, e.tag, hintOf(value)],
  );
  return rows[0].id;
}
export async function getSecretById(id: string): Promise<string | null> {
  const s = await one<any>('SELECT * FROM secrets WHERE id = $1', [id]);
  return s ? decrypt(s) : null;
}
export async function getSecret(orgId: string, name: string): Promise<string | null> {
  const s = await one<any>('SELECT * FROM secrets WHERE org_id = $1 AND name = $2', [orgId, name]);
  return s ? decrypt(s) : null;
}
export async function secretHint(orgId: string, name: string) {
  const s = await one<any>('SELECT hint, rotated_at, created_at FROM secrets WHERE org_id = $1 AND name = $2', [orgId, name]);
  return s ? { configured: true, hint: s.hint, updatedAt: s.rotated_at ?? s.created_at } : { configured: false };
}

// ---- TOTP (RFC 6238) ---------------------------------------------------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf: Buffer) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string) {
  const clean = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch); if (idx < 0) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
export function totp(secret: string, t = Date.now(), step = 30, digits = 6) {
  const counter = Math.floor(t / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).toString().padStart(digits, '0');
  return code;
}
export function verifyTotp(secret: string, code: string, window = 1) {
  const c = code.replace(/\s/g, '');
  for (let w = -window; w <= window; w++) {
    const expected = totp(secret, Date.now() + w * 30_000);
    if (expected.length === c.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return true;
  }
  return false;
}
export const otpauthUrl = (secret: string, email: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&period=30&digits=6`;

/** Stable hash of an action payload; approvals are bound to it so material changes invalidate approval. */
export function payloadHash(payload: unknown) {
  const canon = (v: any): any =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
  return sha256(JSON.stringify(canon(payload)));
}
