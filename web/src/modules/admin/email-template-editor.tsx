import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, put } from '@/lib/api';
import { FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ReadOnlyNotice, useSetting } from './settings-kit';
import { TEMPLATES, renderTemplate, type Templates } from './smtp-settings';
import { useAuth } from '@/providers/auth-provider';

const BACK = '/admin/smtp#smtp-templates';

/** /admin/smtp/templates/:key — full-page editor for one platform email template with a live preview. */
export default function EmailTemplateEditorPage() {
  const { key = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const ro = !can('admin:admin');
  const doc = useSetting<Templates>('email_templates');
  const t = TEMPLATES.find((x) => x.key === key);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (doc.data && !loaded) { const cur = doc.data.value?.[key] ?? doc.data.defaults?.[key]; setSubject(cur?.subject ?? ''); setBody(cur?.body ?? ''); setLoaded(true); }
  }, [doc.data, key, loaded]);
  const save = useMutation({
    mutationFn: () => put<{ value: Templates }>('/admin/settings/email_templates', { ...(doc.data?.value ?? {}), [key]: { subject, body } }),
    onSuccess: () => { toast.success(`${t?.label ?? 'Template'} saved`); qc.invalidateQueries({ queryKey: ['admin'] }); navigate(BACK); },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors ?? {}).length) {
        const f = e.fieldErrors; setErrors({ subject: f[`${key}.subject`] ?? f.subject, body: f[`${key}.body`] ?? f.body });
        setFormError(Object.values(f)[0] ?? 'Please correct the highlighted fields.');
      } else { setFormError(errorMessage(e)); toast.error(errorMessage(e)); }
    },
  });

  if (!t) return <Page title="Template not found" crumbs={[{ title: 'Email template' }]}><Card><ErrorState error={new Error(`There is no email template called “${key}”.`)} /></Card></Page>;
  if (doc.isLoading || !loaded) return doc.isError ? <Page title={t.label}><Card><ErrorState error={doc.error} onRetry={() => doc.refetch()} /></Card></Page> : <PageSkeleton />;

  const def = doc.data?.defaults?.[key];
  const unknown = [...`${subject} ${body}`.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]).filter((v) => !t.vars.includes(v));
  const insert = (v: string) => setBody((b) => `${b}{{${v}}}`);
  const submit = () => {
    const e: Record<string, string> = {};
    if (!subject.trim()) e.subject = 'Subject is required';
    if (!body.trim()) e.body = 'Body is required';
    setErrors(e); setFormError(Object.keys(e).length ? 'Please complete the required fields.' : null);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <FormPage title={`Email template: ${t.label}`} crumbs={[{ title: 'Email templates', path: BACK }, { title: t.label }]} backTo={BACK}
      description="Variables in {{double braces}} are filled in when the email is sent. Plain text only." onSubmit={submit} busy={save.isPending} error={formError}
      submitLabel="Save template" disabled={ro}
      aside={
        <FormSection title="Preview" description="Rendered with sample values.">
          <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm min-w-0">
            <div className="text-xs text-muted-foreground">Subject</div>
            <div className="font-medium mb-3 break-words">{renderTemplate(subject) || '—'}</div>
            <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{renderTemplate(body)}</pre>
          </div>
        </FormSection>
      }>
      <ReadOnlyNotice show={ro} />
      <FormSection title="Content">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tpl-subject">Subject</Label>
            <Input id="tpl-subject" value={subject} maxLength={200} disabled={ro} onChange={(e) => setSubject(e.target.value)} aria-invalid={!!errors.subject || undefined} />
            {errors.subject && <p className="text-xs text-danger" role="alert">{errors.subject}</p>}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tpl-body">Body (plain text)</Label>
            <Textarea id="tpl-body" rows={14} value={body} maxLength={10000} disabled={ro} className="font-mono text-xs" onChange={(e) => setBody(e.target.value)} aria-invalid={!!errors.body || undefined} />
            <div className="flex justify-between gap-2 text-xs text-muted-foreground"><span>{errors.body && <span className="text-danger" role="alert">{errors.body}</span>}</span><span className="tabular">{body.length}/10,000</span></div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>Insert variable:</span>
            {t.vars.map((v) => <button key={v} type="button" disabled={ro} onClick={() => insert(v)} className="rounded bg-muted px-1.5 py-0.5 font-mono hover:bg-primary/10 hover:text-primary disabled:pointer-events-none">{`{{${v}}}`}</button>)}
          </div>
          {unknown.length > 0 && <p className="text-xs text-warning">Unknown variables are sent unchanged: {unknown.map((u) => `{{${u}}}`).join(', ')}</p>}
          {def && !ro && (subject !== def.subject || body !== def.body) && (
            <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => { setSubject(def.subject); setBody(def.body); }}><RotateCcw className="size-3.5" />Restore default text</Button>
          )}
        </div>
      </FormSection>
    </FormPage>
  );
}
