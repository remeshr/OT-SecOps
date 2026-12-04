import { useQuery } from '@tanstack/react-query';
import { Cable, CheckCircle2, Cpu, Download, Eye, HardDrive, Laptop, Network, Plus, Radar, Radio, ScanSearch, ShieldCheck, Waypoints } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtBytes, fmtDateTime, fmtNumber, fmtRelative } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { COLLECTOR_COLUMNS, CopyField, DownloadInstallerButton, SilentInstall, consoleAddress, isLocalConsole, type CollectorRow } from '../integrations/collectors';
import { Callout, SettingsCard, useHashScroll } from './settings-kit';

interface ClientInfo {
  available: boolean; fileName: string | null; version: string | null; sizeBytes: number | null; builtAt: string | null; consoleVersion: string; platform: string;
  collectors: { total: number; online: number; pending: number };
}

const CAPABILITIES: { icon: React.ReactNode; title: string; body: string; tone?: 'warn' }[] = [
  { icon: <Eye />, title: 'Passive discovery', body: 'Listens to broadcast and multicast traffic (ARP, DHCP, LLDP, mDNS, NetBIOS, SSDP) to identify devices without sending anything to them.' },
  { icon: <Radar />, title: 'Light sweep', body: 'Optional, rate-limited ARP/ICMP sweep of the local subnet on a schedule you control, with excluded addresses honoured.' },
  { icon: <ScanSearch />, title: 'Optional probing', body: 'Service probing of a short port list only when the collector is marked active-capable — which always requires an approved request.', tone: 'warn' },
  { icon: <Waypoints />, title: 'Outbound only', body: 'Every connection is initiated by the collector over HTTPS to the console. No inbound port is opened and the console never connects into the plant.' },
];

const REQUIREMENTS: { icon: React.ReactNode; label: string; detail: string; optional?: boolean }[] = [
  { icon: <Laptop />, label: 'Windows 10 / 11 or Windows Server 2016 and later', detail: 'Runs as the “OT Security Operations Collector” Windows service.' },
  { icon: <Cpu />, label: 'x64 processor', detail: '64-bit Windows only.' },
  { icon: <ShieldCheck />, label: 'Local administrator rights', detail: 'Needed to install and start the Windows service.' },
  { icon: <Network />, label: 'Outbound HTTPS to the console', detail: 'Allow TCP 443 (or your console port) from the collector to the console address below.' },
  { icon: <HardDrive />, label: 'Npcap', detail: 'Optional. Enables packet capture of flows between other devices.', optional: true },
  { icon: <Cable />, label: 'SPAN / mirror port', detail: 'Optional. Connect a second NIC to a switch mirror port to observe plant traffic passively.', optional: true },
];

/** /admin/collector-client — download and deployment guide for the Windows collector client. */
export default function CollectorClientPage() {
  const { can } = useAuth();
  const info = useQuery({ queryKey: ['admin', 'collector-client'], queryFn: () => get<ClientInfo>('/admin/collector-client') });
  useHashScroll(!info.isLoading);
  const origin = consoleAddress();
  const local = isLocalConsole(origin);
  const d = info.data;
  const canRegister = can('integrations:write');
  const registerBtn = canRegister && <Button variant="outline" asChild><Link to="/integrations/collectors/register"><Plus className="size-4" />Register a collector</Link></Button>;

  return (
    <Page title="Collector client" description="The Windows collector discovers OT devices on the network it is connected to and reports them securely to this console."
      actions={<>{registerBtn}<DownloadInstallerButton variant="primary" label="Download Windows installer" /></>}>
      {/* Hero: download */}
      <Card id="cc-download" className="scroll-mt-24 overflow-hidden">
        <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
          <div className="p-5 sm:p-6 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary" aria-hidden><Radio className="size-5" /></span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-mono">OT Security Operations Collector for Windows</h2>
                <p className="text-sm text-muted-foreground mt-1">One installer sets up the service, tests the connection to this console with your enrolment token, and starts collecting. Discovered devices appear under Asset Discovery for review.</p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
              <DownloadInstallerButton variant="primary" size="lg" label="Download Windows installer" className="w-full sm:w-auto" />
              {canRegister && <Button size="lg" variant="outline" asChild className="w-full sm:w-auto"><Link to="/integrations/collectors/register"><Plus className="size-4" />Register a collector & get token</Link></Button>}
            </div>
            {d && !d.available && <Callout tone="warn" title="Installer not built on this server">The download fails until an administrator runs “npm run build:collector” on the console server.</Callout>}
          </div>
          <dl className="grid grid-cols-2 gap-px bg-border border-t lg:border-t-0 lg:border-s border-border text-sm">
            {[
              ['Version', info.isLoading ? '…' : d?.version ?? 'Unknown'],
              ['Size', info.isLoading ? '…' : d?.sizeBytes ? fmtBytes(d.sizeBytes) : 'Unknown'],
              ['Platform', d?.platform ?? 'Windows x64'],
              ['Built', info.isLoading ? '…' : d?.builtAt ? fmtRelative(d.builtAt) : 'Unknown'],
              ['File', d?.fileName ?? 'OTSecurityCollector-Setup.exe'],
              ['Console version', d?.consoleVersion ?? '—'],
            ].map(([k, v]) => (
              <div key={k} className="bg-card px-4 py-3 min-w-0">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="font-medium text-mono truncate" title={k === 'Built' && d?.builtAt ? fmtDateTime(d.builtAt) : String(v)}>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Card>

      {/* What it does */}
      <section aria-labelledby="cc-what" className="flex flex-col gap-3">
        <h2 id="cc-what" className="text-sm font-semibold text-mono">What the collector does</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {CAPABILITIES.map((c, i) => (
            <Card key={c.title} className="p-4 flex flex-col gap-2 ots-reveal" style={{ '--i': i } as React.CSSProperties}>
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4" aria-hidden>{c.icon}</span>
              <div className="flex flex-wrap items-center gap-1.5"><h3 className="text-sm font-medium text-mono">{c.title}</h3>{c.tone === 'warn' && <Pill tone="warn" icon={false}>Approval required</Pill>}</div>
              <p className="text-xs text-muted-foreground">{c.body}</p>
            </Card>
          ))}
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <SettingsCard id="cc-console" title="Console URL" icon={<Waypoints />} description="Paste this into the setup wizard on the collector computer together with the enrolment token.">
          <div className="p-5 flex flex-col gap-3">
            <CopyField id="cc-url" label="Console URL" value={origin} what="Console URL copied" />
            {local && <Callout tone="warn" title="You are browsing on localhost">On another computer use this server’s network address instead (for example http://192.168.1.10:5173 in development, or your HTTPS console address in production).</Callout>}
          </div>
        </SettingsCard>
        <SettingsCard id="cc-silent" title="Silent install" icon={<Download />} description="For scripted deployment (GPO, Intune, SCCM). Replace <token> with the collector’s enrolment token.">
          <div className="p-5"><SilentInstall origin={origin} fileName={d?.fileName ?? undefined} /></div>
        </SettingsCard>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <SettingsCard id="cc-requirements" title="Requirements" icon={<Laptop />}>
          <ul className="divide-y divide-border">
            {REQUIREMENTS.map((r) => (
              <li key={r.label} className="flex items-start gap-3 px-5 py-3">
                <span className="mt-0.5 text-muted-foreground [&_svg]:size-4" aria-hidden>{r.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">{r.label}{r.optional ? <Pill tone="neutral" icon={false}>Optional</Pill> : <CheckCircle2 className="size-3.5 text-success" aria-label="Required" />}</div>
                  <p className="text-xs text-muted-foreground">{r.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </SettingsCard>
        <SettingsCard title="Install steps" icon={<CheckCircle2 />}>
          <ol className="flex flex-col gap-3 p-5 text-sm list-decimal ps-10">
            <li>{canRegister ? <><Link to="/integrations/collectors/register" className="text-primary hover:underline">Register a collector</Link> for the plant</> : 'Ask an integrations administrator to register a collector'} and copy the one-time enrolment token.</li>
            <li>Download the installer and run it as administrator on a Windows computer connected to the network you want to discover.</li>
            <li>In the setup wizard, paste the console URL and the enrolment token. Setup installs the service, tests the connection and starts it.</li>
            <li>Allow outbound HTTPS from that computer to the console. No inbound firewall rule is needed.</li>
            <li>Within about a minute the collector shows as <em>Online</em> below and in Integrations › OT Sensors & Collectors.</li>
          </ol>
        </SettingsCard>
      </div>

      <section id="cc-collectors" aria-labelledby="cc-collectors-h" className="scroll-mt-24 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 id="cc-collectors-h" className="text-sm font-semibold text-mono">Registered collectors</h2>
            <p className="text-xs text-muted-foreground">{d ? `${fmtNumber(d.collectors.total)} registered · ${fmtNumber(d.collectors.online)} online · ${fmtNumber(d.collectors.pending)} awaiting first heartbeat` : 'Live status refreshes every 30 seconds.'}</p>
          </div>
          <Button size="sm" variant="ghost" asChild className="self-start sm:self-auto"><Link to="/integrations">Open in Integrations</Link></Button>
        </div>
        <ResourceTable<CollectorRow> resource="collectors" stateKey="admin-collector-client" columns={COLLECTOR_COLUMNS} defaultSort="name" selectable={false} pageSize={10}
          filters={[{ key: 'site_id', label: 'Site' }, { key: 'status' }, { key: 'update_status', label: 'Update' }]}
          rowHref={(r) => `/integrations/collectors/${r.id}`} refetchInterval={30_000}
          emptyState={<EmptyState icon={<Radio />} title="No collectors registered yet" description="Register a collector, then install the Windows client with its enrolment token." action={registerBtn} />} />
      </section>
    </Page>
  );
}
