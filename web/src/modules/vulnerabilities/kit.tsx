/**
 * Small shared building blocks for the Vulnerability, Patch and Configuration modules
 * (inline action panels, labelled fields, segmented filters, plan/problem lists).
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

/**
 * Inline (non-modal) action panel: expands in the page flow next to the control that opened it and
 * scrolls into view. Replaces the former pop-up action dialog. "wide" allows a wider content column for richer forms.
 */
export function ActionPanel({ open, onOpenChange, title, description, children, onSubmit, submitLabel = 'Save', pending, destructive, disabled, wide, error, className }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; description?: ReactNode; children: ReactNode; onSubmit: () => void;
  submitLabel?: string; pending?: boolean; destructive?: boolean; disabled?: boolean; wide?: boolean; error?: string | null; className?: string;
}) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
    return () => window.clearTimeout(t);
  }, [open]);
  if (!open) return null;
  const submit = (e: FormEvent) => { e.preventDefault(); if (!pending && !disabled) onSubmit(); };
  return (
    <form ref={ref} onSubmit={submit} noValidate aria-label={typeof title === 'string' ? title : undefined}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onOpenChange(false); } }}
      className={cn('ots-fade scroll-mt-24 rounded-xl border bg-card p-4 sm:p-5 shadow-[var(--shadow-card)] min-w-0', destructive ? 'border-danger/30' : 'border-primary/30', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-mono">{title}</h3>
          {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
        </div>
        <Button type="button" variant="ghost" mode="icon" size="sm" onClick={() => onOpenChange(false)} aria-label="Close panel"><X className="size-4" /></Button>
      </div>
      {error && <div role="alert" className="mt-4 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      <div className={cn('mt-4 flex flex-col gap-4 min-w-0', wide && 'max-w-3xl')}>{children}</div>
      <div className="mt-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button type="submit" variant={destructive ? 'destructive' : 'primary'} disabled={pending || disabled}>{pending ? 'Working…' : submitLabel}</Button>
      </div>
    </form>
  );
}

export function Field({ label, htmlFor, help, required, children, className }: { label: ReactNode; htmlFor?: string; help?: ReactNode; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={htmlFor} className="text-[0.8125rem]">{label}{required && <span className="text-danger ms-0.5" aria-hidden>*</span>}</Label>
      {children}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

/** Segmented single-choice filter (e.g. confidence, update type). '' = all. */
export function Segmented({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: ReactNode; count?: number }[]; label: string }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={value || '__all'} onValueChange={(v) => onChange(!v || v === '__all' ? '' : v)} aria-label={label} className="flex-wrap">
      {options.map((o) => (
        <ToggleGroupItem key={o.value || '__all'} value={o.value || '__all'} className="px-2.5 gap-1.5">
          {o.label}{o.count !== undefined && <span className="tabular text-muted-foreground">{o.count}</span>}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function ProblemList({ problems = [], warnings = [], okText }: { problems?: string[]; warnings?: string[]; okText?: string }) {
  if (!problems.length && !warnings.length) {
    return okText ? <p className="flex items-center gap-2 text-sm text-success"><CheckCircle2 className="size-4" aria-hidden />{okText}</p> : null;
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {problems.map((p) => <li key={p} className="flex items-start gap-2 text-sm text-danger"><XCircle className="size-4 mt-0.5 shrink-0" aria-hidden /><span><span className="sr-only">Blocking: </span>{p}</span></li>)}
      {warnings.map((p) => <li key={p} className="flex items-start gap-2 text-sm text-warning"><AlertTriangle className="size-4 mt-0.5 shrink-0" aria-hidden /><span><span className="sr-only">Warning: </span>{p}</span></li>)}
    </ul>
  );
}

export function Notice({ tone = 'info', title, children, className }: { tone?: 'info' | 'warn' | 'bad' | 'good'; title?: ReactNode; children?: ReactNode; className?: string }) {
  const cls = { info: 'bg-info-soft border-info/25 text-info', warn: 'bg-warning-soft border-warning/25 text-warning', bad: 'bg-danger-soft border-danger/25 text-danger', good: 'bg-success-soft border-success/25 text-success' }[tone];
  const Icon = tone === 'bad' ? XCircle : tone === 'warn' ? AlertTriangle : tone === 'good' ? CheckCircle2 : Info;
  return (
    <div role="note" className={cn('flex items-start gap-3 rounded-lg border px-4 py-3 text-sm', cls, className)}>
      <Icon className="size-4 mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0">{title && <div className="font-medium">{title}</div>}{children && <div className="text-xs opacity-90 mt-0.5 [&_p+p]:mt-1">{children}</div>}</div>
    </div>
  );
}

export function NumberedList({ items, empty = 'Not defined' }: { items?: string[] | null; empty?: string }) {
  if (!items?.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return <ol className="list-decimal ps-5 space-y-1 text-sm">{items.map((s, i) => <li key={i}>{s}</li>)}</ol>;
}

/** Editable list of short text lines (plan steps, criteria). */
export function LinesEditor({ value, onChange, placeholder, id }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; id?: string }) {
  const [draft, setDraft] = useState('');
  const add = () => { const t = draft.trim(); if (t) { onChange([...value, t]); setDraft(''); } };
  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ol className="flex flex-col gap-1">
          {value.map((s, i) => (
            <li key={i} className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-2 py-1 text-sm">
              <span className="tabular text-xs text-muted-foreground w-5">{i + 1}.</span>
              <span className="flex-1 min-w-0 break-words">{s}</span>
              <Button type="button" size="sm" variant="ghost" mode="icon" aria-label={`Move "${s}" up`} disabled={i === 0} onClick={() => { const n = [...value]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onChange(n); }}>↑</Button>
              <Button type="button" size="sm" variant="ghost" mode="icon" aria-label={`Remove "${s}"`} onClick={() => onChange(value.filter((_, j) => j !== i))}><XCircle className="size-3.5" /></Button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex gap-2">
        <input id={id} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          className="flex-1 h-8.5 rounded-md border border-input bg-background px-3 text-[0.8125rem] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30" />
        <Button type="button" size="sm" variant="outline" onClick={add} disabled={!draft.trim()}>Add</Button>
      </div>
    </div>
  );
}

export const KPI_GRID = 'grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-4';
