import { ExternalLink, MonitorPlay, VideoOff } from 'lucide-react';
import { fmtNumber, fmtRelative } from '@/lib/format';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { ResourceTable, type ColumnSpec, type FilterSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { KpiGrid, Notice, QuickFilters } from '@/modules/threats/common';
import { OtAccessNotice, useAccessOverview } from './shared';

interface SessionRow {
  id: string; ref: string; identity_label: string; identity_type: string; vendor?: string; asset_id?: string; asset_name?: string; site_name?: string; protocol?: string;
  source_platform: string; started_at: string; ended_at?: string; duration_minutes?: number; recording_url?: string; has_recording: boolean; access_request_ref?: string; outcome: string;
}

const safeUrl = (u?: string) => { try { const x = new URL(u ?? ''); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; } };

const COLUMNS: ColumnSpec<SessionRow>[] = [
  { key: 'identity_label', label: 'Identity', kind: 'title', width: 210, sub: (r) => `${r.identity_type}${r.vendor ? ` · ${r.vendor}` : ''}` },
  { key: 'asset_name', label: 'Target asset', width: 180 },
  { key: 'protocol', label: 'Protocol', width: 100 },
  { key: 'started_at', label: 'Started', kind: 'datetime', width: 150, sortable: true },
  { key: 'duration_minutes', label: 'Duration', width: 100, render: (r) => r.ended_at ? <span className="tabular">{fmtNumber(r.duration_minutes)} min</span> : <StatusBadge value="in_progress" label="Ongoing" /> },
  { key: 'source_platform', label: 'Source platform', width: 190 },
  {
    key: 'recording_url', label: 'Recording', width: 300, render: (r) => {
      const url = safeUrl(r.recording_url);
      return url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-primary hover:underline text-xs">
          <MonitorPlay className="size-3.5" aria-hidden />Open in {r.source_platform}<ExternalLink className="size-3" aria-hidden /><span className="sr-only">(opens the connected platform in a new tab)</span>
        </a>
      ) : <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="No recording available — no connected session-recording platform provided one"><VideoOff className="size-3.5 shrink-0" aria-hidden /><span className="line-clamp-2">No recording available — no connected session-recording platform</span></span>;
    },
  },
  { key: 'outcome', label: 'Outcome', kind: 'status', width: 110 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'access_request_ref', label: 'Access request', kind: 'mono', hidden: true },
  { key: 'ended_at', label: 'Ended', kind: 'datetime', hidden: true },
  { key: 'ref', label: 'Session', kind: 'mono', hidden: true },
];
const FILTERS: FilterSpec[] = [{ key: 'identity_type' }, { key: 'source_platform', kind: 'enum', facet: true }, { key: 'outcome' }, { key: 'has_recording', label: 'Recording available', kind: 'bool' }, { key: 'site_id', label: 'Site' }, { key: 'vendor', kind: 'enum', facet: true }, { key: 'started_at', label: 'Started', kind: 'daterange' }];

export default function SessionsPage() {
  const ov = useAccessOverview();
  const s = ov.data?.sessions;
  return (
    <Page title="Session Logs" description="Remote and privileged session metadata reported by connected remote-access / PAM platforms.">
      <OtAccessNotice />
      <Notice tone="info" icon={<MonitorPlay />} title="OT Security Operations does not broker or record sessions">
        Sessions, metadata and recording links shown here come only from connected platforms (the “Source platform” column). Where no recording link was provided, the row shows “No recording available — no connected session-recording platform”. Recordings open in the source platform under its own access control.
      </Notice>
      <KpiGrid cols={4}>
        <KpiCard index={0} label="Sessions (30 days)" value={s?.total} definition="Sessions reported by connected platforms in the last 30 days, within your site scope." footnote={s?.latest ? `Latest ${fmtRelative(s.latest)}` : 'No sessions reported'} />
        <KpiCard index={1} label="With recording link" value={s?.recorded} definition="Sessions for which the source platform supplied a recording link." footnote={s?.total ? `${Math.round(((s.recorded ?? 0) / s.total) * 100)}% of sessions` : undefined} />
        <KpiCard index={2} label="Flagged" value={s?.flagged} tone={s?.flagged ? 'warn' : 'good'} definition="Sessions the source platform flagged (policy violation or unusual activity)." />
        <KpiCard index={3} label="Reporting platforms" value={s?.platforms} definition="Distinct connected platforms that reported sessions in the last 30 days." />
      </KpiGrid>
      <QuickFilters stateKey="access_sessions" items={[
        { key: 'all', label: 'All sessions', filters: {} }, { key: 'vendor', label: 'Vendor sessions', filters: { identity_type: ['vendor'] } },
        { key: 'flagged', label: 'Flagged or terminated', filters: { outcome: ['flagged', 'terminated'] }, count: s?.flagged }, { key: 'norec', label: 'No recording', filters: { has_recording: false } },
      ]} />
      <ResourceTable<SessionRow> resource="access_sessions" columns={COLUMNS} filters={FILTERS} defaultSort="-started_at" selectable={false}
        searchPlaceholder="Search identity or session…" exportTitle="OT session logs"
        emptyState={<EmptyState icon={<MonitorPlay />} title="No session data" description="No connected remote-access or PAM platform has reported sessions. Connect one in Integrations to see session metadata and recording links here." />} />
    </Page>
  );
}
