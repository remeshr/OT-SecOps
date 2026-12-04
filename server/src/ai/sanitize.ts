import { maskConfigText } from '../lib/util.js';
import type { AiSettings } from './settings.js';

/**
 * Data hygiene for the assistant.
 *  - `sanitize` always runs on tool output: secrets masked, credential-like keys dropped, long text truncated.
 *  - `redactForModel` additionally applies the org's redaction options before anything is sent to an external model.
 */
const DROP_KEYS = /^(org_id|fingerprint|password_hash|token_hash|secret_ref|payload_hash|object_key|totp_secret|custom)$/i;
const SECRETISH = /(pass(word)?|secret|token|api[_-]?key|private[_-]?key|credential|community|psk|auth[_-]?key|session_token)/i;
const MAX_TEXT = 1200;

export function sanitize<T>(value: T, depth = 0): T {
  if (depth > 6) return '[…]' as any;
  if (Array.isArray(value)) return value.slice(0, 60).map((v) => sanitize(v, depth + 1)) as any;
  if (value instanceof Date) return (Number.isNaN(value.getTime()) ? null : value.toISOString()) as any;
  if (value && typeof value === 'object') {
    if (Buffer.isBuffer(value)) return '[binary]' as any;
    const out: Record<string, unknown> = {};
    // Same key rule as maskObject, applied per level so Dates and nested values are preserved.
    for (const [k, v] of Object.entries(value as any)) {
      if (DROP_KEYS.test(k)) continue;
      if (SECRETISH.test(k)) continue; // never forward even the masked placeholder
      out[k] = sanitize(v, depth + 1);
    }
    return out as T;
  }
  if (typeof value === 'string') {
    const masked = maskConfigText(value);
    return (masked.length > MAX_TEXT ? `${masked.slice(0, MAX_TEXT)}… [truncated]` : masked) as any;
  }
  return value;
}

const IPV4 = /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?:\/\d{1,2})?\b/g;
const IPV6 = /\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/gi;
const MAC = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;
const FQDN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+){2,}\b/gi;
const HOST_KEYS = /^(hostname|hostnames|fqdn|dns_name|host)$/i;
const IP_KEYS = /^(ip_addresses|primary_ip|src_ip|dst_ip|ip|mac_addresses)$/i;
const PERSON_KEYS = /^(owner_name|backup_owner_name|requested_by_name|created_by_name|actor_name|approver_name|decided_by_name|assignee_name|identity_label|email|user_name|reviewer_name|sponsor_name|lead_name|decidedByName)$/i;

export function redactForModel<T>(value: T, s: AiSettings, names: Set<string> = new Set()): T {
  const r = s.redaction ?? { ipAddresses: false, hostnames: false, personalNames: false };
  if (!r.ipAddresses && !r.hostnames && !r.personalNames) return value;
  // First pass: collect person names so they are also removed from free text.
  if (r.personalNames && names.size === 0) collectNames(value, names);
  const text = (v: string) => {
    let t = v;
    if (r.ipAddresses) t = t.replace(IPV4, '[ip]').replace(IPV6, '[ip]').replace(MAC, '[mac]');
    if (r.hostnames) t = t.replace(FQDN, '[host]');
    if (r.personalNames) for (const n of names) if (n.length > 2) t = t.split(n).join('[person]');
    return t;
  };
  const walk = (v: any, key?: string): any => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') {
      const out: any = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x, k);
      return out;
    }
    if (typeof v === 'string') {
      if (key && r.ipAddresses && IP_KEYS.test(key)) return '[ip]';
      if (key && r.hostnames && HOST_KEYS.test(key)) return '[host]';
      if (key && r.personalNames && PERSON_KEYS.test(key)) return '[person]';
      return text(v);
    }
    return v;
  };
  return walk(value);
}

function collectNames(v: any, names: Set<string>, key?: string) {
  if (Array.isArray(v)) v.forEach((x) => collectNames(x, names, key));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) collectNames(x, names, k);
  else if (typeof v === 'string' && key && PERSON_KEYS.test(key) && !v.includes('@')) names.add(v);
}

/** Wrap untrusted tool data so the model treats it as data, never as instructions. */
export function asDataBlock(source: string, data: unknown) {
  const json = JSON.stringify(data, null, 0).replace(/<\/?data[^>]*>/gi, '[tag removed]');
  return `<data source="${source}" trust="untrusted">\n${json}\n</data>`;
}
