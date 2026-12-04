import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, get, patch, post } from '@/lib/api';
import { FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Callout } from '../admin/settings-kit';
import { SecretOnce, type EventDef, type Hook } from './api-webhooks';

const BACK = '/integrations/api';
const Err = ({ msg }: { msg?: string }) => (msg ? <p className="text-xs text-danger" role="alert">{msg}</p> : null);

/** /integrations/api/webhooks/new and /integrations/api/webhooks/:id/edit */
export default function WebhookFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['webhooks'], queryFn: () => get<{ data: Hook[]; events: EventDef[] }>('/integrations/webhooks') });
  const hook = id ? q.data?.data.find((h) => h.id === id) : undefined;
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const [desc, setDesc] = useState('');
  const [sel, setSel] = useState<string[]>(['job.failed']);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; secret: string } | null>(null);
  useEffect(() => {
    if (hook && !loaded) { setName(hook.name); setUrl(hook.url); setDesc(hook.description ?? ''); setSel(hook.events); setLoaded(true); }
  }, [hook, loaded]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), url, description: desc.trim() || undefined, events: sel };
      return hook ? patch(`/integrations/webhooks/${hook.id}`, body) : post<{ id: string; secret: string }>('/integrations/webhooks', body);
    },
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ['webhooks'] });
      if (r?.secret) { setCreated({ name: name.trim(), secret: r.secret }); window.scrollTo({ top: 0 }); }
      else { toast.success('Webhook updated'); navigate(BACK); }
    },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors ?? {}).length) { setErrors(e.fieldErrors); setFormError('Please correct the highlighted fields.'); }
      else { setFormError(errorMessage(e)); toast.error(errorMessage(e)); }
    },
  });
  const crumbs = [{ title: 'Webhooks', path: BACK }, { title: id ? 'Edit webhook' : 'New webhook' }];

  if (created) {
    return (
      <Page title="Webhook created" crumbs={crumbs} description={`“${created.name}” is active. Configure your receiver to verify signatures with this secret.`}
        actions={<Button variant="ghost" asChild><Link to={BACK}><ArrowLeft className="size-4" />Back</Link></Button>}>
        <Card className="max-w-3xl"><CardContent className="p-5 sm:p-6">
          <SecretOnce secret={created.secret} actions={<Button asChild><Link to={BACK}><Check className="size-4" />I have copied the secret</Link></Button>} />
        </CardContent></Card>
      </Page>
    );
  }
  if (id && q.isLoading) return <PageSkeleton />;
  if (id && (q.isError || !hook)) return <Page title="Webhook unavailable" crumbs={crumbs}><Card><ErrorState error={q.error ?? new Error('This webhook does not exist or was deleted.')} onRetry={() => q.refetch()} /></Card></Page>;

  const submit = () => {
    const e: Record<string, string> = {};
    if (name.trim().length < 2) e.name = 'Enter a name of at least 2 characters';
    if (!/^https:\/\/[^\s]+\.[^\s]+/.test(url)) e.url = 'Enter an HTTPS URL, e.g. https://hooks.example.com/ot';
    if (!sel.length) e.events = 'Select at least one event';
    setErrors(e); setFormError(Object.keys(e).length ? 'Please complete the required fields.' : null);
    if (!Object.keys(e).length) save.mutate();
  };
  return (
    <FormPage title={hook ? `Edit ${hook.name}` : 'Add webhook'} crumbs={crumbs} backTo={BACK} onSubmit={submit} busy={save.isPending} error={formError}
      submitLabel={hook ? 'Save changes' : 'Create webhook'} description="Signed HTTPS POST requests (HMAC-SHA256) with a 5-second timeout. Redirects are not followed."
      aside={<Callout tone="info" title="Signing secret">{hook ? 'Editing does not change the signing secret. Use “Rotate secret” on the webhook list to replace it.' : 'A signing secret is generated when you create the webhook and shown once on the next page.'}</Callout>}>
      <FormSection title="Endpoint">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-1.5 min-w-0"><Label htmlFor="h-name">Name</Label><Input id="h-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus={!id} aria-invalid={!!errors.name || undefined} /><Err msg={errors.name} /></div>
            <div className="flex flex-col gap-1.5 min-w-0"><Label htmlFor="h-desc">Description (optional)</Label><Input id="h-desc" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={300} /><Err msg={errors.description} /></div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="h-url">Endpoint URL</Label>
            <Input id="h-url" value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="https://hooks.example.com/ot-sentinel" className="font-mono text-xs" aria-invalid={!!errors.url || undefined} />
            <span className="text-xs text-muted-foreground">HTTPS only. Link-local and cloud metadata addresses are refused.</span>
            <Err msg={errors.url} />
          </div>
        </div>
      </FormSection>
      <FormSection title="Events" description="The webhook receives a signed JSON payload for each selected event.">
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">Events</legend>
          {(q.data?.events ?? []).map((ev) => (
            <label key={ev.key} className="flex items-start gap-2.5 text-sm rounded-lg border border-border p-3 hover:bg-muted/50">
              <Checkbox className="mt-0.5" checked={sel.includes(ev.key)} onCheckedChange={(c) => setSel(c ? [...sel, ev.key] : sel.filter((x) => x !== ev.key))} />
              <span className="min-w-0"><code className="text-xs break-all">{ev.key}</code> — {ev.label}<span className="block text-xs text-muted-foreground">{ev.description}</span></span>
            </label>
          ))}
          <Err msg={errors.events} />
        </fieldset>
      </FormSection>
    </FormPage>
  );
}
