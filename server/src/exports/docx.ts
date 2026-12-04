import {
  AlignmentType, BorderStyle, Document, Footer, Header, ImageRun, Packer, PageNumber, PageOrientation, Paragraph, ShadingType, Table, TableCell,
  TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType, type IBorderOptions,
} from 'docx';
import { formatValue, humanize, type DocChart, type DocTable, type ReportDoc } from './doc.js';
import { chartSvg, colorFor, statusColor } from './pdf.js';
import { svgSize, svgToPng } from './raster.js';

/**
 * Word (.docx) renderer for a ReportDoc. Charts are the same SVG used by the PDF, rasterised to PNG
 * (WebAssembly, no native dependencies) and followed by a data table with proportional bars, so the
 * numbers stay readable and accessible even where images are stripped.
 */
const INK = '0F172A', MUTED = '64748B', LINE = 'E2E8F0', SOFT = 'F8FAFC', HEAD = '0F1E3D';
const FONT = 'Calibri';
const hex = (c: string) => c.replace('#', '').toUpperCase();
/** Strip characters that are illegal in XML 1.0 (would corrupt the document). */
const clean = (s: string) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

const run = (text: string, o: { bold?: boolean; color?: string; size?: number; italics?: boolean; caps?: boolean } = {}) =>
  new TextRun({ text: clean(text), bold: o.bold, color: o.color ?? INK, size: o.size ?? 19, italics: o.italics, allCaps: o.caps, font: FONT });
const para = (children: TextRun[], o: { after?: number; before?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; keepNext?: boolean } = {}) =>
  new Paragraph({ children, spacing: { before: o.before ?? 0, after: o.after ?? 80 }, alignment: o.align, keepNext: o.keepNext });
const h2 = (text: string) => new Paragraph({ children: [run(text, { bold: true, size: 26 })], spacing: { before: 280, after: 120 }, keepNext: true });
const h3 = (text: string) => new Paragraph({ children: [run(text, { bold: true, size: 21 })], spacing: { before: 160, after: 60 }, keepNext: true });

const none: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const thin: IBorderOptions = { style: BorderStyle.SINGLE, size: 4, color: LINE };
const NO_BORDERS = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
const ROW_BORDERS = { top: none, bottom: thin, left: none, right: none, insideHorizontal: thin, insideVertical: none };
const BOX_BORDERS = { top: thin, bottom: thin, left: thin, right: thin, insideHorizontal: thin, insideVertical: thin };

const cell = (children: Paragraph[], o: { fill?: string; width?: number; span?: number } = {}) => new TableCell({
  children, columnSpan: o.span, verticalAlign: VerticalAlign.CENTER,
  shading: o.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: o.fill } : undefined,
  margins: { top: 60, bottom: 60, left: 100, right: 100 },
  width: o.width ? { size: o.width, type: WidthType.PERCENTAGE } : undefined,
});

function titleBlock(doc: ReportDoc, generated: string) {
  const brand = hex(doc.primaryColor || '#1E4E8C');
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED,
    borders: { ...NO_BORDERS, left: { style: BorderStyle.SINGLE, size: 24, color: brand } },
    rows: [new TableRow({ children: [new TableCell({
      shading: { type: ShadingType.CLEAR, color: 'auto', fill: SOFT },
      margins: { top: 200, bottom: 200, left: 260, right: 200 },
      borders: { top: none, bottom: none, right: none, left: { style: BorderStyle.SINGLE, size: 24, color: brand } },
      children: [
        para([run(doc.productName, { bold: true, color: brand, size: 16, caps: true })], { after: 40 }),
        para([run(doc.title, { bold: true, size: 40 })], { after: 40 }),
        ...(doc.subtitle ? [para([run(doc.subtitle, { color: MUTED, size: 20 })], { after: 120 })] : []),
        para([
          run('Organisation  ', { color: MUTED, size: 17 }), run(doc.orgName, { size: 17 }),
          run('     Period  ', { color: MUTED, size: 17 }), run(doc.period ?? 'Current state', { size: 17 }),
          run('     Generated  ', { color: MUTED, size: 17 }), run(`${generated} (${doc.timezone})`, { size: 17 }),
        ], { after: 0 }),
      ],
    })] })],
  });
}

function kpiTable(doc: ReportDoc, perRow: number) {
  const kpis = doc.kpis ?? [];
  const rows: TableRow[] = [];
  for (let i = 0; i < kpis.length; i += perRow) {
    const slice = kpis.slice(i, i + perRow);
    const cells = slice.map((k) => cell([
      para([run(k.label, { color: MUTED, size: 16 })], { after: 20 }),
      para([run(String(k.value), { bold: true, size: 32, color: k.tone === 'bad' ? 'B42318' : k.tone === 'warn' ? 'B7791F' : k.tone === 'good' ? '2F855A' : INK })], { after: k.note ? 20 : 0 }),
      ...(k.note ? [para([run(k.note, { color: MUTED, size: 14 })], { after: 0 })] : []),
    ], { width: Math.floor(100 / perRow) }));
    while (cells.length < perRow) cells.push(cell([para([])], { width: Math.floor(100 / perRow) }));
    rows.push(new TableRow({ children: cells, cantSplit: true }));
  }
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED, borders: BOX_BORDERS, rows });
}

/** Category / value / share table with a proportional bar drawn from block characters (no images needed). */
function chartDataTable(c: DocChart) {
  const data = c.type === 'bar' || c.type === 'line' ? c.data.slice(-60) : c.data;
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  const max = Math.max(1, ...data.map((d) => d.value));
  const head = new TableRow({ tableHeader: true, children: ['Category', 'Value', 'Share', ''].map((h, i) =>
    cell([para([run(h, { bold: true, color: 'FFFFFF', size: 16 })], { after: 0, align: i === 1 || i === 2 ? AlignmentType.RIGHT : undefined })], { fill: HEAD, width: [38, 14, 12, 36][i] })) });
  const rows = data.map((d, i) => new TableRow({ cantSplit: true, children: [
    cell([para([run(trunc(humanize(d.label), 80), { size: 16 })], { after: 0 })], { width: 38 }),
    cell([para([run(d.value.toLocaleString('en-GB'), { size: 16 })], { after: 0, align: AlignmentType.RIGHT })], { width: 14 }),
    cell([para([run(`${Math.round((d.value / total) * 1000) / 10}%`, { size: 16, color: MUTED })], { after: 0, align: AlignmentType.RIGHT })], { width: 12 }),
    cell([para([run('█'.repeat(Math.max(d.value > 0 ? 1 : 0, Math.round((d.value / max) * 24))), { size: 14, color: hex(colorFor(d.label, i, d.color)) })], { after: 0 })], { width: 36 }),
  ] }));
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED, borders: ROW_BORDERS, rows: [head, ...rows] });
}

function dataTable(t: DocTable, doc: ReportDoc) {
  const head = new TableRow({ tableHeader: true, children: t.columns.map((c) => cell([para([run(c.label, { bold: true, color: 'FFFFFF', size: 15 })], { after: 0 })], { fill: HEAD })) });
  const body = t.rows.map((r, i) => new TableRow({ cantSplit: true, children: t.columns.map((c) => {
    const raw = r[c.key];
    const color = c.type === 'enum' && raw != null ? hex(statusColor(c.key, String(raw))) : INK;
    const strong = color !== INK && /severity|priority|criticality|rating/i.test(c.key);
    const numeric = c.type === 'number' || c.type === 'integer' || c.type === 'percent';
    return cell([para([run(trunc(formatValue(raw, c.type, doc.timezone), 400), { size: 15, color, bold: strong })], { after: 0, align: numeric ? AlignmentType.RIGHT : undefined })], { fill: i % 2 ? SOFT : undefined });
  }) }));
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: ROW_BORDERS, rows: [head, ...body] });
}

export async function renderDocx(doc: ReportDoc): Promise<Buffer> {
  const landscape = doc.landscape ?? (doc.tables[0]?.columns.length ?? 0) > 6;
  const generated = formatValue(doc.generatedAt, 'datetime', doc.timezone);
  // A4 content width in px (96 dpi) with 0.75" margins.
  const contentPx = Math.floor(((landscape ? 11.69 : 8.27) - 1.5) * 96);
  const children: (Paragraph | Table)[] = [];

  children.push(titleBlock(doc, generated));
  if (doc.isDemo) children.push(para([run('DEMONSTRATION DATA — this report was generated from synthetic records in demo mode.', { bold: true, color: 'B7791F', size: 17 })], { before: 160 }));

  children.push(h3('Scope & filters'));
  if (doc.filters.length) {
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED, borders: ROW_BORDERS,
      rows: doc.filters.map((f) => new TableRow({ children: [
        cell([para([run(f.label, { color: MUTED, size: 17 })], { after: 0 })], { width: 28 }),
        cell([para([run(f.value, { size: 17 })], { after: 0 })], { width: 72 }),
      ] })),
    }));
  } else children.push(para([run('All records within the requester’s authorised organisation and site scope.', { color: MUTED, size: 17 })]));

  if (doc.kpis?.length) { children.push(h2('Key indicators')); children.push(kpiTable(doc, landscape ? 6 : 4)); }
  if (doc.executiveSummary?.length) {
    children.push(h2('Executive summary'));
    for (const s of doc.executiveSummary) children.push(new Paragraph({ children: [run(s, { size: 20 })], bullet: { level: 0 }, spacing: { after: 60 } }));
  }
  if (doc.charts?.length) {
    children.push(h2('Analysis'));
    for (const c of doc.charts) {
      children.push(h3(c.title));
      const width = Math.min(contentPx, 620);
      try {
        const svg = chartSvg(c, width, 230);
        const size = svgSize(svg);
        const png = await svgToPng(svg, 2);
        children.push(new Paragraph({ keepNext: true, spacing: { after: 100 }, children: [new ImageRun({ type: 'png', data: png, transformation: { width: size.width, height: size.height }, altText: { name: c.title, title: c.title, description: `${c.title}: ${c.data.slice(0, 20).map((d) => `${humanize(d.label)} ${d.value}`).join(', ')}` } })] }));
      } catch {
        children.push(para([run('Chart image unavailable; values are listed below.', { color: MUTED, size: 16, italics: true })]));
      }
      if (c.data.length) children.push(chartDataTable(c));
      if (c.note) children.push(para([run(c.note, { color: MUTED, size: 15 })], { before: 60 }));
    }
  }
  for (const t of doc.tables) {
    children.push(h2(t.title));
    if (!t.rows.length) { children.push(para([run('No records match the selected filters.', { color: MUTED, size: 18 })])); continue; }
    children.push(dataTable(t, doc));
    const notes = [t.note, t.truncatedFrom ? `Showing ${t.rows.length.toLocaleString('en-GB')} of ${t.truncatedFrom.toLocaleString('en-GB')} matching records; the Excel export contains all rows.` : null].filter(Boolean) as string[];
    if (notes.length) children.push(para([run(notes.join(' '), { color: MUTED, size: 15 })], { before: 60 }));
  }
  if (doc.recommendations?.length) {
    children.push(h2('Recommendations'));
    doc.recommendations.forEach((r, i) => children.push(para([run(`${i + 1}.  `, { bold: true, size: 20 }), run(r, { size: 20 })], { after: 60 })));
  }
  children.push(h3('Data sources & freshness'));
  for (const n of doc.dataNotes) children.push(new Paragraph({ children: [run(n, { size: 16, color: MUTED })], bullet: { level: 0 }, spacing: { after: 40 } }));

  const document = new Document({
    creator: doc.productName, title: doc.title, description: doc.subtitle ?? doc.title, subject: doc.orgName,
    styles: { default: { document: { run: { font: FONT, size: 19, color: INK } } } },
    sections: [{
      properties: { page: { size: { orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT, width: 11906, height: 16838 }, margin: { top: 1000, bottom: 1000, left: 1080, right: 1080 } } },
      headers: { default: new Header({ children: [para([run(`${doc.productName} · ${doc.title}`, { color: MUTED, size: 14 })], { align: AlignmentType.RIGHT, after: 0 })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [
        run(`${doc.confidentiality} · ${doc.orgName} · generated ${generated} · `, { color: MUTED, size: 14 }),
        new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], color: MUTED, size: 14, font: FONT }),
      ] })] }) },
      children,
    }],
  });
  return Buffer.from(await Packer.toBuffer(document));
}
