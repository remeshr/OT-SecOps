import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Ban, FlaskConical, History, Pencil, Send, SlidersHorizontal } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, post } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { useInvalidate, useRecord, useResourceList, type RecordResult } from '@/hooks/use-resource';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAuth } from '@/providers/auth-provider';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { Chart } from '@/components/app/charts';
import { EnumSelect } from '@/components/app/pickers';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { EmptyState } from '@/components/app/states';
import { SeverityBadge, SimulatedBadge, StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, CodeBlock, DiffView, Field, Notice } from './common';
import type { RuleRow } from './rules-list';

export default function RuleDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const invalidate = useInvalidate();
  const [dialog, setDialog] = useState<null | 'tune' | 'submit' | 'disable'>(null);
  const current = useRecord<RuleRow>('detection_rules', id);
  useAiRecordContext(current.data ? { type: 'detection_rules', id, label: `${current.data.data.ref} ${current.data.data.name}` } : null);
  const write = can('threats:write');
  const test = useMutation({
    mutationFn: () => post(`/detection-rules/${id}/test`),
    onSuccess: () => { invalidate('detection_rules'); toast.success('Historical replay estimate updated'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <RecordDetail<RuleRow>
        resource="detection_rules" id={id} recordType="detection_rules"
        title={(r) => r.name}
        titleText={(r) => r.name}
        crumbs={(r) => [{ title: r.ref }]}
        eyebrow={(r) => `${humanize(r.category)} · version ${r.version}${r.last_tuned_at ? ` · tuned ${fmtRelative(r.last_tuned_at)}` : ''}`}
        badges={(r) => <><SeverityBadge value={r.severity} /><StatusBadge value={r.status} /><span className="font-mono text-xs text-muted-foreground">v{r.version}</span></>}
        actions={(rec) => write && <RuleActions rec={rec} testing={test.isPending} onTest={() => test.mutate()} onOpen={setDialog} />}
        summary={(rec) => <><RuleDialogs id={id} dialog={dialog} onClose={() => setDialog(null)} /><RuleSummary r={rec.data} /></>}
        tabs={[
          { key: 'logic', label: 'Logic & testing', render: (rec) => <LogicTab r={rec.data} canTest={write && rec.data.status !== 'retired'} testing={test.isPending} onTest={() => test.mutate()} /> },
          { key: 'versions', label: 'Version history', count: (rec) => rec.data.history?.length, render: (rec) => <VersionsTab r={rec.data} /> },
          { key: 'deployments', label: 'Deployment history', count: (rec) => rec.data.deployments?.length, render: (rec) => <DeploymentsTab r={rec.data} /> },
          { key: 'approval', label: 'Approval', hidden: (rec) => !rec.data.approval_id, render: (rec) => <ApprovalPanel approvalId={rec.data.approval_id!} onDecided={() => invalidate('detection_rules')} /> },
          { key: 'alerts', label: 'Alerts raised', count: (rec) => rec.data.alert_count, render: (rec) => <RuleAlerts ruleId={rec.data.id} /> },
        ]}
      />
    </>
  );
}

function RuleActions({ rec, onTest, testing, onOpen }: { rec: RecordResult<RuleRow>; onTest: () => void; testing: boolean; onOpen: (d: 'tune' | 'submit' | 'disable') => void }) {
  const navigate = useNavigate();
  const r = rec.data;
  const tested = r.last_test?.version === r.version;
  const canSubmit = ['draft', 'testing', 'disabled'].includes(r.status);
  return (
    <>
      {r.status !== 'retired' && <Button variant="outline" onClick={onTest} disabled={testing}><FlaskConical className="size-4" />{testing ? 'Replaying…' : 'Run historical replay'}</Button>}
      {r.status !== 'retired' && r.status !== 'pending_approval' && <Button variant="outline" onClick={() => onOpen('tune')}><SlidersHorizontal className="size-4" />Tune logic</Button>}
      {canSubmit && (
        <Button onClick={() => onOpen('submit')} disabled={!tested} title={tested ? undefined : `Run a historical replay for v${r.version} first`}>
          <Send className="size-4" />Submit for approval
        </Button>
      )}
      <Button variant="ghost" mode="icon" aria-label="Edit rule details" onClick={() => navigate(`/threats/rules/${rec.data.id}/edit`)}><Pencil className="size-4" /></Button>
      {!['retired', 'pending_approval'].includes(r.status) && <Button variant="ghost" onClick={() => onOpen('disable')}><Ban className="size-4" />Disable or retire</Button>}
    </>
  );
}

function RuleSummary({ r }: { r: RuleRow }) {
  const tested = r.last_test?.version === r.version;
  return (
    <div className="flex flex-col gap-3">
      {r.status === 'pending_approval' && <Notice tone="info" title={`Version ${r.version} is awaiting approval`}>The rule is activated in the rule catalogue only when an approver with threats:approve signs off (see the Approval tab).</Notice>}
      {['draft', 'testing', 'disabled'].includes(r.status) && !tested && <Notice tone="warn" title={`Version ${r.version} has not been tested`}>Run a historical replay to see how often it would have matched in the last 30 days before submitting it for approval.</Notice>}
      <Panel>
        <div className="flex flex-col gap-4">
          {r.description && <p className="text-sm text-secondary-foreground">{r.description}</p>}
          <FieldList columns={3} items={[
            { label: 'Category', value: humanize(r.category) },
            { label: 'Required data sources', value: <Tags values={r.data_sources} max={6} />, wide: false },
            { label: 'Observed FP rate', value: r.false_positive_rate === null || r.false_positive_rate === undefined ? 'Unknown' : `${r.false_positive_rate}%`, hint: 'Share of closed alerts from this rule marked false positive or benign.' },
            { label: 'Alerts (30 days)', value: fmtNumber(r.alert_count_30d) },
            { label: 'Last deployed', value: r.last_deployed_at ? `${fmtDateTime(r.last_deployed_at)} (${fmtRelative(r.last_deployed_at)})` : 'Never deployed' },
            { label: 'Last tuned', value: r.last_tuned_at ? fmtDateTime(r.last_tuned_at) : 'Never' },
          ]} />
        </div>
      </Panel>
    </div>
  );
}

function LogicTab({ r, canTest, testing, onTest }: { r: RuleRow; canTest: boolean; testing: boolean; onTest: () => void }) {
  const t = r.last_test;
  const stale = t && t.version !== r.version;
  return (
    <div className="flex flex-col gap-5">
      <Panel title={`Detection logic — v${r.version}`}><CodeBlock label="Detection logic">{r.logic}</CodeBlock></Panel>
      <Panel title={<span className="inline-flex items-center gap-2"><FlaskConical className="size-4 text-primary" />Historical replay estimate</span>}
        description="Deterministic estimate over alerts stored in OT Security Operations for the last 30 days (and unusual flows for protocol and policy rules). It does not re-run the logic against raw traffic."
        actions={canTest && <Button size="sm" variant="outline" onClick={onTest} disabled={testing}>{testing ? 'Replaying…' : t ? 'Re-run' : 'Run replay'}</Button>}>
        {!t ? <EmptyState icon={<FlaskConical />} title="Not tested yet" description="Run a replay to estimate match volume, affected assets and observed false-positive rate." className="py-8" /> : (
          <div className="flex flex-col gap-4">
            {stale && <Notice tone="warn">This result is for v{t.version}; the rule is now v{r.version}. Re-run the replay before submitting.</Notice>}
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              <Stat label="Estimated matches (30d)" value={fmtNumber(t.estimatedMatches)} hint={t.basis === 'rule' ? 'Alerts previously raised by this rule' : 'Category-level estimate'} />
              <Stat label="Affected assets" value={fmtNumber(t.affectedAssets)} hint={`${t.sites} site(s)`} />
              <Stat label="Observed false positives" value={t.observedFalsePositiveRate === null ? 'Unknown' : `${t.observedFalsePositiveRate}%`} hint={`${t.closedSample} closed alert(s) sampled`} />
              <Stat label="Unusual flows (30d)" value={t.unusualFlows === null ? 'n/a' : fmtNumber(t.unusualFlows)} hint={t.unusualFlows === null ? 'Not applicable to this category' : 'Flows flagged unusual'} />
            </div>
            <Chart type="bar" height={200} ariaLabel="Daily matches over the last 30 days"
              series={[{ name: 'Same category', data: t.daily.map((d: any) => d.category) }, { name: 'This rule', data: t.daily.map((d: any) => d.rule) }]}
              options={{ xaxis: { categories: t.daily.map((d: any) => fmtDate(d.day).slice(0, 6)), labels: { rotate: 0, hideOverlappingLabels: true } }, legend: { position: 'top' }, plotOptions: { bar: { columnWidth: '60%' } } }} />
            {t.missingSources?.length > 0 && (
              <Notice tone="warn" title="Data source coverage gap">
                No recent data was received from: {t.missingSources.join(', ')}. Matches that depend on these sources cannot be estimated and may be missed once deployed.
              </Notice>
            )}
            <p className="text-xs text-muted-foreground">{t.label}: {t.note} Tested by {t.testedBy} {fmtRelative(t.testedAt)} (v{t.version}).</p>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold text-mono tabular mt-0.5">{value}</div>
      {hint && <div className="text-[0.6875rem] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function VersionsTab({ r }: { r: RuleRow }) {
  const versions = useMemo(() => [
    ...(r.history ?? []).map((h: any) => ({ version: h.version, logic: h.logic, at: h.changedAt, by: h.changedBy, note: h.note })),
    { version: r.version, logic: r.logic, at: r.last_tuned_at ?? r.updated_at, by: null, note: 'Current version' },
  ].sort((a, b) => b.version - a.version), [r]);
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  useEffect(() => { setB(String(versions[0]?.version)); setA(String(versions[1]?.version ?? versions[0]?.version)); }, [versions]);
  const va = versions.find((v) => String(v.version) === a), vb = versions.find((v) => String(v.version) === b);
  const opts = versions.map((v) => ({ value: String(v.version), label: `v${v.version}${v.version === r.version ? ' (current)' : ''}` }));
  return (
    <div className="flex flex-col gap-5">
      <Panel title={<span className="inline-flex items-center gap-2"><History className="size-4" />Compare versions</span>}>
        {versions.length < 2 ? <p className="text-sm text-muted-foreground">Only one version exists. Tuning the logic creates a new version.</p> : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="From" htmlFor="v-from" className="w-40"><EnumSelect id="v-from" value={a} onChange={setA} options={opts} /></Field>
              <Field label="To" htmlFor="v-to" className="w-40"><EnumSelect id="v-to" value={b} onChange={setB} options={opts} /></Field>
            </div>
            {va && vb && <DiffView before={va.logic} after={vb.logic} beforeLabel={`v${va.version}`} afterLabel={`v${vb.version}`} />}
          </div>
        )}
      </Panel>
      <RelatedList title="Versions" rows={versions.map((v) => ({ ...v, id: String(v.version) }))} columns={[
        { key: 'version', label: 'Version', render: (v) => <span className="font-mono">v{v.version}</span> },
        { key: 'at', label: 'Superseded / tuned', render: (v) => fmtDateTime(v.at) },
        { key: 'by', label: 'Changed by', render: (v) => v.by ?? '—' },
        { key: 'note', label: 'Tuning note', render: (v) => v.note ?? <span className="text-muted-foreground">No note</span> },
      ]} />
    </div>
  );
}

function DeploymentsTab({ r }: { r: RuleRow }) {
  const rows = [...(r.deployments ?? [])].reverse().map((d: any, i: number) => ({ ...d, id: String(i) }));
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="neutral">Deployment activates the approved version in the OT Security Operations rule catalogue. Distribution to connected detection sensors is performed by those integrations{rows.some((d) => d.simulated) ? '; in this demonstration organisation it is simulated' : ''}.</Notice>
      <RelatedList title="Deployment history" rows={rows} empty="This rule has never been deployed." columns={[
        { key: 'version', label: 'Version', render: (d) => <span className="font-mono">v{d.version}</span> },
        { key: 'deployedAt', label: 'Deployed', render: (d) => fmtDateTime(d.deployedAt, undefined, true) },
        { key: 'approvalRef', label: 'Approval', render: (d) => <span className="font-mono text-xs">{d.approvalRef}</span> },
        { key: 'approvedBy', label: 'Approved by', render: (d) => d.approvedBy ?? '—' },
        { key: 'target', label: 'Target', render: (d) => <span className="inline-flex items-center gap-1.5">{d.target}{d.simulated && <SimulatedBadge />}</span> },
      ]} />
    </div>
  );
}

function RuleAlerts({ ruleId }: { ruleId: string }) {
  const list = useResourceList<any>('alerts', { filters: { rule_id: [ruleId] }, sort: '-last_seen', pageSize: 25 });
  return (
    <RelatedList title="Most recent alerts from this rule" rows={list.data?.data} href={(a) => `/threats/alerts/${a.id}`} empty={list.isLoading ? 'Loading…' : 'This rule has not raised any alerts in your scope.'}
      columns={[
        { key: 'ref', label: 'Alert', render: (a) => <span className="font-mono text-xs">{a.ref}</span> },
        { key: 'title', label: 'Title' }, { key: 'severity', label: 'Severity', render: (a) => <SeverityBadge value={a.severity} /> },
        { key: 'status', label: 'Status', render: (a) => <StatusBadge value={a.status} /> },
        { key: 'outcome', label: 'Outcome', render: (a) => a.outcome ? humanize(a.outcome) : '—' },
        { key: 'last_seen', label: 'Last seen', render: (a) => fmtRelative(a.last_seen) },
      ]} />
  );
}

function RuleDialogs({ id, dialog, onClose }: { id: string; dialog: null | 'tune' | 'submit' | 'disable'; onClose: () => void }) {
  const invalidate = useInvalidate();
  const rec = useRecord<RuleRow>('detection_rules', id);
  const r = rec.data?.data;
  const [logic, setLogic] = useState('');
  const [note, setNote] = useState('');
  const [summary, setSummary] = useState('');
  const [reason, setReason] = useState('');
  const [retire, setRetire] = useState(false);
  useEffect(() => { if (dialog) { setLogic(r?.logic ?? ''); setNote(''); setSummary(''); setReason(''); setRetire(false); } }, [dialog, r?.logic]);
  return (
    <>
      <ActionPanel wide open={dialog === 'tune'} onOpenChange={(o) => !o && onClose()} title="Tune detection logic" submitLabel="Save as new version"
        disabled={!r || logic.trim() === r.logic || note.trim().length < 3}
        description={r?.status === 'active' ? 'Saving creates a new version. The active version stays recorded in history, and the new version must be tested and approved before activation.' : 'Saving creates a new version that must be tested and approved before activation.'}
        onSubmit={async () => { await post(`/detection-rules/${id}/tune`, { logic, note }); invalidate('detection_rules'); toast.success('New version saved — run a historical replay next'); }}>
        <Field label="Detection logic" htmlFor="tune-logic" required><Textarea id="tune-logic" rows={10} className="font-mono text-xs" value={logic} onChange={(e) => setLogic(e.target.value)} /></Field>
        {r && logic !== r.logic && <DiffView before={r.logic} after={logic} beforeLabel={`v${r.version}`} afterLabel="new version" />}
        <Field label="Tuning note" htmlFor="tune-note" required help="What changed and why (e.g. “Excluded historian polling from EWS-02 after 12 false positives”)."><Textarea id="tune-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </ActionPanel>
      <ActionPanel open={dialog === 'submit'} onOpenChange={(o) => !o && onClose()} title={`Submit v${r?.version ?? ''} for approval`} submitLabel="Submit for approval"
        description="An approver with threats:approve reviews the exact version and logic. Any later change to the logic invalidates the approval."
        onSubmit={async () => { await post(`/detection-rules/${id}/submit`, { summary: summary || undefined }); invalidate('detection_rules'); toast.success('Submitted for approval'); }}>
        {r?.last_test && <Notice tone="info">Replay estimate: {r.last_test.estimatedMatches} matches in 30 days ({r.last_test.basis} basis){r.last_test.missingSources?.length ? ` · coverage gap: ${r.last_test.missingSources.join(', ')}` : ''}.</Notice>}
        <Field label="Note for the approver (optional)" htmlFor="submit-summary"><Textarea id="submit-summary" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
      </ActionPanel>
      <ActionPanel open={dialog === 'disable'} onOpenChange={(o) => !o && onClose()} title="Disable or retire rule" destructive submitLabel={retire ? 'Retire rule' : 'Disable rule'} disabled={reason.trim().length < 5}
        description="Disabled rules can be re-submitted later. Retired rules are kept for history only."
        onSubmit={async () => { await post(`/detection-rules/${id}/disable`, { reason, retire }); invalidate('detection_rules'); toast.success(retire ? 'Rule retired' : 'Rule disabled'); }}>
        <Field label="Reason" htmlFor="dis-reason" required><Textarea id="dis-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">Retire permanently<Switch checked={retire} onCheckedChange={setRetire} aria-label="Retire permanently" /></label>
      </ActionPanel>
    </>
  );
}
