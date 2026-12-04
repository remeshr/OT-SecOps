import type { ReportDoc } from './doc.js';
import { renderDocx } from './docx.js';
import { renderHtml } from './html.js';
import { renderPdf } from './pdf.js';
import { renderXlsx } from './xlsx.js';

/** Every output format a ReportDoc can be rendered to. Add new renderers here. */
export const EXPORT_FORMATS = ['pdf', 'xlsx', 'docx', 'html'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const FORMAT_INFO: Record<ExportFormat, { ext: string; mime: string; label: string; maxRows: number | null }> = {
  pdf: { ext: 'pdf', mime: 'application/pdf', label: 'PDF', maxRows: 1_500 },
  xlsx: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel', maxRows: null },
  docx: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word', maxRows: 2_000 },
  html: { ext: 'html', mime: 'text/html; charset=utf-8', label: 'HTML', maxRows: 5_000 },
};

/** Cap table rows for page-oriented formats; Excel always contains every row. */
export function capRows(doc: ReportDoc, max: number | null): ReportDoc {
  if (!max) return doc;
  return { ...doc, tables: doc.tables.map((t) => (t.rows.length > max ? { ...t, rows: t.rows.slice(0, max), truncatedFrom: t.truncatedFrom ?? t.rows.length } : t)) };
}

export async function renderFormat(fmt: ExportFormat, doc: ReportDoc, opts: { maxRows?: number | null } = {}): Promise<Buffer> {
  // Renderers get their own copy: pdfmake mutates the arrays it is given, which would corrupt later formats.
  const capped = structuredClone(capRows(doc, opts.maxRows !== undefined ? opts.maxRows : FORMAT_INFO[fmt].maxRows));
  switch (fmt) {
    case 'pdf': return renderPdf(capped);
    case 'xlsx': return renderXlsx(capped);
    case 'docx': return renderDocx(capped);
    case 'html': return renderHtml(capped);
  }
}
