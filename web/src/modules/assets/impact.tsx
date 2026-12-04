import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowUpFromLine, ShieldAlert, TriangleAlert, X } from 'lucide-react';
import { get } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Panel } from '@/components/app/record-detail';
import { ErrorState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { AssetLink, REL_KIND_LABEL } from './shared';

export interface ImpactAsset { id: string; ref: string; name: string; criticality: string; safety_relevant: boolean; category_name?: string; site_name?: string; zone_name?: string; depth: number; kind: string; origin: string }
export interface Impact {
  asset: { id: string; ref: string; name: string; criticality: string; safety_relevant: boolean; operational_role?: string };
  level: string; upstream: ImpactAsset[]; downstream: ImpactAsset[];
  peers: { id: string; ref: string; name: string; criticality: string; safety_relevant: boolean; flow_count: number; protocols: string[]; unapproved: number }[];
  hidden: number; safetyDependents: number; criticalDependents: number; notes: string[]; dependencyDataRecorded: boolean;
}

export function useImpact(id?: string, enabled = true) {
  return useQuery({ queryKey: ['asset-impact', id], queryFn: () => get<Impact>(`/assets/${id}/impact`), enabled: !!id && enabled, staleTime: 30_000 });
}

function DepList({ rows, dir, max = 6 }: { rows: ImpactAsset[]; dir: 'up' | 'down'; max?: number }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="text-xs text-muted-foreground">None recorded</p>;
  const shown = all ? rows : rows.slice(0, max);
  return (
    <ul className="flex flex-col gap-1.5">
      {shown.map((r) => (
        <li key={r.id} className="flex items-center gap-2 text-sm min-w-0">
          <span className="w-4 shrink-0 text-center text-[0.6875rem] text-muted-foreground tabular" title={`${r.depth} hop(s) away`}>{r.depth > 1 ? r.depth : ''}</span>
          <div className="min-w-0 flex-1">
            <AssetLink id={r.id} name={r.name} className="block text-[0.8125rem]" />
            <span className="block text-[0.6875rem] text-muted-foreground truncate">
              {dir === 'down' ? REL_KIND_LABEL[r.kind]?.in ?? r.kind : REL_KIND_LABEL[r.kind]?.out ?? r.kind} · {r.origin === 'observed' ? 'observed' : 'documented'}
            </span>
          </div>
          {r.safety_relevant && <ShieldAlert className="size-3.5 text-danger shrink-0" aria-label="Safety relevant" />}
          <SeverityBadge value={r.criticality} />
        </li>
      ))}
      {rows.length > max && <li><Button variant="dim" size="sm" className="h-6 px-0 text-xs" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button></li>}
    </ul>
  );
}

export function ImpactSummary({ impact }: { impact: Impact }) {
  return (
    <div className="flex flex-col gap-4">
      <div className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5',
        impact.level === 'critical' ? 'border-danger/25 bg-danger-soft' : impact.level === 'high' ? 'border-warning/25 bg-warning-soft' : 'border-border bg-muted/40')}>
        <TriangleAlert className={cn('size-4 mt-0.5 shrink-0', impact.level === 'critical' ? 'text-danger' : impact.level === 'high' ? 'text-warning' : 'text-muted-foreground')} aria-hidden />
        <div className="text-xs">
          <div className="flex items-center gap-1.5 font-medium text-foreground text-[0.8125rem]">Operational impact <SeverityBadge value={impact.level} /></div>
          <ul className="mt-1 list-disc ps-4 text-muted-foreground space-y-0.5">{impact.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg border border-border px-2 py-2"><div className="text-lg font-semibold tabular text-mono">{impact.downstream.length + impact.hidden}</div><div className="text-[0.6875rem] text-muted-foreground">Dependents</div></div>
        <div className="rounded-lg border border-border px-2 py-2"><div className={cn('text-lg font-semibold tabular', impact.safetyDependents ? 'text-danger' : 'text-mono')}>{impact.safetyDependents}</div><div className="text-[0.6875rem] text-muted-foreground">Safety-relevant</div></div>
        <div className="rounded-lg border border-border px-2 py-2"><div className="text-lg font-semibold tabular text-mono">{impact.criticalDependents}</div><div className="text-[0.6875rem] text-muted-foreground">Critical</div></div>
      </div>
      <div>
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground mb-2"><ArrowDownToLine className="size-3.5 text-muted-foreground" aria-hidden />Downstream (affected if this asset is disrupted)</h4>
        <DepList rows={impact.downstream} dir="down" />
      </div>
      <div>
        <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground mb-2"><ArrowUpFromLine className="size-3.5 text-muted-foreground" aria-hidden />Upstream (this asset relies on)</h4>
        <DepList rows={impact.upstream} dir="up" max={4} />
      </div>
    </div>
  );
}

/** Aside panel on the asset detail page. */
export function ImpactPanel({ assetId }: { assetId: string }) {
  const q = useImpact(assetId);
  return (
    <Panel title="Dependencies & operational impact" description="Review before any maintenance or response action.">
      {q.isLoading ? <div className="flex flex-col gap-2"><Skeleton className="h-14 ots-skeleton" /><Skeleton className="h-24 ots-skeleton" /></div>
        : q.isError || !q.data ? <ErrorState error={q.error} onRetry={() => q.refetch()} className="py-6" />
        : <ImpactSummary impact={q.data} />}
    </Panel>
  );
}

/**
 * Inline confirmation that lists the operational impact before a maintenance or response action is started.
 * The action itself still goes through the change/approval workflow — this panel only makes the impact explicit.
 */
export function ImpactConfirmPanel({ open, onOpenChange, assetId, title, actionLabel, onConfirm }: {
  open: boolean; onOpenChange: (o: boolean) => void; assetId: string; title: string; actionLabel: string; onConfirm: () => void;
}) {
  const q = useImpact(assetId, open);
  const [ack, setAck] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) { setAck(false); return; }
    const t = window.setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
    return () => window.clearTimeout(t);
  }, [open]);
  if (!open) return null;
  const needsAck = !!q.data && (q.data.level === 'critical' || q.data.safetyDependents > 0 || q.data.asset.safety_relevant);
  const close = () => { onOpenChange(false); setAck(false); };
  return (
    <section ref={ref} aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
      className="ots-fade scroll-mt-24 rounded-xl border border-primary/30 bg-card p-4 sm:p-5 shadow-[var(--shadow-card)] min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-mono">{title}</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Review the dependencies and operational impact of {q.data ? <strong className="text-foreground">{q.data.asset.ref} {q.data.asset.name}</strong> : 'this asset'} before continuing.
            The request is created as a draft and still requires the approval workflow before any work is carried out.
          </p>
        </div>
        <Button type="button" variant="ghost" mode="icon" size="sm" onClick={close} aria-label="Close panel"><X className="size-4" /></Button>
      </div>
      <div className="mt-4">
        {q.isLoading ? <Skeleton className="h-48 ots-skeleton" /> : q.isError || !q.data ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
          <div className="flex flex-col gap-4">
            {q.data.asset.safety_relevant && (
              <div className="flex flex-wrap items-center gap-2 text-sm"><SafetyBadge value /> <span>This asset is safety relevant — a process-safety review is required.</span></div>
            )}
            <ImpactSummary impact={q.data} />
            {q.data.peers.length > 0 && (
              <p className="text-xs text-muted-foreground">Also communicates with {q.data.peers.length} asset(s) on the network ({q.data.peers.slice(0, 4).map((p) => p.name).join(', ')}{q.data.peers.length > 4 ? '…' : ''}).</p>
            )}
            {needsAck && (
              <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
                <Checkbox checked={ack} onCheckedChange={(v) => setAck(!!v)} className="mt-0.5" />
                <span>I have reviewed the operational and safety impact and will include it in the change plan.</span>
              </label>
            )}
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button type="button" disabled={!q.data || (needsAck && !ack)} onClick={() => { close(); onConfirm(); }}>{actionLabel}</Button>
      </div>
    </section>
  );
}
