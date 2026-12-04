import { formatValue, humanize, type DocChart, type DocColumn, type DocTable, type ReportDoc } from './doc.js';
import { chartSvg, statusColor } from './pdf.js';

/**
 * Single-file, offline HTML report. Inline CSS, inline SVG charts (the same renderer as the PDF), and a tiny inline
 * script for sortable/filterable tables. A restrictive Content-Security-Policy blocks any network access, and every
 * value from the dataset is HTML-escaped — the file is safe to open even if records contain markup.
 */
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const escHtml = (v: unknown) => String(v ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
/** Only allow #RGB / #RRGGBB colours into style attributes. */
const safeColor = (c: string | undefined, fallback: string) => (c && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c) ? c : fallback);
const SEV_RANK: Record<string, number> = { critical: 5, p1: 5, high: 4, p2: 4, medium: 3, p3: 3, low: 2, p4: 2, info: 1, observation: 1 };

function responsiveSvg(svg: string) {
  return svg
    .replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="([\d.]+)" height="([\d.]+)">/, (_m, w, h) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" focusable="false" style="max-width:100%;height:auto">`)
    .replace(/font-family="Roboto"/g, 'font-family="Segoe UI, Roboto, Helvetica, Arial, sans-serif"');
}

function sortKey(v: any, c: DocColumn): string {
  if (v == null || v === '') return '';
  if (c.type === 'number' || c.type === 'integer' || c.type === 'percent') return String(Number(v));
  if (c.type === 'date' || c.type === 'datetime') { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : String(d.getTime()); }
  if (c.type === 'enum' && SEV_RANK[String(v)] !== undefined && /severity|priority|criticality|rating/i.test(c.key)) return String(SEV_RANK[String(v)]);
  if (c.type === 'bool') return v ? '1' : '0';
  return String(Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : v).toLowerCase();
}
const isNumericCol = (c: DocColumn) => ['number', 'integer', 'percent', 'date', 'datetime', 'bool'].includes(c.type ?? '') ||
  (c.type === 'enum' && /severity|priority|criticality|rating/i.test(c.key));

function table(t: DocTable, doc: ReportDoc, id: string) {
  if (!t.rows.length) return '<p class="muted">No records match the selected filters.</p>';
  const head = t.columns.map((c, i) => `<th scope="col" data-col="${i}" data-num="${isNumericCol(c) ? 1 : 0}" tabindex="0" aria-sort="none">${escHtml(c.label)}<span class="arrow" aria-hidden="true"></span></th>`).join('');
  const body = t.rows.map((r) => `<tr>${t.columns.map((c) => {
    const raw = r[c.key];
    const txt = formatValue(raw, c.type, doc.timezone);
    const color = c.type === 'enum' && raw != null ? safeColor(statusColor(c.key, String(raw)), '#0F172A') : null;
    const strong = color && color !== '#0F172A' && /severity|priority|criticality|rating/i.test(c.key);
    const cls = [isNumericCol(c) && c.type !== 'enum' && c.type !== 'bool' && c.type !== 'date' && c.type !== 'datetime' ? 'num' : '', strong ? 'strong' : ''].filter(Boolean).join(' ');
    return `<td data-v="${escHtml(sortKey(raw, c))}"${cls ? ` class="${cls}"` : ''}${color && color !== '#0F172A' ? ` style="color:${color}"` : ''}>${escHtml(txt)}</td>`;
  }).join('')}</tr>`).join('\n');
  return `<div class="tools"><label>Filter rows <input type="search" data-filter="${id}" placeholder="Type to filter…" autocomplete="off"></label><span class="count" data-count="${id}">${t.rows.length.toLocaleString('en-GB')} rows</span></div>
<div class="scroll"><table id="${id}" class="data sortable"><thead><tr>${head}</tr></thead><tbody>
${body}
</tbody></table></div>`;
}

function chartBlock(c: DocChart, i: number) {
  const total = c.data.reduce((a, d) => a + d.value, 0) || 1;
  const rows = c.data.map((d) => `<tr><td>${escHtml(humanize(d.label))}</td><td class="num" data-v="${d.value}">${escHtml(d.value.toLocaleString('en-GB'))}</td><td class="num" data-v="${d.value}">${Math.round((d.value / total) * 1000) / 10}%</td></tr>`).join('');
  return `<figure class="chart">
  <figcaption>${escHtml(c.title)}</figcaption>
  <div class="svg" aria-label="${escHtml(`${c.title}: ${c.data.slice(0, 20).map((d) => `${humanize(d.label)} ${d.value}`).join(', ')}`)}">${responsiveSvg(chartSvg(c, 520, 220))}</div>
  ${c.note ? `<p class="note">${escHtml(c.note)}</p>` : ''}
  <details><summary>Data</summary><table class="data sortable mini" id="chart-${i}"><thead><tr><th scope="col" data-col="0" data-num="0" tabindex="0" aria-sort="none">Category<span class="arrow" aria-hidden="true"></span></th><th scope="col" data-col="1" data-num="1" tabindex="0" aria-sort="none">Value<span class="arrow" aria-hidden="true"></span></th><th scope="col" data-col="2" data-num="1" tabindex="0" aria-sort="none">Share<span class="arrow" aria-hidden="true"></span></th></tr></thead><tbody>${rows}</tbody></table></details>
</figure>`;
}

const CSS = `
:root{--ink:#0F172A;--muted:#64748B;--line:#E2E8F0;--soft:#F8FAFC;--head:#0F1E3D;--brand:#1E4E8C}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:#EEF2F6;color:var(--ink);font:14px/1.5 "Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.wrap{max-width:1180px;margin:0 auto;padding:24px 16px 48px}
.paper{background:#fff;border-radius:10px;box-shadow:0 1px 3px rgba(15,23,42,.1),0 10px 30px rgba(15,23,42,.06);padding:28px clamp(16px,4vw,44px);margin-bottom:18px}
.hero{border-left:4px solid var(--brand);background:linear-gradient(90deg,var(--soft),#fff);padding:18px 20px;border-radius:6px}
.eyebrow{color:var(--brand);font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}
h1{font-size:clamp(22px,3.4vw,30px);line-height:1.2;margin:6px 0 4px}h2{font-size:18px;margin:0 0 12px}h3{font-size:14px;margin:18px 0 6px}
.sub{color:var(--muted);margin:0}.meta{display:flex;flex-wrap:wrap;gap:6px 24px;margin-top:12px;font-size:12px}.meta b{color:var(--muted);font-weight:500;margin-right:6px}
.demo{color:#B7791F;font-weight:700;font-size:12px;margin-top:12px}
nav.toc{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 0}nav.toc a{font-size:12px;color:var(--brand);text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:3px 10px;background:#fff}
nav.toc a:hover{border-color:var(--brand)}
.filters{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:6px 18px;font-size:12px;margin:0}
.filters div{border-bottom:1px dashed var(--line);padding:4px 0}.filters dt{color:var(--muted)}.filters dd{margin:0}
.kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px}
.kpi{border:1px solid var(--line);border-radius:8px;padding:10px 12px}.kpi .l{font-size:11px;color:var(--muted)}.kpi .v{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}.kpi .n{font-size:10.5px;color:var(--muted)}
.good{color:#2F855A}.warn{color:#B7791F}.bad{color:#B42318}
ul.summary li{margin-bottom:4px}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:22px}
figure.chart{margin:0;min-width:0}figure.chart figcaption{font-weight:600;margin-bottom:6px}.note,.muted{color:var(--muted);font-size:12px}
details summary{cursor:pointer;color:var(--brand);font-size:12px;margin-top:6px}
.tools{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12px;color:var(--muted)}
.tools input{margin-left:6px;border:1px solid var(--line);border-radius:6px;padding:5px 8px;font:inherit;min-width:200px;color:var(--ink)}
.scroll{overflow:auto;max-width:100%;border:1px solid var(--line);border-radius:8px}
table.data{border-collapse:collapse;width:100%;font-size:12px}
table.data th{position:sticky;top:0;background:var(--head);color:#fff;text-align:left;font-weight:600;padding:7px 9px;white-space:nowrap;cursor:pointer;user-select:none}
table.data th:focus-visible{outline:2px solid #93C5FD;outline-offset:-2px}
table.data td{padding:6px 9px;border-bottom:1px solid var(--line);vertical-align:top}
table.data tbody tr:nth-child(even){background:var(--soft)}table.data tbody tr:hover{background:#EEF4FF}
table.mini{margin-top:6px}td.num{text-align:right;font-variant-numeric:tabular-nums}td.strong{font-weight:700}
th .arrow{display:inline-block;width:1em;opacity:.7}th[aria-sort=ascending] .arrow::after{content:" ▲"}th[aria-sort=descending] .arrow::after{content:" ▼"}
ol.recs li{margin-bottom:4px}footer{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;border-top:1px solid var(--line);padding-top:10px;margin-top:18px;font-size:11px;color:var(--muted)}
.print{float:right;border:1px solid var(--line);background:#fff;border-radius:6px;padding:5px 12px;font:inherit;font-size:12px;cursor:pointer}
@media (max-width:640px){.wrap{padding:12px 8px 32px}.paper{padding:18px 14px}.tools input{min-width:0;width:100%}}
@media print{body{background:#fff}.wrap{max-width:none;padding:0}.paper{box-shadow:none;border-radius:0;padding:0;margin:0 0 14px;break-inside:auto}
.tools,.print,nav.toc,details summary{display:none}details{display:block}details>table{display:table}.scroll{overflow:visible;border:0}
table.data th{position:static;-webkit-print-color-adjust:exact;print-color-adjust:exact}thead{display:table-header-group}tr,figure.chart,.kpi{break-inside:avoid}
@page{size:A4;margin:14mm}}
`;

const JS = `
(function(){
  function sortTable(th){
    var table=th.closest('table'),tbody=table.tBodies[0],idx=+th.getAttribute('data-col'),num=th.getAttribute('data-num')==='1';
    var dir=th.getAttribute('aria-sort')==='ascending'?'descending':'ascending';
    Array.prototype.forEach.call(table.querySelectorAll('th'),function(h){h.setAttribute('aria-sort','none');});
    th.setAttribute('aria-sort',dir);
    var rows=Array.prototype.slice.call(tbody.rows),m=dir==='ascending'?1:-1;
    rows.sort(function(a,b){
      var x=a.cells[idx].getAttribute('data-v')||'',y=b.cells[idx].getAttribute('data-v')||'';
      if(x===''&&y!=='')return 1;if(y===''&&x!=='')return -1;
      if(num){return (parseFloat(x)-parseFloat(y))*m;}
      return x.localeCompare(y)*m;
    });
    rows.forEach(function(r){tbody.appendChild(r);});
  }
  document.addEventListener('click',function(e){var th=e.target.closest&&e.target.closest('table.sortable th');if(th)sortTable(th);});
  document.addEventListener('keydown',function(e){if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('table.sortable th')){e.preventDefault();sortTable(e.target);}});
  document.addEventListener('input',function(e){
    var id=e.target.getAttribute&&e.target.getAttribute('data-filter');if(!id)return;
    var q=e.target.value.toLowerCase(),t=document.getElementById(id),n=0;
    Array.prototype.forEach.call(t.tBodies[0].rows,function(r){var ok=!q||r.textContent.toLowerCase().indexOf(q)>-1;r.style.display=ok?'':'none';if(ok)n++;});
    var c=document.querySelector('[data-count="'+id+'"]');if(c)c.textContent=n.toLocaleString()+' rows';
  });
  var p=document.getElementById('print');if(p)p.addEventListener('click',function(){window.print();});
})();
`;

export async function renderHtml(doc: ReportDoc): Promise<Buffer> {
  const generated = formatValue(doc.generatedAt, 'datetime', doc.timezone);
  const brand = safeColor(doc.primaryColor, '#1E4E8C');
  const toneCls = (t?: string) => (t === 'bad' ? 'bad' : t === 'warn' ? 'warn' : t === 'good' ? 'good' : '');
  const toc: [string, string][] = [];
  const sections: string[] = [];

  if (doc.kpis?.length || doc.executiveSummary?.length) {
    toc.push(['summary', 'Summary']);
    sections.push(`<section class="paper" id="summary">
${doc.kpis?.length ? `<h2>Key indicators</h2><div class="kpis">${doc.kpis.map((k) => `<div class="kpi"><div class="l">${escHtml(k.label)}</div><div class="v ${toneCls(k.tone)}">${escHtml(k.value)}</div>${k.note ? `<div class="n">${escHtml(k.note)}</div>` : ''}</div>`).join('')}</div>` : ''}
${doc.executiveSummary?.length ? `<h2 style="margin-top:22px">Executive summary</h2><ul class="summary">${doc.executiveSummary.map((s) => `<li>${escHtml(s)}</li>`).join('')}</ul>` : ''}
</section>`);
  }
  if (doc.charts?.length) {
    toc.push(['analysis', 'Analysis']);
    sections.push(`<section class="paper" id="analysis"><h2>Analysis</h2><div class="charts">${doc.charts.map(chartBlock).join('\n')}</div></section>`);
  }
  doc.tables.forEach((t, i) => {
    const id = `table-${i}`;
    toc.push([id + '-s', t.title]);
    const notes = [t.note, t.truncatedFrom ? `Showing ${t.rows.length.toLocaleString('en-GB')} of ${t.truncatedFrom.toLocaleString('en-GB')} matching records; the Excel export contains all rows.` : null].filter(Boolean);
    sections.push(`<section class="paper" id="${id}-s"><h2>${escHtml(t.title)}</h2>${table(t, doc, id)}${notes.length ? `<p class="note">${escHtml(notes.join(' '))}</p>` : ''}</section>`);
  });
  if (doc.recommendations?.length) {
    toc.push(['recommendations', 'Recommendations']);
    sections.push(`<section class="paper" id="recommendations"><h2>Recommendations</h2><ol class="recs">${doc.recommendations.map((r) => `<li>${escHtml(r)}</li>`).join('')}</ol></section>`);
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="${escHtml(doc.productName)}">
<title>${escHtml(doc.title)} · ${escHtml(doc.orgName)}</title>
<style>${CSS.replace('--brand:#1E4E8C', `--brand:${brand}`)}</style>
</head>
<body>
<main class="wrap">
<header class="paper">
  <button type="button" class="print" id="print">Print</button>
  <div class="hero">
    <div class="eyebrow">${escHtml(doc.productName)}</div>
    <h1>${escHtml(doc.title)}</h1>
    ${doc.subtitle ? `<p class="sub">${escHtml(doc.subtitle)}</p>` : ''}
    <div class="meta"><span><b>Organisation</b>${escHtml(doc.orgName)}</span><span><b>Period</b>${escHtml(doc.period ?? 'Current state')}</span><span><b>Generated</b>${escHtml(generated)} (${escHtml(doc.timezone)})</span><span><b>By</b>${escHtml(doc.generatedBy)}</span></div>
  </div>
  ${doc.isDemo ? '<p class="demo">DEMONSTRATION DATA — this report was generated from synthetic records in demo mode.</p>' : ''}
  <h3>Scope &amp; filters</h3>
  ${doc.filters.length ? `<dl class="filters">${doc.filters.map((f) => `<div><dt>${escHtml(f.label)}</dt><dd>${escHtml(f.value)}</dd></div>`).join('')}</dl>` : '<p class="muted">All records within the requester’s authorised organisation and site scope.</p>'}
  ${toc.length > 1 ? `<nav class="toc" aria-label="Contents">${toc.map(([id, l]) => `<a href="#${id}">${escHtml(l)}</a>`).join('')}</nav>` : ''}
</header>
${sections.join('\n')}
<section class="paper" id="notes">
  <h3 style="margin-top:0">Data sources &amp; freshness</h3>
  <ul class="muted">${doc.dataNotes.map((n) => `<li>${escHtml(n)}</li>`).join('')}</ul>
  <footer><span>${escHtml(doc.confidentiality)} · ${escHtml(doc.orgName)}</span><span>Generated ${escHtml(generated)} for ${escHtml(doc.generatedBy)}</span></footer>
</section>
</main>
<script>${JS}</script>
</body>
</html>`;
  return Buffer.from(html, 'utf8');
}
