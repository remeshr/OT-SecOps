import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMeta, useSaveRecord, type FieldMeta } from '@/hooks/use-resource';
import { EnumSelect, RefSelect, UserSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';

export type FormFieldKind = 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'select' | 'user' | 'ref' | 'multiref' | 'bool' | 'tags' | 'custom';
export interface FormField {
  key: string;
  label?: string;
  kind?: FormFieldKind;
  options?: string[] | { value: string; label: string }[];
  resource?: string;
  required?: boolean;
  help?: ReactNode;
  placeholder?: string;
  /** span both columns */
  wide?: boolean;
  /** user picker restricted to holders of a permission */
  permission?: string;
  refFilters?: Record<string, unknown>;
  render?: (value: any, set: (v: any) => void) => ReactNode;
  hidden?: (values: Record<string, any>) => boolean;
}

function kindFor(f: FormField, m?: FieldMeta): FormFieldKind {
  if (f.kind) return f.kind;
  if (!m) return 'text';
  if (m.type === 'longtext') return 'textarea';
  if (m.type === 'number' || m.type === 'integer') return 'number';
  if (m.type === 'date') return 'date';
  if (m.type === 'datetime') return 'datetime';
  if (m.type === 'enum') return 'select';
  if (m.type === 'bool') return 'bool';
  if (m.type === 'ref') return m.ref === 'users' ? 'user' : 'ref';
  if (m.type === 'array') return m.ref ? 'multiref' : 'tags';
  return 'text';
}

const toLocalInput = (v: any) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function FieldInput({ field, meta, value, onChange, error, id }: { field: FormField; meta?: FieldMeta; value: any; onChange: (v: any) => void; error?: string; id: string }) {
  const kind = kindFor(field, meta);
  const invalid = error ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-err` } : {};
  switch (kind) {
    case 'custom': return <>{field.render?.(value, onChange)}</>;
    case 'textarea': return <Textarea id={id} rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} {...invalid} />;
    case 'number': return <Input id={id} type="number" value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} placeholder={field.placeholder} {...invalid} />;
    case 'date': return <Input id={id} type="date" value={value ? String(value).slice(0, 10) : ''} onChange={(e) => onChange(e.target.value || null)} {...invalid} />;
    case 'datetime': return <Input id={id} type="datetime-local" value={toLocalInput(value)} onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)} {...invalid} />;
    case 'select': return <EnumSelect id={id} value={value} onChange={onChange} options={field.options ?? meta?.enum ?? []} allowEmpty={!field.required && !meta?.required} />;
    case 'bool': return <Switch id={id} checked={!!value} onCheckedChange={onChange} />;
    case 'user': return <UserSelect id={id} value={value} onChange={(v) => onChange(v)} permission={field.permission} />;
    case 'ref': return <RefSelect id={id} resource={field.resource ?? meta?.ref ?? ''} value={value} onChange={onChange} filters={field.refFilters} />;
    case 'multiref': return <RefSelect id={id} multiple resource={field.resource ?? meta?.ref ?? ''} value={value ?? []} onChange={onChange} filters={field.refFilters} />;
    case 'tags': return (
      <Input id={id} value={Array.isArray(value) ? value.join(', ') : value ?? ''} placeholder={field.placeholder ?? 'Comma-separated'}
        onChange={(e) => onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} {...invalid} />
    );
    default: return <Input id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} {...invalid} />;
  }
}

export function RecordFormFields({ resource, fields, values, setValues, errors, columns = 2 }: {
  resource: string; fields: FormField[]; values: Record<string, any>; setValues: (v: Record<string, any>) => void; errors: Record<string, string>; columns?: 1 | 2;
}) {
  const { meta } = useMeta(resource);
  return (
    <div className={cn('grid gap-4', columns === 2 && 'sm:grid-cols-2')}>
      {fields.filter((f) => !f.hidden?.(values)).map((f) => {
        const m = meta?.fields[f.key];
        const id = `f-${resource}-${f.key}`;
        const kind = kindFor(f, m);
        const required = f.required ?? m?.required;
        return (
          <div key={f.key} className={cn('flex flex-col gap-1.5', (f.wide || kind === 'textarea' || kind === 'multiref') && 'sm:col-span-2', kind === 'bool' && 'flex-row items-center justify-between rounded-lg border border-border px-3 py-2')}>
            <Label htmlFor={id} className="text-[0.8125rem]">{f.label ?? m?.label ?? humanize(f.key)}{required && <span className="text-danger ms-0.5" aria-hidden>*</span>}</Label>
            <FieldInput field={f} meta={m} id={id} value={values[f.key]} onChange={(v) => setValues({ ...values, [f.key]: v })} error={errors[f.key]} />
            {errors[f.key] ? <p id={`${id}-err`} className="text-xs text-danger">{errors[f.key]}</p> : f.help ? <p className="text-xs text-muted-foreground">{f.help}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

export function RecordFormDialog({ open, onOpenChange, resource, fields, initial, id, title, description, onSaved, submitLabel, transform }: {
  open: boolean; onOpenChange: (o: boolean) => void; resource: string; fields: FormField[]; initial?: Record<string, any>; id?: string;
  title?: string; description?: ReactNode; onSaved?: (row: any) => void; submitLabel?: string; transform?: (v: Record<string, any>) => Record<string, any>;
}) {
  const { meta } = useMeta(resource);
  const [values, setValues] = useState<Record<string, any>>(initial ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useSaveRecord(resource, { onSuccess: (row) => { onOpenChange(false); onSaved?.(row); } });
  useEffect(() => { if (open) { setValues(initial ?? {}); setErrors({}); setFormError(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const payload = useMemo(() => {
    const keys = fields.map((f) => f.key);
    const out = Object.fromEntries(Object.entries(values).filter(([k]) => keys.includes(k)));
    return transform ? transform(out) : out;
  }, [values, fields, transform]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({}); setFormError(null);
    const missing = Object.fromEntries(fields.filter((f) => (f.required ?? meta?.fields[f.key]?.required) && !f.hidden?.(values) && (values[f.key] === undefined || values[f.key] === null || values[f.key] === '' || (Array.isArray(values[f.key]) && !values[f.key].length)))
      .map((f) => [f.key, `${f.label ?? meta?.fields[f.key]?.label ?? humanize(f.key)} is required`]));
    if (Object.keys(missing).length) { setErrors(missing); return; }
    try { await save.mutateAsync({ id, values: payload }); }
    catch (err) {
      if (err instanceof ApiError) { setErrors(err.fieldErrors); if (!Object.keys(err.fieldErrors).length) setFormError(err.message); }
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-w-[calc(100vw-1rem)] max-h-[90dvh] flex flex-col">
        <form onSubmit={submit} className="flex flex-col min-h-0" noValidate>
          <DialogHeader>
            <DialogTitle>{title ?? `${id ? 'Edit' : 'New'} ${meta?.label?.toLowerCase() ?? 'record'}`}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <DialogBody className="overflow-y-auto py-4">
            {formError && <div role="alert" className="mb-4 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">{formError}</div>}
            <RecordFormFields resource={resource} fields={fields} values={values} setValues={setValues} errors={errors} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : submitLabel ?? (id ? 'Save changes' : 'Create')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
