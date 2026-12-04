import { formatDistanceToNowStrict } from 'date-fns';

let orgTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
let userTimezone: string | null = null;
let locale = 'en-GB';
let dateStyle: 'dmy' | 'mdy' | 'iso' = 'dmy';

export function configureFormat(opts: { orgTimezone?: string; userTimezone?: string | null; locale?: string; dateFormat?: string }) {
  if (opts.orgTimezone) orgTimezone = opts.orgTimezone;
  if (opts.userTimezone !== undefined) userTimezone = opts.userTimezone;
  if (opts.locale) locale = opts.locale;
  if (opts.dateFormat) dateStyle = opts.dateFormat.startsWith('yyyy') ? 'iso' : opts.dateFormat.startsWith('MM') ? 'mdy' : 'dmy';
}
export const displayTimezone = () => userTimezone || orgTimezone;

const valid = (v: unknown): v is string | number | Date => v !== null && v !== undefined && v !== '' && !Number.isNaN(new Date(v as any).getTime());

export function fmtDate(v: unknown, tz?: string) {
  if (!valid(v)) return '—';
  const d = new Date(v);
  // date-only values (YYYY-MM-DD) must not shift across timezones
  const isDateOnly = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const timeZone = isDateOnly ? 'UTC' : tz ?? displayTimezone();
  if (dateStyle === 'iso') return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return new Intl.DateTimeFormat(dateStyle === 'mdy' ? 'en-US' : locale, { timeZone, day: '2-digit', month: 'short', year: 'numeric' }).format(d);
}

export function fmtDateTime(v: unknown, tz?: string, withZone = false) {
  if (!valid(v)) return '—';
  const timeZone = tz ?? displayTimezone();
  return new Intl.DateTimeFormat(dateStyle === 'mdy' ? 'en-US' : locale, {
    timeZone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...(withZone ? { timeZoneName: 'short' } : {}),
  }).format(new Date(v));
}

export function fmtTime(v: unknown, tz?: string) {
  if (!valid(v)) return '—';
  return new Intl.DateTimeFormat(locale, { timeZone: tz ?? displayTimezone(), hour: '2-digit', minute: '2-digit' }).format(new Date(v));
}

export function fmtRelative(v: unknown) {
  if (!valid(v)) return '—';
  const d = new Date(v);
  const diff = Date.now() - d.getTime();
  if (Math.abs(diff) < 45_000) return 'just now';
  return formatDistanceToNowStrict(d, { addSuffix: true });
}

export function fmtNumber(v: unknown, digits = 0) {
  if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString(locale, { maximumFractionDigits: digits });
}

export function fmtBytes(v: unknown) {
  const n = Number(v);
  if (!v && v !== 0) return '—';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let x = n / 1024, i = 0;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return `${x.toFixed(x < 10 ? 1 : 0)} ${u[i]}`;
}

const ACRONYMS: Record<string, string> = {
  ot: 'OT', it: 'IT', plc: 'PLC', rtu: 'RTU', hmi: 'HMI', sis: 'SIS', dcs: 'DCS', ews: 'EWS', iiot: 'IIoT', mfa: 'MFA', os: 'OS', ip: 'IP', mac: 'MAC',
  api: 'API', sso: 'SSO', ai: 'AI', p1: 'P1', p2: 'P2', p3: 'P3', p4: 'P4', scada: 'SCADA', dmz: 'DMZ', pdf: 'PDF', xlsx: 'XLSX', cvss: 'CVSS', rto: 'RTO', rpo: 'RPO',
};
export function humanize(v: unknown) {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v).replace(/_/g, ' ');
  return s
    .split(' ')
    .map((w, i) => ACRONYMS[w.toLowerCase()] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export const plural = (n: number, word: string, pluralWord?: string) => `${fmtNumber(n)} ${n === 1 ? word : pluralWord ?? word + 's'}`;

export function initials(name?: string | null) {
  if (!name) return '?';
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
}
