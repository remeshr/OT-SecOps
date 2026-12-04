import type { ReactNode } from 'react';
import {
  Box, Cpu, Database, HelpCircle, Laptop, Monitor, Network, Radar, RadioTower, Server, ServerCog, ShieldAlert, type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  plc: Cpu, rtu: RadioTower, hmi: Monitor, scada_server: Server, dcs_controller: Cpu, sis: ShieldAlert, ews: Laptop,
  historian: Database, iiot: Radar, network: Network, support_server: ServerCog, unknown: HelpCircle,
};
const ICON_NAMES: Record<string, LucideIcon> = {
  cpu: Cpu, 'radio-tower': RadioTower, monitor: Monitor, server: Server, 'shield-alert': ShieldAlert, laptop: Laptop, database: Database,
  radar: Radar, network: Network, 'server-cog': ServerCog,
};
export const iconForCategory = (key?: string | null, icon?: string | null): LucideIcon =>
  (icon && ICON_NAMES[icon]) || (key && CATEGORY_ICONS[key]) || Box;
export const CATEGORY_ICON_OPTIONS = Object.keys(ICON_NAMES);

export const REL_KIND_LABEL: Record<string, { out: string; in: string }> = {
  depends_on: { out: 'depends on', in: 'is depended on by' },
  controls: { out: 'controls', in: 'is controlled by' },
  supervises: { out: 'supervises', in: 'is supervised by' },
  hosts: { out: 'hosts', in: 'is hosted on' },
  engineering_access: { out: 'provides engineering access to', in: 'is engineered from' },
  backs_up: { out: 'backs up', in: 'is backed up by' },
};
export const REL_KINDS = Object.keys(REL_KIND_LABEL);

export function AssetLink({ id, name, refId, className }: { id?: string | null; name?: ReactNode; refId?: string | null; className?: string }) {
  if (!id) return <span className={cn('text-muted-foreground', className)}>{name ?? 'Unknown device'}</span>;
  return (
    <Link to={`/assets/${id}`} className={cn('hover:text-primary focus-visible:underline min-w-0 truncate', className)} onClick={(e) => e.stopPropagation()}>
      <span className="font-medium text-mono">{name ?? refId}</span>
      {refId && name && <span className="ms-1.5 font-mono text-[0.6875rem] text-muted-foreground">{refId}</span>}
    </Link>
  );
}

/** Small origin marker: observed (seen by passive collectors) vs documented (manually recorded). */
export function OriginBadge({ origin }: { origin?: string | null }) {
  const observed = origin === 'observed';
  return (
    <span className={cn('inline-flex items-center gap-1 rounded border px-1.5 h-5 text-[0.6875rem] font-medium whitespace-nowrap',
      observed ? 'border-info/30 bg-info-soft text-info' : 'border-border border-dashed bg-transparent text-muted-foreground')}
      title={observed ? 'Observed on the network by passive discovery' : 'Documented manually — not (yet) observed on the network'}>
      <svg aria-hidden width="14" height="6" viewBox="0 0 14 6"><line x1="0" y1="3" x2="14" y2="3" stroke="currentColor" strokeWidth="2" strokeDasharray={observed ? undefined : '3 2'} /></svg>
      {observed ? 'Observed' : 'Documented'}
    </span>
  );
}

export const CRITICALITY_OPTIONS = ['critical', 'high', 'medium', 'low', 'unknown'].map((v) => ({ value: v, label: humanize(v) }));
