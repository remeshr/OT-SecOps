import type { Queryable } from '../db/index.js';
import { q } from '../db/index.js';

/** Allocate the next human reference, e.g. AST-00042. Atomic per org+prefix. */
export async function nextRef(orgId: string, prefix: string, db: Queryable = { query: q }, pad = 5) {
  const rows = await db.query<{ n: number }>(
    `INSERT INTO ref_counters (org_id, prefix, n) VALUES ($1, $2, 1)
     ON CONFLICT (org_id, prefix) DO UPDATE SET n = ref_counters.n + 1 RETURNING n`,
    [orgId, prefix],
  );
  return `${prefix}-${String(rows[0].n).padStart(pad, '0')}`;
}

const SENSITIVE_KEY = /(pass(word)?|secret|token|api[_-]?key|private[_-]?key|credential|community|psk|auth[_-]?key|session)/i;

/** Mask sensitive values in an object (for audit log change details and AI context). */
export function maskObject<T>(obj: T): T {
  if (Array.isArray(obj)) return obj.map(maskObject) as any;
  if (obj && typeof obj === 'object') {
    const out: any = {};
    for (const [k, v] of Object.entries(obj)) out[k] = SENSITIVE_KEY.test(k) ? (v == null ? v : '••••••') : maskObject(v);
    return out;
  }
  return obj;
}

/** Mask credential-like assignments in free text such as device configuration exports. */
export function maskConfigText(text: string) {
  return text
    .replace(/^(\s*(?:enable\s+)?(?:secret|password)\s+(?:\d\s+)?)\S+/gim, '$1••••••')
    .replace(/((?:snmp-server\s+community|community)\s+)\S+/gi, '$1••••••')
    .replace(/((?:pre-shared-key|psk|key-string|api[_-]?key|token|passwd|password)\s*[=:]?\s*)("[^"]*"|\S+)/gi, '$1••••••');
}

export function diffChanges(before: Record<string, any> | undefined, after: Record<string, any>) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(after)) {
    const a = before?.[k], b = after[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[k] = { from: a, to: b };
  }
  return maskObject(changes);
}

export const toArray = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Build a safe `Content-Disposition: attachment` header from an untrusted filename: strips CR/LF, quotes, backslashes,
 * path separators and control characters (header-injection / path tricks), keeps an ASCII fallback and adds the RFC 5987
 * UTF-8 form so non-ASCII names neither break the response nor get mangled.
 */
export function contentDisposition(filename: string, fallback = 'download') {
  const cleaned = String(filename ?? '').replace(/[\u0000-\u001f\u007f"\/]+/g, '_').replace(/^\.+/, '').trim().slice(0, 200) || fallback;
  const ascii = cleaned.replace(/[^\x20-\x7e]+/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(cleaned)}`;
}
