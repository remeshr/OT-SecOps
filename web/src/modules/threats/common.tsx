import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Info, ShieldAlert, TriangleAlert, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, errorMessage } from '@/lib/api';
import { humanize } from '@/lib/format';
import { useListState, type Filters } from '@/lib/list-state';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

/** Shared building blocks for Threat Monitoring, Incident Management and Access Management pages. */

export function Field({ label, htmlFor, children, help, error, required, className }: {
  label: ReactNode; htmlFor: string; children: ReactNode; help?: ReactNode; error?: string; required?: boolean; className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={htmlFor} className="text-[0.8125rem]">{label}{required && <span className="text-danger ms-0.5" aria-hidden>*</span>}</Label>
      {children}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}

export function describeError(err: unknown) {
  if (err instanceof ApiError) {
    const fields = Object.values(err.fieldErrors ?? {});
    const issues = Array.isArray(err.details) ? err.details.map((d: any) => d.message) : Array.isArray(err.details?.problems) ? err.details.problems : [];
    const parts = [err.message, ...fields, ...issues].filter((x, i, a) => x && a.indexOf(x) === i && x !== 'Invalid request');
    return parts.join(' — ') || err.message;
  }
  return errorMessage(err);
}

/**
 * Inline (non-modal) action panel wrapping a mutation — replaces the former pop-up action dialog.
 * Render it in the page flow next to the control that opens it. It scrolls itself into view when opened,
 * shows server validation errors inline and stays open on failure.
 */
export function ActionPanel({ open, onOpenChange, title, description, children, submitLabel, onSubmit, disabled, destructive, wide, className }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; description?: ReactNode; children?: ReactNode; submitLabel: string;
  onSubmit: () => Promise<unknown>; disabled?: boolean; destructive?: boolean; wide?: boolean; className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!open) return;
    setError(null);
    const el = ref.current;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      el.querySelector<HTMLElement>('input:not([type=hidden]),textarea,select,[role=combobox]')?.focus({ preventScroll: true });
    }
  }, [open]);
  if (!open) return null;
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true); setError(null);
    try { await onSubmit(); onOpenChange(false); }
    catch (err) { setError(describeError(err)); }
    finally { setBusy(false); }
  };
  return (
    <form ref={ref} onSubmit={run} noValidate aria-label={typeof title === 'string' ? title : undefined}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onOpenChange(false); } }}
      className={cn('ots-fade w-full min-w-0 rounded-xl border bg-card p-4 sm:p-5 shadow-[var(--shadow-card)] text-start', destructive ? 'border-danger/30' : 'border-primary/30', !wide && 'max-w-3xl', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-mono">{title}</h3>
          {description && <div className="text-xs text-muted-foreground mt-0.5">{description}</div>}
        </div>
        <Button type="button" variant="ghost" mode="icon" size="sm" onClick={() => onOpenChange(false)} aria-label="Close panel"><X className="size-4" /></Button>
      </div>
      <div className="mt-4 flex flex-col gap-4 min-w-0">
        {error && <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
        {children}
      </div>
      <div className="mt-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button type="submit" variant={destructive ? 'destructive' : 'primary'} disabled={busy || disabled}>{busy ? 'Working…' : submitLabel}</Button>
      </div>
    </form>
  );
}

/**
 * @deprecated Pop-ups are no longer used. Alias kept so existing callers in other modules keep compiling; it renders the
 * inline {@link ActionPanel} wherever it is placed. Prefer `ActionPanel` placed next to its trigger.
 */
export const ActionDialog = ActionPanel;

/** Calm inline notice (info / warning / danger). Never animated so it can't delay critical information. */
export function Notice({ tone = 'info', title, children, action, icon, className }: {
  tone?: 'info' | 'warn' | 'bad' | 'neutral'; title?: ReactNode; children?: ReactNode; action?: ReactNode; icon?: ReactNode; className?: string;
}) {
  const cls = {
    info: 'bg-info-soft border-info/25 text-info', warn: 'bg-warning-soft border-warning/25 text-warning',
    bad: 'bg-danger-soft border-danger/25 text-danger', neutral: 'bg-muted border-border text-secondary-foreground',
  }[tone];
  const Icon = tone === 'bad' ? ShieldAlert : tone === 'warn' ? TriangleAlert : Info;
  return (
    <div role={tone === 'bad' ? 'alert' : 'note'} className={cn('flex items-start gap-3 rounded-lg border px-4 py-3 text-sm', cls, className)}>
      <span className="mt-0.5 shrink-0 [&_svg]:size-4" aria-hidden>{icon ?? <Icon />}</span>
      <div className="flex-1 min-w-0">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cn('text-xs opacity-95', title && 'mt-0.5')}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export interface QuickFilter { key: string; label: string; filters: Filters; count?: number | null }

/**
 * Quick filter pills bound to the same URL list state as a ResourceTable (same stateKey),
 * so selecting one updates the table's filters (and its removable chips).
 */
export function QuickFilters({ stateKey, items, ariaLabel = 'Quick filters' }: { stateKey: string; items: QuickFilter[]; ariaLabel?: string }) {
  const { state, update } = useListState(stateKey);
  const current = JSON.stringify(state.filters ?? {});
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap gap-1.5">
      {items.map((it) => {
        const active = JSON.stringify(it.filters) === current;
        return (
          <button key={it.key} type="button" aria-pressed={active} onClick={() => update({ filters: it.filters })}
            className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 h-7 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring',
              active ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-card text-secondary-foreground hover:bg-accent')}>
            {it.label}
            {it.count !== undefined && it.count !== null && <span className={cn('tabular rounded-full px-1.5 text-[0.6875rem]', active ? 'bg-primary/15' : 'bg-accent text-muted-foreground')}>{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function KpiGrid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 | 6 }) {
  return <div className={cn('grid gap-4 grid-cols-2', cols === 3 && 'lg:grid-cols-3', cols === 4 && 'lg:grid-cols-4', cols === 5 && 'lg:grid-cols-5', cols === 6 && 'lg:grid-cols-3 2xl:grid-cols-6')}>{children}</div>;
}

/** Monospace block for detection logic and similar code. */
export function CodeBlock({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <pre aria-label={label} tabIndex={0} className={cn('rounded-lg border border-border bg-muted px-4 py-3 text-xs font-mono text-foreground whitespace-pre-wrap break-words overflow-x-auto max-h-96', className)}>{children}</pre>
  );
}

/** Line diff (LCS) used for detection logic version comparison. */
export function lineDiff(a: string, b: string): { type: 'same' | 'add' | 'del'; text: string }[] {
  const x = (a ?? '').split('\n'), y = (b ?? '').split('\n');
  const n = x.length, m = y.length;
  if (n * m > 400_000) return [...x.map((t) => ({ type: 'del' as const, text: t })), ...y.map((t) => ({ type: 'add' as const, text: t }))];
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { type: 'same' | 'add' | 'del'; text: string }[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ type: 'same', text: x[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ type: 'del', text: x[i++] });
    else out.push({ type: 'add', text: y[j++] });
  }
  while (i < n) out.push({ type: 'del', text: x[i++] });
  while (j < m) out.push({ type: 'add', text: y[j++] });
  return out;
}

export function DiffView({ before, after, beforeLabel, afterLabel }: { before: string; after: string; beforeLabel: string; afterLabel: string }) {
  const rows = lineDiff(before, after);
  const changes = rows.filter((r) => r.type !== 'same').length;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-2.5 rounded-sm bg-danger/60" />Removed in {afterLabel} (was in {beforeLabel})</span>
        <span className="inline-flex items-center gap-1"><span aria-hidden className="inline-block size-2.5 rounded-sm bg-success/60" />Added in {afterLabel}</span>
        <span>{changes ? `${changes} changed line${changes === 1 ? '' : 's'}` : 'No differences'}</span>
      </div>
      <pre className="rounded-lg border border-border bg-muted text-xs font-mono overflow-x-auto max-h-[28rem]" aria-label={`Differences between ${beforeLabel} and ${afterLabel}`}>
        {rows.map((r, i) => (
          <div key={i} className={cn('px-3 whitespace-pre-wrap break-words', r.type === 'add' && 'bg-success-soft text-success', r.type === 'del' && 'bg-danger-soft text-danger line-through decoration-danger/40')}>
            <span aria-hidden className="inline-block w-4 select-none opacity-70">{r.type === 'add' ? '+' : r.type === 'del' ? '−' : ' '}</span>
            <span className="sr-only">{r.type === 'add' ? 'Added: ' : r.type === 'del' ? 'Removed: ' : ''}</span>{r.text || ' '}
          </div>
        ))}
      </pre>
    </div>
  );
}

export const enumOpts = (vals: readonly string[]) => vals.map((v) => ({ value: v, label: humanize(v) }));

/** Local datetime-input helpers (value is shown in the browser's local time; sent as ISO UTC). */
export const toLocalInput = (v?: string | Date | null) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : '');

/**
 * Header "Create" links point at `<list>?create=1`. Create forms are pages now, so list pages call this to
 * redirect to their `/new` page, forwarding any prefill parameters (e.g. `assets`, `title`).
 */
export function useCreateRedirect(target: string, forward: string[] = []) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const wanted = params.get('create') === '1';
  useEffect(() => {
    if (!wanted) return;
    const q = new URLSearchParams();
    for (const k of forward) { const v = params.get(k); if (v) q.set(k, v); }
    const qs = q.toString();
    navigate(`${target}${qs ? `?${qs}` : ''}`, { replace: true });
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
}
