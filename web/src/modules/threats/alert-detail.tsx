import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BellOff, Bot, CheckCheck, CircleX, FileSearch, Link2, ListChecks, Microscope, RotateCcw, Siren, Unlink, UserRoundCog,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useInvalidate, useRecord, type RecordResult } from '@/hooks/use-resource';
import { useAiPanel, useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAuth } from '@/providers/auth-provider';
import { FieldList, Panel, RecordDetail, RelatedList, Timeline } from '@/components/app/record-detail';
import { EmptyState } from '@/components/app/states';
import { BoolBadge, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AssetLink } from '@/modules/assets/shared';
import { AlertDialogs, type AlertDialogState, type AlertRow } from './alert-dialogs';
import { CodeBlock, Notice } from './common';

interface AlertContext {
  assets: any[]; relatedActivity: any[]; flows: any[]; steps: string[]; stepsSource: 'detection' | 'default';
  timeline: { id: string; at: string; kind: string; title: string; detail?: string | null; actor?: string }[];
}

function useAlertContext(id: string) {
  return useQuery({ queryKey: ['r', 'alerts', 'context', id], queryFn: () => get<AlertContext>(`/alerts/${id}/context`), refetchInterval: 60_000 });
}

export default function AlertDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const { ask } = useAiPanel();
  const ctx = useAlertContext(id);
  const invalidate = useInvalidate();
  const [dialog, setDialog] = useState<AlertDialogState | null>(null);
  const rec = useRecord<AlertRow>('alerts', id);
  useAiRecordContext(rec.data ? { type: 'alerts', id, label: `${rec.data.data.ref} ${rec.data.data.title}` } : null);
  const open = (kind: AlertDialogState['kind'], a: AlertRow) => setDialog({ kind, ids: [a.id], alerts: [{ id: a.id, ref: a.ref, title: a.title, severity: a.severity, status: a.status }] });
  const write = can('threats:write');

  const investigate = async (a: AlertRow) => {
    try { await post(`/alerts/${a.id}/investigate`); invalidate('alerts'); toast.success(`${a.ref} moved to investigating`); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const unlink = async (a: AlertRow, other: string) => {
    try { await post(`/alerts/${a.id}/unlink`, { alertId: other }); invalidate('alerts'); toast.success('Link removed'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const askAi = (a: AlertRow) => ask(
    `Suggest investigation questions for OT alert ${a.ref} “${a.title}” (${a.severity} severity, ${humanize(a.category)}, ${a.confidence} confidence) at ${a.site_name ?? 'an unknown site'}. ` +
    `Affected assets: ${a.asset_names ?? 'none identified'}. ${a.baseline_deviation ? `Baseline deviation: ${a.baseline_deviation}. ` : ''}` +
    `${a.collection_limitations ? `Collection limitations: ${a.collection_limitations}. ` : ''}` +
    'Focus on questions that confirm or rule out malicious activity without affecting plant operations, and note what evidence would answer each question.',
  );

  return (
    <>
      <RecordDetail<AlertRow>
        resource="alerts" id={id}
        title={(r) => r.title}
        titleText={(r) => `${r.ref} · ${r.title}`}
        crumbs={(r) => [{ title: r.ref }]}
        eyebrow={(r) => <span>{humanize(r.category)} · detected by {r.source}{r.rule_name ? ` (${r.rule_name})` : ''}</span>}
        badges={(r) => <><SeverityBadge value={r.severity} /><StatusBadge value={r.status} /><StatusBadge value={r.confidence} label={`${humanize(r.confidence)} confidence`} tone="neutral" />{ctx.data?.assets.some((x) => x.safety_relevant) && <SafetyBadge value />}</>}
        lastObserved={(r) => r.last_seen}
        actions={(rec) => <AlertActions rec={rec} write={write} onOpen={open} onInvestigate={investigate} onAskAi={askAi} />}
        summary={(rec) => <><AlertDialogs state={dialog} onClose={() => setDialog(null)} /><AlertSummary a={rec.data} rec={rec} /></>}
        recordType="alerts"
        tabs={[
          { key: 'overview', label: 'Timeline & next steps', render: (rec) => <OverviewTab a={rec.data} ctx={ctx.data} loading={ctx.isLoading} /> },
          {
            key: 'observed', label: 'Observed evidence', count: (rec) => rec.data.evidence?.length,
            render: (rec) => <ObservedEvidence a={rec.data} canAdd={write && rec.data.status !== 'closed'} onAdd={() => open('evidence', rec.data)} />,
          },
          { key: 'assets', label: 'Asset context', count: (rec) => rec.data.asset_count, render: () => <AssetContext ctx={ctx.data} loading={ctx.isLoading} /> },
          {
            key: 'related', label: 'Related activity', count: (rec) => (rec.related.related?.length ?? 0) + (ctx.data?.relatedActivity.length ?? 0),
            render: (rec) => <RelatedActivity rec={rec} ctx={ctx.data} write={write} onLink={() => open('link', rec.data)} onUnlink={(o) => unlink(rec.data, o)} />,
          },
          { key: 'logic', label: 'Detection logic', render: (rec) => <DetectionLogic rec={rec} /> },
        ]}
        aside={(rec) => <AlertAside rec={rec} />}
      />
    </>
  );
}

function AlertActions({ rec, write, onOpen, onInvestigate, onAskAi }: {
  rec: RecordResult<AlertRow>; write: boolean; onOpen: (k: AlertDialogState['kind'], a: AlertRow) => void; onInvestigate: (a: AlertRow) => void; onAskAi: (a: AlertRow) => void;
}) {
  const a = rec.data;
  const { can } = useAuth();
  const closed = a.status === 'closed';
  return (
    <>
      <Button variant="outline" onClick={() => onAskAi(a)}><Bot className="size-4" />Ask AI for investigation questions</Button>
      {write && a.status === 'new' && <Button onClick={() => onOpen('acknowledge', a)}><CheckCheck className="size-4" />Acknowledge</Button>}
      {write && a.status === 'acknowledged' && <Button onClick={() => onInvestigate(a)}><Microscope className="size-4" />Start investigating</Button>}
      {write && !closed && !a.incident_id && can('incidents:write') && <Button variant={a.status === 'new' ? 'outline' : 'primary'} onClick={() => onOpen('escalate', a)}><Siren className="size-4" />Escalate to incident</Button>}
      {write && ['closed', 'suppressed'].includes(a.status) && <Button variant="outline" onClick={() => onOpen('reopen', a)}><RotateCcw className="size-4" />Re-open</Button>}
      {write && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline">More actions</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem disabled={closed} onSelect={() => onOpen('assign', a)}><UserRoundCog className="size-4" />Assign owner</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpen('evidence', a)}><FileSearch className="size-4" />Add evidence</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpen('link', a)}><Link2 className="size-4" />Link related alerts</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={['closed', 'escalated', 'suppressed'].includes(a.status)} onSelect={() => onOpen('suppress', a)}><BellOff className="size-4" />Suppress (time-limited)</DropdownMenuItem>
            <DropdownMenuItem disabled={closed} onSelect={() => onOpen('close', a)} className="text-danger"><CircleX className="size-4" />Close with outcome</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

function AlertSummary({ a, rec }: { a: AlertRow; rec: RecordResult<AlertRow> }) {
  const incident = rec.related.incident;
  return (
    <div className="flex flex-col gap-3">
      {incident && (
        <Notice tone="info" title={<>Escalated to <Link className="underline" to={`/incidents/${incident.id}`}>{incident.ref}</Link> — {incident.title}</>}
          action={<StatusBadge value={incident.status} />}>Investigation and response continue in the incident.</Notice>
      )}
      {a.status === 'suppressed' && (
        <Notice tone="warn" title={`Suppressed until ${fmtDateTime(a.suppressed_until)} (${fmtRelative(a.suppressed_until)})`}>{a.suppression_reason}</Notice>
      )}
      {a.status === 'closed' && <Notice tone="neutral" title={`Closed as ${humanize(a.outcome)}`}>{a.outcome_notes}</Notice>}
      <Panel>
        <div className="flex flex-col gap-4">
          {a.description && <p className="text-sm text-secondary-foreground">{a.description}</p>}
          <FieldList columns={3} items={[
            { label: 'First observed', value: fmtDateTime(a.first_seen, undefined, true) },
            { label: 'Last observed', value: `${fmtDateTime(a.last_seen)} (${fmtRelative(a.last_seen)})` },
            { label: 'Occurrences', value: a.occurrence_count },
            { label: 'Source', value: a.source },
            { label: 'Detection rule', value: rec.related.rule ? <Link className="hover:text-primary" to={`/threats/rules/${rec.related.rule.id}`}>{rec.related.rule.name} · v{rec.related.rule.version}</Link> : 'Not rule-based' },
            { label: 'Affected assets', value: a.asset_count ? a.asset_names : 'None identified' },
          ]} />
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-warning/25 bg-warning-soft/50 px-3 py-2.5">
              <div className="text-xs font-semibold text-warning">Baseline deviation</div>
              <p className="text-sm mt-1">{a.baseline_deviation || <span className="text-muted-foreground">No baseline comparison recorded — treat deviation as unknown.</span>}</p>
            </div>
            <div className="rounded-lg border border-border bg-muted px-3 py-2.5">
              <div className="text-xs font-semibold text-secondary-foreground">Collection limitations</div>
              <p className="text-sm mt-1">{a.collection_limitations || <span className="text-muted-foreground">None recorded by the source.</span>}</p>
            </div>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function OverviewTab({ a, ctx, loading }: { a: AlertRow; ctx?: AlertContext; loading: boolean }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
      <Panel title="Alert timeline" description="First and last observation, evidence entries and every triage decision (audit history).">
        {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : !ctx?.timeline.length ? <p className="text-sm text-muted-foreground">No events recorded.</p> : (
          <Timeline items={ctx.timeline.map((t) => ({
            id: t.id, at: t.at, title: t.title, detail: t.detail ?? undefined, actor: t.actor,
            tone: t.kind === 'detection' ? (['critical', 'high'].includes(a.severity) ? 'bad' : 'warn') : t.kind === 'evidence' ? 'info' : 'neutral',
            badge: t.kind === 'audit' ? 'Audit' : t.kind === 'evidence' ? 'Evidence' : undefined,
          }))} />
        )}
      </Panel>
      <Panel title={<span className="inline-flex items-center gap-2"><ListChecks className="size-4 text-primary" />Recommended investigation steps</span>}
        description={ctx?.stepsSource === 'default' ? 'General guidance for this alert category (the detection did not supply specific steps).' : 'Supplied with the detection.'}>
        {!ctx?.steps.length ? <p className="text-sm text-muted-foreground">{loading ? 'Loading…' : 'No recommended steps.'}</p> : (
          <ol className="flex flex-col gap-2.5">
            {ctx.steps.map((s, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-[0.6875rem] font-semibold">{i + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-4 text-xs text-muted-foreground">Investigation steps are observational. Any action that could affect production must be proposed as a response action in an incident and approved first.</p>
      </Panel>
    </div>
  );
}

function ObservedEvidence({ a, canAdd, onAdd }: { a: AlertRow; canAdd: boolean; onAdd: () => void }) {
  const items = [...(a.evidence ?? [])].reverse();
  return (
    <Panel title="Observed evidence" description="Structured evidence from the detection source and analysts. Entries are append-only; file attachments are under Evidence."
      actions={canAdd && <Button size="sm" onClick={onAdd}><FileSearch className="size-3.5" />Add evidence</Button>}>
      {!items.length ? <EmptyState icon={<FileSearch />} title="No observed evidence recorded" description="Add what you observed — packet captures summaries, log lines, operator statements — with the time and source." className="py-8" /> : (
        <ul className="divide-y divide-border">
          {items.map((e, i) => (
            <li key={i} className="py-3 flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge value={e.kind ?? 'observation'} tone="info" />
                <span className="text-muted-foreground tabular">{fmtDateTime(e.at, undefined, true)}</span>
                <span className="text-muted-foreground">· {e.source ?? 'Detection source'}{e.addedByName ? ` · recorded by ${e.addedByName}` : ''}</span>
              </div>
              <p className="text-sm whitespace-pre-wrap">{e.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AssetContext({ ctx, loading }: { ctx?: AlertContext; loading: boolean }) {
  if (loading) return <Panel title="Asset context"><p className="text-sm text-muted-foreground">Loading…</p></Panel>;
  if (!ctx?.assets.length) return <Panel title="Asset context"><EmptyState title="No affected assets identified" description="The detection did not resolve to an inventoried asset, or the asset is outside your site scope." className="py-8" /></Panel>;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {ctx.assets.map((x) => (
        <Panel key={x.id} title={<AssetLink id={x.id} name={x.name} refId={x.ref} />} actions={<SeverityBadge value={x.criticality} prefix="Criticality" />}>
          <div className="flex flex-col gap-3">
            {x.safety_relevant && <Notice tone="bad" title="Safety-relevant asset">Changes or response actions require an operational safety review.</Notice>}
            <FieldList columns={2} items={[
              { label: 'Category', value: x.category_name }, { label: 'Zone', value: x.zone_name ? `${x.zone_name}${x.purdue_level ? ` (${x.purdue_level})` : ''}` : null },
              { label: 'Site', value: x.site_name }, { label: 'IP address', value: x.primary_ip && <span className="font-mono text-xs">{x.primary_ip}</span> },
              { label: 'Vendor / model', value: [x.vendor, x.model].filter(Boolean).join(' · ') || null }, { label: 'Firmware', value: x.firmware },
              { label: 'Owner', value: x.owner_name }, { label: 'Open vulnerabilities', value: x.vuln_count ? `${x.vuln_count}${x.critical_vuln_count ? ` (${x.critical_vuln_count} critical)` : ''}` : '0' },
              { label: 'Monitoring coverage', value: <StatusBadge value={x.monitoring_coverage} /> }, { label: 'Last seen', value: fmtRelative(x.last_seen) },
            ]} />
          </div>
        </Panel>
      ))}
    </div>
  );
}

function RelatedActivity({ rec, ctx, write, onLink, onUnlink }: { rec: RecordResult<AlertRow>; ctx?: AlertContext; write: boolean; onLink: () => void; onUnlink: (id: string) => void }) {
  const { can } = useAuth();
  return (
    <div className="flex flex-col gap-5">
      <RelatedList title="Linked alerts" rows={rec.related.related} href={(r) => `/threats/alerts/${r.id}`} empty="No alerts linked yet."
        actions={write && <Button size="sm" variant="outline" onClick={onLink}><Link2 className="size-3.5" />Link alerts</Button>}
        columns={[
          { key: 'ref', label: 'Alert', render: (r) => <span className="font-mono text-xs">{r.ref}</span> },
          { key: 'title', label: 'Title' }, { key: 'severity', label: 'Severity', render: (r) => <SeverityBadge value={r.severity} /> },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge value={r.status} /> },
          { key: 'last_seen', label: 'Last seen', render: (r) => fmtRelative(r.last_seen) },
          ...(write ? [{ key: 'x', label: '', render: (r: any) => <Button size="sm" variant="ghost" mode="icon" aria-label={`Unlink ${r.ref}`} onClick={(e) => { e.stopPropagation(); onUnlink(r.id); }}><Unlink className="size-3.5" /></Button> }] : []),
        ]} />
      <RelatedList title="Other alerts on the same assets (90 days)" rows={ctx?.relatedActivity} href={(r) => `/threats/alerts/${r.id}`} empty="No other alerts on these assets in the last 90 days."
        columns={[
          { key: 'ref', label: 'Alert', render: (r) => <span className="font-mono text-xs">{r.ref}</span> },
          { key: 'title', label: 'Title' }, { key: 'severity', label: 'Severity', render: (r) => <SeverityBadge value={r.severity} /> },
          { key: 'shared_assets', label: 'Shared assets', render: (r) => (r.shared_assets ?? []).join(', ') },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge value={r.status} /> },
          { key: 'last_seen', label: 'Last seen', render: (r) => fmtRelative(r.last_seen) },
        ]} />
      {can('network:read') ? (
        <RelatedList title="Network flows involving these assets" rows={ctx?.flows} href={(r) => `/network/flows/${r.id}`} empty="No observed flows for these assets."
          columns={[
            { key: 'path', label: 'Flow', render: (r) => <span className="text-xs">{r.src_name ?? r.src_ip} → {r.dst_name ?? r.dst_ip}</span> },
            { key: 'protocol', label: 'Protocol', render: (r) => `${r.protocol}${r.port ? `/${r.port}` : ''}` },
            { key: 'unusual', label: 'Unusual', render: (r) => r.unusual ? <span className="text-xs text-warning font-medium" title={r.unusual_reason}>Unusual{r.unusual_reason ? ` — ${r.unusual_reason}` : ''}</span> : <BoolBadge value={false} no="Baseline" /> },
            { key: 'approval_status', label: 'Approval', render: (r) => <StatusBadge value={r.approval_status} /> },
            { key: 'last_seen', label: 'Last seen', render: (r) => fmtRelative(r.last_seen) },
          ]} />
      ) : <Notice tone="neutral">Network flow context requires the Network Visibility read permission.</Notice>}
    </div>
  );
}

function DetectionLogic({ rec }: { rec: RecordResult<AlertRow> }) {
  const rule = rec.related.rule;
  if (!rule) return <Panel title="Detection logic"><EmptyState title="Not raised by a detection rule" description={`This alert came from “${rec.data.source}”. The source’s own logic is not available in OT Security Operations.`} className="py-8" /></Panel>;
  return (
    <Panel title={<Link to={`/threats/rules/${rule.id}`} className="hover:text-primary">{rule.ref} · {rule.name}</Link>}
      description={`Current version v${rule.version} · ${humanize(rule.status)}${rule.last_deployed_at ? ` · last deployed ${fmtRelative(rule.last_deployed_at)}` : ''}. If the rule was tuned after this alert, the logic shown may differ from the version that raised it.`}
      actions={<SeverityBadge value={rec.data.severity} />}>
      <div className="flex flex-col gap-3">
        <CodeBlock label="Detection logic">{rule.logic}</CodeBlock>
        <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-muted-foreground">Required data sources:</span>
          {(rule.data_sources ?? []).map((d: string) => <span key={d} className={cn('rounded border border-border bg-secondary px-1.5 leading-5')}>{d}</span>)}
        </div>
      </div>
    </Panel>
  );
}

function AlertAside({ rec }: { rec: RecordResult<AlertRow> }) {
  const a = rec.data;
  return (
    <Panel title="Triage">
      <FieldList columns={1} items={[
        { label: 'Confidence', value: humanize(a.confidence) },
        { label: 'Outcome', value: a.outcome ? <StatusBadge value={a.outcome} /> : 'Not closed' },
        { label: 'Incident', value: a.incident_ref ? <Link className="hover:text-primary" to={`/incidents/${a.incident_id}`}>{a.incident_ref}</Link> : 'Not escalated' },
        a.suppressed_until ? { label: 'Suppressed until', value: fmtDateTime(a.suppressed_until) } : null,
      ]} />
    </Panel>
  );
}
