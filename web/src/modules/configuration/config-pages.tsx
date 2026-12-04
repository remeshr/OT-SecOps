import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, FileCode2, GitCompareArrows, History, Plus, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAction, useRecord, type RecordResult } from '@/hooks/use-resource';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { type FormField } from '@/components/app/record-form';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import { EnumSelect, RefSelect } from '@/components/app/pickers';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { BoolBadge, ScoreBar, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, KPI_GRID, Notice } from '../vulnerabilities/kit';
import { DiffViewer } from './diff-viewer';
import { AuthorisationBadge, CheckResult, DriftBadge, useCreateRedirect, type ConfigItemRow } from './shared';

export const CONFIG_COLUMNS: ColumnSpec<ConfigItemRow>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Configuration', kind: 'title', width: 280, sub: (r) => `${r.asset_name} · ${humanize(r.config_type)}` },
  { key: 'asset_name', label: 'Asset', width: 170, render: (r) => <Link to={`/assets/${r.asset_id}`} onClick={(e) => e.stopPropagation()} className="hover:text-primary">{r.asset_name}</Link> },
  { key: 'criticality', label: 'Asset criticality', kind: 'severity', width: 130 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'current_version', label: 'Version', width: 90, align: 'right', render: (r) => <span className="tabular">v{r.current_version}</span> },
  { key: 'collection_source', label: 'Collection source', width: 200 },
  { key: 'last_collected_at', label: 'Last collected', kind: 'relative', width: 130 },
  { key: 'baseline_name', label: 'Baseline', width: 200, render: (r) => r.baseline_name ?? <span className="text-warning text-xs">No baseline assigned</span> },
  { key: 'drift_status', label: 'Drift', width: 120, render: (r) => <DriftBadge value={r.drift_status} /> },
  { key: 'compliance_score', label: 'Compliance', width: 140, sortable: true, render: (r) => <ScoreBar value={r.compliance_score} /> },
  { key: 'backup_available', label: 'Backup', width: 110, render: (r) => <BoolBadge value={r.backup_available} yes="Available" no="None" /> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150, hidden: true },
  { key: 'config_type', label: 'Type', kind: 'status', width: 140, hidden: true },
];

const FORM: FormField[] = [
  { key: 'name', required: true, wide: true }, { key: 'asset_id', label: 'Asset', required: true }, { key: 'config_type', required: true },
  { key: 'collection_source', required: true, placeholder: 'e.g. Vendor tool export (read-only), backup system' }, { key: 'baseline_id', label: 'Baseline' },
  { key: 'owner_id', label: 'Owner' }, { key: 'backup_available' }, { key: 'restore_procedure', wide: true, help: 'Reference to the documented restore procedure (document ID or link).' },
];

const SECTIONS: FormSectionSpec[] = [
  { title: 'Identity', description: 'What is being versioned and on which asset.', fields: ['name', 'asset_id', 'config_type'] },
  { title: 'Collection & baseline', description: 'Configurations are collected read-only; the baseline drives drift and compliance evaluation.', fields: ['collection_source', 'baseline_id', 'owner_id'] },
  { title: 'Backup & restore', description: 'Restores are always executed manually after approval.', fields: ['backup_available', 'restore_procedure'] },
];

/** Create / edit page for a configuration item (routes /configuration/new and /configuration/:id/edit). */
export function ConfigFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const prefill = Object.fromEntries(['asset_id', 'baseline_id', 'config_type', 'name'].filter((k) => params.get(k)).map((k) => [k, params.get(k)]));
  return (
    <RecordFormPage resource="config_items" fields={FORM} id={id} sections={SECTIONS}
      title={id ? undefined : 'Register configuration'}
      description={id ? 'Changes are validated on the server and recorded in the audit log.' : 'Register a device, controller, network or host configuration for version control. Collection stays read-only.'}
      initial={id ? undefined : { config_type: 'device_config', ...prefill }}
      submitLabel={id ? 'Save changes' : 'Register configuration'}
      backTo={id ? `/configuration/${id}` : '/configuration'}
      crumbs={[{ title: id ? 'Edit' : 'Register' }]}
      onSaved={(row) => navigate(`/configuration/${row?.id ?? id}`)} />
  );
}

export function ConfigInventoryPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const redirect = useCreateRedirect('/configuration/new');
  const s = useQuery({ queryKey: ['r', 'config_items', 'summary'], queryFn: () => get<any>('/config/summary'), enabled: !redirect }).data;
  if (redirect) return redirect;
  return (
    <Page title="Configuration Inventory" description="Versioned device, controller, network and host configurations with collection source, baseline drift, compliance and backup availability. Collection is read-only."
      actions={can('config:write') && <Button onClick={() => navigate('/configuration/new')}><Plus className="size-4" />Register configuration</Button>}>
      <div className={KPI_GRID}>
        <KpiCard index={0} label="Tracked configurations" value={s?.total} icon={<FileCode2 />} definition="Configuration items under version control in your site scope." />
        <KpiCard index={1} label="Drifted" value={s?.drifted} tone={s?.drifted ? 'bad' : 'neutral'} icon={<GitCompareArrows />} definition="Items whose latest collected version deviates from the assigned baseline." href={`/configuration?f=${encodeURIComponent(JSON.stringify({ drift_status: ['drifted'] }))}`} />
        <KpiCard index={2} label="Drift unknown" value={s?.unknown} tone={s?.unknown ? 'warn' : 'neutral'} icon={<ShieldAlert />} definition="Items not evaluated against a baseline — unknown is not compliant." href={`/configuration?f=${encodeURIComponent(JSON.stringify({ drift_status: ['unknown'] }))}`} />
        <KpiCard index={3} label="Unreviewed changes" value={s?.changes?.unreviewed} tone={s?.changes?.unreviewed ? 'warn' : 'neutral'} icon={<History />} definition="Detected configuration changes not yet reviewed for authorisation." href="/configuration/changes" />
        <KpiCard index={4} label="Unauthorised changes" value={s?.changes?.unauthorised} tone={s?.changes?.unauthorised ? 'bad' : 'neutral'} icon={<ShieldAlert />} definition="Changes marked unauthorised (no approved change request)." href={`/configuration/changes?f=${encodeURIComponent(JSON.stringify({ authorised: ['unauthorised'] }))}`} />
        <KpiCard index={5} label="Average compliance" value={s?.avg_compliance} unit="%" icon={<ShieldCheck />} definition="Mean of per-item compliance scores (passed rules / evaluated rules). Items without evaluation are excluded." href="/configuration/compliance" />
      </div>
      <ResourceTable<ConfigItemRow> resource="config_items" columns={CONFIG_COLUMNS} defaultSort="-last_collected_at" rowHref={(r) => `/configuration/${r.id}`} exportTitle="Configuration inventory"
        filters={[{ key: 'drift_status' }, { key: 'config_type' }, { key: 'site_id', label: 'Site' }, { key: 'baseline_id', label: 'Baseline' }, { key: 'criticality' }, { key: 'backup_available' }, { key: 'collection_source', kind: 'enum', facet: true }, { key: 'owner_id', label: 'Owner' }, { key: 'last_collected_at', kind: 'daterange' }]}
        searchPlaceholder="Search configuration, asset…"
        rowActions={(r) => [{ label: 'Compare versions', icon: GitCompareArrows, onSelect: () => navigate(`/configuration/${r.id}?tab=compare`) }, { label: 'Open asset', onSelect: () => navigate(`/assets/${r.asset_id}`) }]}
        emptyState={<EmptyState icon={<FileCode2 />} title="No configurations tracked" description="Configurations are collected read-only from vendor tools, backup systems or connectors, or registered manually." />} />
    </Page>
  );
}

function VersionViewer({ itemId, version, open, onOpenChange }: { itemId: string; version: number | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const v = useQuery({ queryKey: ['r', 'config_items', 'version', itemId, version], queryFn: () => get<any>(`/config/items/${itemId}/versions/${version}`), enabled: open && !!version });
  return (
    <ActionPanel wide open={open} onOpenChange={onOpenChange} title={`Version ${version}`} description={v.data ? `${fmtDateTime(v.data.collected_at)} · ${v.data.source} · SHA-256 ${String(v.data.sha256).slice(0, 16)}…` : 'Loading…'} onSubmit={() => onOpenChange(false)} submitLabel="Done">
      <p className="text-[0.6875rem] text-muted-foreground">Sensitive values are masked (••••••). Viewing is recorded in the audit log.</p>
      <pre className="max-h-[60vh] max-w-full overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap">{v.data?.content ?? ''}</pre>
    </ActionPanel>
  );
}

function RestorePanel({ item, versions, open, onOpenChange }: { item: ConfigItemRow; versions: any[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [s, setS] = useState<{ version: number | null; reason: string; window_id: string | null }>({ version: null, reason: '', window_id: null });
  const act = useAction(`/config/items/${item.id}/restore-request`, { invalidate: ['config_items', 'change_requests'], success: (r: any) => `Restore request ${r.ref} submitted with change ${r.changeRef}`, onSuccess: () => { onOpenChange(false); setS({ version: null, reason: '', window_id: null }); } });
  const older = versions.filter((v) => v.version !== item.current_version);
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Request restore of ${item.name}`} wide
      description="Creates a change request (type restore) and a configuration-restore approval. OT Security Operations never writes configuration to devices: once approved, a guided manual task is created for an authorised engineer."
      onSubmit={() => act.mutate(s)} pending={act.isPending} disabled={!s.version || s.reason.trim().length < 10} submitLabel="Submit restore request">
      <Field label="Version to restore" htmlFor="rs-v" required><EnumSelect id="rs-v" value={s.version ? String(s.version) : null} onChange={(v) => setS({ ...s, version: v ? Number(v) : null })} options={older.map((v) => ({ value: String(v.version), label: `v${v.version} · ${fmtDateTime(v.collected_at)} · ${v.change_summary ?? v.source}` }))} /></Field>
      <Field label="Reason" htmlFor="rs-r" required><Textarea id="rs-r" rows={3} value={s.reason} onChange={(e) => setS({ ...s, reason: e.target.value })} placeholder="e.g. Revert unauthorised change CHG-00012 that enabled the web server" /></Field>
      <Field label="Maintenance window" htmlFor="rs-w"><RefSelect id="rs-w" resource="maintenance_windows" value={s.window_id} onChange={(v) => setS({ ...s, window_id: v })} filters={{ kind: ['maintenance'], site_id: item.site_id ? [item.site_id] : undefined }} placeholder="Optional — recommended" /></Field>
      <FieldList columns={1} items={[{ label: 'Restore procedure reference', value: item.restore_procedure ?? <span className="text-warning">Not recorded — add one before the restore</span> }, { label: 'Backup available', value: <BoolBadge value={item.backup_available} /> }]} />
    </ActionPanel>
  );
}

function RestoreTab({ item }: { item: ConfigItemRow }) {
  const { can } = useAuth();
  const list = useQuery({ queryKey: ['r', 'config_items', 'restores', item.id], queryFn: () => get<any[]>(`/config/items/${item.id}/restore-requests`) });
  const [complete, setComplete] = useState<any>(null);
  const [ev, setEv] = useState('');
  const done = useAction(`/config/restore-requests/${complete?.id}/complete`, { invalidate: ['config_items'], success: 'Manual restore recorded as completed', onSuccess: () => { setComplete(null); list.refetch(); } });
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info" title="Restores are executed manually">After approval a guided manual task is created (with a checklist). Record completion here with verification evidence once the engineer has restored the device and re-collected its configuration.</Notice>
      {!list.data?.length ? <Panel title="Restore requests"><p className="text-sm text-muted-foreground">{list.isLoading ? 'Loading…' : 'No restore requests.'}</p></Panel> : list.data.map((r) => (
        <Panel key={r.id} title={`${r.ref} · restore to v${r.version}`} actions={<StatusBadge value={r.status === 'approved_manual' ? 'action_planned' : r.status} label={r.status === 'approved_manual' ? 'Approved — manual task' : humanize(r.status)} />}>
          <FieldList items={[
            { label: 'Reason', value: r.reason, wide: true }, { label: 'Requested', value: `${r.requested_by_name ?? 'Unknown'} · ${fmtRelative(r.created_at)}` },
            { label: 'Change request', value: r.change_ref ? `${r.change_ref} · ${humanize(r.change_status)}` : null }, { label: 'Window', value: r.window_title },
            { label: 'Manual task', value: r.task_ref ? `${r.task_ref} · ${humanize(r.task_status)}` : null }, { label: 'Version hash', value: <span className="font-mono text-xs">{String(r.version_sha256).slice(0, 16)}…</span> },
          ]} />
          {r.status === 'approved_manual' && can('config:execute') && complete?.id !== r.id && <Button size="sm" className="mt-3 w-full sm:w-auto" onClick={() => { setEv(''); setComplete(r); }}><ShieldCheck className="size-3.5" />Record manual restore completed</Button>}
          <ActionPanel className="mt-3" open={complete?.id === r.id} onOpenChange={(o) => !o && setComplete(null)} title={`Complete ${r.ref}`} onSubmit={() => done.mutate({ evidence: ev })} pending={done.isPending} disabled={ev.trim().length < 10} submitLabel="Record completion">
            <Field label="Verification evidence (required)" htmlFor="rc-ev" help="e.g. Re-collected configuration hash matches the approved version; device in normal operation; operator acceptance."><Textarea id="rc-ev" rows={4} value={ev} onChange={(e) => setEv(e.target.value)} /></Field>
          </ActionPanel>
          {r.approval_id && <div className="mt-4"><ApprovalPanel approvalId={r.approval_id} compact onDecided={() => list.refetch()} /></div>}
        </Panel>
      ))}
    </div>
  );
}

export function ConfigDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const rec = useRecord<ConfigItemRow>('config_items', id);
  useAiRecordContext(rec.data ? { type: 'config_items', id, label: `${rec.data.data.ref} ${rec.data.data.name}` } : null);
  const [view, setView] = useState<number | null>(null);
  const [restore, setRestore] = useState(false);
  const navigate = useNavigate();
  return (
    <>
      <RecordDetail<ConfigItemRow> resource="config_items" id={id} title={(c) => c.name} crumbs={(c) => [{ title: c.ref }]}
        eyebrow={(c) => <span className="text-xs">{c.ref} · <Link to={`/assets/${c.asset_id}`} className="hover:text-primary">{c.asset_name}</Link> · {humanize(c.config_type)} · v{c.current_version}</span>}
        badges={(c) => <><DriftBadge value={c.drift_status} /><SeverityBadge value={c.criticality} prefix="Asset" /></>}
        lastObserved={(c) => c.last_collected_at} status={(c) => <DriftBadge value={c.drift_status} />}
        actions={(r) => <>
          {can('config:write') && <Button variant="outline" onClick={() => navigate(`/configuration/${id}/edit`)}>Edit</Button>}
          {can('config:write') && <Button onClick={() => setRestore(true)} disabled={restore || (r.related.versions?.length ?? 0) < 2}><RotateCcw className="size-4" />Request restore</Button>}
        </>}
        summary={(r) => <>
          <RestorePanel item={r.data} versions={r.related.versions ?? []} open={restore} onOpenChange={setRestore} />
          {r.data.drift_status === 'unknown' && <Notice tone="warn" title="Drift unknown">This configuration has not been evaluated against a baseline. Unknown is not compliant.</Notice>}
        </>}
        tabs={[
          { key: 'overview', label: 'Overview', render: (r) => (
            <div className="grid gap-5 lg:grid-cols-2">
              <Panel title="Collection">
                <FieldList items={[{ label: 'Collection source', value: r.data.collection_source }, { label: 'Last collected', value: r.data.last_collected_at ? `${fmtDateTime(r.data.last_collected_at)} (${fmtRelative(r.data.last_collected_at)})` : <span className="text-warning">Never</span> },
                  { label: 'Current version', value: `v${r.data.current_version}` }, { label: 'Versions stored', value: r.related.versions?.length ?? 0 }]} />
              </Panel>
              <Panel title="Baseline & backup">
                <FieldList items={[{ label: 'Baseline', value: r.related.baseline ? <Link to={`/configuration/baselines/${r.related.baseline.id}`} className="hover:text-primary">{r.related.baseline.name} v{r.related.baseline.version}</Link> : <span className="text-warning">Not assigned</span> },
                  { label: 'Compliance', value: <ScoreBar value={r.data.compliance_score} /> }, { label: 'Backup available', value: <BoolBadge value={r.data.backup_available} /> },
                  { label: 'Restore procedure', value: r.data.restore_procedure, wide: true }]} />
              </Panel>
            </div>
          ) },
          { key: 'versions', label: 'Versions', count: (r) => r.related.versions?.length, render: (r) => (
            <div className="flex flex-col gap-4 min-w-0">
            <VersionViewer itemId={id} version={view} open={view !== null} onOpenChange={(o) => !o && setView(null)} />
            <RelatedList rows={r.related.versions} empty="No versions collected."
              columns={[{ key: 'version', label: 'Version', render: (v) => <span className="tabular font-medium">v{v.version}{v.version === r.data.current_version ? ' (current)' : ''}</span> },
                { key: 'collected_at', label: 'Collected', render: (v) => fmtDateTime(v.collected_at) }, { key: 'source', label: 'Source' }, { key: 'change_summary', label: 'Change summary' },
                { key: 'sha256', label: 'SHA-256', render: (v) => <span className="font-mono text-xs">{String(v.sha256).slice(0, 12)}…</span> },
                { key: 'actions', label: '', render: (v) => <Button size="sm" variant="ghost" onClick={() => setView(v.version)} aria-label={`View version ${v.version}`}><Eye className="size-3.5" />View</Button> }]} />
            </div>
          ) },
          { key: 'compare', label: 'Compare', render: (r) => <Panel title="Compare versions" description="Drift vs the previous version. Choose any two versions for a line-by-line comparison."><DiffViewer itemId={id} versions={r.related.versions ?? []} current={r.data.current_version} /></Panel> },
          { key: 'checks', label: 'Baseline checks', count: (r) => r.related.checks?.length, render: (r) => <ChecksTab r={r} /> },
          { key: 'changes', label: 'Changes', count: (r) => r.related.changes?.length, render: (r) => (
            <RelatedList rows={r.related.changes} href={(c) => `/configuration/changes?q=${encodeURIComponent(c.ref)}`} empty="No changes detected."
              columns={[{ key: 'ref', label: 'Change', className: 'font-mono text-xs' }, { key: 'summary', label: 'Summary' }, { key: 'versions', label: 'Versions', render: (c) => `v${c.from_version ?? '?'} → v${c.to_version}` },
                { key: 'detected_at', label: 'Detected', render: (c) => fmtDateTime(c.detected_at) }, { key: 'authorised', label: 'Authorisation', render: (c) => <AuthorisationBadge value={c.authorised} /> },
                { key: 'change_ref', label: 'Change request', className: 'font-mono text-xs' }, { key: 'status', label: 'Review', render: (c) => <StatusBadge value={c.status} /> }]} />
          ) },
          { key: 'restore', label: 'Restore requests', render: (r) => <RestoreTab item={r.data} /> },
        ]}
      />
    </>
  );
}

function ChecksTab({ r }: { r: RecordResult<ConfigItemRow> }) {
  const rules: any[] = r.related.baseline?.rules ?? [];
  const checks: any[] = r.related.checks ?? [];
  if (!r.related.baseline) return <Notice tone="warn" title="No baseline assigned">Assign a baseline to evaluate this configuration. Until then, compliance is not evaluated.</Notice>;
  const rows = rules.map((rule) => ({ ...rule, check: checks.find((c) => c.rule_id === rule.id) }));
  return (
    <RelatedList title={`${r.related.baseline.name} v${r.related.baseline.version}`} rows={rows} empty="The baseline has no rules."
      columns={[{ key: 'id', label: 'Rule', className: 'font-mono text-xs' }, { key: 'title', label: 'Requirement' }, { key: 'expected', label: 'Expected', className: 'text-xs' },
        { key: 'severity', label: 'Severity', render: (x) => <SeverityBadge value={x.severity} /> }, { key: 'result', label: 'Result', render: (x) => <CheckResult value={x.check?.result ?? 'not_evaluated'} /> },
        { key: 'evidence', label: 'Evidence', render: (x) => <span className="text-xs text-secondary-foreground line-clamp-2" title={x.check?.evidence}>{x.check?.evidence ?? 'No evidence collected'}</span> },
        { key: 'checked_at', label: 'Checked', render: (x) => x.check ? fmtRelative(x.check.checked_at) : '—' }]} />
  );
}
