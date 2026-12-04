import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, FileText, Microscope, Network, Plus, ShieldAlert, Siren } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtBytes, fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useRecord, useResourceList } from '@/hooks/use-resource';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { CommentsPanel, EvidencePanel, FieldList, Panel, Timeline } from '@/components/app/record-detail';
import { CardSkeleton, EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AssetLink } from '@/modules/assets/shared';
import { Notice } from '@/modules/threats/common';
import { TimelinePanel } from './incident-dialogs';
import { ImpactBadge, StageStepper, type IncidentRow } from './shared';

interface Workspace {
  assets: any[]; dependencies: any[]; vulnerabilities: any[] | null; alerts: any[] | null; evidence: any[];
  permissions: { vulns: boolean; threats: boolean };
}

export default function WorkspacePage() {
  const { id } = useParams();
  return id ? <IncidentWorkspace id={id} /> : <WorkspaceChooser />;
}

function WorkspaceChooser() {
  const navigate = useNavigate();
  const list = useResourceList<IncidentRow>('incidents', { filters: { status: { neq: 'closed' } }, sort: '-severity,-detected_at', pageSize: 50 });
  return (
    <Page title="Investigation Workspace" description="Choose an open incident to investigate: evidence timeline and linked evidence on the left, asset context on the right, with shared notes.">
      {list.isError ? <Card><ErrorState error={list.error} onRetry={() => list.refetch()} /></Card>
        : list.isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} rows={3} />)}</div>
        : !list.data?.data.length ? <Card><EmptyState icon={<Microscope />} title="No open incidents" description="When an incident is declared or escalated from alerts it appears here for investigation." action={<Button variant="outline" asChild><Link to="/incidents">All incidents</Link></Button>} /></Card>
        : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.data.data.map((i, idx) => (
              <button key={i.id} type="button" onClick={() => navigate(`/incidents/workspace/${i.id}`)} style={{ ['--i' as any]: idx }}
                className="ots-reveal text-left rounded-xl border border-border bg-card p-4 hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring transition-colors flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><div className="font-mono text-[0.6875rem] text-muted-foreground">{i.ref} · {i.site_name ?? 'No site'}</div><div className="font-medium text-mono line-clamp-2">{i.title}</div></div>
                  <SeverityBadge value={i.severity} />
                </div>
                <div className="flex flex-wrap gap-1.5"><StatusBadge value={i.status} /><ImpactBadge kind="safety" value={i.safety_impact} /></div>
                <div className="text-xs text-muted-foreground">{i.asset_count} assets · {i.alert_count} alerts · owner {i.owner_name ?? 'unassigned'} · updated {fmtRelative(i.updated_at)}</div>
              </button>
            ))}
          </div>
        )}
    </Page>
  );
}

function IncidentWorkspace({ id }: { id: string }) {
  const { can } = useAuth();
  const rec = useRecord<IncidentRow>('incidents', id);
  const ws = useQuery({ queryKey: ['r', 'incidents', 'workspace', id], queryFn: () => get<Workspace>(`/incidents/${id}/workspace`) });
  const [focus, setFocus] = useState<string | null>(null);
  const [addEntry, setAddEntry] = useState(false);
  useAiRecordContext(rec.data ? { type: 'incidents', id, label: `${rec.data.data.ref} ${rec.data.data.title}` } : null);
  if (rec.isLoading) return <PageSkeleton />;
  if (!rec.data) return <Page title="Investigation Workspace"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  const inc = rec.data.data;
  const timeline = rec.data.related.timeline ?? [];
  const assets = ws.data?.assets ?? [];
  const selected = assets.find((a) => a.id === focus) ?? assets[0];
  const editable = can('incidents:write') && inc.status !== 'closed';
  return (
    <Page title={`${inc.ref} · ${inc.title}`} crumbs={[{ title: inc.ref }]}
      meta={<div className="flex items-center gap-1.5"><SeverityBadge value={inc.severity} /><StatusBadge value={inc.status} /></div>}
      description={<span>Owner {inc.owner_name ?? 'unassigned'} · detected {fmtRelative(inc.detected_at)}</span>}
      actions={<>
        <Button variant="outline" asChild><Link to="/incidents/workspace"><ArrowLeftRight className="size-4" />Switch incident</Link></Button>
        <Button variant="outline" asChild><Link to={`/incidents/${id}`}><Siren className="size-4" />Incident record</Link></Button>
      </>}>
      <Card className="px-4 py-3 flex flex-wrap items-center gap-3 justify-between">
        <StageStepper status={inc.status} />
        <div className="flex gap-1.5"><ImpactBadge kind="operational" value={inc.operational_impact} /><ImpactBadge kind="safety" value={inc.safety_impact} /></div>
      </Card>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* Left: evidence */}
        <div className="flex flex-col gap-5 min-w-0">
          <TimelinePanel incidentId={id} open={addEntry} onClose={() => setAddEntry(false)} />
          <Panel title="Evidence timeline" actions={editable && <Button size="sm" onClick={() => setAddEntry(true)}><Plus className="size-3.5" />Add entry</Button>}>
            {!timeline.length ? <p className="text-sm text-muted-foreground">No timeline entries yet.</p> : (
              <div className="max-h-[32rem] overflow-y-auto pe-1">
                <Timeline items={[...timeline].reverse().map((t: any) => ({ id: t.id, at: t.at, title: t.title, detail: t.detail, actor: t.actor_name ?? 'System', badge: humanize(t.kind), tone: t.kind === 'detection' ? 'bad' : t.kind === 'decision' ? 'warn' : t.kind === 'action' ? 'info' : 'neutral' }))} />
              </div>
            )}
          </Panel>
          <Tabs defaultValue="linked">
            <TabsList variant="line">
              <TabsTrigger value="linked">Linked evidence</TabsTrigger>
              <TabsTrigger value="files">Files ({rec.data.counts.evidence})</TabsTrigger>
              <TabsTrigger value="notes">Notes ({rec.data.counts.comments})</TabsTrigger>
            </TabsList>
            <TabsContent value="linked" className="mt-4">
              <Panel title="Linked alerts" description="Alerts escalated to or linked with this incident.">
                {!rec.data.related.alerts?.length ? <p className="text-sm text-muted-foreground">No alerts linked.</p> : (
                  <ul className="divide-y divide-border">
                    {rec.data.related.alerts.map((a: any) => (
                      <li key={a.id} className="flex items-center gap-2 py-2 text-sm">
                        <SeverityBadge value={a.severity} /><Link to={`/threats/alerts/${a.id}`} className="font-mono text-xs hover:text-primary">{a.ref}</Link>
                        <span className="truncate flex-1">{a.title}</span><StatusBadge value={a.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </TabsContent>
            <TabsContent value="files" className="mt-4">
              {ws.data?.evidence?.length ? (
                <Panel title="Evidence files" className="mb-4">
                  <ul className="divide-y divide-border">
                    {ws.data.evidence.map((e) => <li key={e.id} className="flex items-center gap-2 py-2 text-sm"><FileText className="size-4 text-muted-foreground" /><span className="flex-1 truncate">{e.title}</span><span className="text-xs text-muted-foreground">{fmtBytes(e.size_bytes)} · {e.uploaded_by_name ?? 'System'} · {fmtDateTime(e.created_at)}</span></li>)}
                  </ul>
                  <p className="text-xs text-muted-foreground mt-2">SHA-256 hashes are recorded for every file; upload or download from the panel below.</p>
                </Panel>
              ) : null}
              <EvidencePanel type="incidents" id={id} canUpload={rec.data.permissions.write} />
            </TabsContent>
            <TabsContent value="notes" className="mt-4"><CommentsPanel type="incidents" id={id} /></TabsContent>
          </Tabs>
        </div>

        {/* Right: asset context */}
        <div className="flex flex-col gap-5 min-w-0">
          {ws.isLoading ? <CardSkeleton rows={6} /> : ws.isError ? <Card><ErrorState error={ws.error} onRetry={() => ws.refetch()} /></Card> : !assets.length ? (
            <Card><EmptyState title="No assets linked" description="Link affected assets on the incident record to see their criticality, zone, dependencies, vulnerabilities and recent alerts here."
              action={<Button size="sm" variant="outline" asChild><Link to={`/incidents/${id}?tab=links`}>Link assets</Link></Button>} /></Card>
          ) : (
            <>
              <div role="tablist" aria-label="Affected assets" className="flex flex-wrap gap-1.5">
                {assets.map((a) => (
                  <button key={a.id} role="tab" aria-selected={selected?.id === a.id} onClick={() => setFocus(a.id)}
                    className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 h-7 text-xs', selected?.id === a.id ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-card hover:bg-accent')}>
                    {a.name}{a.safety_relevant && <ShieldAlert className="size-3 text-danger" aria-label="Safety relevant" />}
                  </button>
                ))}
              </div>
              {selected && <AssetContextPanel a={selected} ws={ws.data!} />}
            </>
          )}
        </div>
      </div>
    </Page>
  );
}

function AssetContextPanel({ a, ws }: { a: any; ws: Workspace }) {
  const deps = ws.dependencies.filter((d) => d.source_asset_id === a.id || d.target_asset_id === a.id);
  const vulns = ws.vulnerabilities?.filter((v) => v.asset_id === a.id) ?? null;
  const alerts = ws.alerts?.filter((x) => x.asset_id === a.id) ?? null;
  return (
    <>
      <Panel title={<AssetLink id={a.id} name={a.name} refId={a.ref} />} actions={<span className="inline-flex gap-1"><SeverityBadge value={a.criticality} prefix="Criticality" /><SafetyBadge value={a.safety_relevant} /></span>}>
        <div className="flex flex-col gap-3">
          {a.safety_relevant && <Notice tone="bad">Safety-relevant asset. Any response action requires an operational safety review before it is performed.</Notice>}
          <FieldList columns={2} items={[
            { label: 'Zone', value: a.zone_name ? `${a.zone_name}${a.purdue_level ? ` · ${a.purdue_level}` : ''}` : null }, { label: 'Site', value: a.site_name },
            { label: 'Category', value: a.category_name }, { label: 'Operational role', value: a.operational_role },
            { label: 'Vendor / model', value: [a.vendor, a.model].filter(Boolean).join(' · ') || null }, { label: 'Firmware', value: a.firmware },
            { label: 'IP address', value: a.primary_ip && <span className="font-mono text-xs">{a.primary_ip}</span> }, { label: 'Owner', value: a.owner_name },
            { label: 'Config backup', value: <StatusBadge value={a.backup_status} /> }, { label: 'Last seen', value: fmtRelative(a.last_seen) },
          ]} />
        </div>
      </Panel>
      <Panel title={<span className="inline-flex items-center gap-2"><Network className="size-4" />Dependencies</span>} description="Documented and observed relationships — what this asset depends on and what depends on it.">
        {!deps.length ? <p className="text-sm text-muted-foreground">No dependencies recorded. Unknown dependencies are a risk when planning containment.</p> : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {deps.map((d) => {
              const out = d.source_asset_id === a.id;
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground">{out ? `${humanize(d.kind)} →` : `← ${humanize(d.kind)} by`}</span>
                  <AssetLink id={out ? d.target_asset_id : d.source_asset_id} name={out ? d.target_name : d.source_name} />
                  <SeverityBadge value={out ? d.target_criticality : d.source_criticality} />
                  <span className="text-[0.6875rem] text-muted-foreground">{d.origin}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <Panel title="Open vulnerabilities">
        {vulns === null ? <p className="text-sm text-muted-foreground">Requires the Vulnerability Management read permission.</p> : !vulns.length ? <p className="text-sm text-muted-foreground">No open vulnerabilities recorded for this asset.</p> : (
          <ul className="divide-y divide-border">
            {vulns.map((v) => <li key={v.id} className="flex items-center gap-2 py-1.5 text-sm"><SeverityBadge value={v.severity} /><Link className="font-mono text-xs hover:text-primary" to={`/vulnerabilities/${v.id}`}>{v.cve ?? v.ref}</Link><span className="truncate flex-1">{v.title}</span>{v.exploit_status === 'known_exploited' && <StatusBadge value="known_exploited" />}</li>)}
          </ul>
        )}
      </Panel>
      <Panel title="Recent alerts (30 days)">
        {alerts === null ? <p className="text-sm text-muted-foreground">Requires the Threat Monitoring read permission.</p> : !alerts.length ? <p className="text-sm text-muted-foreground">No alerts on this asset in the last 30 days.</p> : (
          <ul className="divide-y divide-border">
            {alerts.map((x) => <li key={x.id} className="flex items-center gap-2 py-1.5 text-sm"><SeverityBadge value={x.severity} /><Link className="font-mono text-xs hover:text-primary" to={`/threats/alerts/${x.id}`}>{x.ref}</Link><span className="truncate flex-1">{x.title}</span><span className="text-xs text-muted-foreground">{fmtRelative(x.last_seen)}</span></li>)}
          </ul>
        )}
      </Panel>
    </>
  );
}
