import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMeta, useRecord, useSaveRecord } from '@/hooks/use-resource';
import { Page, type Crumb } from '@/components/app/page';
import { RecordFormFields, type FormField } from '@/components/app/record-form';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * Full-page form layout used instead of pop-up dialogs for creating and editing records.
 * Sections are cards; a sticky action bar keeps Save/Cancel reachable on every screen size.
 */
export function FormPage({
  title, description, crumbs, backTo, children, onSubmit, submitLabel = 'Save', busy, error, aside, onCancel, disabled, meta,
}: {
  title: string; description?: ReactNode; crumbs?: Crumb[]; backTo?: string; children: ReactNode; onSubmit: () => void | Promise<void>;
  submitLabel?: string; busy?: boolean; error?: string | null; aside?: ReactNode; onCancel?: () => void; disabled?: boolean; meta?: ReactNode;
}) {
  const navigate = useNavigate();
  const cancel = onCancel ?? (() => (backTo ? navigate(backTo) : navigate(-1)));
  return (
    <Page title={title} description={description} crumbs={crumbs} meta={meta}
      actions={<Button variant="ghost" onClick={cancel}><ArrowLeft className="size-4" />Back</Button>}>
      <form noValidate onSubmit={(e) => { e.preventDefault(); if (!busy && !disabled) onSubmit(); }} className="flex flex-col gap-4 sm:gap-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-20">
        {error && <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger">{error}</div>}
        {/* Container query: the aside only sits beside the form when the content area itself is wide enough
            (sidebar and AI panel widths vary), otherwise it stacks below. */}
        <div className="@container min-w-0">
          <div className={cn('grid gap-4 sm:gap-5', aside && '@4xl:grid-cols-[minmax(0,1fr)_320px]')}>
            <div className="flex flex-col gap-4 sm:gap-5 min-w-0">{children}</div>
            {aside && <aside className="flex flex-col gap-4 sm:gap-5 min-w-0">{aside}</aside>}
          </div>
        </div>
        <div className="ots-safe-x fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:ps-(--sidebar-width) pe-(--ai-width) pb-[env(safe-area-inset-bottom)] no-print">
          <div className="flex items-center justify-end gap-2 px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3 max-w-full">
            <span className="me-auto hidden sm:block text-xs text-muted-foreground truncate">Changes are validated on the server and recorded in the audit log.</span>
            <Button type="button" variant="outline" onClick={cancel} className="flex-1 sm:flex-none max-sm:h-10"><X className="size-4" />Cancel</Button>
            <Button type="submit" disabled={busy || disabled} className="flex-1 sm:flex-none max-sm:h-10"><Check className="size-4" />{busy ? 'Saving…' : submitLabel}</Button>
          </div>
        </div>
      </form>
    </Page>
  );
}

/** Titled card section inside a FormPage. */
export function FormSection({ title, description, children, className }: { title: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cn('min-w-0', className)}>
      <div className="px-4 sm:px-5 pt-4 sm:pt-5">
        <h2 className="text-sm font-semibold text-mono">{title}</h2>
        {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
      </div>
      <CardContent className="pt-4 max-sm:px-4">{children}</CardContent>
    </Card>
  );
}

export interface FormSectionSpec { title: string; description?: ReactNode; fields: string[] }

/**
 * Generic create/edit page for any resource (replaces RecordFormDialog).
 * Route it at e.g. /assets/new and /assets/:id/edit.
 */
export function RecordFormPage({
  resource, fields, id, initial, title, description, sections, transform, onSaved, backTo, submitLabel, crumbs, aside,
}: {
  resource: string; fields: FormField[]; id?: string; initial?: Record<string, any>; title?: string; description?: ReactNode;
  sections?: FormSectionSpec[]; transform?: (v: Record<string, any>) => Record<string, any>; onSaved?: (row: any) => void;
  backTo?: string; submitLabel?: string; crumbs?: Crumb[]; aside?: ReactNode;
}) {
  const navigate = useNavigate();
  const { meta } = useMeta(resource);
  const rec = useRecord(resource, id);
  const [values, setValues] = useState<Record<string, any>>(initial ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useSaveRecord(resource, { onSuccess: (row) => (onSaved ? onSaved(row) : navigate(backTo ?? -1 as any)) });
  useEffect(() => { if (id && rec.data) setValues({ ...(initial ?? {}), ...rec.data.data }); }, [id, rec.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    if (!sections?.length) return [{ title: 'Details', fields }];
    const used = new Set(sections.flatMap((s) => s.fields));
    const out = sections.map((s) => ({ ...s, fields: s.fields.map((k) => fields.find((f) => f.key === k)).filter(Boolean) as FormField[] }));
    const rest = fields.filter((f) => !used.has(f.key));
    if (rest.length) out.push({ title: 'Additional details', fields: rest });
    return out;
  }, [sections, fields]);

  if (id && rec.isLoading) return <PageSkeleton />;
  if (id && rec.isError) return <Page title="Record unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;

  const submit = async () => {
    setErrors({}); setFormError(null);
    const missing = Object.fromEntries(fields.filter((f) => (f.required ?? meta?.fields[f.key]?.required) && !f.hidden?.(values)
      && (values[f.key] === undefined || values[f.key] === null || values[f.key] === '' || (Array.isArray(values[f.key]) && !values[f.key].length)))
      .map((f) => [f.key, `${f.label ?? meta?.fields[f.key]?.label ?? humanize(f.key)} is required`]));
    if (Object.keys(missing).length) { setErrors(missing); setFormError('Please complete the required fields.'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const keys = fields.map((f) => f.key);
    let payload = Object.fromEntries(Object.entries(values).filter(([k]) => keys.includes(k)));
    if (transform) payload = transform(payload);
    try { await save.mutateAsync({ id, values: payload }); }
    catch (err) {
      if (err instanceof ApiError) { setErrors(err.fieldErrors); setFormError(Object.keys(err.fieldErrors).length ? 'Please correct the highlighted fields.' : err.message); }
    }
  };
  const label = meta?.label?.toLowerCase() ?? 'record';
  const recTitle = id && rec.data ? (rec.data.data as any)[meta?.titleField ?? 'name'] : undefined;
  return (
    <FormPage title={title ?? (id ? `Edit ${recTitle ?? label}` : `New ${label}`)} description={description} backTo={backTo} crumbs={crumbs ?? [{ title: id ? 'Edit' : 'New' }]}
      onSubmit={submit} busy={save.isPending} error={formError} submitLabel={submitLabel ?? (id ? 'Save changes' : `Create ${label}`)} aside={aside}>
      {groups.map((g) => (
        <FormSection key={g.title} title={g.title} description={'description' in g ? (g as any).description : undefined}>
          <RecordFormFields resource={resource} fields={g.fields} values={values} setValues={setValues} errors={errors} />
        </FormSection>
      ))}
    </FormPage>
  );
}

/**
 * Inline (non-modal) panel for short actions with 1–3 fields — e.g. a rejection reason or a quick add.
 * It expands in the page flow instead of opening a pop-up.
 */
export function InlinePanel({ open, title, description, children, onCancel, onSubmit, submitLabel = 'Save', busy, disabled, tone = 'default', className }: {
  open: boolean; title: ReactNode; description?: ReactNode; children?: ReactNode; onCancel: () => void; onSubmit?: () => void;
  submitLabel?: string; busy?: boolean; disabled?: boolean; tone?: 'default' | 'danger'; className?: string;
}) {
  if (!open) return null;
  return (
    <section role="region" aria-label={typeof title === 'string' ? title : undefined}
      className={cn('ots-fade rounded-xl border bg-card p-4 sm:p-5 shadow-[var(--shadow-card)]', tone === 'danger' ? 'border-danger/30' : 'border-primary/30', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-mono">{title}</h3>
          {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
        </div>
        <Button type="button" variant="ghost" mode="icon" size="sm" onClick={onCancel} aria-label="Close panel"><X className="size-4" /></Button>
      </div>
      {children && <div className="mt-4">{children}</div>}
      {onSubmit && (
        <div className="mt-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
          <Button type="button" variant={tone === 'danger' ? 'destructive' : 'primary'} onClick={onSubmit} disabled={busy || disabled}>{busy ? 'Working…' : submitLabel}</Button>
        </div>
      )}
    </section>
  );
}

/** Inline confirmation strip (replaces window.confirm / alert dialogs). */
export function ConfirmStrip({ open, message, confirmLabel = 'Confirm', onConfirm, onCancel, busy, tone = 'danger' }: {
  open: boolean; message: ReactNode; confirmLabel?: string; onConfirm: () => void; onCancel: () => void; busy?: boolean; tone?: 'danger' | 'default';
}) {
  if (!open) return null;
  return (
    <div role="alert" className={cn('ots-fade flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border px-4 py-3 text-sm',
      tone === 'danger' ? 'border-danger/30 bg-danger-soft text-danger' : 'border-primary/30 bg-primary/5 text-foreground')}>
      <span className="flex-1">{message}</span>
      <div className="flex gap-2 max-sm:[&>*]:flex-1">
        <Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant={tone === 'danger' ? 'destructive' : 'primary'} onClick={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</Button>
      </div>
    </div>
  );
}
