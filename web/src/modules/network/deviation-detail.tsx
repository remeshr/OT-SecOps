import { useState } from 'react';
import { ArrowLeft, CheckCircle2, ClipboardPlus, FileWarning, Pencil, ShieldOff, UserRoundCog } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { patch } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { ConfirmStrip } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { CommentsPanel, FieldList, Panel } from '@/components/app/record-detail';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { SeverityBadge, StatusBadge, UnsupportedBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { AssetLink } from '@/modules/assets/shared';
import { EnforceButton, ExceptionPanel, ImpactFor, OwnerPanel, TaskPanel, type Deviation } from './segmentation-page';

type Action = 'exception' | 'task' | 'owner' | 'resolve' | null;

/** /network/segmentation/:id — full-page deviation detail (replaces the former side sheet). */
export default function DeviationDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  const back = `/network/segmentation${search}`;
  const rec = useRecord<Deviation>('segmentation_deviations', id);
  const invalidate = useInvalidate();
  const [proposed, setProposed] = useState<string | null>(null);
  const [action, setAction] = useState<Action>(null);
  const [busy, setBusy] = useState(false);
  const d = rec.data?.data;
  const write = !!rec.data?.permissions.write;
  const set = async (body: Record<string, unknown>, msg: string) => {
    setBusy(true);
    try { await patch(`/r/segmentation_deviations/${id}`, body); invalidate('segmentation_deviations'); rec.refetch(); toast.success(msg); return true; }
    catch (e: any) { toast.error(e.message); return false; }
    finally { setBusy(false); }
  };
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !d) return <Page title="Deviation unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  const toggle = (a: Action) => setAction((cur) => (cur === a ? null : a));
  const close = () => { setAction(null); rec.refetch(); };
  return (
    <Page title={d.title} crumbs={[{ title: d.ref }]}
      description={`${d.ref} · detected ${fmtDateTime(d.detected_at)}${d.site_name ? ` · ${d.site_name}` : ''}`}
      meta={<div className="flex items-center gap-1.5 flex-wrap"><SeverityBadge value={d.severity} /><StatusBadge value={d.status} /></div>}
      actions={<Button variant="ghost" onClick={() => navigate(back)}><ArrowLeft className="size-4" />Deviations</Button>}>
      {write && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => toggle('task')}><ClipboardPlus className="size-3.5" />Create task</Button>
            {d.status === 'open' && <Button size="sm" variant="outline" disabled={busy} onClick={() => set({ status: 'in_progress' }, 'Marked in progress')}>Mark in progress</Button>}
            {d.status !== 'resolved' && <Button size="sm" variant="outline" onClick={() => toggle('resolve')}><CheckCircle2 className="size-3.5" />Resolve</Button>}
            {d.status !== 'exception' && <Button size="sm" variant="outline" onClick={() => toggle('exception')}><FileWarning className="size-3.5" />Exception…</Button>}
            {d.status === 'exception' && <Button size="sm" variant="outline" disabled={busy} onClick={() => set({ status: 'open' }, 'Exception revoked — deviation reopened')}>Revoke exception</Button>}
            <Button size="sm" variant="outline" onClick={() => toggle('owner')}><UserRoundCog className="size-3.5" />Owner</Button>
            <EnforceButton size="sm" />
          </div>
          <ConfirmStrip open={action === 'resolve'} tone="default" confirmLabel="Mark resolved" busy={busy}
            message="Mark this deviation as resolved? Only resolve it once the communication has stopped or the policy has been changed through an approved change."
            onCancel={() => setAction(null)} onConfirm={async () => { if (await set({ status: 'resolved' }, 'Deviation resolved')) setAction(null); }} />
          <ExceptionPanel dev={action === 'exception' ? d : null} onClose={close} />
          <TaskPanel dev={action === 'task' ? d : null} onClose={close} />
          <OwnerPanel open={action === 'owner'} onOpenChange={(o) => !o && setAction(null)} dev={d} onSaved={() => rec.refetch()} />
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5 min-w-0">
          <Panel title="Deviation details">
            <FieldList items={[
              { label: 'Violated policy', value: d.policy_name ?? 'No allow rule covers this communication' },
              { label: 'Observed communication', value: d.flow_id ? <Link className="hover:text-primary" to={`/network/flows/${d.flow_id}`}>{d.protocol}{d.port ? `/${d.port}` : ''} — open flow</Link> : `${d.protocol ?? '—'}${d.port ? `/${d.port}` : ''}` },
              { label: 'Source', value: <AssetLink id={d.src_asset_id} name={d.src_name ?? 'Unknown device'} /> },
              { label: 'Destination', value: <AssetLink id={d.dst_asset_id} name={d.dst_name ?? 'Unknown device'} /> },
              { label: 'Owner', value: d.owner_name ?? <span className="text-warning">Unassigned</span> },
              { label: 'Last updated', value: fmtDateTime(d.updated_at) },
              ...(d.status === 'exception' ? [{ label: 'Exception reason', value: d.exception_reason, wide: true }, { label: 'Exception expires', value: d.exception_expires ? fmtDate(d.exception_expires) : null }] : []),
            ]} />
          </Panel>
          <Panel title="Proposed corrective action"
            actions={write && proposed === null ? <Button size="sm" variant="ghost" onClick={() => setProposed(d.proposed_action ?? '')}><Pencil className="size-3.5" />Edit</Button> : undefined}>
            {proposed === null ? <p className="text-sm whitespace-pre-wrap">{d.proposed_action ?? <span className="text-muted-foreground">No corrective action proposed yet.</span>}</p> : (
              <div className="flex flex-col gap-2">
                <Textarea rows={4} value={proposed} onChange={(e) => setProposed(e.target.value)} aria-label="Proposed corrective action" />
                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => setProposed(null)}>Cancel</Button>
                  <Button size="sm" disabled={busy} onClick={async () => { if (await set({ proposed_action: proposed }, 'Proposed action saved')) setProposed(null); }}>Save</Button>
                </div>
              </div>
            )}
          </Panel>
          <div role="note" className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
            <ShieldOff className="size-4 shrink-0 mt-0.5" aria-hidden />
            <span>OT Security Operations does not change firewall or switch configuration. Implement the corrective action through a change request approved by operations and safety; enforcement from this page is unavailable (<UnsupportedBadge label="Firewall enforcement not supported" />).</span>
          </div>
          {d.src_asset_id && <ImpactFor id={d.src_asset_id} label={d.src_name ?? 'source'} />}
          {d.dst_asset_id && <ImpactFor id={d.dst_asset_id} label={d.dst_name ?? 'destination'} />}
        </div>
        <div className="min-w-0"><CommentsPanel type="segmentation_deviations" id={id} /></div>
      </div>
    </Page>
  );
}
