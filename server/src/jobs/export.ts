import { loadPrincipal, orgBranding } from '../auth/principal.js';
import { q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { putObject } from '../lib/storage.js';
import { getResource, iterateResource } from '../resources/engine.js';
import type { FieldDef, ListQuery, ResourceDef } from '../resources/types.js';
import { humanize, type ColType, type DocColumn, type ReportDoc } from '../exports/doc.js';
import { FORMAT_INFO, renderFormat, type ExportFormat } from '../exports/index.js';
import { JobCancelled, registerJob } from './queue.js';

export interface ExportPayload {
  resource: string;
  formats: ExportFormat[];
  scope: 'selected' | 'filtered';
  query: ListQuery;
  columns?: string[];
  siteScope?: string[] | null;
  title?: string;
  filterLabels?: { label: string; value: string }[];
}

const PDF_ROW_LIMIT = 2000;

export function colType(f: FieldDef): ColType {
  if (f.type === 'ref' || f.type === 'uuid' || f.type === 'longtext' || f.type === 'json') return 'text';
  if (f.type === 'integer') return 'number';
  return f.type as ColType;
}

export function exportColumns(def: ResourceDef, requested?: string[]): DocColumn[] {
  const usable = (k: string) => {
    const f = def.fields[k];
    return f && !f.sensitive && !f.noExport && f.type !== 'json' && f.type !== 'ref' && f.type !== 'uuid';
  };
  const keys = requested?.length ? requested.filter(usable) : Object.keys(def.fields).filter(usable).slice(0, 14);
  if (!keys.length) keys.push(def.titleField);
  return keys.map((k) => ({ key: k, label: def.fields[k]?.label ?? humanize(k), type: colType(def.fields[k] ?? { label: k, type: 'text' }) }));
}

/** Supplementary breakdowns (by severity/status/site) for the summary and extra sheets. */
function breakdowns(def: ResourceDef, rows: any[]) {
  const keys = ['severity', 'priority', 'criticality', 'rating', 'status', 'site_name'].filter((k) => def.fields[k]);
  return keys.slice(0, 3).map((k) => {
    const counts = new Map<string, number>();
    for (const r of rows) { const v = r[k] ?? 'Unknown'; counts.set(v, (counts.get(v) ?? 0) + 1); }
    return { title: `By ${def.fields[k].label.toLowerCase()}`, type: (k === 'site_name' ? 'hbar' : 'donut') as 'hbar' | 'donut', data: [...counts].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value) };
  });
}

registerJob('export', async ({ job, progress, isCancelled }) => {
  const p: ExportPayload = job.payload;
  const auth = await loadPrincipal(job.org_id, job.user_id, p.siteScope);
  const def = getResource(p.resource);
  const perm = `${def.module}:export`;
  if (!auth || !auth.permissions.has(perm)) {
    const err: any = new Error('Permission to export this data was revoked before the export ran'); err.permanent = true; throw err;
  }
  const query: ListQuery = { ...p.query, ids: p.scope === 'selected' ? p.query.ids : undefined };
  if (p.scope === 'selected' && !query.ids?.length) { const e: any = new Error('No rows were selected'); e.permanent = true; throw e; }

  const rows: any[] = [];
  for await (const batch of iterateResource(def, auth, query)) {
    rows.push(...batch);
    if (await isCancelled()) throw new JobCancelled();
    await progress(Math.min(60, 5 + rows.length / 100));
  }
  const brand = await orgBranding(job.org_id);
  const columns = exportColumns(def, p.columns);
  const latest = rows.reduce((m, r) => (r.updated_at && (!m || r.updated_at > m) ? r.updated_at : m), null as any);
  const doc: ReportDoc = {
    title: p.title ?? `${def.plural} export`,
    subtitle: p.scope === 'selected' ? `${rows.length} selected records` : `${rows.length.toLocaleString('en-GB')} records matching the applied filters`,
    orgName: brand.orgName, productName: brand.productName, primaryColor: brand.primaryColor,
    generatedAt: new Date(), timezone: brand.timezone, generatedBy: auth.name, isDemo: brand.isDemo,
    filters: [
      ...(p.filterLabels ?? []),
      ...(p.query.q ? [{ label: 'Search', value: p.query.q }] : []),
      { label: 'Selection', value: p.scope === 'selected' ? 'Selected rows only' : 'All filtered results' },
      { label: 'Site scope', value: auth.siteScope ? `${auth.siteScope.length} authorised site(s)` : 'All authorised sites' },
    ],
    kpis: [{ label: 'Records', value: rows.length.toLocaleString('en-GB') }],
    charts: breakdowns(def, rows),
    tables: [{ title: def.plural, columns, rows }],
    dataNotes: [
      `Source: ${brand.productName} ${def.plural.toLowerCase()} register, queried at generation time with the requester’s permissions.`,
      latest ? `Most recent record update: ${new Date(latest).toISOString()}.` : 'No record timestamps available.',
      'Missing values are shown as “—” and mean unknown, not healthy.',
    ],
    confidentiality: brand.confidentiality,
  };
  const outputs: any[] = [];
  for (const fmt of [...new Set(p.formats)]) {
    if (await isCancelled()) throw new JobCancelled();
    const buf = await renderFormat(fmt, doc, { maxRows: fmt === 'pdf' ? PDF_ROW_LIMIT : undefined });
    const filename = `${def.name}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.${FORMAT_INFO[fmt].ext}`;
    const obj = await putObject(job.org_id, 'exports', filename, buf);
    const [file] = await q<any>(
      `INSERT INTO files (org_id, job_id, kind, object_key, filename, mime_type, size_bytes, resource, permission, created_by, expires_at)
       VALUES ($1,$2,'export',$3,$4,$5,$6,$7,$8,$9, now() + interval '7 days') RETURNING id, filename, size_bytes`,
      [job.org_id, job.id, obj.key, filename, FORMAT_INFO[fmt].mime, obj.size, def.name, perm, auth.userId]);
    outputs.push({ ...file, format: fmt });
    await progress(60 + (35 * outputs.length) / p.formats.length);
  }
  await audit(auth, { action: 'export.generate', targetType: def.name, targetLabel: doc.title, source: 'worker', changes: { rows: rows.length, formats: p.formats, scope: p.scope } });
  return { files: outputs, rows: rows.length };
});
