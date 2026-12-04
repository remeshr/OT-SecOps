import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Outbound HTTPS from the platform (connection tests, webhooks, AI and IdP checks).
 * - HTTPS only, hard 5 s timeout, redirects are not followed (a redirect is reported, never chased).
 * - Destinations resolving to link-local / metadata / unspecified / multicast addresses are refused
 *   (and loopback in production) to prevent the server being used to reach internal control-plane services.
 * - Results are honest: `ok` is true only when a real HTTP response was received with a non-error status.
 */
export interface ProbeResult {
  ok: boolean;
  reachable: boolean;
  status?: number;
  ms: number;
  message: string;
  body?: string;
}

/** Expand an IPv6 address (any textual form, incl. embedded dotted IPv4) to 8 16-bit groups; null if invalid. */
function ipv6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    if (!net.isIPv4(dotted[1])) return null;
    const [a, b, c, d] = dotted[1].split('.').map(Number);
    s = s.slice(0, -dotted[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...tail].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

function blockedV4(v4: string): string | null {
  const [a, b, c, d] = v4.split('.').map(Number);
  if (a === 0) return 'unspecified address';
  if (a === 169 && b === 254) return 'link-local / cloud metadata address';
  if ((a === 100 && b === 100 && c === 100 && d === 200) || (a === 192 && b === 0 && c === 0 && d === 192)) return 'cloud metadata address';
  if (a >= 224) return 'multicast or reserved address';
  if (a === 127 && process.env.NODE_ENV === 'production') return 'loopback address';
  return null;
}

/**
 * Private (RFC 1918 / ULA) ranges are deliberately allowed: on-premises SIEM, CMDB and ticketing systems are the normal
 * integration targets of an OT console. Metadata, link-local, unspecified and multicast targets are always refused,
 * including when written as IPv4-mapped/compatible or NAT64 IPv6 addresses.
 */
export function blockedAddress(ip: string): string | null {
  if (net.isIPv4(ip)) return blockedV4(ip);
  const g = ipv6Groups(ip);
  if (!g) return 'invalid address';
  const embedded = () => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  const zero = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zero(5) && g[5] === 0xffff) return blockedV4(embedded());                                // ::ffff:a.b.c.d (mapped)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return blockedV4(embedded()); // 64:ff9b::/96 NAT64
  if (zero(8)) return 'unspecified address';
  if (zero(7) && g[7] === 1) return process.env.NODE_ENV === 'production' ? 'loopback address' : null;
  if (zero(6)) return blockedV4(embedded());                                                     // ::a.b.c.d (compatible)
  if ((g[0] & 0xffc0) === 0xfe80) return 'link-local address';
  if ((g[0] & 0xff00) === 0xff00) return 'multicast address';
  if (g[0] === 0xfd00 && g[1] === 0x0ec2) return 'cloud metadata address';                       // fd00:ec2::/32 (AWS IMDS IPv6)
  return null;
}

export async function assertSafeUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('The URL is not valid'); }
  if (u.protocol !== 'https:') throw new Error('Only HTTPS URLs are allowed');
  if (u.username || u.password) throw new Error('Credentials must not be embedded in the URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => { throw new Error(`The host ${host} could not be resolved`); })).map((a) => a.address);
  for (const a of addrs) {
    const why = blockedAddress(a);
    if (why) throw new Error(`Destination refused: ${host} resolves to a ${why}`);
  }
  return u;
}

export async function probe(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; readBody?: boolean } = {}): Promise<ProbeResult> {
  const started = Date.now();
  try {
    await assertSafeUrl(url);
  } catch (e: any) {
    return { ok: false, reachable: false, ms: 0, message: e.message };
  }
  try {
    const res = await fetch(url, {
      method: init.method ?? 'GET', headers: { 'User-Agent': 'OT-Sentinel/1.0 (connection-test)', ...(init.headers ?? {}) }, body: init.body,
      redirect: 'manual', signal: AbortSignal.timeout(init.timeoutMs ?? 5000),
    });
    const ms = Date.now() - started;
    const body = init.readBody ? (await res.text().catch(() => '')).slice(0, 20_000) : undefined;
    if (!init.readBody) await res.body?.cancel().catch(() => {});
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, reachable: true, status: res.status, ms, body, message: `Endpoint responded with a redirect (${res.status}) to ${res.headers.get('location') ?? 'another location'}. Redirects are not followed; configure the final URL.` };
    }
    return { ok: res.ok, reachable: true, status: res.status, ms, body, message: res.ok ? `HTTP ${res.status} in ${ms} ms` : `Endpoint responded with HTTP ${res.status}` };
  } catch (e: any) {
    const ms = Date.now() - started;
    const cause = e?.cause?.code ?? e?.cause?.message ?? '';
    const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return { ok: false, reachable: false, ms, message: timedOut ? 'No response within 5 seconds (timed out)' : `Connection failed${cause ? `: ${cause}` : ''}` };
  }
}
