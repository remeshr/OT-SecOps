import { useState } from 'react';
import {
  Archive, CalendarClock, ClipboardList, Copy, GitPullRequestArrow, Link2, Network, Pencil, Plus, Trash2, UserRoundCog, Wrench,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useInvalidate, useRecord, type RecordResult } from '@/hooks/use-resource';
import { FieldList, Panel, RecordDetail, RelatedList, Timeline } from '@/components/app/record-detail';
import { ConfirmStrip } from '@/components/app/form-page';
import { BoolBadge, SafetyBadge, ScoreBar, SeverityBadge, StatusBadge, Tags } from '@/components/app/status';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { AssetRow } from './assets-list';
import { AddRelationshipPanel, AssignOwnerPanel, CustomFieldsPanel, RetirePanel, useCategoryFields } from './asset-actions';
import { ImpactConfirmPanel, ImpactPanel } from './impact';
import { AssetLink, iconForCategory, OriginBadge, REL_KIND_LABEL } from './shared';

type Asset = AssetRow & Record<string, any>;

const mono = (v?: string | null) => (v ? <span className="font-mono text-xs">{v}</span> : null);
const list = (v?: string[] | null) => (v?.length ? <span className="flex flex-col gap-0.5">{v.map((x) => <span key={x} className="font-mono text-xs">{x}</span>)}</span> : null);

function OverviewTab({ r }: { r: RecordResult<Asset> }) {
  const a = r.data;
  const conf = a.id_confidence;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Identity">
        <FieldList items={[
          { label: 'Asset ID', value: mono(a.ref), hint: 'Stable identifier — never changes, even when IP addresses do' },
          { label: 'Name', value: a.name },
          { label: 'Category', value: a.category_name },
          { label: 'Hostname', value: mono(a.hostname) },
          { label: 'Vendor', value: a.vendor },
          { label: 'Model', value: a.model },
          { label: 'Operational role', value: a.operational_role, wide: true },
          { label: 'Description', value: a.description, wide: true },
        ]} />
      </Panel>
      <Panel title="Technical summary">
        <FieldList items={[
          { label: 'Primary IP', value: mono(a.primary_ip) },
          { label: 'Firmware / version', value: mono(a.firmware) },
          { label: 'Operating system', value: a.os },
          { label: 'Purdue level', value: a.purdue_level },
          { label: 'Protocols', value: a.protocols?.length ? <Tags values={a.protocols} max={8} /> : null, wide: true },
        ]} />
      </Panel>
      <Panel title="Ownership & location">
        <FieldList items={[
          { label: 'Primary owner', value: a.owner_name ?? <span className="text-warning">Unassigned</span> },
          { label: 'Backup owner', value: a.backup_owner_name },
          { label: 'Site', value: a.site_id ? <Link className="hover:text-primary" to={`/assets/sites/${a.site_id}`}>{a.site_name}</Link> : null },
          { label: 'Plant', value: a.plant_name },
          { label: 'Production area', value: a.area_name },
          { label: 'Zone', value: a.zone_id ? <Link className="hover:text-primary" to={`/network/zones/${a.zone_id}`}>{a.zone_name}</Link> : null },
          { label: 'Groups', value: r.related.groups?.length ? <span className="flex flex-wrap gap-1">{r.related.groups.map((g: any) => <Link key={g.id} to={`/assets/groups/${g.id}`} className="rounded border border-border bg-secondary px-1.5 text-[0.6875rem] leading-5 hover:text-primary">{g.name}</Link>)}</span> : null, wide: true },
        ]} />
      </Panel>
      <Panel title="Criticality & safety">
        <FieldList items={[
          { label: 'Criticality', value: <SeverityBadge value={a.criticality} /> },
          { label: 'Safety relevance', value: a.safety_relevant ? <SafetyBadge value /> : <span className="text-muted-foreground">Not safety relevant</span> },
          { label: 'Management status', value: <StatusBadge value={a.management_status} /> },
          { label: 'Tags', value: a.tags?.length ? <Tags values={a.tags} max={10} /> : null },
        ]} />
      </Panel>
      <Panel title="Lifecycle">
        <FieldList items={[
          { label: 'Lifecycle status', value: <StatusBadge value={a.lifecycle_status} /> },
          { label: 'Vendor support', value: <StatusBadge value={a.support_status} /> },
          { label: 'Procured', value: a.procurement_date ? fmtDate(a.procurement_date) : null },
          { label: 'Commissioned', value: a.commission_date ? fmtDate(a.commission_date) : null },
          { label: 'Support expiry', value: a.support_expiry ? fmtDate(a.support_expiry) : null },
          { label: 'End of life', value: a.eol_date ? fmtDate(a.eol_date) : null },
          { label: 'Retirement', value: a.retirement_date ? fmtDate(a.retirement_date) : null },
          { label: 'Replacement plan', value: a.replacement_plan, wide: true },
        ]} />
      </Panel>
      <Panel title="Discovery & monitoring">
        <FieldList items={[
          { label: 'Discovery source', value: a.discovery_source },
          { label: 'Identification confidence', value: conf === null || conf === undefined ? null : <ScoreBar value={conf} />, hint: 'How certain the identity attributes are, based on the evidence that observed or documented them' },
          { label: 'First seen', value: a.first_seen ? fmtDateTime(a.first_seen) : null },
          { label: 'Last seen on the network', value: a.last_seen ? `${fmtDateTime(a.last_seen)} (${fmtRelative(a.last_seen)})` : <span className="text-muted-foreground">Never observed by passive discovery</span> },
          { label: 'Monitoring coverage', value: <StatusBadge value={a.monitoring_coverage} /> },
          { label: 'Patch status', value: <StatusBadge value={a.patch_status} /> },
          { label: 'Configuration backup', value: <StatusBadge value={a.backup_status} /> },
        ]} />
      </Panel>
    </div>
  );
}

function TechnicalTab({ r, canEditCustom }: { r: RecordResult<Asset>; canEditCustom?: boolean }) {
  const a = r.data;
  const [customOpen, setCustomOpen] = useState(false);
  const cat = useCategoryFields(a.category_id);
  const defs = cat.data?.fields ?? [];
  const extra = Object.keys(a.custom ?? {}).filter((k) => !defs.some((d) => d.key === k));
  const obs: any[] = r.related.observations ?? [];
  return (
    <div className="flex flex-col gap-5">
      <Panel title="Network identity & hardware">
        <FieldList columns={3} items={[
          { label: 'IP addresses', value: list(a.ip_addresses), hint: 'IP addresses are attributes, never the identity of an asset' },
          { label: 'MAC addresses', value: list(a.mac_addresses) },
          { label: 'Hostname', value: mono(a.hostname) },
          { label: 'Serial number', value: mono(a.serial_number) },
          { label: 'Firmware / software version', value: mono(a.firmware) },
          { label: 'Operating system', value: a.os },
          { label: 'Vendor', value: a.vendor },
          { label: 'Model', value: a.model },
          { label: 'Identity fingerprint', value: mono(a.fingerprint), hint: 'Reconciliation key: vendor + model + serial, falling back to the first MAC address' },
          { label: 'Protocols', value: a.protocols?.length ? <Tags values={a.protocols} max={12} /> : null, wide: true },
        ]} />
      </Panel>
      <Panel title={`Custom fields${cat.data?.name ? ` · ${cat.data.name}` : ''}`}
        description="Defined per asset category."
        actions={canEditCustom && defs.length > 0 && !customOpen && <Button size="sm" variant="outline" onClick={() => setCustomOpen(true)}><Pencil className="size-3.5" />Edit</Button>}>
        {!defs.length && !extra.length ? (
          <p className="text-sm text-muted-foreground">No custom fields are defined for this category. Administrators can add them in <Link className="text-primary hover:underline" to="/assets/categories">Asset Categories</Link>.</p>
        ) : (
          <FieldList columns={3} items={[
            ...defs.map((d) => ({ label: d.label, value: d.type === 'bool' ? <BoolBadge value={a.custom?.[d.key] ?? null} /> : d.type === 'date' && a.custom?.[d.key] ? fmtDate(a.custom[d.key]) : a.custom?.[d.key] ?? null })),
            ...extra.map((k) => ({ label: `${humanize(k)} (not defined)`, value: String(a.custom[k] ?? '') })),
          ]} />
        )}
      </Panel>
      {canEditCustom && defs.length > 0 && <CustomFieldsPanel open={customOpen} onOpenChange={setCustomOpen} asset={a} defs={defs} />}
      <Panel title="Observation history" description="Evidence that created or updated this record: passive observations, imports, connectors and reconciliation.">
        {!obs.length ? <p className="text-sm text-muted-foreground">No observations recorded. This asset has only been documented manually.</p> : (
          <Timeline items={obs.map((o) => ({
            id: o.id, at: o.observed_at, title: humanize(o.source), tone: o.source === 'reconciliation' ? 'warn' : o.source === 'import' ? 'info' : 'neutral',
            detail: <ObservationDetail attrs={o.attributes} />,
          }))} />
        )}
      </Panel>
    </div>
  );
}

function ObservationDetail({ attrs }: { attrs: Record<string, any> }) {
  if (!attrs || typeof attrs !== 'object') return null;
  if (attrs.merged_from_ref) return <span>Merged duplicate <span className="font-mono text-xs">{attrs.merged_from_ref}</span> ({attrs.merged_from_name}) by {attrs.merged_by}. {attrs.reason}</span>;
  if (attrs.import) return <span>Import <span className="font-mono text-xs">{attrs.import}</span> · {attrs.file} · row {attrs.row}{attrs.matched_by ? ` · matched by ${attrs.matched_by.toLowerCase()}` : ''}</span>;
  const entries = Object.entries(attrs).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object').slice(0, 8);
  return entries.length ? <span className="text-xs">{entries.map(([k, v]) => `${humanize(k)}: ${v}`).join(' · ')}</span> : null;
}

function ConnectionsTab({ r, canWrite }: { r: RecordResult<Asset>; canWrite: boolean }) {
  const a = r.data;
  const invalidate = useInvalidate();
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flows: any[] = r.related.flows ?? [];
  const rels: any[] = r.related.relationships ?? [];
  const removeRel = async (id: string) => {
    setBusy(true);
    try { await del(`/assets/${a.id}/relationships/${id}`); invalidate('assets'); toast.success('Relationship removed'); setRemoving(null); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
        <OriginBadge origin="observed" /> seen on the network by passive collectors
        <OriginBadge origin="documented" /> recorded manually — intended, not necessarily observed
        <Button variant="outline" size="sm" className="ms-auto" asChild><Link to={`/network/map?focus=${a.id}`}><Network className="size-3.5" />Show on network map</Link></Button>
      </div>
      <RelatedList title={`Communication flows (${flows.length})`} rows={flows} href={(f) => `/network/flows/${f.id}`} empty="No communication involving this asset has been observed or documented."
        columns={[
          { key: 'dir', label: 'Direction', render: (f) => <span className="text-xs">{f.src_asset_id === a.id ? 'Outbound →' : '← Inbound'}</span> },
          { key: 'peer', label: 'Peer', render: (f) => f.src_asset_id === a.id ? <AssetLink id={f.dst_asset_id} name={f.dst_name ?? 'Unknown device'} /> : <AssetLink id={f.src_asset_id} name={f.src_name ?? 'Unknown device'} /> },
          { key: 'protocol', label: 'Protocol', render: (f) => <span>{f.protocol}{f.port ? <span className="text-muted-foreground font-mono text-xs"> /{f.port}</span> : null}</span> },
          { key: 'origin', label: 'Origin', render: (f) => <OriginBadge origin={f.origin} /> },
          { key: 'approval_status', label: 'Approval', render: (f) => <span className="inline-flex gap-1"><StatusBadge value={f.approval_status} />{f.unusual && <StatusBadge value="flagged" label="Unusual" tone="warn" />}</span> },
          { key: 'last_seen', label: 'Last seen', render: (f) => <span className="tabular text-xs">{fmtRelative(f.last_seen)}</span> },
        ]} />
      <ConfirmStrip open={!!removing} message="Remove this documented relationship? The change is recorded in the audit log." confirmLabel="Remove relationship"
        busy={busy} onCancel={() => setRemoving(null)} onConfirm={() => removing && removeRel(removing)} />
      <AddRelationshipPanel open={addOpen} onOpenChange={setAddOpen} asset={a} />
      <RelatedList title={`Relationships & dependencies (${rels.length})`} rows={rels}
        actions={canWrite && <Button size="sm" variant="outline" onClick={() => { setRemoving(null); setAddOpen(true); }}><Plus className="size-3.5" />Document relationship</Button>}
        empty="No dependencies are recorded. Missing dependency data is not evidence of low impact — document known dependencies."
        columns={[
          { key: 'rel', label: 'Relationship', render: (x) => {
            const out = x.source_asset_id === a.id;
            return (
              <span className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="text-muted-foreground">This asset</span>
                <span>{out ? REL_KIND_LABEL[x.kind]?.out : REL_KIND_LABEL[x.kind]?.in}</span>
                <AssetLink id={out ? x.target_asset_id : x.source_asset_id} name={out ? x.target_name : x.source_name} />
              </span>
            );
          } },
          { key: 'crit', label: 'Peer criticality', render: (x) => {
            const out = x.source_asset_id === a.id;
            return <span className="inline-flex gap-1"><SeverityBadge value={out ? x.target_criticality : x.source_criticality} />{(out ? x.target_safety : x.source_safety) && <SafetyBadge value />}</span>;
          } },
          { key: 'origin', label: 'Origin', render: (x) => <OriginBadge origin={x.origin} /> },
          { key: 'description', label: 'Notes', render: (x) => <span className="text-xs text-muted-foreground">{x.description ?? '—'}</span> },
          { key: 'act', label: '', render: (x) => canWrite && x.origin === 'documented'
            ? <Button variant="ghost" mode="icon" size="sm" aria-label="Remove relationship" onClick={(e) => { e.stopPropagation(); setAddOpen(false); setRemoving(x.id); }}><Trash2 className="size-3.5" /></Button> : null },
        ]} />
    </div>
  );
}

export default function AssetDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const rec = useRecord<Asset>('assets', id);
  useAiRecordContext(rec.data ? { type: 'assets', id, label: `${rec.data.data.ref} ${rec.data.data.name}` } : null);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [retireOpen, setRetireOpen] = useState(false);
  const [confirm, setConfirmState] = useState<null | 'maintenance' | 'change'>(null);
  // Only one inline action panel is open at a time.
  const open = (which: 'owner' | 'retire' | 'maintenance' | 'change' | null) => {
    setOwnerOpen(which === 'owner'); setRetireOpen(which === 'retire'); setConfirmState(which === 'maintenance' || which === 'change' ? which : null);
  };
  const setConfirm = (v: null | 'maintenance' | 'change') => open(v);

  return (
    <RecordDetail<Asset>
      resource="assets" id={id}
      title={(a) => a.name}
      titleText={(a) => a.name}
      crumbs={(a) => [{ title: a.ref }]}
      eyebrow={(a) => (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          {(() => { const I = iconForCategory(a.category_key); return <I className="size-4 text-muted-foreground" aria-hidden />; })()}
          <span className="font-mono text-xs">{a.ref}</span>
          <span>·</span><span>{a.category_name ?? 'Uncategorised'}</span>
          {a.vendor && <><span>·</span><span>{[a.vendor, a.model].filter(Boolean).join(' ')}</span></>}
          {a.primary_ip && <><span>·</span><span className="font-mono text-xs">{a.primary_ip}</span></>}
        </span>
      )}
      badges={(a) => <>
        <SeverityBadge value={a.criticality} />
        <SafetyBadge value={a.safety_relevant} />
        <StatusBadge value={a.management_status} />
        {a.lifecycle_status !== 'active' && <StatusBadge value={a.lifecycle_status} />}
      </>}
      status={(a) => <StatusBadge value={a.lifecycle_status} />}
      owner={(a) => a.owner_name ?? <span className="text-warning">Unassigned</span>}
      lastObserved={(a) => a.last_seen}
      actions={(r) => {
        const a = r.data;
        const retired = a.lifecycle_status === 'retired';
        return (
          <>
            {can('tasks:write') && !retired && (
              <>
                <Button variant="outline" onClick={() => setConfirm('maintenance')}><Wrench className="size-4" />Request maintenance</Button>
                <Button variant="outline" onClick={() => setConfirm('change')}><GitPullRequestArrow className="size-4" />Create change request</Button>
              </>
            )}
            {r.permissions.write && <Button onClick={() => navigate(`/assets/${a.id}/edit`)}><Pencil className="size-4" />Edit asset</Button>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" mode="icon" aria-label="More actions"><ClipboardList className="size-4" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {r.permissions.write && <DropdownMenuItem onSelect={() => open('owner')}><UserRoundCog className="size-4" />Assign owner</DropdownMenuItem>}
                {r.permissions.write && <DropdownMenuItem onSelect={() => navigate(`/assets/${a.id}/lifecycle?from=detail`)}><CalendarClock className="size-4" />Edit lifecycle dates</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => navigate(`/network/map?focus=${a.id}`)}><Network className="size-4" />View on network map</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate(`/assets/discovery?tab=duplicates&asset=${a.id}`)}><Copy className="size-4" />Check for duplicates</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { navigator.clipboard?.writeText(`${window.location.origin}/assets/${a.id}`).then(() => toast.success('Link copied'), () => toast.error('Could not copy the link')); }}><Link2 className="size-4" />Copy link</DropdownMenuItem>
                {r.permissions.write && !retired && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-danger" onSelect={() => open('retire')}><Archive className="size-4" />Retire asset…</DropdownMenuItem>
                </>}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        );
      }}
      summary={(r) => { const a = r.data; return (<>
        <ImpactConfirmPanel open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} assetId={a.id}
          title={confirm === 'maintenance' ? `Request maintenance — ${a.ref}` : `Create change request — ${a.ref}`}
          actionLabel={confirm === 'maintenance' ? 'Continue to maintenance request' : 'Continue to change request'}
          onConfirm={() => navigate(`/tasks/changes?create=1&assets=${a.id}${confirm === 'maintenance' ? `&change_type=other&title=${encodeURIComponent(`Maintenance: ${a.name}`)}` : ''}`)} />
        <AssignOwnerPanel open={ownerOpen} onOpenChange={setOwnerOpen} asset={a} />
        <RetirePanel open={retireOpen} onOpenChange={setRetireOpen} asset={a} />
        {r.data.lifecycle_status === 'retired' ? (
        <div role="status" className="rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
          This asset was retired{r.data.retirement_date ? ` on ${fmtDate(r.data.retirement_date)}` : ''}. It is excluded from the active inventory, the network map and KPIs. See Notes & comments for the reason.
        </div>
      ) : r.data.management_status !== 'managed' ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
          <span className="flex-1 min-w-60">This asset is <strong>{humanize(r.data.management_status).toLowerCase()}</strong>. Identify it, assign a category and owner, and approve it as managed.</span>
          <Button size="sm" variant="outline" asChild><Link to="/assets/discovery?tab=unknown">Open review queue</Link></Button>
        </div>
      ) : null}
      </>); }}
      aside={(r) => <ImpactPanel assetId={r.data.id} />}
      tabs={[
        { key: 'overview', label: 'Overview', render: (r) => <OverviewTab r={r} /> },
        { key: 'technical', label: 'Technical details', render: (r) => <TechnicalTab r={r} canEditCustom={r.permissions.write} /> },
        { key: 'network', label: 'Network connections', count: (r) => (r.related.flows?.length ?? 0) + (r.related.relationships?.length ?? 0), render: (r) => <ConnectionsTab r={r} canWrite={r.permissions.write} /> },
        { key: 'vulns', label: 'Vulnerabilities', hidden: () => !can('vulns:read'), count: (r) => r.related.vulnerabilities?.length, render: (r) => (
          <RelatedList title="Vulnerability findings" rows={r.related.vulnerabilities} href={(v) => `/vulnerabilities/${v.id}`} empty="No vulnerability findings are linked to this asset. This does not mean it has none — check assessment coverage."
            columns={[
              { key: 'ref', label: 'Finding', render: (v) => <span className="font-mono text-xs">{v.ref}</span> },
              { key: 'title', label: 'Vulnerability', render: (v) => <span className="flex flex-col"><span className="font-medium">{v.title}</span><span className="text-xs text-muted-foreground">{v.cve}</span></span> },
              { key: 'severity', label: 'Severity', render: (v) => <SeverityBadge value={v.severity} /> },
              { key: 'priority', label: 'Priority', render: (v) => <SeverityBadge value={v.priority} /> },
              { key: 'asset_status', label: 'On this asset', render: (v) => <StatusBadge value={v.asset_status} /> },
              { key: 'status', label: 'Finding status', render: (v) => <StatusBadge value={v.status} /> },
            ]} />
        ) },
        { key: 'patches', label: 'Patches & firmware', hidden: () => !can('patches:read'), count: (r) => r.related.patches?.length, render: (r) => (
          <RelatedList title="Applicable updates" rows={r.related.patches} href={(p) => `/patches/${p.id}`} empty="No applicable patches or firmware updates are recorded for this asset."
            columns={[
              { key: 'ref', label: 'Update', render: (p) => <span className="flex flex-col"><span className="font-medium">{p.title}</span><span className="font-mono text-xs text-muted-foreground">{p.ref} · {humanize(p.update_type)}</span></span> },
              { key: 'ver', label: 'Installed → target', render: (p) => <span className="font-mono text-xs">{p.installed_version ?? '?'} → {p.target_version ?? '?'}</span> },
              { key: 'severity', label: 'Severity', render: (p) => <SeverityBadge value={p.severity} /> },
              { key: 'compatibility_status', label: 'Compatibility', render: (p) => <StatusBadge value={p.compatibility_status} /> },
              { key: 'approval_status', label: 'Approval', render: (p) => <StatusBadge value={p.approval_status} /> },
              { key: 'asset_status', label: 'On this asset', render: (p) => <StatusBadge value={p.asset_status} /> },
            ]} />
        ) },
        { key: 'config', label: 'Configurations', hidden: () => !can('config:read'), count: (r) => r.related.configs?.length, render: (r) => (
          <RelatedList title="Configuration items" rows={r.related.configs} href={(c) => `/configuration/${c.id}`} empty="No configuration items are collected for this asset."
            columns={[
              { key: 'name', label: 'Item', render: (c) => <span className="flex flex-col"><span className="font-medium">{c.name}</span><span className="font-mono text-xs text-muted-foreground">{c.ref} · {humanize(c.config_type)}</span></span> },
              { key: 'current_version', label: 'Version', render: (c) => <span className="font-mono text-xs">{c.current_version ?? '—'}</span> },
              { key: 'baseline_name', label: 'Baseline' },
              { key: 'drift_status', label: 'Drift', render: (c) => <StatusBadge value={c.drift_status} /> },
              { key: 'backup_available', label: 'Backup', render: (c) => <BoolBadge value={c.backup_available} /> },
              { key: 'last_collected_at', label: 'Collected', render: (c) => <span className="text-xs tabular">{fmtRelative(c.last_collected_at)}</span> },
            ]} />
        ) },
        { key: 'access', label: 'Access', hidden: () => !can('access:read'), count: (r) => (r.related.access?.length ?? 0), render: (r) => (
          <div className="flex flex-col gap-5">
            <RelatedList title="OT accounts" rows={r.related.access} href={(x) => `/access/accounts/${x.id}`} empty="No OT accounts are recorded for this asset."
              columns={[
                { key: 'username', label: 'Account', render: (x) => <span className="font-mono text-xs">{x.username}</span> },
                { key: 'account_type', label: 'Type', render: (x) => humanize(x.account_type) },
                { key: 'privilege', label: 'Privilege', render: (x) => humanize(x.privilege) },
                { key: 'mfa_status', label: 'MFA', render: (x) => <StatusBadge value={x.mfa_status} /> },
                { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
                { key: 'last_used_at', label: 'Last used', render: (x) => <span className="text-xs tabular">{fmtRelative(x.last_used_at)}</span> },
              ]} />
            <RelatedList title="Recent access sessions" rows={r.related.sessions} href={() => '/access/sessions'} empty="No remote or privileged sessions recorded."
              columns={[
                { key: 'identity_label', label: 'Identity' },
                { key: 'identity_type', label: 'Type', render: (x) => humanize(x.identity_type) },
                { key: 'source_platform', label: 'Via' },
                { key: 'started_at', label: 'Started', render: (x) => <span className="text-xs tabular">{fmtDateTime(x.started_at)}</span> },
                { key: 'ended_at', label: 'Ended', render: (x) => x.ended_at ? <span className="text-xs tabular">{fmtDateTime(x.ended_at)}</span> : <StatusBadge value="in_progress" label="Active" /> },
              ]} />
          </div>
        ) },
        { key: 'alerts', label: 'Alerts & incidents', hidden: () => !can('threats:read') && !can('incidents:read'), count: (r) => (r.related.alerts?.length ?? 0) + (r.related.incidents?.length ?? 0), render: (r) => (
          <div className="flex flex-col gap-5">
            {can('threats:read') && <RelatedList title="Alerts" rows={r.related.alerts} href={(x) => `/threats/alerts/${x.id}`} empty="No alerts involve this asset."
              columns={[
                { key: 'ref', label: 'Alert', render: (x) => <span className="flex flex-col"><span className="font-medium">{x.title}</span><span className="font-mono text-xs text-muted-foreground">{x.ref} · {humanize(x.category)}</span></span> },
                { key: 'severity', label: 'Severity', render: (x) => <SeverityBadge value={x.severity} /> },
                { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
                { key: 'last_seen', label: 'Last seen', render: (x) => <span className="text-xs tabular">{fmtRelative(x.last_seen)}</span> },
              ]} />}
            {can('incidents:read') && <RelatedList title="Incidents" rows={r.related.incidents} href={(x) => `/incidents/${x.id}`} empty="This asset is not linked to any incident."
              columns={[
                { key: 'ref', label: 'Incident', render: (x) => <span className="flex flex-col"><span className="font-medium">{x.title}</span><span className="font-mono text-xs text-muted-foreground">{x.ref}</span></span> },
                { key: 'severity', label: 'Severity', render: (x) => <SeverityBadge value={x.severity} /> },
                { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
                { key: 'detected_at', label: 'Detected', render: (x) => <span className="text-xs tabular">{fmtDateTime(x.detected_at)}</span> },
              ]} />}
          </div>
        ) },
        { key: 'risks', label: 'Risks & controls', hidden: () => !can('risks:read'), count: (r) => r.related.risks?.length, render: (r) => (
          <div className="flex flex-col gap-5">
            <RelatedList title="Risks" rows={r.related.risks} href={(x) => `/risks/${x.id}`} empty="No risks in the register reference this asset."
              columns={[
                { key: 'ref', label: 'Risk', render: (x) => <span className="flex flex-col"><span className="font-medium">{x.title}</span><span className="font-mono text-xs text-muted-foreground">{x.ref}</span></span> },
                { key: 'rating', label: 'Rating', render: (x) => <SeverityBadge value={x.rating} /> },
                { key: 'score', label: 'Inherent → residual', render: (x) => <span className="tabular text-xs">{x.inherent_score ?? '?'} → {x.residual_score ?? '?'}</span> },
                { key: 'treatment', label: 'Treatment', render: (x) => humanize(x.treatment) },
                { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
              ]} />
            <RelatedList title="Linked tasks & mitigations" rows={(r.related.tasks ?? []).filter((t: any) => ['mitigation', 'remediation', 'corrective_action', 'review'].includes(t.type))} href={(x) => `/tasks/${x.id}`}
              empty="No mitigation or remediation tasks are linked to this asset."
              columns={[
                { key: 'title', label: 'Task', render: (x) => <span className="flex flex-col"><span className="font-medium">{x.title}</span><span className="font-mono text-xs text-muted-foreground">{x.ref} · {humanize(x.type)}</span></span> },
                { key: 'priority', label: 'Priority', render: (x) => <SeverityBadge value={x.priority} /> },
                { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
                { key: 'due_date', label: 'Due', render: (x) => <span className="text-xs tabular">{fmtDate(x.due_date)}</span> },
              ]} />
          </div>
        ) },
        { key: 'backups', label: 'Backups', hidden: () => !can('backups:read'), count: (r) => r.related.backups?.length, render: (r) => (
          <RelatedList title="Backup records" rows={r.related.backups} href={(x) => `/backups/status/${x.id}`} empty="No backups are recorded for this asset. Configuration backup status is unknown, not healthy."
            columns={[
              { key: 'ref', label: 'Backup', render: (x) => <span className="flex flex-col"><span className="font-medium">{humanize(x.backup_type)}</span><span className="font-mono text-xs text-muted-foreground">{x.ref}</span></span> },
              { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
              { key: 'last_success_at', label: 'Last success', render: (x) => <span className="text-xs tabular">{x.last_success_at ? fmtRelative(x.last_success_at) : 'Never'}</span> },
              { key: 'integrity_status', label: 'Integrity', render: (x) => <StatusBadge value={x.integrity_status} /> },
              { key: 'encryption_status', label: 'Encryption', render: (x) => <StatusBadge value={x.encryption_status} /> },
              { key: 'restore_status', label: 'Restore tested', render: (x) => <StatusBadge value={x.restore_status} /> },
            ]} />
        ) },
        { key: 'maintenance', label: 'Maintenance history', count: (r) => r.related.maintenance?.length, render: (r) => (
          <div className="flex flex-col gap-5">
            {can('patches:read') && <RelatedList title="Deployments" rows={r.related.maintenance} href={(x) => `/patches/deployments/${x.id}`} empty="No patch or firmware deployments have targeted this asset."
              columns={[
                { key: 'ref', label: 'Deployment', render: (x) => <span className="flex flex-col"><span className="font-medium">{x.title}</span><span className="font-mono text-xs text-muted-foreground">{x.ref}{x.patch_title ? ` · ${x.patch_title}` : ''}</span></span> },
                { key: 'status', label: 'Deployment', render: (x) => <StatusBadge value={x.status} /> },
                { key: 'target_status', label: 'On this asset', render: (x) => <StatusBadge value={x.target_status} /> },
                { key: 'finished_at', label: 'Finished', render: (x) => <span className="text-xs tabular">{x.finished_at ? fmtDateTime(x.finished_at) : '—'}</span> },
              ]} />}
            {can('tasks:read') && <RelatedList title="Tasks & change work" rows={r.related.tasks} href={(x) => `/tasks/${x.id}`} empty="No tasks reference this asset."
              columns={[
                { key: 'title', label: 'Task', render: (x) => <span className="flex flex-col"><span className="font-medium">{x.title}</span><span className="font-mono text-xs text-muted-foreground">{x.ref} · {humanize(x.type)}</span></span> },
                { key: 'owner_name', label: 'Owner' },
                { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
                { key: 'due_date', label: 'Due', render: (x) => <span className="text-xs tabular">{fmtDate(x.due_date)}</span> },
              ]} />}
            {!can('patches:read') && !can('tasks:read') && <EmptyState title="No access" description="Maintenance history requires access to Patch Management or Tasks." />}
          </div>
        ) },
      ]}
    />
  );
}
