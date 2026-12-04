import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardPlus, FileWarning, Lock, Plus, ShieldOff, Split } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { get, patch, post } from '@/lib/api';
import { fmtDate, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { UserSelect } from '@/components/app/pickers';
import { type FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ActionPanel, DialogField } from '@/modules/assets/asset-actions';
import { ImpactSummary, useImpact } from '@/modules/assets/impact';
import { useNetworkSummary } from './flows/flows-page';

export interface Deviation {
  id: string; ref: string; title: string; severity: string; policy_id?: string; policy_name?: string; flow_id?: string; src_name?: string; dst_name?: string; src_asset_id?: string; dst_asset_id?: string;
  protocol?: string; port?: number; site_name?: string; site_id?: string; proposed_action?: string; status: string; exception_reason?: string; exception_expires?: string;
  owner_id?: string; owner_name?: string; detected_at: string; updated_at: string;
}
interface Enforcement { available: boolean; reason: string | null; integration: { name: string; support_level: string; status: string } | null }

const useEnforcement = () => useQuery({ queryKey: ['network-enforcement'], queryFn: () => get<Enforcement>('/network/enforcement'), staleTime: 300_000 });

export const POLICY_FORM: FormField[] = [
  { key: 'name', required: true, wide: true }, { key: 'from_zone_id', label: 'From zone' }, { key: 'to_zone_id', label: 'To zone' },
  { key: 'protocol', placeholder: 'Any' }, { key: 'port', kind: 'number' }, { key: 'action', required: true }, { key: 'status' }, { key: 'rationale', wide: true },
];

const DEV_COLUMNS: ColumnSpec<Deviation>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'title', label: 'Deviation', kind: 'title', width: 300, sub: (r) => r.policy_name ? `Violates: ${r.policy_name}` : 'No matching allow rule' },
  { key: 'severity', label: 'Severity', kind: 'severity', width: 110 },
  { key: 'src_name', label: 'Affected assets', width: 260, render: (r) => <span className="text-xs truncate">{r.src_name ?? 'Unknown'} → {r.dst_name ?? 'Unknown'}</span> },
  { key: 'protocol', label: 'Protocol', width: 120, render: (r) => <span>{r.protocol ?? '—'}{r.port ? <span className="font-mono text-xs text-muted-foreground"> /{r.port}</span> : null}</span> },
  { key: 'status', label: 'Status', width: 170, render: (r) => <span className="flex flex-col gap-0.5"><StatusBadge value={r.status} />{r.status === 'exception' && r.exception_expires && <span className="text-[0.6875rem] text-muted-foreground">until {fmtDate(r.exception_expires)}</span>}</span> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'detected_at', label: 'Detected', kind: 'relative', width: 120 },
  { key: 'proposed_action', label: 'Proposed action', width: 260, hidden: true },
];
const POLICY_COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Policy', kind: 'title', width: 280, sub: (r) => r.rationale ?? '' },
  { key: 'from_zone_name', label: 'From zone', width: 180, render: (r) => r.from_zone_name ?? <span className="text-muted-foreground">Any</span> },
  { key: 'to_zone_name', label: 'To zone', width: 180, render: (r) => r.to_zone_name ?? <span className="text-muted-foreground">Any</span> },
  { key: 'protocol', label: 'Protocol', width: 130, render: (r) => r.protocol ?? <span className="text-muted-foreground">Any</span> },
  { key: 'port', label: 'Port', width: 80, render: (r) => r.port ?? <span className="text-muted-foreground">Any</span> },
  { key: 'action', label: 'Action', width: 100, render: (r) => <StatusBadge value={r.action === 'allow' ? 'approved' : 'blocked'} label={humanize(r.action)} /> },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
];

export function EnforceButton({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const e = useEnforcement();
  const reason = e.data?.reason ?? 'Checking enforcement capability…';
  if (e.data?.available) return null; // a supported, connected integration would expose enforcement through the change workflow
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} aria-describedby="enforce-reason">
          <Button variant="outline" size={size} disabled aria-disabled><Lock className="size-3.5" />Enforce</Button>
        </span>
      </TooltipTrigger>
      <TooltipContent id="enforce-reason" className="max-w-xs">{reason} Enforcement requires an explicitly configured firewall integration and an approved change workflow.</TooltipContent>
    </Tooltip>
  );
}

export function ExceptionPanel({ dev, onClose }: { dev: Deviation | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState('');
  useEffect(() => { if (dev) { setReason(dev.exception_reason ?? ''); setExpires(dev.exception_expires?.slice(0, 10) ?? new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10)); } }, [dev]);
  const tooLong = expires && new Date(expires).getTime() - Date.now() > 366 * 86400_000;
  const past = expires && new Date(expires).getTime() <= Date.now();
  return (
    <ActionPanel open={!!dev} onOpenChange={(o) => !o && onClose()} title={`Record an exception — ${dev?.ref ?? ''}`} submitLabel="Record exception"
      disabled={reason.trim().length < 10 || !expires || !!past || !!tooLong}
      description="An exception accepts the deviation for a limited time with a documented reason (e.g. vendor support path pending a replacement). It expires automatically and returns to the open queue."
      onSubmit={async () => { await patch(`/r/segmentation_deviations/${dev!.id}`, { status: 'exception', exception_reason: reason.trim(), exception_expires: expires }); invalidate('segmentation_deviations'); toast.success('Exception recorded'); }}>
      <DialogField label="Reason & compensating controls" htmlFor="ex-reason" required help="At least 10 characters."><Textarea id="ex-reason" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} /></DialogField>
      <DialogField label="Expires" htmlFor="ex-exp" required error={past ? 'Expiry must be in the future' : tooLong ? 'Exceptions should not exceed 12 months — schedule a review instead' : undefined}>
        <Input id="ex-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
      </DialogField>
    </ActionPanel>
  );
}

export function TaskPanel({ dev, onClose }: { dev: Deviation | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [owner, setOwner] = useState<string | null>(null);
  const [due, setDue] = useState('');
  useEffect(() => { if (dev) { setTitle(`Resolve segmentation deviation: ${dev.title}`.slice(0, 300)); setOwner(dev.owner_id ?? null); setDue(''); } }, [dev]);
  return (
    <ActionPanel open={!!dev} onOpenChange={(o) => !o && onClose()} title="Create remediation task" submitLabel="Create task" disabled={!title.trim()}
      description="The task links the deviation, the flow and the affected assets. Any firewall or switch change still needs an approved change request."
      onSubmit={async () => {
        const r = await post<{ task: { id: string; ref: string } }>(`/network/deviations/${dev!.id}/task`, { title: title.trim(), owner_id: owner ?? undefined, due_date: due || undefined });
        invalidate('segmentation_deviations', 'tasks');
        toast.success(`Task ${r.task.ref} created`, { action: { label: 'Open', onClick: () => navigate(`/tasks/${r.task.id}`) } });
      }}>
      <DialogField label="Title" htmlFor="t-title" required><Input id="t-title" value={title} onChange={(e) => setTitle(e.target.value)} /></DialogField>
      <DialogField label="Owner" htmlFor="t-owner"><UserSelect id="t-owner" value={owner} onChange={(v) => setOwner(v)} /></DialogField>
      <DialogField label="Due date" htmlFor="t-due" help="Defaults from severity (7 / 14 / 30 / 60 days)."><Input id="t-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></DialogField>
    </ActionPanel>
  );
}

export function ImpactFor({ id, label }: { id: string; label: string }) {
  const q = useImpact(id);
  return (
    <details className="rounded-lg border border-border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">Operational impact of changes to {label}</summary>
      <div className="mt-3">{q.isLoading ? <Skeleton className="h-24 ots-skeleton" /> : q.data ? <ImpactSummary impact={q.data} /> : <ErrorState error={q.error} className="py-4" />}</div>
    </details>
  );
}

export function OwnerPanel({ open, onOpenChange, dev, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; dev: Deviation; onSaved: () => void }) {
  const invalidate = useInvalidate();
  const [owner, setOwner] = useState<string | null>(dev.owner_id ?? null);
  useEffect(() => { if (open) setOwner(dev.owner_id ?? null); }, [open, dev.owner_id]);
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title="Assign owner" submitLabel="Save" onSubmit={async () => { await patch(`/r/segmentation_deviations/${dev.id}`, { owner_id: owner }); invalidate('segmentation_deviations'); onSaved(); toast.success('Owner updated'); }}>
      <DialogField label="Owner" htmlFor="dev-owner"><UserSelect id="dev-owner" value={owner} onChange={(v) => setOwner(v)} permission="network:read" /></DialogField>
    </ActionPanel>
  );
}

export default function SegmentationPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const s = useNetworkSummary();
  const enf = useEnforcement();
  const [exception, setException] = useState<Deviation | null>(null);
  const [task, setTask] = useState<Deviation | null>(null);
  const tab = params.get('tab') === 'policies' ? 'policies' : 'deviations';
  const d = s.data?.deviations;
  const qs = params.toString() ? `?${params}` : '';
  return (
    <Page title="Network Segmentation" description="Observed traffic compared with segmentation policy: deviations, affected assets, corrective actions and time-limited exceptions."
      actions={<>{can('network:write') && <Button variant="outline" onClick={() => navigate('/network/segmentation/policies/new')}><Plus className="size-4" />New policy rule</Button>}<EnforceButton /></>}>
      <div role="note" className="flex flex-col sm:flex-row sm:items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm">
        <Lock className="size-4 mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="flex-1">
          <span className="font-medium">Monitoring only — enforcement is not available.</span>{' '}
          <span className="text-muted-foreground">{enf.data?.reason ?? 'Checking integrations…'} Enforcing segmentation requires an explicitly configured firewall integration and an approved change workflow; until then, implement corrective actions through a change request.</span>
        </div>
        {can('integrations:read') && <Button size="sm" variant="outline" asChild><Link to="/integrations/firewalls">Firewall integrations</Link></Button>}
      </div>
      <div className="grid gap-3 sm:gap-4 grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4">
        <KpiCard index={0} label="Open deviations" value={d ? d.open + d.in_progress : null} definition="Deviations with status open or in progress." tone={d && d.open + d.in_progress ? 'bad' : 'good'} footnote={d ? `${d.in_progress} in progress` : undefined} />
        <KpiCard index={1} label="Critical / high open" value={d?.high_open ?? null} definition="Open or in-progress deviations with severity critical or high." tone={d?.high_open ? 'bad' : 'good'} />
        <KpiCard index={2} label="Active exceptions" value={d?.exceptions ?? null} definition="Deviations accepted temporarily with a documented reason and expiry." tone={d?.exceptions ? 'warn' : 'neutral'} footnote={d?.exceptions_expiring ? `${d.exceptions_expiring} expire within 30 days` : undefined} />
        <KpiCard index={3} label="Unreviewed flows" value={s.data?.flows.unreviewed ?? null} definition="Observed flows not yet approved or rejected — they may hide further deviations." tone={s.data?.flows.unreviewed ? 'warn' : 'good'} href="/network/unknown" />
      </div>
      <Tabs value={tab} onValueChange={(v) => { const p = new URLSearchParams(params); p.set('tab', v); setParams(p, { replace: true }); }}>
        <TabsList variant="line"><TabsTrigger value="deviations"><Split className="size-4" />Deviations</TabsTrigger><TabsTrigger value="policies"><ShieldOff className="size-4" />Policy rules</TabsTrigger></TabsList>
        <TabsContent value="deviations" className="mt-4 flex flex-col gap-4">
          <ExceptionPanel dev={exception} onClose={() => setException(null)} />
          <TaskPanel dev={task} onClose={() => setTask(null)} />
          <ResourceTable<Deviation> resource="segmentation_deviations" columns={DEV_COLUMNS} defaultSort="-severity"
            filters={[{ key: 'status' }, { key: 'severity' }, { key: 'site_id', label: 'Site' }, { key: 'policy_id', label: 'Policy' }, { key: 'protocol', kind: 'enum', facet: true }, { key: 'owner_id', label: 'Owner' }, { key: 'exception_expires', label: 'Exception expiry', kind: 'daterange' }]}
            onRowClick={(r) => navigate(`/network/segmentation/${r.id}${qs}`)} searchPlaceholder="Search deviations…" exportTitle="Segmentation deviations"
            bulkActions={[
              { label: 'Assign owner', perm: 'network:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } },
              { label: 'Mark in progress', perm: 'network:write', patch: { status: 'in_progress' } },
            ]}
            rowActions={(r) => [
              { label: 'Open', onSelect: () => navigate(`/network/segmentation/${r.id}${qs}`) },
              { label: 'Create task', icon: ClipboardPlus, perm: 'tasks:write', onSelect: () => { setException(null); setTask(r); } },
              { label: 'Record exception…', icon: FileWarning, perm: 'network:write', hidden: (x) => x.status === 'exception', onSelect: () => { setTask(null); setException(r); } },
            ]}
            emptyState={<EmptyState icon={<Split />} title="No segmentation deviations" description="Observed traffic matches the segmentation policy. Deviations appear when flows cross zones without an allow rule." />} />
        </TabsContent>
        <TabsContent value="policies" className="mt-4">
          <ResourceTable resource="segmentation_policies" columns={POLICY_COLUMNS} defaultSort="name" selectable={false}
            filters={[{ key: 'action' }, { key: 'status' }, { key: 'from_zone_id', label: 'From zone' }, { key: 'to_zone_id', label: 'To zone' }]}
            onRowClick={(r) => can('network:write') && navigate(`/network/segmentation/policies/${r.id}/edit`)} searchPlaceholder="Search policy rules…" exportTitle="Segmentation policy"
            emptyState={<EmptyState title="No policy rules" description="Define which zone-to-zone communication is allowed or denied. Observed flows are checked against active rules." />} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
