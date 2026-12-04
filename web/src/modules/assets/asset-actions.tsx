import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, errorMessage, get, patch, post } from '@/lib/api';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useInvalidate } from '@/hooks/use-resource';
import { EnumSelect, RefSelect, UserSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { REL_KIND_LABEL, REL_KINDS } from './shared';

function Field({ label, htmlFor, children, help, error, required }: { label: string; htmlFor: string; children: ReactNode; help?: ReactNode; error?: string; required?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor} className="text-[0.8125rem]">{label}{required && <span className="text-danger ms-0.5" aria-hidden>*</span>}</Label>
      {children}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}
export { Field as DialogField };

/**
 * Generic inline action panel (non-modal) with a mutation and inline error.
 * Rendered in the page flow next to the button that opens it; scrolls into view when opened.
 */
export function ActionPanel({ open, onOpenChange, title, description, children, submitLabel, onSubmit, disabled, destructive, className }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; children: ReactNode; submitLabel: string;
  onSubmit: () => Promise<unknown>; disabled?: boolean; destructive?: boolean; className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!open) return;
    setError(null);
    const t = window.setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
    return () => window.clearTimeout(t);
  }, [open]);
  if (!open) return null;
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true); setError(null);
    try { await onSubmit(); onOpenChange(false); }
    catch (err) {
      const fe = err instanceof ApiError ? Object.values(err.fieldErrors ?? {}) : [];
      const zodIssues = err instanceof ApiError && Array.isArray(err.details) ? err.details.map((d: any) => d.message) : [];
      setError([errorMessage(err), ...fe, ...zodIssues].filter((x, i, a) => x && a.indexOf(x) === i && x !== 'Invalid request').join(' — ') || errorMessage(err));
    } finally { setBusy(false); }
  };
  return (
    <form ref={ref} onSubmit={run} noValidate aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onOpenChange(false); } }}
      className={cn('ots-fade scroll-mt-24 rounded-xl border bg-card p-4 sm:p-5 shadow-[var(--shadow-card)] min-w-0', destructive ? 'border-danger/30' : 'border-primary/30', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-mono">{title}</h3>
          {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
        </div>
        <Button type="button" variant="ghost" mode="icon" size="sm" onClick={() => onOpenChange(false)} aria-label="Close panel"><X className="size-4" /></Button>
      </div>
      <div className="mt-4 flex flex-col gap-4">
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

export function RetirePanel({ open, onOpenChange, asset }: { open: boolean; onOpenChange: (o: boolean) => void; asset: { id: string; ref: string; name: string; replacement_plan?: string } }) {
  const invalidate = useInvalidate();
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [plan, setPlan] = useState(asset.replacement_plan ?? '');
  useEffect(() => { if (open) { setReason(''); setDate(new Date().toISOString().slice(0, 10)); setPlan(asset.replacement_plan ?? ''); } }, [open, asset.replacement_plan]);
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Retire ${asset.ref}`} destructive submitLabel="Retire asset" disabled={reason.trim().length < 5}
      description="Retired assets leave the active inventory, maps and KPIs. The record, its history and evidence are kept. The reason is added as a comment and to the audit log."
      onSubmit={async () => {
        await post(`/assets/${asset.id}/retire`, { reason: reason.trim(), retirement_date: date, replacement_plan: plan || undefined });
        invalidate('assets'); toast.success(`${asset.ref} retired`);
      }}>
      <Field label="Reason" htmlFor="retire-reason" required help="At least 5 characters, e.g. “Decommissioned with line 2 rebuild (CR-00031)”.">
        <Textarea id="retire-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} />
      </Field>
      <Field label="Retirement date" htmlFor="retire-date"><Input id="retire-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Replacement plan" htmlFor="retire-plan" help="Optional. Where the function moved, or the replacement asset."><Textarea id="retire-plan" rows={2} value={plan} onChange={(e) => setPlan(e.target.value)} /></Field>
    </ActionPanel>
  );
}

export function AssignOwnerPanel({ open, onOpenChange, asset }: { open: boolean; onOpenChange: (o: boolean) => void; asset: { id: string; ref: string; owner_id?: string | null; backup_owner_id?: string | null } }) {
  const invalidate = useInvalidate();
  const [owner, setOwner] = useState<string | null>(asset.owner_id ?? null);
  const [backup, setBackup] = useState<string | null>(asset.backup_owner_id ?? null);
  useEffect(() => { if (open) { setOwner(asset.owner_id ?? null); setBackup(asset.backup_owner_id ?? null); } }, [open, asset.owner_id, asset.backup_owner_id]);
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Assign owner — ${asset.ref}`} submitLabel="Save owners" disabled={!!owner && owner === backup}
      description="The primary owner is accountable for the asset and receives its approvals and alerts; the backup owner covers absences."
      onSubmit={async () => { await patch(`/r/assets/${asset.id}`, { owner_id: owner, backup_owner_id: backup }); invalidate('assets', 'asset_owners'); toast.success('Owners updated'); }}>
      <Field label="Primary owner" htmlFor="own-primary"><UserSelect id="own-primary" value={owner} onChange={(v) => setOwner(v)} permission="assets:read" /></Field>
      <Field label="Backup owner" htmlFor="own-backup" error={owner && owner === backup ? 'Primary and backup owner must be different people' : undefined}>
        <UserSelect id="own-backup" value={backup} onChange={(v) => setBackup(v)} permission="assets:read" />
      </Field>
    </ActionPanel>
  );
}

export interface CustomFieldDef { key: string; label: string; type: 'text' | 'number' | 'date' | 'bool' | 'select'; required?: boolean; options?: string[] }

export function useCategoryFields(categoryId?: string | null) {
  return useQuery({
    queryKey: ['r', 'asset_categories', 'one', categoryId],
    queryFn: () => get<{ data: { custom_fields: CustomFieldDef[]; name: string } }>(`/r/asset_categories/${categoryId}`),
    enabled: !!categoryId, staleTime: 60_000,
    select: (r) => ({ fields: Array.isArray(r.data.custom_fields) ? r.data.custom_fields : [], name: r.data.name }),
  });
}

export function CustomFieldsPanel({ open, onOpenChange, asset, defs }: { open: boolean; onOpenChange: (o: boolean) => void; asset: { id: string; ref: string; custom?: Record<string, any> }; defs: CustomFieldDef[] }) {
  const invalidate = useInvalidate();
  const [values, setValues] = useState<Record<string, any>>(asset.custom ?? {});
  useEffect(() => { if (open) setValues(asset.custom ?? {}); }, [open, asset.custom]);
  const missing = defs.filter((d) => d.required && (values[d.key] === undefined || values[d.key] === null || values[d.key] === ''));
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Custom fields — ${asset.ref}`} submitLabel="Save" disabled={missing.length > 0}
      description="Fields are defined per asset category in Asset Categories."
      onSubmit={async () => { await patch(`/r/assets/${asset.id}`, { custom: values }); invalidate('assets'); toast.success('Custom fields saved'); }}>
      {defs.map((d) => {
        const id = `cf-${d.key}`;
        const v = values[d.key];
        const set = (x: any) => setValues({ ...values, [d.key]: x });
        return (
          <Field key={d.key} label={d.label} htmlFor={id} required={d.required}>
            {d.type === 'bool' ? <Switch id={id} checked={!!v} onCheckedChange={set} />
              : d.type === 'select' ? <EnumSelect id={id} value={v ?? null} onChange={set} options={d.options ?? []} allowEmpty={!d.required} />
              : <Input id={id} type={d.type === 'number' ? 'number' : d.type === 'date' ? 'date' : 'text'} value={v ?? ''} onChange={(e) => set(e.target.value)} />}
          </Field>
        );
      })}
    </ActionPanel>
  );
}

export function AddRelationshipPanel({ open, onOpenChange, asset }: { open: boolean; onOpenChange: (o: boolean) => void; asset: { id: string; ref: string; name: string } }) {
  const invalidate = useInvalidate();
  const [other, setOther] = useState<string | null>(null);
  const [kind, setKind] = useState<string>('depends_on');
  const [dir, setDir] = useState<'outgoing' | 'incoming'>('outgoing');
  const [desc, setDesc] = useState('');
  useEffect(() => { if (open) { setOther(null); setKind('depends_on'); setDir('outgoing'); setDesc(''); } }, [open]);
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title="Document a relationship" submitLabel="Add relationship" disabled={!other}
      description="Documented relationships describe intended dependencies. They are shown dashed on the network map and are distinct from communication observed by passive discovery."
      onSubmit={async () => {
        await post(`/assets/${asset.id}/relationships`, { other_asset_id: other, kind, direction: dir, description: desc || undefined });
        invalidate('assets'); toast.success('Relationship documented');
      }}>
      <Field label="Direction" htmlFor="rel-dir">
        <EnumSelect id="rel-dir" value={dir} onChange={(v) => setDir((v as any) ?? 'outgoing')} options={[{ value: 'outgoing', label: `${asset.name} → other asset` }, { value: 'incoming', label: `Other asset → ${asset.name}` }]} />
      </Field>
      <Field label="Relationship" htmlFor="rel-kind">
        <EnumSelect id="rel-kind" value={kind} onChange={(v) => setKind(v ?? 'depends_on')} options={REL_KINDS.map((k) => ({ value: k, label: humanize(REL_KIND_LABEL[k].out) }))} />
      </Field>
      <Field label="Other asset" htmlFor="rel-other" required><RefSelect id="rel-other" resource="assets" value={other} onChange={setOther} placeholder="Search assets…" /></Field>
      <p className="text-xs text-muted-foreground">Reads as: <strong className="text-foreground">{dir === 'outgoing' ? asset.name : 'selected asset'}</strong> {REL_KIND_LABEL[kind]?.out} <strong className="text-foreground">{dir === 'outgoing' ? 'selected asset' : asset.name}</strong>.</p>
      <Field label="Notes" htmlFor="rel-desc"><Textarea id="rel-desc" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={500} /></Field>
    </ActionPanel>
  );
}
