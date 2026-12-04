import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Radar, Save } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage, get, put } from '@/lib/api';
import { fmtNumber, fmtRelative } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { FieldList, Panel } from '@/components/app/record-detail';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

interface Settings {
  passiveListeners: boolean; lightDiscovery: boolean; sweepIntervalMinutes: number; serviceProbe: boolean; probePorts: number[];
  excludedIps: string[]; maxHostsPerSweep: number; packetCapture: boolean;
}
interface DiscoveryInfo {
  settings: Settings; mode: string; safeProbePorts: number[]; lastIngestAt?: string;
  ingestStats?: { devices?: number; newDevices?: number; updatedDevices?: number; flows?: number; newFlows?: number; lastBatch?: string; at?: string };
  host?: { hostname?: string; os?: string; npcap?: boolean; interfaces?: { name: string; ip: string; cidr: string }[] };
}

function Row({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 border-b border-border last:border-0">
      <div className="min-w-0"><div className="text-sm font-medium">{title}</div><p className="text-xs text-muted-foreground mt-0.5">{description}</p></div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Remote discovery configuration for a collector — applied by the collector within ~5 minutes. */
export function CollectorDiscoveryPanel({ collectorId, isDemo }: { collectorId: string; isDemo?: boolean }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const canEdit = can('integrations:admin') && !isDemo;
  const q = useQuery({ queryKey: ['collector', collectorId, 'discovery'], queryFn: () => get<DiscoveryInfo>(`/collectors/${collectorId}/discovery`), refetchInterval: 30_000 });
  const [s, setS] = useState<Settings | null>(null);
  const [active, setActive] = useState(false);
  const [ports, setPorts] = useState('');
  const [excl, setExcl] = useState('');
  useEffect(() => {
    if (!q.data) return;
    setS(q.data.settings);
    setActive(q.data.mode === 'active_capable');
    setPorts((q.data.settings.probePorts?.length ? q.data.settings.probePorts : q.data.safeProbePorts).join(', '));
    setExcl((q.data.settings.excludedIps ?? []).join('\n'));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => put(`/collectors/${collectorId}/discovery`, {
      ...s!, activeCapable: active,
      probePorts: ports.split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 65536),
      excludedIps: excl.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean),
    }),
    onSuccess: () => { toast.success('Discovery settings saved. The collector applies them within 5 minutes.'); qc.invalidateQueries({ queryKey: ['collector', collectorId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!s || !q.data) return <Panel title="Discovery"><p className="text-sm text-muted-foreground">Loading…</p></Panel>;
  const st = q.data.ingestStats ?? {};
  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch });
  return (
    <>
      <Panel title={<span className="inline-flex items-center gap-2"><Radar className="size-4 text-primary" />Live discovery</span>}>
        <FieldList columns={2} items={[
          { label: 'Last upload', value: q.data.lastIngestAt ? fmtRelative(q.data.lastIngestAt) : 'No data received yet' },
          { label: 'Last batch', value: st.at ? `${fmtNumber(st.devices ?? 0)} device(s), ${fmtNumber(st.flows ?? 0)} flow(s) · ${st.lastBatch}` : null },
          { label: 'New devices in last batch', value: st.at ? fmtNumber(st.newDevices ?? 0) : null },
          { label: 'Packet capture (Npcap)', value: q.data.host?.npcap === undefined ? null : q.data.host.npcap ? 'Installed — capturing flows' : 'Not installed — device discovery only' },
          { label: 'Collector host', value: q.data.host?.hostname ? `${q.data.host.hostname} (${q.data.host.os ?? ''})` : null },
          { label: 'Networks monitored', value: q.data.host?.interfaces?.length ? q.data.host.interfaces.map((i) => `${i.cidr} on ${i.name}`).join(' · ') : null, wide: true },
        ]} />
      </Panel>
      <Panel title="Discovery settings" description="Applied remotely; the collector polls for changes every 5 minutes."
        actions={canEdit && <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}><Save className="size-3.5" />{save.isPending ? 'Saving…' : 'Save'}</Button>}>
        <fieldset disabled={!canEdit} className="flex flex-col">
          <Row title="Passive listeners" description="Listen for DHCP, mDNS and SSDP announcements and read the ARP table. Nothing is sent to devices.">
            <Switch checked={s.passiveListeners} onCheckedChange={(v) => set({ passiveListeners: v })} aria-label="Passive listeners" />
          </Row>
          <Row title="Light discovery" description="Gentle ARP sweep of the local subnet (≤ 50 addresses/s), one SSDP/mDNS query and DNS/NetBIOS name lookups.">
            <Switch checked={s.lightDiscovery} onCheckedChange={(v) => set({ lightDiscovery: v })} aria-label="Light discovery" />
          </Row>
          <Row title="Sweep interval" description="Minutes between light-discovery sweeps (5–1440).">
            <Input type="number" min={5} max={1440} className="w-24" value={s.sweepIntervalMinutes} onChange={(e) => set({ sweepIntervalMinutes: Number(e.target.value) })} aria-label="Sweep interval minutes" />
          </Row>
          <Row title="Passive packet capture" description="Use Npcap, if installed on the collector, to learn devices and communication flows from traffic (best on a SPAN/mirror port).">
            <Switch checked={s.packetCapture} onCheckedChange={(v) => set({ packetCapture: v })} aria-label="Packet capture" />
          </Row>
          <Row title="Active-capable collector" description="Allows service probing on this collector. Leave off on networks with fragile or safety-instrumented equipment.">
            <Switch checked={active} onCheckedChange={(v) => { setActive(v); if (!v) set({ serviceProbe: false }); }} aria-label="Active-capable" />
          </Row>
          <Row title="Service probing" description="TCP connect checks on the allow-listed ports below during each sweep. No industrial protocol commands are sent.">
            <Switch checked={s.serviceProbe} disabled={!active} onCheckedChange={(v) => set({ serviceProbe: v })} aria-label="Service probing" />
          </Row>
          {s.serviceProbe && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-xs text-warning my-2">
              <AlertTriangle className="size-4 shrink-0 mt-0.5" />Probing can disrupt legacy PLCs and safety controllers. Add their addresses to the exclusion list and agree a maintenance window with operations first.
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 pt-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="probe-ports">Probe ports (allow-list)</Label>
              <Input id="probe-ports" value={ports} onChange={(e) => setPorts(e.target.value)} disabled={!s.serviceProbe || !canEdit} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="max-hosts">Max hosts per sweep</Label>
              <Input id="max-hosts" type="number" min={16} max={4096} value={s.maxHostsPerSweep} onChange={(e) => set({ maxHostsPerSweep: Number(e.target.value) })} />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="excl">Excluded IPs / CIDR ranges (never swept or probed)</Label>
              <textarea id="excl" rows={3} value={excl} onChange={(e) => setExcl(e.target.value)} placeholder={'10.10.20.0/28\n10.10.25.12'}
                className="rounded-md border border-input bg-background px-3 py-2 text-sm font-mono outline-none focus-visible:border-ring" />
            </div>
          </div>
        </fieldset>
        {isDemo && <p className="text-xs text-muted-foreground mt-3">Demonstration collectors produce synthetic data and cannot be reconfigured.</p>}
      </Panel>
    </>
  );
}
