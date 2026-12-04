import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { ratingFor, type Cell, type RiskModel } from './api';

const CELL: Record<string, string> = {
  critical: 'bg-danger-soft text-danger border-danger/30 hover:border-danger',
  high: 'bg-[color-mix(in_oklab,var(--sev-high)_14%,transparent)] text-sev-high border-sev-high/30 hover:border-sev-high',
  medium: 'bg-warning-soft text-warning border-warning/30 hover:border-warning',
  low: 'bg-success-soft text-success border-success/30 hover:border-success',
};

/**
 * Interactive 5×5 likelihood × impact heatmap. Rows: likelihood (5 at the top); columns: impact.
 * Each cell is a button announcing its counts and drilling down to the filtered register.
 */
export function RiskHeatmap({ cells, model, onSelect, selected, mode }: {
  cells: Cell[]; model: RiskModel; onSelect?: (l: number, i: number) => void; selected?: { l: number; i: number } | null; mode: 'inherent' | 'residual';
}) {
  const map = useMemo(() => new Map(cells.map((c) => [`${c.l}:${c.i}`, c.n])), [cells]);
  const total = cells.reduce((s, c) => s + c.n, 0);
  return (
    <div className="flex gap-2">
      <div className="flex items-center"><span className="text-[0.6875rem] text-muted-foreground [writing-mode:vertical-rl] rotate-180 tracking-wide">Likelihood →</span></div>
      <div className="flex-1 min-w-0">
        <div role="grid" aria-label={`${mode === 'inherent' ? 'Inherent' : 'Residual'} risk heatmap, ${total} risks`} className="grid grid-cols-[minmax(5.5rem,auto)_repeat(5,minmax(0,1fr))] gap-1">
          {[5, 4, 3, 2, 1].map((l) => (
            <div role="row" key={l} className="contents">
              <div role="rowheader" className="flex items-center justify-end pe-2 text-[0.6875rem] text-muted-foreground text-right leading-tight">
                <span><span className="font-medium text-foreground tabular">{l}</span> · {model.likelihood[l - 1]}</span>
              </div>
              {[1, 2, 3, 4, 5].map((i) => {
                const n = map.get(`${l}:${i}`) ?? 0;
                const rating = ratingFor(l * i, model)!;
                const isSel = selected?.l === l && selected?.i === i;
                return (
                  <div role="gridcell" key={i}>
                    <button type="button" disabled={!onSelect || n === 0}
                      onClick={() => onSelect?.(l, i)}
                      aria-pressed={isSel}
                      aria-label={`Likelihood ${l} ${model.likelihood[l - 1]}, impact ${i} ${model.impact[i - 1]}: score ${l * i}, ${rating}. ${n} risk${n === 1 ? '' : 's'}.`}
                      className={cn('relative flex h-14 w-full flex-col items-center justify-center rounded-md border transition-colors', CELL[rating],
                        n === 0 && 'opacity-45', isSel && 'ring-2 ring-ring ring-offset-1 ring-offset-card', onSelect && n > 0 && 'cursor-pointer')}>
                      <span className="text-lg font-semibold tabular leading-none">{n || ''}</span>
                      <span className="absolute top-0.5 end-1 text-[0.625rem] opacity-70 tabular" aria-hidden>{l * i}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
          <div />
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="pt-1 text-center text-[0.6875rem] text-muted-foreground leading-tight"><span className="font-medium text-foreground tabular">{i}</span><br />{model.impact[i - 1]}</div>
          ))}
        </div>
        <div className="mt-1 text-center text-[0.6875rem] text-muted-foreground tracking-wide">Impact →</div>
      </div>
    </div>
  );
}

export function HeatLegend({ model }: { model: RiskModel }) {
  const t = model.thresholds;
  const items = [
    { k: 'critical', label: `Critical ≥ ${t.critical}` }, { k: 'high', label: `High ${t.high}–${t.critical - 1}` },
    { k: 'medium', label: `Medium ${t.medium}–${t.high - 1}` }, { k: 'low', label: `Low < ${t.medium}` },
  ];
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[0.6875rem] text-muted-foreground" aria-label="Rating thresholds">
      {items.map((x) => <li key={x.k} className="inline-flex items-center gap-1.5"><span aria-hidden className={cn('size-2.5 rounded-sm border', CELL[x.k])} />{x.label}</li>)}
    </ul>
  );
}
