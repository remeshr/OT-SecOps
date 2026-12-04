import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FlaskConical, KeyRound, Loader2, Lock, RotateCcw, Save, Trash2, X, XCircle } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, del, errorMessage, get, put } from '@/lib/api';
import { fmtDateTime, fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { ConfirmStrip } from '@/components/app/form-page';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

/* ------------------------------------------------------------------ data */

export interface SecretInfo { configured: boolean; hint?: string; updatedAt?: string }
export interface SettingDoc<T = any> { key: string; value: T; defaults: T; updatedAt: string | null; updatedBy: string | null; secrets: Record<string, SecretInfo> }

export function useSetting<T = any>(key: string) {
  return useQuery({ queryKey: ['admin', 'setting', key], queryFn: () => get<SettingDoc<T>>(`/admin/settings/${key}`) });
}

const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * Draft editing for one settings document: local draft, dirty tracking, server validation errors per path,
 * save (PUT merges and validates server-side) and discard. Read-only for users without admin:admin.
 */
export function useSettingForm<T extends Record<string, any> = any>(key: string) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const query = useSetting<T>(key);
  const [draft, setDraftState] = useState<T | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { if (query.data && draft === null) setDraftState(clone(query.data.value)); }, [query.data, draft]);
  const dirty = !!query.data && draft !== null && JSON.stringify(draft) !== JSON.stringify(query.data.value);
  const save = useMutation({
    mutationFn: (value: T) => put<{ value: T }>(`/admin/settings/${key}`, value),
    onSuccess: (r) => {
      setErrors({});
      qc.setQueryData(['admin', 'setting', key], (old: SettingDoc<T> | undefined) => (old ? { ...old, value: r.value, updatedAt: new Date().toISOString() } : old));
      qc.invalidateQueries({ queryKey: ['admin'] });
      setDraftState(clone(r.value));
      toast.success('Settings saved');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors && Object.keys(e.fieldErrors).length) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    },
  });
  const set = (path: string, v: unknown) => setDraftState((d) => {
    const next: any = clone(d ?? {});
    const parts = path.split('.');
    let o = next;
    for (const p of parts.slice(0, -1)) { o[p] = o[p] && typeof o[p] === 'object' ? o[p] : {}; o = o[p]; }
    o[parts[parts.length - 1]] = v;
    return next;
  });
  return {
    query, draft: (draft ?? ({} as T)), ready: draft !== null, set, setDraft: (v: T) => setDraftState(v), dirty, errors,
    readOnly: !can('admin:admin'),
    save: () => draft && save.mutate(draft), saving: save.isPending,
    reset: () => { setDraftState(clone(query.data?.value ?? null) as T | null); setErrors({}); },
    restoreDefaults: () => { if (query.data) setDraftState(clone(query.data.defaults)); },
  };
}
export type SettingForm<T extends Record<string, any> = any> = ReturnType<typeof useSettingForm<T>>;

/** Scroll to `#anchor` targets after the page has rendered (used by the settings search). */
export function useHashScroll(ready = true) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || !hash) return;
    const t = setTimeout(() => {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.animate?.([{ boxShadow: 'inset 0 0 0 2px var(--ring)' }, { boxShadow: 'inset 0 0 0 2px transparent' }], { duration: 2400, easing: 'ease-out' });
      const focusable = el.querySelector<HTMLElement>('input,button,[role=switch],textarea,select');
      focusable?.focus({ preventScroll: true });
    }, 150);
    return () => clearTimeout(t);
  }, [hash, ready]);
}

/* ------------------------------------------------------------------ layout */

export function SettingsCard({ id, title, description, icon, actions, children, footer, className }: {
  id?: string; title: ReactNode; description?: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string;
}) {
  return (
    <Card id={id} className={cn('scroll-mt-24 transition-shadow', className)}>
      <CardHeader className="py-4">
        <div className="flex items-start gap-3 min-w-0">
          {icon && <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4" aria-hidden>{icon}</span>}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-mono">{title}</h2>
            {description && <p className="text-xs text-muted-foreground mt-1 max-w-2xl">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
      </CardHeader>
      <CardContent className="p-0">{children}</CardContent>
      {footer && <div className="border-t border-border px-5 py-3 text-xs text-muted-foreground">{footer}</div>}
    </Card>
  );
}

/** One setting: label + help on the left, control on the right (stacks on small screens). */
export function SettingRow({ id, label, help, children, error, htmlFor, wide, locked }: {
  id?: string; label: ReactNode; help?: ReactNode; children: ReactNode; error?: string; htmlFor?: string; wide?: boolean; locked?: ReactNode;
}) {
  return (
    <div id={id} className={cn('scroll-mt-24 grid gap-3 px-5 py-4 border-b border-border last:border-b-0 rounded-none', wide ? 'grid-cols-1' : 'md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:items-start')}>
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-[0.8125rem] font-medium text-foreground">{label}</Label>
        {help && <p className="text-xs text-muted-foreground mt-1">{help}</p>}
        {locked && <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" aria-hidden />{locked}</p>}
      </div>
      <div className="min-w-0 flex flex-col gap-1.5">
        {children}
        {error && <p className="text-xs text-danger" role="alert">{error}</p>}
      </div>
    </div>
  );
}

export function ToggleRow({ id, label, help, checked, onChange, disabled, locked }: {
  id: string; label: ReactNode; help?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; locked?: ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-24 flex items-start justify-between gap-4 px-5 py-4 border-b border-border last:border-b-0">
      <div className="min-w-0">
        <Label htmlFor={`${id}-sw`} className="text-[0.8125rem] font-medium text-foreground">{label}</Label>
        {help && <p className="text-xs text-muted-foreground mt-1">{help}</p>}
        {locked && <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" aria-hidden />{locked}</p>}
      </div>
      <Switch id={`${id}-sw`} checked={checked} onCheckedChange={onChange} disabled={disabled || !!locked} />
    </div>
  );
}

export function NumberInput({ id, value, onChange, min, max, step = 1, suffix, disabled, className }: {
  id?: string; value: number | null | undefined; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string; disabled?: boolean; className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <Input id={id} type="number" inputMode="numeric" className="w-32" value={value ?? ''} min={min} max={max} step={step} disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? (min ?? 0) : Number(e.target.value))} />
      {suffix && <span className="text-xs text-muted-foreground">{suffix}</span>}
    </div>
  );
}

/** Free-text list as removable chips (domains, CIDR ranges, tags). */
export function ChipsInput({ id, values, onChange, placeholder, disabled, validate, lower }: {
  id?: string; values: string[]; onChange: (v: string[]) => void; placeholder?: string; disabled?: boolean; validate?: (v: string) => string | null; lower?: boolean;
}) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const add = () => {
    const parts = text.split(/[,\n]/).map((s) => (lower ? s.trim().toLowerCase() : s.trim())).filter(Boolean);
    if (!parts.length) return;
    for (const p of parts) { const e = validate?.(p); if (e) { setErr(e); return; } }
    onChange([...new Set([...values, ...parts])]);
    setText(''); setErr(null);
  };
  return (
    <div className="flex flex-col gap-2">
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Current values">
          {values.map((v) => (
            <li key={v} className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary pl-2 pr-1 h-6 text-xs text-secondary-foreground">
              <span className="font-mono">{v}</span>
              {!disabled && <button type="button" className="rounded p-0.5 hover:bg-danger-soft hover:text-danger" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X className="size-3" /></button>}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <div className="flex gap-2">
          <Input id={id} value={text} placeholder={placeholder} onChange={(e) => { setText(e.target.value); setErr(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} aria-invalid={!!err || undefined} />
          <Button type="button" variant="outline" onClick={add} disabled={!text.trim()}>Add</Button>
        </div>
      )}
      {err && <p className="text-xs text-danger" role="alert">{err}</p>}
    </div>
  );
}

/** Sticky save bar shown while a settings form has unsaved changes. */
export function SaveBar({ form, extra }: { form: SettingForm; extra?: ReactNode }) {
  return <DraftBar dirty={form.dirty} saving={form.saving} readOnly={form.readOnly} onSave={form.save} onReset={form.reset} lastSaved={form.query.data?.updatedAt} extra={extra} />;
}

export function DraftBar({ dirty, saving, readOnly, onSave, onReset, lastSaved, extra }: {
  dirty: boolean; saving: boolean; readOnly?: boolean; onSave: () => void; onReset: () => void; lastSaved?: string | null; extra?: ReactNode;
}) {
  return (
    <div className={cn('sticky bottom-3 z-20 transition-all motion-reduce:transition-none', dirty ? 'opacity-100 translate-y-0' : 'opacity-0 pointer-events-none translate-y-2')} aria-hidden={!dirty}>
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-xl border border-border bg-popover px-4 py-2.5 shadow-[var(--shadow-pop)]" role="region" aria-label="Unsaved changes">
        <span className="size-2 rounded-full bg-warning" aria-hidden />
        <span className="text-sm font-medium">Unsaved changes</span>
        {lastSaved && <span className="text-xs text-muted-foreground hidden sm:inline">Last saved {fmtRelative(lastSaved)}</span>}
        <div className="ms-auto flex items-center gap-2">
          {extra}
          <Button variant="ghost" size="sm" onClick={onReset} disabled={saving} tabIndex={dirty ? 0 : -1}><RotateCcw className="size-3.5" />Discard</Button>
          <Button size="sm" onClick={onSave} disabled={saving || readOnly} tabIndex={dirty ? 0 : -1}>{saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}Save changes</Button>
        </div>
      </div>
    </div>
  );
}

export function ReadOnlyNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted px-4 py-2.5 text-sm text-muted-foreground" role="status">
      <Lock className="size-4" aria-hidden />You can view these settings. Changing them requires the Administer permission.
    </div>
  );
}

export function LastUpdated({ form }: { form: SettingForm }) {
  const d = form.query.data;
  if (!d?.updatedAt) return <span className="text-xs text-muted-foreground">Using platform defaults</span>;
  return <span className="text-xs text-muted-foreground" title={fmtDateTime(d.updatedAt, undefined, true)}>Updated {fmtRelative(d.updatedAt)}{d.updatedBy ? ` by ${d.updatedBy}` : ''}</span>;
}

/* ------------------------------------------------------------------ secrets & tests */

/**
 * Write-only secret: shows the masked hint (••••abcd) and lets an administrator replace or remove it.
 * The value is sent once and never returned by the server.
 */
export function SecretField({ name, label, info, readOnly, onChanged, help }: {
  name: string; label: string; info?: SecretInfo; readOnly?: boolean; onChanged?: (i: SecretInfo) => void; help?: ReactNode;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [value, setValue] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const save = useMutation({
    mutationFn: () => put<SecretInfo>(`/admin/secrets/${name}`, { value }),
    onSuccess: (i) => { setEditing(false); setValue(''); onChanged?.(i); qc.invalidateQueries({ queryKey: ['admin'] }); toast.success(`${label} stored securely`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => del<SecretInfo>(`/admin/secrets/${name}`),
    onSuccess: (i) => { setConfirming(false); onChanged?.(i); qc.invalidateQueries({ queryKey: ['admin'] }); toast.success(`${label} removed`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  useEffect(() => { if (editing) ref.current?.focus(); }, [editing]);
  return (
    <div className="flex flex-col gap-2">
      {!editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('inline-flex items-center gap-2 rounded-md border px-3 h-8.5 text-sm', info?.configured ? 'border-border bg-muted' : 'border-dashed border-border text-muted-foreground')}>
            <KeyRound className="size-3.5 opacity-70" aria-hidden />
            {info?.configured ? <span className="font-mono tracking-wider" aria-label={`${label} ending in ${info.hint?.replace(/•/g, '')}`}>{info.hint}</span> : 'Not configured'}
          </span>
          {!readOnly && <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>{info?.configured ? 'Replace' : 'Set'}</Button>}
          {!readOnly && info?.configured && (
            <Button type="button" variant="ghost" size="sm" className="text-danger" disabled={remove.isPending}
              onClick={() => setConfirming(true)}>
              <Trash2 className="size-3.5" />Remove
            </Button>
          )}
        </div>
      ) : (
        <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (value.trim()) save.mutate(); }}>
          <Input ref={ref} type="password" autoComplete="new-password" spellCheck={false} placeholder={`New ${label.toLowerCase()}`} value={value} onChange={(e) => setValue(e.target.value)} className="flex-1 min-w-52" aria-label={`New ${label}`} />
          <Button type="submit" size="sm" className="h-8.5" disabled={!value.trim() || save.isPending}>{save.isPending ? 'Storing…' : 'Store'}</Button>
          <Button type="button" variant="ghost" size="sm" className="h-8.5" onClick={() => { setEditing(false); setValue(''); }}>Cancel</Button>
        </form>
      )}
      <ConfirmStrip open={confirming} message={`Remove the stored ${label.toLowerCase()}? Features that depend on it stop working.`} confirmLabel="Remove"
        onConfirm={() => remove.mutate()} onCancel={() => setConfirming(false)} busy={remove.isPending} />
      <p className="text-xs text-muted-foreground">
        {help ?? 'Encrypted at rest (AES-256-GCM). It is never shown again after saving.'}
        {info?.configured && info.updatedAt ? ` Last changed ${fmtRelative(info.updatedAt)}.` : ''}
      </p>
    </div>
  );
}

export interface TestOutcome { ok: boolean; message: string; simulated?: boolean; at?: string; status?: number | null; ms?: number }

/** Honest connection-test result: success only when a real response was received; simulated results are labelled. */
export function TestResult({ result, className }: { result?: TestOutcome | null; className?: string }) {
  if (!result) return null;
  const tone = result.simulated ? 'warn' : result.ok ? 'good' : 'bad';
  const Icon = result.simulated ? FlaskConical : result.ok ? CheckCircle2 : XCircle;
  return (
    <div role="status" aria-live="polite" className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm',
      tone === 'good' && 'bg-success-soft border-success/25 text-success', tone === 'bad' && 'bg-danger-soft border-danger/25 text-danger', tone === 'warn' && 'bg-warning-soft border-warning/25 text-warning', className)}>
      <Icon className="size-4 mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <div className="font-medium">{result.simulated ? 'Simulated — not a live test' : result.ok ? 'Test succeeded' : 'Test failed'}</div>
        <div className="text-xs opacity-90 break-words">{result.message}</div>
        {result.at && <div className="text-[0.6875rem] opacity-75 mt-0.5">{fmtDateTime(result.at, undefined, true)}</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ misc */

export function Callout({ tone = 'info', title, children, icon, className }: { tone?: 'info' | 'warn' | 'bad' | 'good' | 'neutral'; title?: ReactNode; children?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div role="note" className={cn('flex items-start gap-3 rounded-lg border px-4 py-3 text-sm', {
      info: 'bg-info-soft border-info/25 text-info', warn: 'bg-warning-soft border-warning/25 text-warning', bad: 'bg-danger-soft border-danger/25 text-danger',
      good: 'bg-success-soft border-success/25 text-success', neutral: 'bg-muted border-border text-muted-foreground',
    }[tone], className)}>
      {icon && <span className="mt-0.5 shrink-0 [&_svg]:size-4" aria-hidden>{icon}</span>}
      <div className="min-w-0">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cn('text-xs opacity-90', title && 'mt-0.5')}>{children}</div>}
      </div>
    </div>
  );
}

export function useCopy() {
  return (text: string, what = 'Copied') => {
    if (!navigator.clipboard) { toast.error('Clipboard is not available in this browser'); return; }
    navigator.clipboard.writeText(text).then(() => toast.success(what), () => toast.error('Could not copy to the clipboard'));
  };
}

export function SettingsSkeletonRows({ rows = 4 }: { rows?: number }) {
  return <div aria-busy="true" className="divide-y divide-border">{Array.from({ length: rows }).map((_, i) => <div key={i} className="px-5 py-4"><div className="h-3 w-1/3 rounded bg-accent ots-skeleton" /><div className="mt-2 h-8 w-2/3 rounded bg-accent ots-skeleton" /></div>)}</div>;
}

export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const useDeepMemo = <T,>(v: T) => useMemo(() => v, [JSON.stringify(v)]); // eslint-disable-line react-hooks/exhaustive-deps
