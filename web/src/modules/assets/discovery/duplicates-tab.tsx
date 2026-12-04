import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, GitMerge, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { get, post } from '@/lib/api';
import { fmtDate, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { Freshness } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Pill, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, DialogField } from '../asset-actions';
import { AssetLink } from '../shared';

interface Cand { key: string; a: any; b: any; reasons: string[]; sharedIps: string[]; confidence: number }
const REASON: Record<string, string> = { fingerprint: 'Same identity fingerprint', serial: 'Same serial number', mac: 'Shared MAC address', hostname: 'Same hostname at the same site' };

const ROWS: { key: string; label: string; fmt?: (v: any) => string }[] = [
  { key: 'ref', label: 'Asset ID' }, { key: 'hostname', label: 'Hostname' }, { key: 'serial_number', label: 'Serial' },
  { key: 'mac_addresses', label: 'MAC', fmt: (v) => (v ?? []).join(', ') }, { key: 'ip_addresses', label: 'IP', fmt: (v) => (v ?? []).join(', ') },
  { key: 'vendor', label: 'Vendor' }, { key: 'model', label: 'Model' }, { key: 'firmware', label: 'Firmware' }, { key: 'site_name', label: 'Site' },
  { key: 'category_name', label: 'Category' }, { key: 'discovery_source', label: 'Source' }, { key: 'owner_name', label: 'Owner' },
  { key: 'first_seen', label: 'First seen', fmt: (v) => (v ? fmtDate(v) : '') }, { key: 'last_seen', label: 'Last seen', fmt: (v) => (v ? fmtRelative(v) : 'Never') },
  { key: 'flow_count', label: 'Flows', fmt: (v) => String(v ?? 0) }, { key: 'vuln_count', label: 'Open vulns', fmt: (v) => String(v ?? 0) },
];

/** Pick a sensible default survivor: observed recently, more links, older record. */
const defaultSurvivor = (c: Cand) => {
  const score = (x: any) => (x.last_seen ? 2 : 0) + (x.flow_count ?? 0) * 0.01 + (x.vuln_count ?? 0) * 0.01 + (x.owner_name ? 1 : 0) + (x.id_confidence ?? 0) / 100;
  return score(c.a) >= score(c.b) ? c.a.id : c.b.id;
};

export function DuplicatesTab({ focusAsset }: { focusAsset?: string | null }) {
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const [, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['asset-duplicates', focusAsset], queryFn: () => get<{ data: Cand[]; refreshedAt: string }>('/assets/duplicates', { asset: focusAsset || undefined }) });
  const [merge, setMerge] = useState<Cand | null>(null);
  const [survivor, setSurvivor] = useState<string>('');
  const [reason, setReason] = useState('');
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const rows = (q.data?.data ?? []).filter((c) => !dismissed.has(c.key));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground flex-1 min-w-0 basis-full sm:basis-72">
          Candidate duplicates are found by identity fingerprint, serial number, MAC address or hostname within a site. <strong className="text-foreground">IP addresses alone are never treated as identity</strong> — a shared IP is shown only as supporting context.
        </p>
        {focusAsset && <Button size="sm" variant="outline" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.delete('asset'); return n; }, { replace: true })}><X className="size-3.5" />Show all assets</Button>}
        <Freshness at={q.data?.refreshedAt} onRefresh={() => q.refetch()} refreshing={q.isFetching} />
      </div>
      {q.isLoading ? <Skeleton className="h-48 ots-skeleton" /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : !rows.length ? (
        <Card><EmptyState icon={<CheckCircle2 />} title={focusAsset ? 'No duplicate candidates for this asset' : 'No duplicate candidates found'}
          description="Every active asset has a distinct fingerprint, serial number, MAC address and hostname. New imports and discoveries are reconciled automatically." /></Card>
      ) : rows.map((c, idx) => (
        <Fragment key={c.key}>
        <Card className="ots-reveal overflow-hidden" style={{ ['--i' as any]: Math.min(idx, 8) }}>
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border">
            <Pill tone={c.confidence >= 90 ? 'bad' : c.confidence >= 75 ? 'warn' : 'neutral'} icon={false}>{c.confidence}% likely</Pill>
            {c.reasons.map((r) => <Pill key={r} tone="info" icon={false}>{REASON[r] ?? humanize(r)}</Pill>)}
            {c.sharedIps.length > 0 && <span className="text-xs text-muted-foreground">Also shares IP {c.sharedIps.join(', ')} (context only)</span>}
            <div className="w-full sm:w-auto sm:ms-auto flex flex-wrap gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => setDismissed(new Set([...dismissed, c.key]))}>Not a duplicate (hide)</Button>
              {can('assets:write') && <Button size="sm" onClick={() => { setMerge(c); setSurvivor(defaultSurvivor(c)); setReason(`Same device: ${c.reasons.map((r) => REASON[r]?.toLowerCase() ?? r).join(', ')}`); }}><GitMerge className="size-3.5" />Merge…</Button>}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground bg-muted/50">
                <th scope="col" className="px-4 py-2 font-normal w-32">Attribute</th>
                {[c.a, c.b].map((x) => <th key={x.id} scope="col" className="px-4 py-2 font-normal"><AssetLink id={x.id} name={x.name} /> <SeverityBadge value={x.criticality} className="ms-1" /> <StatusBadge value={x.management_status} className="ms-1" /></th>)}
              </tr></thead>
              <tbody>
                {ROWS.map((r) => {
                  const va = r.fmt ? r.fmt(c.a[r.key]) : c.a[r.key] ?? '';
                  const vb = r.fmt ? r.fmt(c.b[r.key]) : c.b[r.key] ?? '';
                  const same = va && vb && String(va).toLowerCase() === String(vb).toLowerCase();
                  return (
                    <tr key={r.key} className="border-t border-border">
                      <th scope="row" className="px-4 py-1.5 text-xs font-normal text-muted-foreground text-left">{r.label}</th>
                      {[va, vb].map((v, i) => <td key={i} className={cn('px-4 py-1.5 text-xs', ['ref', 'serial_number', 'mac_addresses', 'ip_addresses', 'hostname', 'firmware'].includes(r.key) && 'font-mono', same && 'text-warning font-medium')}>{v || <span className="text-muted-foreground">—</span>}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      <ActionPanel open={merge?.key === c.key} onOpenChange={(o) => !o && setMerge(null)} title="Merge duplicate assets" submitLabel="Merge assets" destructive disabled={!survivor || reason.trim().length < 5}
        description="The surviving asset keeps its stable Asset ID. Flows, relationships, vulnerability and patch links, alerts, accounts, tasks, comments and evidence move to it; empty attributes are filled from the duplicate. The duplicate record is removed and the merge is recorded as an observation and in the audit log. This cannot be undone automatically."
        onSubmit={async () => {
          const dup = merge!.a.id === survivor ? merge!.b : merge!.a;
          const res = await post<{ survivor: { ref: string }; moved: Record<string, number> }>('/assets/merge', { survivorId: survivor, duplicateId: dup.id, reason: reason.trim() });
          const n = Object.values(res.moved).reduce((s, x) => s + x, 0);
          toast.success(`${dup.ref} merged into ${res.survivor.ref}`, { description: `${n} linked record(s) moved.` });
          invalidate('assets'); q.refetch();
        }}>
        {merge && (
          <>
            <div className="flex flex-col gap-2">
              <Label className="text-[0.8125rem]">Keep (survivor)</Label>
              <RadioGroup value={survivor} onValueChange={setSurvivor} className="flex flex-col gap-2">
                {[merge.a, merge.b].map((x) => (
                  <label key={x.id} className={cn('flex items-start gap-3 rounded-lg border p-3 cursor-pointer', survivor === x.id ? 'border-primary bg-primary/5' : 'border-border')}>
                    <RadioGroupItem value={x.id} className="mt-0.5" />
                    <span className="text-sm"><span className="font-medium">{x.name}</span> <span className="font-mono text-xs text-muted-foreground">{x.ref}</span>
                      <span className="block text-xs text-muted-foreground">{x.discovery_source ?? 'Unknown source'} · {x.flow_count} flows · last seen {x.last_seen ? fmtRelative(x.last_seen) : 'never'}</span></span>
                  </label>
                ))}
              </RadioGroup>
            </div>
            <DialogField label="Reason" htmlFor="merge-reason" required><Textarea id="merge-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} /></DialogField>
            <p className="text-xs text-muted-foreground">Tip: open both assets first if you are unsure — <Link className="text-primary hover:underline" to={`/assets/${merge.a.id}`} target="_blank">{merge.a.ref}</Link> · <Link className="text-primary hover:underline" to={`/assets/${merge.b.id}`} target="_blank">{merge.b.ref}</Link></p>
          </>
        )}
      </ActionPanel>
        </Fragment>
      ))}
    </div>
  );
}
