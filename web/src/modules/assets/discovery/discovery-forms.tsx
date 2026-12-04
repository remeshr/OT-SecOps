/**
 * Full-page forms of the Asset Discovery workspace (replacing the former pop-up dialogs):
 * - /assets/discovery/assessments/new — request an active assessment
 * - /assets/discovery/collectors/new  — register a passive plant collector (shows the one-time enrollment token after saving)
 */
import { useState } from 'react';
import { CheckCircle2, Copy, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, errorMessage, post } from '@/lib/api';
import { humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { EnumSelect, RefSelect } from '@/components/app/pickers';
import { ForbiddenState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { DialogField } from '../asset-actions';
import { useDiscoveryOverview } from './discovery-page';

const fmtErr = (err: unknown) => {
  const fe = err instanceof ApiError ? Object.values(err.fieldErrors ?? {}) : [];
  const zodIssues = err instanceof ApiError && Array.isArray(err.details) ? err.details.map((d: any) => d.message) : [];
  return [errorMessage(err), ...fe, ...zodIssues].filter((x, i, a) => x && a.indexOf(x) === i && x !== 'Invalid request').join(' — ') || errorMessage(err);
};

const CRUMBS_DISCOVERY = { title: 'Discovery', path: '/assets/discovery' };

export function AssessmentRequestPage() {
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const ov = useDiscoveryOverview();
  const [name, setName] = useState('');
  const [site, setSite] = useState<string | null>(null);
  const [scope, setScope] = useState('');
  const [excl, setExcl] = useState('');
  const [method, setMethod] = useState('Safe protocol-aware queries (read-only identification)');
  const [win, setWin] = useState<string | null>(null);
  const [policy, setPolicy] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = '/assets/discovery?tab=assessments';
  if (!can('vulns:write')) return <Page title="Request an active assessment" crumbs={[CRUMBS_DISCOVERY, { title: 'New assessment request' }]}><Card><ForbiddenState message="Requesting an active assessment requires Vulnerability Management write access." /></Card></Page>;
  const excludedCats = ov.data?.policy?.excludedCategories ?? [];
  const valid = name.trim().length >= 3 && !!site && scope.trim().length >= 3 && !!win && ack;
  const submit = async () => {
    if (!valid) { setError('Complete the name, site, target scope and maintenance window, and confirm the safety statement.'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    setBusy(true); setError(null);
    try {
      const exclusions = [excl.trim(), excludedCats.length ? `Policy-excluded categories: ${excludedCats.join(', ')}` : ''].filter(Boolean).join('\n');
      const created = await post<{ data: { id: string; ref: string } }>('/r/assessment_jobs', {
        name: name.trim(), method: 'active', site_id: site, target_scope: `${scope.trim()}\n\nMethod: ${method}`, exclusions, window_id: win, policy_id: policy ?? undefined,
      });
      invalidate('assessment_jobs');
      try {
        await post(`/assessment-jobs/${created.data.id}/submit`, {});
        invalidate('assessment_jobs');
        toast.success(`${created.data.ref} submitted for approval`, { description: 'Approvers have been notified. Nothing runs until every stage approves.' });
      } catch (e) {
        if (e instanceof ApiError && (e.status === 404 || e.status === 405)) {
          toast.warning(`${created.data.ref} saved as a draft`, { description: 'Submit it for approval from Vulnerability Management › Assessment Jobs.', action: { label: 'Open', onClick: () => navigate(`/vulnerabilities/assessments/${created.data.id}`) } });
        } else {
          toast.error(`${created.data.ref} was saved as a draft but could not be submitted: ${(e as Error).message}`);
        }
      }
      navigate(back);
    } catch (err) { setError(fmtErr(err)); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    finally { setBusy(false); }
  };
  return (
    <FormPage title="Request an active assessment" crumbs={[CRUMBS_DISCOVERY, { title: 'New assessment request' }]} backTo={back}
      description="Active assessment sends traffic to OT devices and can affect fragile equipment. It never starts from this form: the request needs security and plant-operations approval and must run inside an approved maintenance window."
      onSubmit={submit} busy={busy} error={error} submitLabel="Create request and submit for approval" disabled={!valid}>
      <div role="note" className="flex items-start gap-3 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
        <ShieldAlert className="size-4 mt-0.5 shrink-0" aria-hidden />
        <span>Passive discovery remains the default. Request an active assessment only where passive data cannot identify a device.</span>
      </div>
      <FormSection title="Request">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Name" htmlFor="as-name" required><Input id="as-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. NFD Line 2 HMI firmware identification" /></DialogField>
          <DialogField label="Site" htmlFor="as-site" required><RefSelect id="as-site" resource="sites" value={site} onChange={(v) => { setSite(v); setWin(null); }} filters={{ kind: ['site'] }} /></DialogField>
          <div className="sm:col-span-2"><DialogField label="Method" htmlFor="as-method"><Input id="as-method" value={method} onChange={(e) => setMethod(e.target.value)} /></DialogField></div>
        </div>
      </FormSection>
      <FormSection title="Scope & exclusions" description="Specific hosts or narrow ranges only. Avoid whole control networks.">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Target scope" htmlFor="as-scope" required help="One host or narrow range per line.">
            <Textarea id="as-scope" rows={4} value={scope} onChange={(e) => setScope(e.target.value)} className="font-mono text-xs" placeholder="10.10.30.11-10.10.30.14 (HMIs)" />
          </DialogField>
          <DialogField label="Exclusions" htmlFor="as-excl" help={excludedCats.length ? `Policy always excludes: ${excludedCats.map(humanize).join(', ')}.` : undefined}>
            <Textarea id="as-excl" rows={4} value={excl} onChange={(e) => setExcl(e.target.value)} className="font-mono text-xs" placeholder="Safety controllers, legacy serial gateways…" />
          </DialogField>
        </div>
      </FormSection>
      <FormSection title="Scheduling & policy">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Maintenance window" htmlFor="as-win" required><RefSelect id="as-win" resource="maintenance_windows" value={win} onChange={setWin} filters={site ? { site_id: [site], kind: ['maintenance', 'shutdown'] } : { kind: ['maintenance', 'shutdown'] }} /></DialogField>
          <DialogField label="Assessment policy" htmlFor="as-policy"><RefSelect id="as-policy" resource="assessment_policies" value={policy} onChange={setPolicy} /></DialogField>
          <label className="sm:col-span-2 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm text-warning">
            <Checkbox checked={ack} onCheckedChange={(v) => setAck(!!v)} className="mt-0.5" />
            <span>I confirm the asset owners have been consulted and the scope excludes safety systems and devices known to be sensitive to scanning.</span>
          </label>
        </div>
      </FormSection>
    </FormPage>
  );
}

const split = (s: string) => s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);

export function RegisterCollectorPage() {
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [site, setSite] = useState<string | null>(null);
  const [protocols, setProtocols] = useState('');
  const [scope, setScope] = useState('');
  const [conn, setConn] = useState<'outbound' | 'offline_import'>('outbound');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ token: string; note: string; name: string } | null>(null);
  const back = '/assets/discovery?tab=sources';
  const crumbs = [CRUMBS_DISCOVERY, { title: 'Register collector' }];
  if (!can('integrations:write')) return <Page title="Register a plant collector" crumbs={crumbs}><Card><ForbiddenState message="Registering collectors requires Integrations write access." /></Card></Page>;
  if (result) return <TokenResult value={result} crumbs={crumbs} onDone={() => navigate(back)} />;
  const valid = name.trim().length >= 3 && !!site;
  const submit = async () => {
    if (!valid) { setError('Enter a name (at least 3 characters) and choose a site.'); return; }
    setBusy(true); setError(null);
    try {
      const res = await post<{ enrollmentToken: string; note: string; collector: { name: string } }>('/discovery/collectors', { name: name.trim(), site_id: site, protocols: split(protocols), scope: split(scope), connectivity: conn });
      invalidate('collectors'); setResult({ token: res.enrollmentToken, note: res.note, name: res.collector.name });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { setError(fmtErr(err)); }
    finally { setBusy(false); }
  };
  return (
    <FormPage title="Register a plant collector" crumbs={crumbs} backTo={back} onSubmit={submit} busy={busy} error={error} submitLabel="Register collector" disabled={!valid}
      description="Collectors are passive: they listen to a SPAN/TAP port and never send traffic to OT devices. They connect outbound to OT Security Operations over TLS, so no inbound firewall opening into the plant is required.">
      <FormSection title="Identity">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Name" htmlFor="col-name" required help="e.g. NFD-COL-02 (Line 2 cell switch SPAN)"><Input id="col-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></DialogField>
          <DialogField label="Site" htmlFor="col-site" required><RefSelect id="col-site" resource="sites" value={site} onChange={setSite} filters={{ kind: ['site'] }} /></DialogField>
        </div>
      </FormSection>
      <FormSection title="Collection" description="What the collector listens to and how it reaches the console.">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Collection scope" htmlFor="col-scope" help="CIDR ranges and/or span ports, comma separated — e.g. 10.10.0.0/16, span:NFD-SW-01/Gi1/0/24">
            <Input id="col-scope" value={scope} onChange={(e) => setScope(e.target.value)} placeholder="10.10.0.0/16" />
          </DialogField>
          <DialogField label="Protocols to dissect" htmlFor="col-proto" help="Leave empty to use the collector's default protocol set."><Input id="col-proto" value={protocols} onChange={(e) => setProtocols(e.target.value)} placeholder="Modbus/TCP, S7comm, EtherNet/IP, DNP3" /></DialogField>
          <div className="sm:col-span-2">
            <DialogField label="Connectivity" htmlFor="col-conn">
              <EnumSelect id="col-conn" value={conn} onChange={(v) => setConn((v as any) ?? 'outbound')} options={[{ value: 'outbound', label: 'Outbound TLS to OT Security Operations (recommended)' }, { value: 'offline_import', label: 'Offline — periodic file import (air-gapped)' }]} />
            </DialogField>
          </div>
        </div>
      </FormSection>
    </FormPage>
  );
}

function TokenResult({ value, crumbs, onDone }: { value: { token: string; note: string; name: string }; crumbs: { title: string; path?: string }[]; onDone: () => void }) {
  return (
    <Page title={`Collector ${value.name} registered`} crumbs={crumbs} description={value.note}>
      <Card className="p-4 sm:p-6 flex flex-col gap-4 max-w-3xl">
        <div className="flex items-center gap-2 text-sm text-success font-medium"><CheckCircle2 className="size-4" aria-hidden />Enrollment token generated</div>
        <TokenField token={value.token} />
        <p className="text-xs text-muted-foreground">The token is single-use and is not stored in readable form. Copy it now — if it is lost before enrolment, generate a new one from the collector's row menu.</p>
        <div className="flex flex-col sm:flex-row sm:justify-end gap-2"><Button onClick={onDone}>Done</Button></div>
      </Card>
    </Page>
  );
}

export function TokenField({ token }: { token: string }) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Input readOnly value={token} className="font-mono text-xs min-w-0" aria-label="Enrollment token" onFocus={(e) => e.currentTarget.select()} />
      <Button type="button" variant="outline" mode="icon" className="shrink-0" aria-label="Copy token" onClick={() => navigator.clipboard?.writeText(token).then(() => toast.success('Token copied'), () => toast.error('Copy failed — select and copy manually'))}><Copy className="size-4" /></Button>
    </div>
  );
}
