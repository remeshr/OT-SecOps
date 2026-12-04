import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpFromLine, ClipboardCopy, Download, Plus, Radio, Server } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { downloadFile, errorMessage, get } from '@/lib/api';
import { fmtNumber, fmtRelative } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, StaleBanner } from '@/components/app/states';
import { DemoBadge, Pill, StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Callout, useCopy } from '../admin/settings-kit';
import { CardGrid, IntegrationCard, useIntegrations } from './shared';

export interface CollectorRow {
  id: string; name: string; site_id: string; site_name?: string; version?: string; latest_version?: string; mode: string; status: string; is_demo: boolean;
  last_heartbeat?: string; protocols: string[]; scope: string[]; update_status: string; connectivity: string; enrolled_at?: string;
}

export const COLLECTOR_COLUMNS: ColumnSpec<CollectorRow>[] = [
  { key: 'name', label: 'Collector', kind: 'title', width: 230, sub: (r) => r.site_name ?? '' },
  { key: 'status', label: 'Status', width: 150, render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge value={r.status} label={r.status === 'pending' ? 'Awaiting heartbeat' : undefined} />{r.is_demo && <DemoBadge label="Demo" />}</span> },
  { key: 'last_heartbeat', label: 'Last heartbeat', kind: 'relative', width: 140 },
  { key: 'version', label: 'Version', kind: 'mono', width: 100 },
  { key: 'update_status', label: 'Update', width: 130, render: (r) => r.update_status === 'current' ? <span className="text-xs text-muted-foreground">Current</span> : <StatusBadge value={r.update_status} label={r.update_status === 'available' ? `${r.latest_version ?? 'Update'} available` : undefined} /> },
  { key: 'mode', label: 'Mode', width: 130, render: (r) => <Pill tone={r.mode === 'passive' ? 'good' : 'warn'} icon={false}>{r.mode === 'passive' ? 'Passive' : 'Active-capable'}</Pill> },
  { key: 'protocols', label: 'Protocols', width: 200, render: (r) => <Tags values={r.protocols} /> },
  { key: 'scope', label: 'Collection scope', width: 200, render: (r) => <Tags values={r.scope} /> },
  { key: 'connectivity', label: 'Connectivity', kind: 'status', hidden: true },
  { key: 'enrolled_at', label: 'Enrolled', kind: 'datetime', hidden: true },
];

export const PROTOCOLS = ['Modbus/TCP', 'S7comm', 'EtherNet/IP (CIP)', 'DNP3', 'IEC 60870-5-104', 'IEC 61850 MMS', 'OPC UA', 'OPC DA', 'BACnet', 'PROFINET', 'MQTT', 'SNMP', 'HTTP/HTTPS', 'RDP', 'SSH'];

/** Downloads the Windows collector installer (Setup.exe) built on the server. */
export function DownloadInstallerButton({ variant = 'outline' as const, label = 'Download Windows collector', size, className }: { variant?: 'outline' | 'primary'; label?: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button variant={variant} size={size} className={className} disabled={busy} onClick={() => { setBusy(true); downloadFile('/collectors/installer', 'OTSecurityCollector-Setup.exe').catch((e) => toast.error(errorMessage(e))).finally(() => setBusy(false)); }}>
      <Download className="size-4" />{busy ? 'Downloading…' : label}
    </Button>
  );
}

/** Address collectors should use. Defaults to this browser's origin; localhost must be replaced by the server's network address. */
export function consoleAddress() {
  return window.location.origin;
}

export const isLocalConsole = (origin: string) => /\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(origin);

/** Read-only value with a copy button (stacks on phones). */
export function CopyField({ label, value, mono = true, what = 'Copied', id }: { label: string; value: string; mono?: boolean; what?: string; id: string }) {
  const copy = useCopy();
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-col sm:flex-row gap-2">
        <Input id={id} readOnly value={value} className={mono ? 'font-mono text-xs' : undefined} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" onClick={() => copy(value, what)} className="shrink-0"><ClipboardCopy className="size-4" />Copy</Button>
      </div>
    </div>
  );
}

/** Scripted (silent) install command for the Windows collector. */
export function SilentInstall({ origin, token = '<token>', fileName = 'OTSecurityCollector-Setup-1.0.0.exe' }: { origin: string; token?: string; fileName?: string }) {
  const copy = useCopy();
  const cmd = `${fileName} /VERYSILENT /URL=${origin} /TOKEN=${token}`;
  return (
    <div className="rounded-lg bg-muted p-3 text-xs flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">Silent install (scripted deployment)</span>
        <Button type="button" size="sm" variant="ghost" onClick={() => copy(cmd, 'Command copied')}><ClipboardCopy className="size-3.5" />Copy</Button>
      </div>
      <code className="break-all font-mono">{cmd}</code>
    </div>
  );
}

export function EnrolmentInstructions({ token, name }: { token: string; url?: string; name: string }) {
  const copy = useCopy();
  const origin = consoleAddress();
  const isLocal = isLocalConsole(origin);
  return (
    <div className="flex flex-col gap-4">
      <Callout tone="warn" icon={<AlertTriangle />} title="Copy the enrolment token now">It is shown once. Only a hash is stored; if it is lost, issue a new token from the collector page (the old one stops working).</Callout>
      <div className="flex flex-col gap-1.5">
        <Label>Enrolment token</Label>
        <div className="flex flex-col sm:flex-row gap-2">
          <Input readOnly value={token} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} aria-label={`Enrolment token for ${name}`} />
          <Button variant="outline" onClick={() => copy(token, 'Token copied')}><ClipboardCopy className="size-4" />Copy</Button>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>Console URL</Label>
        <div className="flex flex-col sm:flex-row gap-2">
          <Input readOnly value={origin} className="font-mono text-xs" aria-label="Console URL" />
          <Button variant="outline" onClick={() => copy(origin, 'URL copied')}><ClipboardCopy className="size-4" />Copy</Button>
        </div>
        {isLocal && <p className="text-xs text-warning">You are browsing on localhost. On another computer, use this server’s network address instead (for example http://192.168.1.10:5173 in development, or your HTTPS console address in production).</p>}
      </div>
      <ol className="flex flex-col gap-3 text-sm list-decimal pl-5">
        <li><span className="inline-flex flex-wrap items-center gap-2">Download the installer and run it on a Windows computer connected to the VLAN you want to discover. <DownloadInstallerButton /></span></li>
        <li>In the setup wizard, paste the <strong className="font-medium">Console URL</strong> and the <strong className="font-medium">enrolment token</strong>. Setup installs the “OT Security Operations Collector” Windows service, tests the connection and starts it.</li>
        <li>Allow <strong className="font-medium">outbound</strong> HTTPS from that computer to the console. No inbound port is opened; the console never connects into the plant network.</li>
        <li>Within about a minute the collector shows as <em>Online</em> and discovered devices appear in real time under Asset Discovery › Unknown devices for review.</li>
        <li>Optional: install <a href="https://npcap.com" target="_blank" rel="noreferrer" className="text-primary hover:underline">Npcap</a> and connect the computer to a SPAN/mirror port to also capture communication flows between other devices.</li>
      </ol>
      <SilentInstall origin={origin} token={token} />
    </div>
  );
}

export default function CollectorsPage() {
  const { can, isDemo } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Legacy deep links (?create=1 from the header "Create" menu, ?enrol=1 from onboarding) open the registration page.
  useEffect(() => { if (params.get('create') === '1' || params.get('enrol') === '1') navigate('/integrations/collectors/register', { replace: true }); }, [params, navigate]);
  const registerBtn = can('integrations:write') && <Button asChild><Link to="/integrations/collectors/register"><Plus className="size-4" />Register collector</Link></Button>;
  const summary = useQuery({ queryKey: ['integrations', 'summary'], queryFn: () => get<{ collectors: { total: number; online: number; attention: number; pending: number; updates: number } }>('/integrations/summary') });
  const sensors = useIntegrations('ot_sensor');
  const s = summary.data?.collectors;
  return (
    <Page title="OT Sensors & Collectors" description="Passive plant collectors and OT network detection platforms that feed asset discovery, network visibility and threat monitoring."
      actions={<><DownloadInstallerButton />{registerBtn}</>}>
      {!!s?.attention && <StaleBanner tone="bad" title={`${s.attention} collector${s.attention === 1 ? ' is' : 's are'} offline or degraded`}>Asset and network data from those plants may be out of date.</StaleBanner>}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {[['Registered', s?.total, <Server key="a" />], ['Online', s?.online, <Radio key="b" />], ['Awaiting first heartbeat', s?.pending, <ArrowUpFromLine key="c" />], ['Updates available', s?.updates, <ArrowUpFromLine key="d" />]].map(([l, v, ic]) => (
          <Card key={l as string} className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-3.5">{ic}{l}</div><div className="mt-1 text-xl font-semibold tabular text-mono">{v === undefined ? '—' : fmtNumber(v as number)}</div></Card>
        ))}
      </div>
      <ResourceTable<CollectorRow> resource="collectors" stateKey="integrations-collectors" columns={COLLECTOR_COLUMNS} defaultSort="name" selectable={false}
        filters={[{ key: 'site_id', label: 'Site' }, { key: 'status' }, { key: 'update_status', label: 'Update' }, { key: 'mode' }, { key: 'is_demo', label: 'Demonstration' }]}
        rowHref={(r) => `/integrations/collectors/${r.id}`} refetchInterval={30_000}
        emptyState={<EmptyState icon={<Radio />} title="No collectors registered" description="Register a collector for each plant to discover assets and observe communications passively."
          guidance={['Place the collector in the plant DMZ with a receive-only SPAN/TAP interface.', 'Allow outbound HTTPS to this platform only — no inbound exposure of OT networks.', 'Paste the one-time enrolment token into the collector configuration.']}
          action={registerBtn} />} />
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-mono">OT sensor platforms</h2>
        <CardGrid>{(sensors.data ?? []).map((i, n) => <IntegrationCard key={i.id} i={i} isDemo={isDemo} index={n} />)}</CardGrid>
      </section>
      <p className="text-xs text-muted-foreground">Last refreshed {fmtRelative(summary.dataUpdatedAt ? new Date(summary.dataUpdatedAt) : null)}. Collector heartbeats arrive every minute; a collector without a heartbeat for 15 minutes is marked offline. <Link to="/admin/discovery" className="text-primary hover:underline">Discovery settings</Link></p>
    </Page>
  );
}
