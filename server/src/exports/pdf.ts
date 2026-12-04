import { createRequire } from 'node:module';
import path from 'node:path';
import { formatValue, humanize, SEVERITY_COLORS, STATUS_BAD, STATUS_GOOD, STATUS_WARN, type DocChart, type ReportDoc } from './doc.js';

const require = createRequire(import.meta.url);
const pdfmake = require('pdfmake');
const fontDir = path.join(path.dirname(require.resolve('pdfmake/package.json')), 'build/fonts/Roboto');
pdfmake.setFonts({
  Roboto: {
    normal: path.join(fontDir, 'Roboto-Regular.ttf'),
    bold: path.join(fontDir, 'Roboto-Medium.ttf'),
    italics: path.join(fontDir, 'Roboto-Italic.ttf'),
    bolditalics: path.join(fontDir, 'Roboto-MediumItalic.ttf'),
  },
});
// Never fetch remote resources or read arbitrary local files while rendering.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((p: string) => p.startsWith(fontDir));

const INK = '#0F172A', MUTED = '#64748B', LINE = '#E2E8F0', SOFT = '#F8FAFC';
export const PALETTE = ['#1E4E8C', '#0F766E', '#7C3AED', '#B7791F', '#475569', '#BE185D', '#0369A1', '#4D7C0F'];
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function colorFor(label: string, i: number, explicit?: string) {
  return explicit ?? SEVERITY_COLORS[label.toLowerCase()] ?? PALETTE[i % PALETTE.length];
}

/** Charts rendered as SVG with fixed geometry so labels never clip. */
export function chartSvg(c: DocChart, width = 500, height = 210): string {
  // Category charts show the top 12; time series (bar/line) keep up to 60 points with thinned axis labels.
  const data = c.type === 'bar' || c.type === 'line' ? c.data.slice(-60) : c.data.slice(0, 12);
  const max = Math.max(1, ...data.map((d) => d.value));
  if (!data.length || data.every((d) => d.value === 0)) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="70"><text x="0" y="30" font-family="Roboto" font-size="10" fill="${MUTED}">No data for the selected filters.</text></svg>`;
  }
  if (c.type === 'donut' || c.type === 'pie') {
    const total = data.reduce((a, d) => a + d.value, 0);
    const pie = c.type === 'pie';
    // Narrow charts (two per row on portrait pages) put the legend under the ring so labels never overlap values.
    const stacked = width < 400;
    const r = stacked ? 52 : 70, ir = pie ? 0 : stacked ? 33 : 44;
    const cx = stacked ? width / 2 : 85, cy = stacked ? r + 6 : height / 2;
    const legendX = stacked ? 4 : 190, legendY = stacked ? 2 * r + 20 : 18;
    let a0 = -Math.PI / 2, parts = '';
    data.forEach((d, i) => {
      const a1 = a0 + (d.value / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a: number, rr: number) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
      if (d.value === total) parts += `<circle cx="${cx}" cy="${cy}" r="${(r + ir) / 2}" stroke="${colorFor(d.label, i, d.color)}" stroke-width="${r - ir}" fill="none"/>`;
      else parts += `<path d="M${p(a0, r)} A${r},${r} 0 ${large} 1 ${p(a1, r)} L${p(a1, ir)} A${ir},${ir} 0 ${large} 0 ${p(a0, ir)} Z" fill="${colorFor(d.label, i, d.color)}"/>`;
      a0 = a1;
    });
    const rowH = stacked ? 15 : 18;
    const labelChars = Math.max(12, Math.floor((width - legendX - 16 - 70) / 5.2));
    const legend = data.map((d, i) =>
      `<rect x="${legendX}" y="${legendY + i * rowH}" width="9" height="9" rx="2" fill="${colorFor(d.label, i, d.color)}"/>
       <text x="${legendX + 14}" y="${legendY + 8 + i * rowH}" font-family="Roboto" font-size="9" fill="${INK}">${esc(trunc(humanize(d.label), labelChars))}</text>
       <text x="${width - 4}" y="${legendY + 8 + i * rowH}" font-family="Roboto" font-size="9" fill="${INK}" text-anchor="end">${d.value.toLocaleString('en-GB')} (${Math.round((d.value / total) * 100)}%)</text>`).join('');
    const h = stacked ? legendY + data.length * rowH + 4 : Math.max(height, 30 + data.length * rowH);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}">${parts}
      ${pie ? '' : `<text x="${cx}" y="${cy + 4}" font-family="Roboto" font-size="13" font-weight="bold" fill="${INK}" text-anchor="middle">${total.toLocaleString('en-GB')}</text>`}${legend}</svg>`;
  }
  if (c.type === 'hbar') {
    // Label column scales with the chart width so the bar area never collapses on half-width charts.
    const rowH = 20, labelW = Math.round(Math.min(170, width * 0.4)), h = 10 + data.length * rowH;
    const labelChars = Math.max(10, Math.floor((labelW - 10) / 4.6));
    const bars = data.map((d, i) => {
      const w = Math.max(1, ((width - labelW - 44) * d.value) / max);
      return `<text x="${labelW - 8}" y="${i * rowH + 18}" font-family="Roboto" font-size="9" fill="${INK}" text-anchor="end">${esc(trunc(humanize(d.label), labelChars))}</text>
        <rect x="${labelW}" y="${i * rowH + 8}" width="${w}" height="13" rx="2" fill="${colorFor(d.label, i, d.color)}"/>
        <text x="${labelW + w + 6}" y="${i * rowH + 18}" font-family="Roboto" font-size="9" fill="${MUTED}">${d.value.toLocaleString('en-GB')}</text>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}">${bars}</svg>`;
  }
  // vertical bar / line
  const padL = 34, padB = 46, plotH = height - padB - 10, plotW = width - padL - 10;
  const step = plotW / data.length, bw = Math.min(42, step * 0.6);
  const ticks = [0, 0.5, 1].map((t) => {
    const y = 10 + plotH - plotH * t;
    return `<line x1="${padL}" x2="${width - 10}" y1="${y}" y2="${y}" stroke="${LINE}"/><text x="${padL - 5}" y="${y + 3}" font-family="Roboto" font-size="8" fill="${MUTED}" text-anchor="end">${Math.round(max * t)}</text>`;
  }).join('');
  let marks = '';
  if (c.type === 'line') {
    const pts = data.map((d, i) => `${padL + step * i + step / 2},${10 + plotH - (plotH * d.value) / max}`).join(' ');
    marks = `<polyline points="${pts}" fill="none" stroke="${PALETTE[0]}" stroke-width="2"/>` +
      data.map((d, i) => `<circle cx="${padL + step * i + step / 2}" cy="${10 + plotH - (plotH * d.value) / max}" r="2.5" fill="${PALETTE[0]}"/>`).join('');
  } else {
    const uniform = data.length > 8 && !data.some((d) => SEVERITY_COLORS[d.label.toLowerCase()]);
    marks = data.map((d, i) => {
      const h = (plotH * d.value) / max, x = padL + step * i + (step - bw) / 2;
      const value = step >= 16 ? `<text x="${x + bw / 2}" y="${6 + plotH - h}" font-family="Roboto" font-size="8" fill="${INK}" text-anchor="middle">${d.value}</text>` : '';
      return `<rect x="${x}" y="${10 + plotH - h}" width="${bw}" height="${Math.max(h, 0.5)}" rx="2" fill="${uniform ? PALETTE[0] : colorFor(d.label, i, d.color)}"/>${value}`;
    }).join('');
  }
  // Thin labels so they never overlap; wrap long category labels onto two lines.
  const every = Math.max(1, Math.ceil(36 / step));
  const chars = Math.max(6, Math.floor((step * every) / 4.4));
  const labels = data.map((d, i) => {
    if (i % every !== 0) return '';
    const words = humanize(d.label).split(' ');
    const lines: string[] = [''];
    for (const w of words) {
      const cur = lines[lines.length - 1];
      if (!cur || (cur + ' ' + w).length <= chars) lines[lines.length - 1] = cur ? cur + ' ' + w : w;
      else if (lines.length < 2) lines.push(w);
      else { lines[1] = lines[1] + ' ' + w; }
    }
    return lines.map((l, j) => `<text x="${padL + step * i + step / 2}" y="${height - padB + 16 + j * 10}" font-family="Roboto" font-size="8" fill="${MUTED}" text-anchor="middle">${esc(trunc(l, chars))}</text>`).join('');
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${ticks}${marks}${labels}</svg>`;
}

export function statusColor(key: string, v: string) {
  if (/severity|priority|criticality|rating/i.test(key) && SEVERITY_COLORS[v]) return SEVERITY_COLORS[v];
  if (STATUS_GOOD.has(v)) return '#2F855A';
  if (STATUS_BAD.has(v)) return '#B42318';
  if (STATUS_WARN.has(v)) return '#B7791F';
  return INK;
}

export async function renderPdf(doc: ReportDoc): Promise<Buffer> {
  const landscape = doc.landscape ?? (doc.tables[0]?.columns.length ?? 0) > 6;
  const pageW = landscape ? 841.89 : 595.28;
  const contentW = pageW - 80;
  const generated = formatValue(doc.generatedAt, 'datetime', doc.timezone);
  const brand = doc.primaryColor || '#1E4E8C';
  const content: any[] = [];

  // Title block
  content.push({
    table: { widths: ['*'], body: [[{
      stack: [
        { text: doc.productName.toUpperCase(), color: brand, bold: true, fontSize: 8, characterSpacing: 1.5 },
        { text: doc.title, fontSize: 20, bold: true, color: INK, margin: [0, 4, 0, 2] },
        doc.subtitle ? { text: doc.subtitle, color: MUTED, fontSize: 10 } : '',
        { columns: [
          { text: [{ text: 'Organisation  ', color: MUTED }, doc.orgName], fontSize: 9 },
          { text: [{ text: 'Period  ', color: MUTED }, doc.period ?? 'Current state'], fontSize: 9 },
          { text: [{ text: 'Generated  ', color: MUTED }, `${generated}`], fontSize: 9, alignment: 'right' },
        ], margin: [0, 10, 0, 0] },
      ],
      margin: [14, 12, 14, 12],
    }]] },
    layout: { hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 3 : 0), vLineColor: () => brand, fillColor: () => SOFT },
    margin: [0, 0, 0, 12],
  });
  if (doc.isDemo) {
    content.push({ text: 'DEMONSTRATION DATA — this report was generated from synthetic records in demo mode.', color: '#B7791F', bold: true, fontSize: 9, margin: [0, 0, 0, 8] });
  }
  // Filter summary
  content.push({ text: 'Scope & filters', style: 'h3' });
  content.push({
    text: doc.filters.length ? doc.filters.map((f) => `${f.label}: ${f.value}`).join('   ·   ') : 'All records within the requester’s authorised organisation and site scope.',
    fontSize: 9, color: MUTED, margin: [0, 0, 0, 10],
  });
  // KPI cards
  if (doc.kpis?.length) {
    const perRow = landscape ? 6 : 4;
    const rows: any[] = [];
    for (let i = 0; i < doc.kpis.length; i += perRow) {
      const slice = doc.kpis.slice(i, i + perRow);
      rows.push({
        columns: slice.map((k) => ({
          table: { widths: ['*'], body: [[{
            stack: [
              { text: k.label, fontSize: 8, color: MUTED },
              { text: String(k.value), fontSize: 18, bold: true, color: k.tone === 'bad' ? '#B42318' : k.tone === 'warn' ? '#B7791F' : k.tone === 'good' ? '#2F855A' : INK, margin: [0, 2, 0, 0] },
              k.note ? { text: k.note, fontSize: 7, color: MUTED, margin: [0, 2, 0, 0] } : '',
            ], margin: [8, 7, 8, 7],
          }]] },
          layout: { hLineColor: () => LINE, vLineColor: () => LINE, hLineWidth: () => 0.75, vLineWidth: () => 0.75 },
        })),
        columnGap: 8, margin: [0, 0, 0, 8], unbreakable: true,
      });
    }
    content.push({ text: 'Key indicators', style: 'h2' }, ...rows);
  }
  if (doc.executiveSummary?.length) {
    content.push({ text: 'Executive summary', style: 'h2' });
    content.push({ ul: doc.executiveSummary.map((p) => ({ text: p, margin: [0, 0, 0, 3] })), fontSize: 9.5, color: INK, margin: [0, 0, 0, 8] });
  }
  // Charts: two per row, each kept on one page
  if (doc.charts?.length) {
    content.push({ text: 'Analysis', style: 'h2' });
    const half = (contentW - 16) / 2;
    for (let i = 0; i < doc.charts.length; i += 2) {
      const pair = doc.charts.slice(i, i + 2);
      content.push({
        columns: pair.map((c) => ({
          stack: [
            { text: c.title, bold: true, fontSize: 10, color: INK, margin: [0, 0, 0, 4] },
            { svg: chartSvg(c, Math.floor(half), 200), width: half },
            c.note ? { text: c.note, fontSize: 7.5, color: MUTED, margin: [0, 2, 0, 0] } : '',
          ],
        })),
        columnGap: 16, margin: [0, 4, 0, 12], unbreakable: true,
      });
    }
  }
  // Detailed tables with repeated headers
  for (const t of doc.tables) {
    content.push({ text: t.title, style: 'h2', pageBreak: doc.charts?.length || doc.kpis?.length ? undefined : undefined });
    if (!t.rows.length) {
      content.push({ text: 'No records match the selected filters.', fontSize: 9, color: MUTED, margin: [0, 0, 0, 10] });
      continue;
    }
    const widths = t.columns.map((c) => (c.width ? c.width : '*'));
    const head = t.columns.map((c) => ({ text: c.label, style: 'th' }));
    const body = t.rows.map((r) => t.columns.map((c) => {
      const raw = r[c.key];
      const txt = formatValue(raw, c.type, doc.timezone);
      const color = c.type === 'enum' && raw != null ? statusColor(c.key, String(raw)) : INK;
      return { text: trunc(txt, 400), fontSize: 7.5, color, bold: color !== INK && /severity|priority|criticality|rating/i.test(c.key) };
    }));
    content.push({
      table: { headerRows: 1, widths, body: [head, ...body], dontBreakRows: true },
      layout: {
        fillColor: (row: number) => (row === 0 ? '#0F1E3D' : row % 2 === 0 ? SOFT : null),
        hLineColor: () => LINE, vLineWidth: () => 0, hLineWidth: (i: number) => (i === 0 ? 0 : 0.5),
        paddingTop: () => 4, paddingBottom: () => 4, paddingLeft: () => 5, paddingRight: () => 5,
      },
      margin: [0, 0, 0, 6],
    });
    const notes = [t.note, t.truncatedFrom ? `Showing ${t.rows.length.toLocaleString('en-GB')} of ${t.truncatedFrom.toLocaleString('en-GB')} matching records in the PDF; the Excel export contains all rows.` : null].filter(Boolean);
    if (notes.length) content.push({ text: notes.join(' '), fontSize: 7.5, color: MUTED, margin: [0, 0, 0, 10] });
  }
  if (doc.recommendations?.length) {
    content.push({ text: 'Recommendations', style: 'h2' });
    content.push({ ol: [...doc.recommendations], fontSize: 9.5, margin: [0, 0, 0, 8] });
  }
  content.push({ text: 'Data sources & freshness', style: 'h3', margin: [0, 10, 0, 4] });
  content.push({ ul: [...doc.dataNotes], fontSize: 8, color: MUTED });

  const def = {
    pageSize: 'A4',
    pageOrientation: landscape ? 'landscape' : 'portrait',
    pageMargins: [40, 36, 40, 54],
    info: { title: doc.title, author: doc.productName, subject: doc.orgName },
    defaultStyle: { font: 'Roboto', fontSize: 9, color: INK, lineHeight: 1.15 },
    styles: {
      h2: { fontSize: 12.5, bold: true, color: INK, margin: [0, 10, 0, 6] },
      h3: { fontSize: 10, bold: true, color: INK, margin: [0, 2, 0, 3] },
      th: { fontSize: 7.5, bold: true, color: '#FFFFFF' },
    },
    footer: (current: number, total: number) => ({
      margin: [40, 14, 40, 0],
      columns: [
        { text: `${doc.confidentiality} · ${doc.orgName}`, fontSize: 7, color: MUTED },
        { text: `${doc.title} · generated ${generated}`, fontSize: 7, color: MUTED, alignment: 'center' },
        { text: `Page ${current} of ${total}`, fontSize: 7, color: MUTED, alignment: 'right' },
      ],
    }),
    content,
  };
  const pdfDoc = pdfmake.createPdf(def);
  return Buffer.from(await pdfDoc.getBuffer());
}
