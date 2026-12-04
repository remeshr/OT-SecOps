import { fmtDate, fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { DocChart, DocColumn, ReportDoc } from './types';

/**
 * Print-like preview of a ReportDoc. The "paper" deliberately uses a fixed light palette (like the PDF),
 * independent of the screen theme, so what you preview is what the exported document looks like.
 */
const INK = '#0F172A', MUTED = '#64748B', LINE = '#E2E8F0';
const PALETTE = ['#1E4E8C', '#0F766E', '#7C3AED', '#B7791F', '#475569', '#BE185D', '#0369A1', '#4D7C0F'];
const SEV: Record<string, string> = { critical: '#B42318', high: '#D9480F', medium: '#B7791F', low: '#2F855A', info: '#475569', observation: '#475569', p1: '#B42318', p2: '#D9480F', p3: '#B7791F', p4: '#2F855A' };
const GOOD = new Set(['remediated', 'compliant', 'succeeded', 'verified', 'passed', 'approved', 'completed', 'closed', 'implemented', 'effective', 'current', 'online', 'connected', 'done']);
const BAD = new Set(['failed', 'drifted', 'rejected', 'ineffective', 'offline', 'error', 'missing', 'unauthorised', 'unsupported', 'overdue', 'critical_missing', 'end_of_life', 'expired']);
const WARN = new Set(['open', 'pending', 'stale', 'degraded', 'in_progress', 'partial', 'partially_implemented', 'needs_validation', 'suspected', 'unreviewed', 'behind', 'end_of_support', 'not_tested']);
const color = (label: string, i: number, explicit?: string) => explicit ?? SEV[label.toLowerCase()] ?? PALETTE[i % PALETTE.length];
const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function formatCell(v: any, c: DocColumn, tz: string): string {
  if (v === null || v === undefined || v === '') return '—';
  switch (c.type) {
    case 'date': return fmtDate(typeof v === 'string' ? v.slice(0, 10) : v);
    case 'datetime': return fmtDateTime(v, tz);
    case 'bool': return v ? 'Yes' : 'No';
    case 'enum': return humanize(v);
    case 'array': return Array.isArray(v) ? v.join(', ') : String(v);
    case 'number': case 'integer': return typeof v === 'number' ? v.toLocaleString() : String(v);
    case 'percent': return `${Math.round(Number(v))}%`;
    default: return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
function cellColor(c: DocColumn, v: any) {
  if (c.type !== 'enum' || v == null) return undefined;
  const s = String(v);
  if (/severity|priority|criticality|rating/i.test(c.key) && SEV[s]) return SEV[s];
  if (GOOD.has(s)) return '#2F855A';
  if (BAD.has(s)) return '#B42318';
  if (WARN.has(s)) return '#B7791F';
  return undefined;
}

export function DocChartSvg({ chart }: { chart: DocChart }) {
  const data = chart.type === 'bar' || chart.type === 'line' ? chart.data.slice(-60) : chart.data.slice(0, 12);
  const total = data.reduce((a, d) => a + d.value, 0);
  const max = Math.max(1, ...data.map((d) => d.value));
  const label = `${chart.title}: ${data.map((d) => `${humanize(d.label)} ${d.value}`).join(', ')}`;
  if (!data.length || data.every((d) => d.value === 0)) return <p className="text-xs" style={{ color: MUTED }}>No data for the selected filters.</p>;
  if (chart.type === 'donut') {
    const r = 46, ir = 29, cx = 52, cy = 52;
    let a0 = -Math.PI / 2;
    const arcs = data.map((d, i) => {
      const a1 = a0 + (d.value / total) * Math.PI * 2;
      const p = (a: number, rr: number) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const el = d.value === total
        ? <circle key={i} cx={cx} cy={cy} r={(r + ir) / 2} stroke={color(d.label, i, d.color)} strokeWidth={r - ir} fill="none" />
        : <path key={i} d={`M${p(a0, r)} A${r},${r} 0 ${large} 1 ${p(a1, r)} L${p(a1, ir)} A${ir},${ir} 0 ${large} 0 ${p(a0, ir)} Z`} fill={color(d.label, i, d.color)} />;
      a0 = a1;
      return el;
    });
    return (
      <div className="flex items-center gap-4" role="img" aria-label={label}>
        <svg width={104} height={104} viewBox="0 0 104 104" className="shrink-0" aria-hidden>
          {arcs}
          <text x={cx} y={cy + 4} textAnchor="middle" fontSize="13" fontWeight="600" fill={INK}>{total.toLocaleString()}</text>
        </svg>
        <ul className="flex-1 min-w-0 space-y-1 text-[11px]" aria-hidden>
          {data.map((d, i) => (
            <li key={d.label} className="flex items-center gap-2">
              <span className="size-2.5 rounded-sm shrink-0" style={{ background: color(d.label, i, d.color) }} />
              <span className="truncate flex-1" style={{ color: INK }}>{humanize(d.label)}</span>
              <span className="tabular" style={{ color: INK }}>{d.value.toLocaleString()} <span style={{ color: MUTED }}>({Math.round((d.value / total) * 100)}%)</span></span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (chart.type === 'hbar') {
    return (
      <ul className="space-y-1.5 text-[11px]" role="img" aria-label={label}>
        {data.map((d, i) => (
          <li key={d.label} className="grid grid-cols-[minmax(0,40%)_1fr_auto] items-center gap-2" aria-hidden>
            <span className="truncate text-right" style={{ color: INK }} title={humanize(d.label)}>{humanize(d.label)}</span>
            <span className="h-3 rounded-sm" style={{ width: `${Math.max(1, (d.value / max) * 100)}%`, background: color(d.label, i, d.color) }} />
            <span className="tabular" style={{ color: MUTED }}>{d.value.toLocaleString()}</span>
          </li>
        ))}
      </ul>
    );
  }
  const W = 420, H = 170, padL = 30, padB = 34, plotH = H - padB - 8, plotW = W - padL - 6, step = plotW / data.length, bw = Math.min(30, step * 0.62);
  const every = Math.max(1, Math.ceil(40 / step));
  const y = (v: number) => 8 + plotH - (plotH * v) / max;
  const uniform = data.length > 8 && !data.some((d) => SEV[d.label.toLowerCase()]);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={label}>
      {[0, 0.5, 1].map((t) => (
        <g key={t}><line x1={padL} x2={W - 6} y1={y(max * t)} y2={y(max * t)} stroke={LINE} /><text x={padL - 4} y={y(max * t) + 3} fontSize="8" fill={MUTED} textAnchor="end">{Math.round(max * t)}</text></g>
      ))}
      {chart.type === 'line' ? (
        <>
          <polyline points={data.map((d, i) => `${padL + step * i + step / 2},${y(d.value)}`).join(' ')} fill="none" stroke={PALETTE[0]} strokeWidth={2} />
          {data.map((d, i) => <circle key={i} cx={padL + step * i + step / 2} cy={y(d.value)} r={2.5} fill={PALETTE[0]} />)}
        </>
      ) : data.map((d, i) => {
        const h = (plotH * d.value) / max, x = padL + step * i + (step - bw) / 2;
        return (
          <g key={i}>
            <rect x={x} y={8 + plotH - h} width={bw} height={Math.max(h, 0.5)} rx={2} fill={uniform ? PALETTE[0] : color(d.label, i, d.color)} />
            {step >= 16 && <text x={x + bw / 2} y={4 + plotH - h} fontSize="8" fill={INK} textAnchor="middle">{d.value}</text>}
          </g>
        );
      })}
      {data.map((d, i) => (i % every === 0 ? <text key={i} x={padL + step * i + step / 2} y={H - padB + 14} fontSize="8" fill={MUTED} textAnchor="middle">{trunc(humanize(d.label), Math.max(6, Math.floor((step * every) / 4.6)))}</text> : null))}
    </svg>
  );
}

function Sheet({ children, className, landscape }: { children: React.ReactNode; className?: string; landscape?: boolean }) {
  return (
    <div className={cn('report-paper mx-auto w-full rounded-sm bg-white shadow-[0_1px_3px_rgba(15,23,42,0.12),0_8px_24px_rgba(15,23,42,0.06)] ring-1 ring-black/5 px-6 py-6 sm:px-10 sm:py-8', landscape ? 'max-w-[1120px]' : 'max-w-[860px]', className)}
      style={{ color: INK, colorScheme: 'light' }}>
      {children}
    </div>
  );
}
const H2 = ({ children }: { children: React.ReactNode }) => <h2 className="text-[15px] font-semibold mb-3" style={{ color: INK }}>{children}</h2>;

export function ReportDocument({ doc, previewNote = true }: { doc: ReportDoc; previewNote?: boolean }) {
  const toneColor = (t?: string) => (t === 'bad' ? '#B42318' : t === 'warn' ? '#B7791F' : t === 'good' ? '#2F855A' : INK);
  return (
    <div className="flex flex-col gap-5 rounded-xl border border-border bg-muted p-3 sm:p-6" aria-label={`Preview of ${doc.title}`}>
      <Sheet landscape={doc.landscape}>
        <div className="border-s-[3px] ps-4 py-3 pe-4" style={{ borderColor: doc.primaryColor, background: '#F8FAFC' }}>
          <div className="text-[10px] font-semibold tracking-[0.15em] uppercase" style={{ color: doc.primaryColor }}>{doc.productName}</div>
          <h1 className="text-[22px] font-semibold leading-tight mt-1">{doc.title}</h1>
          {doc.subtitle && <p className="text-[13px] mt-0.5" style={{ color: MUTED }}>{doc.subtitle}</p>}
          <dl className="mt-3 grid gap-x-6 gap-y-1 text-[11px] sm:grid-cols-3">
            <div><dt className="inline" style={{ color: MUTED }}>Organisation </dt><dd className="inline">{doc.orgName}</dd></div>
            <div><dt className="inline" style={{ color: MUTED }}>Period </dt><dd className="inline">{doc.period ?? 'Current state'}</dd></div>
            <div className="sm:text-right"><dt className="inline" style={{ color: MUTED }}>Generated </dt><dd className="inline">{fmtDateTime(doc.generatedAt, doc.timezone)} ({doc.timezone})</dd></div>
          </dl>
        </div>
        {doc.isDemo && <p className="mt-3 text-[11px] font-semibold" style={{ color: '#B7791F' }}>DEMONSTRATION DATA — generated from synthetic records in demo mode.</p>}
        <h3 className="mt-4 text-[12px] font-semibold">Scope & filters</h3>
        <p className="text-[11px] mt-0.5" style={{ color: MUTED }}>{doc.filters.map((f) => `${f.label}: ${f.value}`).join('   ·   ') || 'All records within your authorised scope.'}</p>

        {!!doc.kpis?.length && (
          <section className="mt-6">
            <H2>Key indicators</H2>
            <div className={cn('grid gap-2 grid-cols-2 sm:grid-cols-3', doc.landscape ? 'lg:grid-cols-6' : 'lg:grid-cols-4')}>
              {doc.kpis.map((k) => (
                <div key={k.label} className="rounded-sm border px-3 py-2" style={{ borderColor: LINE }}>
                  <div className="text-[10px] leading-tight" style={{ color: MUTED }}>{k.label}</div>
                  <div className="text-[19px] font-semibold tabular mt-0.5" style={{ color: toneColor(k.tone) }}>{k.value}</div>
                  {k.note && <div className="text-[9.5px] leading-tight" style={{ color: MUTED }}>{k.note}</div>}
                </div>
              ))}
            </div>
          </section>
        )}
        {!!doc.executiveSummary?.length && (
          <section className="mt-6">
            <H2>Executive summary</H2>
            <ul className="list-disc ps-5 space-y-1 text-[12.5px] leading-relaxed">{doc.executiveSummary.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </section>
        )}
        {!!doc.charts?.length && (
          <section className="mt-6">
            <H2>Analysis</H2>
            <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
              {doc.charts.map((c) => (
                <figure key={c.title} className="min-w-0">
                  <figcaption className="text-[12px] font-semibold mb-2">{c.title}</figcaption>
                  <DocChartSvg chart={c} />
                  {c.note && <p className="text-[10px] mt-1.5" style={{ color: MUTED }}>{c.note}</p>}
                </figure>
              ))}
            </div>
          </section>
        )}
      </Sheet>

      {doc.tables.map((t) => (
        <Sheet key={t.key ?? t.title} landscape={doc.landscape}>
          <H2>{t.title}</H2>
          {!t.rows.length ? <p className="text-[12px]" style={{ color: MUTED }}>No records match the selected filters.</p> : (
            <div className="overflow-x-auto -mx-2 px-2">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr style={{ background: '#0F1E3D', color: '#fff' }}>
                    {t.columns.map((c) => <th key={c.key} scope="col" className="text-left font-semibold px-2 py-1.5 whitespace-nowrap">{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r, i) => (
                    <tr key={i} style={{ background: i % 2 ? '#F8FAFC' : undefined, borderBottom: `1px solid ${LINE}` }}>
                      {t.columns.map((c) => {
                        const col = cellColor(c, r[c.key]);
                        return <td key={c.key} className={cn('px-2 py-1.5 align-top', (c.type === 'number' || c.type === 'integer') && 'tabular')} style={{ color: col ?? INK, fontWeight: col && /severity|priority|criticality|rating/i.test(c.key) ? 600 : undefined, minWidth: c.width ? undefined : 72 }}>{trunc(formatCell(r[c.key], c, doc.timezone), 240)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(t.note || t.truncatedFrom) && (
            <p className="text-[10.5px] mt-2" style={{ color: MUTED }}>
              {t.note} {t.truncatedFrom ? (previewNote ? `Preview shows the first ${t.rows.length.toLocaleString()} of ${t.truncatedFrom.toLocaleString()} rows; the generated report contains all of them (PDF up to 1,500 per table, Excel all rows).` : `Showing ${t.rows.length.toLocaleString()} of ${t.truncatedFrom.toLocaleString()} rows.`) : ''}
            </p>
          )}
        </Sheet>
      ))}

      <Sheet landscape={doc.landscape}>
        {!!doc.recommendations?.length && (
          <section className="mb-6">
            <H2>Recommendations</H2>
            <ol className="list-decimal ps-5 space-y-1 text-[12.5px] leading-relaxed">{doc.recommendations.map((s, i) => <li key={i}>{s}</li>)}</ol>
            <p className="text-[10.5px] mt-2" style={{ color: MUTED }}>Recommendations are generated only where the data supports them.</p>
          </section>
        )}
        <h3 className="text-[12px] font-semibold">Data sources & freshness</h3>
        <ul className="list-disc ps-5 mt-1 space-y-0.5 text-[10.5px]" style={{ color: MUTED }}>{doc.dataNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        <div className="mt-6 pt-3 border-t flex flex-wrap justify-between gap-2 text-[10px]" style={{ borderColor: LINE, color: MUTED }}>
          <span>{doc.confidentiality} · {doc.orgName}</span>
          <span>Generated for {doc.generatedBy}</span>
        </div>
      </Sheet>
    </div>
  );
}
