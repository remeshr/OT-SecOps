import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Columns2, Rows3 } from 'lucide-react';
import { get } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { EnumSelect } from '@/components/app/pickers';
import { ErrorState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Notice, Segmented } from '../vulnerabilities/kit';

interface DiffLine { type: 'same' | 'add' | 'del'; a: number | null; b: number | null; text: string }
interface DiffRes { from: any; to: any; identical: boolean; stats: { added: number; removed: number; unchanged: number }; lines: DiffLine[] }

/** Collapse long unchanged stretches, keeping 3 lines of context around changes. */
function withContext(lines: DiffLine[], ctx = 3) {
  const keep = lines.map(() => false);
  lines.forEach((l, i) => { if (l.type !== 'same') for (let j = Math.max(0, i - ctx); j <= Math.min(lines.length - 1, i + ctx); j++) keep[j] = true; });
  const out: (DiffLine | { gap: number })[] = [];
  let gap = 0;
  lines.forEach((l, i) => { if (keep[i]) { if (gap) out.push({ gap }); gap = 0; out.push(l); } else gap++; });
  if (gap) out.push({ gap });
  return out;
}

/** Pair deletions/additions into rows for side-by-side display. */
function sideBySide(lines: DiffLine[]) {
  const rows: { l?: DiffLine; r?: DiffLine }[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type === 'same') { rows.push({ l: lines[i], r: lines[i] }); i++; continue; }
    const dels: DiffLine[] = [], adds: DiffLine[] = [];
    while (i < lines.length && lines[i].type === 'del') dels.push(lines[i++]);
    while (i < lines.length && lines[i].type === 'add') adds.push(lines[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ l: dels[k], r: adds[k] });
  }
  return rows;
}

const cellCls = (t?: string) => (t === 'add' ? 'bg-success-soft text-success' : t === 'del' ? 'bg-danger-soft text-danger' : '');
const mark = (t?: string) => (t === 'add' ? '+' : t === 'del' ? '−' : ' ');

export function DiffViewer({ itemId, versions, current, initialFrom }: { itemId: string; versions: { version: number; collected_at: string; source: string }[]; current: number; initialFrom?: number }) {
  const [to, setTo] = useState<number>(current);
  const [from, setFrom] = useState<number>(initialFrom ?? Math.max(1, current - 1));
  const [mode, setMode] = useState<'split' | 'unified'>('split');
  const [full, setFull] = useState(false);
  useEffect(() => { setTo(current); setFrom(initialFrom ?? Math.max(1, current - 1)); }, [current, initialFrom]);
  const d = useQuery({ queryKey: ['r', 'config_items', 'diff', itemId, from, to], queryFn: () => get<DiffRes>(`/config/items/${itemId}/diff`, { from, to }), enabled: from !== to });
  const opts = versions.map((v) => ({ value: String(v.version), label: v.collected_at ? `v${v.version} · ${fmtDateTime(v.collected_at)} · ${v.source}` : `v${v.version}` }));
  const lines = d.data?.lines ?? [];
  const view = useMemo(() => (full ? lines : withContext(lines)), [lines, full]);
  if (versions.length < 2) return <Notice tone="info" title="Only one version collected">A comparison becomes available once a second version is collected.</Notice>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground min-w-0 basis-full sm:basis-auto sm:min-w-56 flex-1">From (older)<EnumSelect value={String(from)} onChange={(v) => v && setFrom(Number(v))} options={opts} /></label>
        <Button variant="ghost" mode="icon" aria-label="Swap versions" onClick={() => { setFrom(to); setTo(from); }}><ArrowLeftRight className="size-4" /></Button>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground min-w-0 basis-full sm:basis-auto sm:min-w-56 flex-1">To (newer)<EnumSelect value={String(to)} onChange={(v) => v && setTo(Number(v))} options={opts} /></label>
        <Segmented label="Diff layout" value={mode} onChange={(v) => setMode((v || 'split') as any)} options={[{ value: 'split', label: <span className="inline-flex items-center gap-1"><Columns2 className="size-3.5" />Side by side</span> }, { value: 'unified', label: <span className="inline-flex items-center gap-1"><Rows3 className="size-3.5" />Unified</span> }]} />
      </div>
      {from === to ? <Notice tone="info">Choose two different versions.</Notice> : d.isError ? <ErrorState error={d.error} onRetry={() => d.refetch()} /> : d.isLoading ? <Skeleton className="h-64 w-full ots-skeleton" /> : d.data && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-success font-medium">+{d.data.stats.added} added</span><span className="text-danger font-medium">−{d.data.stats.removed} removed</span>
            <span className="text-muted-foreground">{d.data.stats.unchanged} unchanged</span>
            {d.data.identical && <span className="text-muted-foreground">Identical content (same SHA-256)</span>}
            <span className="text-muted-foreground">SHA-256 {String(d.data.from.sha256).slice(0, 10)}… → {String(d.data.to.sha256).slice(0, 10)}…</span>
            <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setFull(!full)}>{full ? 'Show changes only' : 'Show full file'}</Button>
          </div>
          <p className="text-[0.6875rem] text-muted-foreground">Credentials and secrets are masked at collection and again on display (••••••).</p>
          <div className="overflow-x-auto rounded-lg border border-border font-mono text-[0.75rem] leading-5" role="table" aria-label={`Configuration diff v${from} to v${to}`}>
            {mode === 'split' ? (
              <table className="w-full border-collapse">
                <thead><tr className="bg-muted/60 text-left text-[0.6875rem] text-muted-foreground"><th scope="col" colSpan={2} className="px-2 py-1 font-normal">v{from}</th><th scope="col" colSpan={2} className="px-2 py-1 font-normal border-s border-border">v{to}</th></tr></thead>
                <tbody>
                  {(full ? [lines] : splitByGap(view)).map((chunk, ci) => Array.isArray(chunk) ? sideBySide(chunk).map((r, i) => (
                    <tr key={`${ci}-${i}`}>
                      <td className="w-10 select-none px-2 text-right text-muted-foreground align-top">{r.l?.a ?? ''}</td>
                      <td className={cn('px-2 whitespace-pre-wrap break-all align-top', cellCls(r.l?.type))}><span aria-hidden className="select-none me-1">{r.l ? mark(r.l.type === 'same' ? 'same' : 'del') : ''}</span>{r.l?.text}</td>
                      <td className="w-10 select-none px-2 text-right text-muted-foreground align-top border-s border-border">{r.r?.b ?? ''}</td>
                      <td className={cn('px-2 whitespace-pre-wrap break-all align-top', cellCls(r.r?.type))}><span aria-hidden className="select-none me-1">{r.r ? mark(r.r.type === 'same' ? 'same' : 'add') : ''}</span>{r.r?.text}</td>
                    </tr>
                  )) : <tr key={`g${ci}`}><td colSpan={4} className="bg-muted/40 px-2 text-center text-[0.6875rem] text-muted-foreground">⋯ {chunk.gap} unchanged line(s)</td></tr>)}
                </tbody>
              </table>
            ) : (
              <table className="w-full border-collapse">
                <tbody>
                  {view.map((l, i) => 'gap' in l ? (
                    <tr key={i}><td colSpan={3} className="bg-muted/40 px-2 text-center text-[0.6875rem] text-muted-foreground">⋯ {l.gap} unchanged line(s)</td></tr>
                  ) : (
                    <tr key={i} className={cellCls(l.type)}>
                      <td className="w-10 select-none px-2 text-right text-muted-foreground">{l.a ?? ''}</td>
                      <td className="w-10 select-none px-2 text-right text-muted-foreground">{l.b ?? ''}</td>
                      <td className="px-2 whitespace-pre-wrap break-all"><span className="select-none me-1" aria-label={l.type === 'add' ? 'added' : l.type === 'del' ? 'removed' : undefined}>{mark(l.type)}</span>{l.text}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function splitByGap(view: (DiffLine | { gap: number })[]) {
  const out: (DiffLine[] | { gap: number })[] = [];
  let cur: DiffLine[] = [];
  for (const v of view) { if ('gap' in v) { if (cur.length) out.push(cur); cur = []; out.push(v); } else cur.push(v); }
  if (cur.length) out.push(cur);
  return out;
}
