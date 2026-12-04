import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requirePerm, type AuthCtx } from '../auth/context.js';
import { one, q } from '../db/index.js';
import { enqueue } from '../jobs/queue.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { nextRef } from '../lib/util.js';

/**
 * Asset register import: upload → parse (xlsx via exceljs, CSV via a small RFC 4180 parser) → validation preview with
 * per-row errors, field mapping and duplicate detection (identity fingerprint / serial / MAC — never IP alone) →
 * the user decides create/update/skip per row → commit runs as a background job (`asset_import`).
 */

export const IMPORT_FIELDS: { key: string; label: string; aliases: string[]; required?: boolean; help?: string }[] = [
  { key: 'name', label: 'Asset name', aliases: ['name', 'asset name', 'asset', 'device', 'device name', 'tag', 'asset tag'], required: true },
  { key: 'site', label: 'Site (code or name)', aliases: ['site', 'site code', 'site name', 'location code'], required: true },
  { key: 'category', label: 'Category (key or name)', aliases: ['category', 'asset type', 'type', 'device type', 'category key', 'class'], required: true },
  { key: 'criticality', label: 'Criticality', aliases: ['criticality', 'business criticality', 'importance'], help: 'critical, high, medium, low or unknown (default medium)' },
  { key: 'hostname', label: 'Hostname', aliases: ['hostname', 'host', 'host name', 'dns name'] },
  { key: 'ip_addresses', label: 'IP addresses', aliases: ['ip', 'ip address', 'ip addresses', 'ips', 'ipv4'], help: 'Separate several with ; or ,' },
  { key: 'mac_addresses', label: 'MAC addresses', aliases: ['mac', 'mac address', 'mac addresses'] },
  { key: 'serial_number', label: 'Serial number', aliases: ['serial', 'serial number', 'serial no', 's/n', 'sn'] },
  { key: 'vendor', label: 'Vendor', aliases: ['vendor', 'manufacturer', 'make', 'oem'] },
  { key: 'model', label: 'Model', aliases: ['model', 'product', 'model number'] },
  { key: 'firmware', label: 'Firmware / software version', aliases: ['firmware', 'firmware version', 'version', 'software version', 'fw'] },
  { key: 'os', label: 'Operating system', aliases: ['os', 'operating system'] },
  { key: 'plant', label: 'Plant (code or name)', aliases: ['plant', 'plant code', 'unit'] },
  { key: 'area', label: 'Production area (code or name)', aliases: ['area', 'production area', 'area code', 'line', 'cell'] },
  { key: 'zone', label: 'Zone (name)', aliases: ['zone', 'network zone', 'security zone'] },
  { key: 'purdue_level', label: 'Purdue level', aliases: ['purdue', 'purdue level', 'level'] },
  { key: 'owner', label: 'Primary owner (email)', aliases: ['owner', 'owner email', 'primary owner', 'responsible', 'asset owner'] },
  { key: 'backup_owner', label: 'Backup owner (email)', aliases: ['backup owner', 'backup owner email', 'deputy'] },
  { key: 'operational_role', label: 'Operational role', aliases: ['role', 'operational role', 'function', 'purpose'] },
  { key: 'safety_relevant', label: 'Safety relevant', aliases: ['safety', 'safety relevant', 'sis', 'safety related'], help: 'yes/no' },
  { key: 'protocols', label: 'Protocols', aliases: ['protocols', 'protocol'] },
  { key: 'lifecycle_status', label: 'Lifecycle status', aliases: ['lifecycle', 'lifecycle status', 'status'] },
  { key: 'support_status', label: 'Support status', aliases: ['support', 'support status'] },
  { key: 'procurement_date', label: 'Procurement date', aliases: ['procured', 'procurement date', 'purchase date'] },
  { key: 'commission_date', label: 'Commissioning date', aliases: ['commissioned', 'commission date', 'commissioning date', 'install date'] },
  { key: 'support_expiry', label: 'Support expiry', aliases: ['support expiry', 'support end', 'warranty end'] },
  { key: 'eol_date', label: 'End of life', aliases: ['eol', 'end of life', 'eol date'] },
  { key: 'tags', label: 'Tags', aliases: ['tags', 'labels'] },
  { key: 'description', label: 'Description', aliases: ['description', 'notes', 'comment', 'comments'] },
];
const FIELD_KEYS = new Set(IMPORT_FIELDS.map((f) => f.key));
const MAX_ROWS = 5000;
const norm = (s: string) => s.toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();

// ---- Parsing ------------------------------------------------------------------------------------------
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const counts = { ',': (firstLine.match(/,/g) ?? []).length, ';': (firstLine.match(/;/g) ?? []).length, '\t': (firstLine.match(/\t/g) ?? []).length };
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[1] ?? 0) > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ',';
  const rows: string[][] = [];
  let row: string[] = [], field = '', inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else if (c === '"' && field === '') inQuotes = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

async function parseXlsx(buf: Buffer): Promise<string[][]> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) return [];
  const out: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    const vals: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) {
      const v: any = r.getCell(c).value;
      let s = '';
      if (v === null || v === undefined) s = '';
      else if (v instanceof Date) s = v.toISOString().slice(0, 10);
      else if (typeof v === 'object') {
        if ('richText' in v) s = v.richText.map((t: any) => t.text).join('');
        else if ('text' in v) s = String(v.text);
        else if ('result' in v) s = v.result instanceof Date ? v.result.toISOString().slice(0, 10) : String(v.result ?? '');
        else if ('error' in v) s = '';
        else s = String(v);
      } else s = String(v);
      vals.push(s.trim());
    }
    out.push(vals);
  });
  return out.filter((r) => r.some((v) => v !== ''));
}

export function guessMapping(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  headers.forEach((h, i) => {
    const n = norm(h);
    const f = IMPORT_FIELDS.find((x) => !used.has(x.key) && (x.aliases.includes(n) || norm(x.label) === n || x.key === n.replace(/ /g, '_')));
    if (f) { mapping[String(i)] = f.key; used.add(f.key); }
  });
  return mapping;
}

// ---- Validation ---------------------------------------------------------------------------------------
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^[0-9a-f:]+$/i;
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;
const list = (v: string) => v.split(/[;,|\n]+/).map((s) => s.trim()).filter(Boolean);
const ENUMS: Record<string, string[]> = {
  criticality: ['critical', 'high', 'medium', 'low', 'unknown'],
  purdue_level: ['L0', 'L1', 'L2', 'L3', 'L3.5 DMZ', 'L4', 'L5'],
  lifecycle_status: ['planned', 'commissioning', 'active', 'end_of_support', 'end_of_life', 'retired'],
  support_status: ['supported', 'extended', 'unsupported', 'unknown'],
};
export const fingerprintOf = (serial?: string | null, vendor?: string | null, model?: string | null, macs?: string[]) =>
  serial ? `sn:${String(vendor ?? '').toLowerCase()}|${String(model ?? '').toLowerCase()}|${String(serial).toLowerCase()}`
    : macs?.[0] ? `mac:${macs[0].toLowerCase()}` : null;

interface Lookups {
  sites: any[]; categories: any[]; zones: any[]; users: any[];
}
async function loadLookups(auth: AuthCtx): Promise<Lookups> {
  const [sites, categories, zones, users] = await Promise.all([
    q<any>(`SELECT id, code, name, kind, parent_id FROM sites WHERE org_id = $1`, [auth.orgId]),
    q<any>(`SELECT id, key, name, default_criticality FROM asset_categories WHERE org_id = $1`, [auth.orgId]),
    q<any>(`SELECT id, name, site_id, purdue_level FROM zones WHERE org_id = $1`, [auth.orgId]),
    q<any>(`SELECT u.id, lower(u.email) AS email, lower(u.name) AS name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.status = 'active'`, [auth.orgId]),
  ]);
  return { sites, categories, zones, users };
}

const dateVal = (v: string) => {
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(v); // dd/mm/yyyy (UK/EU registers)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const n = Number(v);
  if (Number.isFinite(n) && n > 20000 && n < 80000) return new Date(Math.round((n - 25569) * 86400_000)).toISOString().slice(0, 10); // Excel serial date
  return null;
};

export interface PreviewRow {
  row: number;
  raw: Record<string, string>;
  values: Record<string, any>;
  display: Record<string, string>;
  errors: { field: string; message: string }[];
  warnings: string[];
  duplicate?: { id: string; ref: string; name: string; matchedBy: string; fingerprintMatch: boolean; site_name?: string } | null;
  inFileDuplicateOf?: number | null;
  ipNote?: string | null;
  /** Values filled in by default (applied to new assets only, never to updates). */
  defaulted?: string[];
  action: 'create' | 'update' | 'skip';
}

export async function validateRows(auth: AuthCtx, headers: string[], rows: string[][], mapping: Record<string, string>) {
  const lk = await loadLookups(auth);
  const scope = auth.siteScope ? new Set(auth.siteScope) : null;
  const findSite = (v: string, kind?: string) => {
    const n = v.toLowerCase();
    return lk.sites.find((s) => (!kind || s.kind === kind) && (s.code.toLowerCase() === n || s.name.toLowerCase() === n));
  };
  const findUser = (v: string) => { const n = v.toLowerCase(); return lk.users.find((u) => u.email === n || u.name === n); };
  const out: PreviewRow[] = [];
  const fps = new Map<string, number>();
  const serials = new Map<string, number>();
  const macsSeen = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const raw: Record<string, string> = Object.fromEntries(headers.map((h, j) => [h || `Column ${j + 1}`, (r[j] ?? '').trim()]));
    const get = (key: string) => {
      const idx = Object.entries(mapping).find(([, k]) => k === key)?.[0];
      return idx === undefined ? '' : (r[Number(idx)] ?? '').trim();
    };
    const errors: PreviewRow['errors'] = [];
    const warnings: string[] = [];
    const v: Record<string, any> = {};
    const display: Record<string, string> = {};
    const name = get('name');
    if (!name) errors.push({ field: 'name', message: 'Asset name is required' }); else if (name.length > 200) errors.push({ field: 'name', message: 'Name is too long' }); else v.name = name;
    display.name = name;
    // Site / plant / area
    const siteV = get('site');
    display.site = siteV;
    let site: any;
    if (!siteV) errors.push({ field: 'site', message: 'Site is required' });
    else {
      site = findSite(siteV, 'site') ?? findSite(siteV);
      if (!site) errors.push({ field: 'site', message: `Unknown site "${siteV}"` });
      else {
        // A plant or area given as "site" resolves to its top-level site.
        let top = site; const chain = [site];
        while (top.parent_id) { top = lk.sites.find((s) => s.id === top.parent_id) ?? top; chain.push(top); if (!top.parent_id) break; }
        v.site_id = top.id;
        if (site.kind === 'plant') v.plant_id = site.id;
        if (site.kind === 'area') { v.area_id = site.id; const plant = chain.find((c) => c.kind === 'plant'); if (plant) v.plant_id = plant.id; }
        if (scope && !scope.has(top.id)) errors.push({ field: 'site', message: `Site "${siteV}" is outside your access scope` });
      }
    }
    const plantV = get('plant');
    if (plantV) {
      const p = findSite(plantV, 'plant');
      if (!p) errors.push({ field: 'plant', message: `Unknown plant "${plantV}"` });
      else if (v.site_id && p.parent_id !== v.site_id) errors.push({ field: 'plant', message: `Plant "${plantV}" does not belong to site "${siteV}"` });
      else v.plant_id = p.id;
    }
    const areaV = get('area');
    if (areaV) {
      const ar = findSite(areaV, 'area');
      if (!ar) errors.push({ field: 'area', message: `Unknown production area "${areaV}"` });
      else if (v.plant_id && ar.parent_id !== v.plant_id) errors.push({ field: 'area', message: `Area "${areaV}" does not belong to the plant` });
      else { v.area_id = ar.id; if (!v.plant_id) v.plant_id = ar.parent_id; }
    }
    // Category
    const catV = get('category');
    display.category = catV;
    let cat: any;
    if (!catV) errors.push({ field: 'category', message: 'Category is required' });
    else {
      const n = catV.toLowerCase();
      cat = lk.categories.find((c) => c.key.toLowerCase() === n || c.name.toLowerCase() === n || c.name.toLowerCase().replace(/s$/, '') === n);
      if (!cat) errors.push({ field: 'category', message: `Unknown category "${catV}"` }); else v.category_id = cat.id;
    }
    // Enumerations
    for (const k of ['criticality', 'purdue_level', 'lifecycle_status', 'support_status']) {
      const raw = get(k);
      if (!raw) continue;
      const match = ENUMS[k].find((e) => e.toLowerCase() === raw.toLowerCase().replace(/ /g, k === 'purdue_level' ? ' ' : '_') || e.toLowerCase() === raw.toLowerCase());
      if (!match) errors.push({ field: k, message: `"${raw}" is not a valid value (${ENUMS[k].join(', ')})` }); else v[k] = match;
    }
    const defaulted: string[] = [];
    if (!v.criticality && !get('criticality')) {
      v.criticality = cat?.default_criticality && ENUMS.criticality.includes(cat.default_criticality) ? cat.default_criticality : 'medium';
      defaulted.push('criticality');
      warnings.push(`Criticality not given — new assets default to ${v.criticality}; existing assets keep their criticality`);
    }
    display.criticality = v.criticality;
    // Network identity
    const ips = list(get('ip_addresses'));
    const badIp = ips.find((ip) => !IPV4.test(ip) && !(ip.includes(':') && IPV6.test(ip)));
    if (badIp) errors.push({ field: 'ip_addresses', message: `Invalid IP address "${badIp}"` }); else if (ips.length) v.ip_addresses = ips;
    display.ip = ips.join(', ');
    const rawMacs = list(get('mac_addresses'));
    const macs = rawMacs.map((m) => m.toLowerCase().replace(/-/g, ':'));
    const badMac = rawMacs.find((m) => !MAC.test(m));
    if (badMac) errors.push({ field: 'mac_addresses', message: `Invalid MAC address "${badMac}"` }); else if (macs.length) v.mac_addresses = macs;
    for (const k of ['hostname', 'serial_number', 'vendor', 'model', 'firmware', 'os', 'operational_role', 'description']) {
      const x = get(k);
      if (x) { if (x.length > (k === 'description' ? 5000 : 300)) errors.push({ field: k, message: 'Value is too long' }); else v[k] = x; }
    }
    display.serial = v.serial_number ?? '';
    display.vendor = [v.vendor, v.model].filter(Boolean).join(' · ');
    for (const k of ['protocols', 'tags']) { const x = list(get(k)); if (x.length) v[k] = x; }
    const safety = get('safety_relevant');
    if (safety) {
      if (/^(y|yes|true|1|x|sis)$/i.test(safety)) v.safety_relevant = true;
      else if (/^(n|no|false|0)$/i.test(safety)) v.safety_relevant = false;
      else errors.push({ field: 'safety_relevant', message: `Use yes or no (got "${safety}")` });
    }
    for (const k of ['procurement_date', 'commission_date', 'support_expiry', 'eol_date']) {
      const x = get(k);
      if (!x) continue;
      const d = dateVal(x);
      if (!d || Number.isNaN(new Date(d).getTime())) errors.push({ field: k, message: `Invalid date "${x}" (use YYYY-MM-DD)` }); else v[k] = d;
    }
    // Zone
    const zoneV = get('zone');
    if (zoneV) {
      const z = lk.zones.find((zz) => zz.name.toLowerCase() === zoneV.toLowerCase() && (!v.site_id || zz.site_id === v.site_id));
      if (!z) warnings.push(`Zone "${zoneV}" not found at this site — left unassigned`); else { v.zone_id = z.id; if (!v.purdue_level) v.purdue_level = z.purdue_level; }
    }
    // Owners (unknown people are a warning, never silently created)
    for (const [k, col] of [['owner', 'owner_id'], ['backup_owner', 'backup_owner_id']] as const) {
      const x = get(k);
      if (!x) continue;
      const u = findUser(x);
      if (!u) warnings.push(`${k === 'owner' ? 'Owner' : 'Backup owner'} "${x}" is not a member of this organisation — left unassigned`); else v[col] = u.id;
    }
    // In-file duplicates
    const fp = fingerprintOf(v.serial_number, v.vendor, v.model, v.mac_addresses);
    let inFileDuplicateOf: number | null = null;
    if (fp && fps.has(fp)) inFileDuplicateOf = fps.get(fp)!;
    else if (v.serial_number && serials.has(v.serial_number.toLowerCase())) inFileDuplicateOf = serials.get(v.serial_number.toLowerCase())!;
    else { const m = (v.mac_addresses ?? []).find((x: string) => macsSeen.has(x)); if (m) inFileDuplicateOf = macsSeen.get(m)!; }
    if (inFileDuplicateOf) errors.push({ field: 'identity', message: `Same device identity as row ${inFileDuplicateOf} in this file` });
    const rowNo = i + 2; // header is row 1
    if (fp && !fps.has(fp)) fps.set(fp, rowNo);
    if (v.serial_number && !serials.has(v.serial_number.toLowerCase())) serials.set(v.serial_number.toLowerCase(), rowNo);
    for (const m of v.mac_addresses ?? []) if (!macsSeen.has(m)) macsSeen.set(m, rowNo);
    if (!v.serial_number && !v.mac_addresses?.length) warnings.push('No serial number or MAC address: duplicates can only be detected by hostname. IP address is never used as identity.');
    out.push({ row: rowNo, raw, values: v, defaulted, display, errors, warnings, duplicate: null, inFileDuplicateOf, ipNote: null, action: errors.length ? 'skip' : 'create' });
  }
  // Existing-asset matches (batched).
  const fpList = out.map((r) => fingerprintOf(r.values.serial_number, r.values.vendor, r.values.model, r.values.mac_addresses)).filter(Boolean) as string[];
  const serialList = out.map((r) => r.values.serial_number?.toLowerCase()).filter(Boolean);
  const macList = out.flatMap((r) => r.values.mac_addresses ?? []);
  const hostList = out.map((r) => r.values.hostname?.toLowerCase()).filter(Boolean);
  const ipList = out.flatMap((r) => r.values.ip_addresses ?? []);
  const existing = await q<any>(`SELECT a.id, a.ref, a.name, a.fingerprint, lower(a.serial_number) AS serial, a.mac_addresses, lower(a.hostname) AS hostname, a.site_id, a.ip_addresses, s.name AS site_name
    FROM assets a LEFT JOIN sites s ON s.id = a.site_id
    WHERE a.org_id = $1 AND a.lifecycle_status <> 'retired' AND (a.fingerprint = ANY($2::text[]) OR lower(a.serial_number) = ANY($3::text[]) OR a.mac_addresses && $4::text[]
      OR lower(a.hostname) = ANY($5::text[]) OR a.ip_addresses && $6::text[])`, [auth.orgId, fpList, serialList, macList, hostList, ipList]);
  for (const r of out) {
    const fp = fingerprintOf(r.values.serial_number, r.values.vendor, r.values.model, r.values.mac_addresses);
    let m = fp ? existing.find((e) => e.fingerprint === fp) : undefined;
    let by = m ? (fp!.startsWith('sn:') ? 'Identity fingerprint (vendor + model + serial)' : 'Identity fingerprint (MAC address)') : '';
    if (!m && r.values.serial_number) { m = existing.find((e) => e.serial && e.serial === r.values.serial_number.toLowerCase()); if (m) by = 'Serial number'; }
    if (!m && r.values.mac_addresses?.length) { m = existing.find((e) => (e.mac_addresses ?? []).some((x: string) => r.values.mac_addresses.includes(x.toLowerCase()))); if (m) by = 'MAC address'; }
    if (!m && r.values.hostname) { m = existing.find((e) => e.hostname && e.hostname === r.values.hostname.toLowerCase() && e.site_id === r.values.site_id); if (m) by = 'Hostname at the same site'; }
    if (m) {
      r.duplicate = { id: m.id, ref: m.ref, name: m.name, matchedBy: by, fingerprintMatch: !!fp && m.fingerprint === fp, site_name: m.site_name };
      if (!r.errors.length) r.action = 'update';
      if (scope && !scope.has(m.site_id)) { r.errors.push({ field: 'identity', message: `Matches ${m.ref}, which is outside your site scope` }); r.action = 'skip'; }
    } else if (r.values.ip_addresses?.length) {
      const ipHit = existing.find((e) => (e.ip_addresses ?? []).some((x: string) => r.values.ip_addresses.includes(x)));
      if (ipHit) r.ipNote = `IP address also recorded on ${ipHit.ref} (${ipHit.name}). IP is not identity — this row is treated as a separate device unless you skip it.`;
    }
  }
  return out;
}

function summarise(rows: PreviewRow[]) {
  return {
    total_rows: rows.length,
    error_rows: rows.filter((r) => r.errors.length).length,
    valid_rows: rows.filter((r) => !r.errors.length).length,
    duplicate_rows: rows.filter((r) => r.duplicate).length,
  };
}
const flatErrors = (rows: PreviewRow[]) => rows.flatMap((r) => r.errors.map((e) => ({ row: r.row, field: e.field, message: e.message, name: r.display.name })));

async function loadRun(auth: AuthCtx, id: string) {
  const run = await one<any>(`SELECT * FROM v_import_runs WHERE org_id = $1 AND id = $2`, [auth.orgId, id]);
  if (!run) throw notFound('Import not found');
  return run;
}

const routes: FastifyPluginAsync = async (app) => {
  app.get('/imports/fields', async (req) => {
    requirePerm(req, 'assets:read');
    return IMPORT_FIELDS;
  });

  app.get('/imports/template', async (req, reply) => {
    requirePerm(req, 'assets:read');
    const cols = IMPORT_FIELDS.map((f) => f.label);
    const example = ['NFD-PLC-101', 'NFD', 'plc', 'high', 'nfd-plc-101', '10.10.20.31', '00:1b:1b:aa:bb:01', 'S C-X4U12345', 'Siemens', 'S7-1500 CPU 1516-3 PN/DP', 'V2.9.4', '',
      '', '', '', 'L1', 'engineer@example.com', '', 'Line 1 filler control', 'no', 'S7comm-plus; PROFINET', 'active', 'supported', '2021-03-01', '2021-06-15', '2028-12-31', '', 'production', ''];
    const esc = (s: string) => (/[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="ot-sentinel-asset-import-template.csv"');
    return '﻿' + [cols.map(esc).join(','), example.map(esc).join(',')].join('\r\n') + '\r\n';
  });

  /** Upload a file and build the validation preview. Nothing is written to the inventory at this stage. */
  app.post('/imports/assets', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const file = await req.file();
    if (!file) throw badRequest('Choose an Excel (.xlsx) or CSV file');
    const name = file.filename ?? 'import';
    if (!/\.(xlsx|csv|txt)$/i.test(name)) throw badRequest('Only .xlsx and .csv files can be imported');
    const buf = await file.toBuffer();
    if (buf.length > 10 * 1024 * 1024) throw badRequest('The file is larger than 10 MB. Split it into smaller imports.');
    let table: string[][];
    try { table = /\.xlsx$/i.test(name) ? await parseXlsx(buf) : parseCsv(buf.toString('utf8')); }
    catch { throw badRequest('The file could not be read. Check that it is a valid .xlsx or UTF-8 CSV file.'); }
    if (table.length < 2) throw badRequest('The file needs a header row and at least one data row');
    const headers = table[0].map((h, i) => h.trim() || `Column ${i + 1}`);
    const body = table.slice(1);
    if (body.length > MAX_ROWS) throw badRequest(`The file has ${body.length.toLocaleString('en-GB')} rows; the limit per import is ${MAX_ROWS.toLocaleString('en-GB')}.`);
    const mapping = guessMapping(headers);
    const rows = await validateRows(a, headers, body, mapping);
    const sum = summarise(rows);
    const ref = await nextRef(a.orgId, 'IMP');
    const run = await one<any>(`INSERT INTO import_runs (org_id, ref, resource, filename, status, total_rows, valid_rows, error_rows, duplicate_rows, errors, preview, created_by)
      VALUES ($1,$2,'assets',$3,'ready',$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [a.orgId, ref, name.slice(0, 200), sum.total_rows, sum.valid_rows, sum.error_rows, sum.duplicate_rows, JSON.stringify(flatErrors(rows)),
        JSON.stringify({ headers, body, mapping, rows }), a.userId]);
    await audit(a, { action: 'import_runs.upload', targetType: 'import_runs', targetId: run!.id, targetLabel: name, changes: sum });
    return { id: run!.id, ref, ...sum };
  });

  app.get('/imports/:id', async (req) => {
    const a = requirePerm(req, 'assets:read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const run = await loadRun(a, id);
    const preview = run.preview && !Array.isArray(run.preview) ? run.preview : { headers: [], mapping: {}, rows: [] };
    const job = run.status === 'importing' || run.status === 'completed' || run.status === 'failed'
      ? await one<any>(`SELECT id, status, progress, error, result FROM jobs WHERE org_id = $1 AND type = 'asset_import' AND payload->>'importId' = $2 ORDER BY created_at DESC LIMIT 1`, [a.orgId, id])
      : null;
    return {
      ...run, preview: undefined,
      headers: preview.headers ?? [], mapping: preview.mapping ?? {}, rows: preview.rows ?? [], results: preview.results ?? null,
      fields: IMPORT_FIELDS, job,
    };
  });

  /** Change the column → field mapping and re-run validation on the stored rows. */
  app.post('/imports/:id/remap', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { mapping } = z.object({ mapping: z.record(z.string(), z.string()) }).parse(req.body);
    const run = await loadRun(a, id);
    if (run.status !== 'ready') throw conflict(`This import is ${run.status} and can no longer be changed`);
    const clean: Record<string, string> = {};
    const used = new Set<string>();
    for (const [col, key] of Object.entries(mapping)) {
      if (!key || key === '__ignore') continue;
      if (!FIELD_KEYS.has(key)) throw badRequest(`Unknown field "${key}"`);
      if (used.has(key)) throw badRequest(`"${IMPORT_FIELDS.find((f) => f.key === key)?.label}" is mapped to more than one column`);
      if (!/^\d+$/.test(col) || Number(col) >= (run.preview.headers?.length ?? 0)) throw badRequest('Invalid column');
      clean[col] = key; used.add(key);
    }
    const rows = await validateRows(a, run.preview.headers, run.preview.body, clean);
    const sum = summarise(rows);
    await q(`UPDATE import_runs SET preview = $3, errors = $4, total_rows = $5, valid_rows = $6, error_rows = $7, duplicate_rows = $8 WHERE org_id = $1 AND id = $2`,
      [a.orgId, id, JSON.stringify({ ...run.preview, mapping: clean, rows }), JSON.stringify(flatErrors(rows)), sum.total_rows, sum.valid_rows, sum.error_rows, sum.duplicate_rows]);
    await audit(a, { action: 'import_runs.remap', targetType: 'import_runs', targetId: id, targetLabel: run.filename, changes: { mapped: Object.values(clean) } });
    return { ok: true, ...sum };
  });

  /** Commit the user's per-row decisions. Runs in the background so large registers do not block the browser. */
  app.post('/imports/:id/commit', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { decisions } = z.object({ decisions: z.record(z.string(), z.enum(['create', 'update', 'skip'])).default({}) }).parse(req.body ?? {});
    const run = await loadRun(a, id);
    if (run.status !== 'ready') throw conflict(`This import is ${run.status}`);
    const rows: PreviewRow[] = run.preview.rows ?? [];
    let planned = 0;
    for (const r of rows) {
      const d = decisions[String(r.row)] ?? r.action;
      if (d !== 'skip' && r.errors.length) throw badRequest(`Row ${r.row} has validation errors and can only be skipped`);
      if (d === 'update' && !r.duplicate) throw badRequest(`Row ${r.row} does not match an existing asset; choose create or skip`);
      if (d === 'create' && r.duplicate?.fingerprintMatch) throw badRequest(`Row ${r.row} has the same identity fingerprint as ${r.duplicate.ref}; update it or skip`);
      if (d !== 'skip') planned++;
    }
    if (!planned) throw badRequest('Every row is skipped — there is nothing to import');
    await q(`UPDATE import_runs SET status = 'importing' WHERE org_id = $1 AND id = $2 AND status = 'ready'`, [a.orgId, id]);
    const job = await enqueue({ orgId: a.orgId, userId: a.userId, type: 'asset_import', title: `Asset import ${run.ref} (${planned.toLocaleString('en-GB')} rows)`,
      payload: { importId: id, decisions, siteScope: a.siteScope } });
    await audit(a, { action: 'import_runs.commit', targetType: 'import_runs', targetId: id, targetLabel: run.filename, changes: { planned } });
    return { job, planned };
  });

  app.post('/imports/:id/cancel', async (req) => {
    const a = requirePerm(req, 'assets:write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const run = await loadRun(a, id);
    if (run.status !== 'ready' && run.status !== 'validating') throw conflict(`This import is ${run.status} and cannot be cancelled`);
    await q(`UPDATE import_runs SET status = 'cancelled', finished_at = now() WHERE org_id = $1 AND id = $2`, [a.orgId, id]);
    await audit(a, { action: 'import_runs.cancel', targetType: 'import_runs', targetId: id, targetLabel: run.filename });
    return { ok: true };
  });

  /** Validation errors as CSV (for fixing the source register). */
  app.get('/imports/:id/errors.csv', async (req, reply) => {
    const a = requirePerm(req, 'assets:read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const run = await loadRun(a, id);
    const esc = (s: unknown) => { const v = String(s ?? ''); const safe = /^[=+\-@]/.test(v) ? `'${v}` : v; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
    const lines = [['Row', 'Asset', 'Field', 'Problem'].join(','), ...(run.errors ?? []).map((e: any) => [e.row, e.name, e.field, e.message].map(esc).join(','))];
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename="${run.ref}-validation-errors.csv"`);
    return '﻿' + lines.join('\r\n') + '\r\n';
  });
};

export default routes;
