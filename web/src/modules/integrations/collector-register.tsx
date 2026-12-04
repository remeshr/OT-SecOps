import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, Check, ExternalLink, Radio, ShieldCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, post } from '@/lib/api';
import { useInvalidate } from '@/hooks/use-resource';
import { ConfirmStrip, FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { RefSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Callout, ChipsInput } from '../admin/settings-kit';
import { EnrolmentInstructions, PROTOCOLS } from './collectors';

interface Registered { id: string; token: string; heartbeatUrl: string; name: string }
const CRUMBS = [{ title: 'Register collector' }];
const Err = ({ msg }: { msg?: string }) => (msg ? <p className="text-xs text-danger" role="alert">{msg}</p> : null);

/** Result: the one-time enrolment token, console URL, installer download and install steps. */
function RegisteredView({ r }: { r: Registered }) {
  const navigate = useNavigate();
  const [ack, setAck] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const go = (to: string) => (ack ? navigate(to) : setLeaving(to));
  return (
    <Page title={`Enrol “${r.name}”`} crumbs={CRUMBS} description="Install and configure the collector with this one-time token."
      actions={<Button variant="ghost" onClick={() => go('/integrations')}><ArrowLeft className="size-4" />Back</Button>}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card className="min-w-0">
          <CardContent className="p-4 sm:p-6 flex flex-col gap-5">
            <EnrolmentInstructions token={r.token} url={r.heartbeatUrl} name={r.name} />
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={ack} onCheckedChange={(c) => { setAck(!!c); setLeaving(null); }} />I have copied the enrolment token</label>
            <ConfirmStrip open={!!leaving} tone="default" message="Leave without confirming you copied the token? It cannot be shown again." confirmLabel="Leave anyway"
              onConfirm={() => leaving && navigate(leaving)} onCancel={() => setLeaving(null)} />
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <Button variant="outline" onClick={() => go(`/integrations/collectors/${r.id}`)}><ExternalLink className="size-4" />Open collector</Button>
              <Button onClick={() => go('/integrations')} disabled={!ack}><Check className="size-4" />Done</Button>
            </div>
          </CardContent>
        </Card>
        <aside className="flex flex-col gap-3">
          <Callout tone="info" icon={<Radio />} title="What happens next">The collector shows as “Awaiting heartbeat” until the Windows service connects. Discovered devices then appear under Asset Discovery for review.</Callout>
          <Callout tone="neutral" title="Lost the token?">Open the collector and issue a new token. The old one stops working immediately.</Callout>
        </aside>
      </div>
    </Page>
  );
}

/** /integrations/collectors/register — registration form; the result page shows the one-time enrolment token. */
export default function RegisterCollectorPage() {
  const invalidate = useInvalidate();
  const [name, setName] = useState('');
  const [site, setSite] = useState<string | null>(null);
  const [protocols, setProtocols] = useState<string[]>(['Modbus/TCP', 'S7comm', 'EtherNet/IP (CIP)']);
  const [scope, setScope] = useState<string[]>([]);
  const [connectivity, setConnectivity] = useState<'outbound' | 'offline_import'>('outbound');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<Registered | null>(null);
  const create = useMutation({
    mutationFn: () => post<Registered>('/collectors', { name: name.trim(), site_id: site, protocols, scope, connectivity, mode: 'passive' }),
    onSuccess: (r) => { setResult(r); invalidate('collectors'); window.scrollTo({ top: 0 }); },
    onError: (e) => {
      if (e instanceof ApiError && Object.keys(e.fieldErrors ?? {}).length) { setErrors(e.fieldErrors); setFormError('Please correct the highlighted fields.'); }
      else { setFormError(errorMessage(e)); toast.error(errorMessage(e)); }
    },
  });
  if (result) return <RegisteredView r={result} />;
  const submit = () => {
    const e: Record<string, string> = {};
    if (name.trim().length < 2) e.name = 'Enter a name of at least 2 characters';
    if (!site) e.site_id = 'Select the site or plant this collector observes';
    setErrors(e); setFormError(Object.keys(e).length ? 'Please complete the required fields.' : null);
    if (!Object.keys(e).length) create.mutate();
  };
  return (
    <FormPage title="Register a plant collector" crumbs={CRUMBS} backTo="/integrations" onSubmit={submit} busy={create.isPending} error={formError} submitLabel="Register & get token"
      description="Collectors observe OT traffic passively and report outbound over TLS. No inbound access to OT networks is required."
      aside={<>
        <Callout tone="info" icon={<ShieldCheck />} title="Passive by default">New collectors are passive. Active assessment capability is never enabled from here and always requires an approved request.</Callout>
        <Callout tone="neutral" title="Windows collector client">Need the installer first? <Link to="/admin/collector-client" className="underline underline-offset-2">Collector client</Link> has the download, requirements and silent-install command.</Callout>
      </>}>
      <FormSection title="Collector" description="Name it after the plant and network segment it observes.">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 min-w-0">
            <Label htmlFor="c-name">Name</Label>
            <Input id="c-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. ASH-L3.5-SENSOR-01" maxLength={120} autoFocus aria-invalid={!!errors.name || undefined} />
            <Err msg={errors.name} />
          </div>
          <div className="flex flex-col gap-1.5 min-w-0">
            <Label htmlFor="c-site">Site</Label>
            <RefSelect id="c-site" resource="sites" value={site} onChange={setSite} placeholder="Select site or plant" />
            <Err msg={errors.site_id} />
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-1.5">
          <Label htmlFor="c-conn">Connectivity</Label>
          <Select value={connectivity} onValueChange={(v) => setConnectivity(v as typeof connectivity)}>
            <SelectTrigger id="c-conn"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="outbound">Outbound HTTPS from the plant (recommended)</SelectItem><SelectItem value="offline_import">Air-gapped — periodic offline import</SelectItem></SelectContent>
          </Select>
          <Err msg={errors.connectivity} />
        </div>
      </FormSection>
      <FormSection title="Expected protocols" description="Used for coverage reporting and to tune passive parsers.">
        <div className="grid gap-2 grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-3">{PROTOCOLS.map((p) => (
          <label key={p} className="flex items-center gap-2 text-sm"><Checkbox checked={protocols.includes(p)} onCheckedChange={(c) => setProtocols(c ? [...protocols, p] : protocols.filter((x) => x !== p))} />{p}</label>
        ))}</div>
        <Err msg={errors.protocols} />
      </FormSection>
      <FormSection title="Collection scope" description="Networks or SPAN ports the collector observes. Used for coverage reporting.">
        <ChipsInput id="c-scope" values={scope} onChange={setScope} placeholder="10.20.0.0/16 or span-port name" />
        <Err msg={errors.scope} />
      </FormSection>
    </FormPage>
  );
}
