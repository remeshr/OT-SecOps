import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, Play, Plus, Radar, Send, Upload } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useAction, useRecord, type RecordResult } from '@/hooks/use-resource';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { Page } from '@/components/app/page';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill, SafetyBadge, SeverityBadge, SimulatedBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ActionPanel, Field, Notice, ProblemList } from './kit';

interface JobRow {
  id: string; ref: string; name: string; method: string; policy_id?: string; policy_name?: string; site_id?: string; site_name?: string; target_scope?: string; exclusions?: string;
  window_id?: string; window_title?: string; approval_status?: string; approval_id?: string; status: string; requested_by_name?: string; result_summary?: Record<string, any>;
  started_at?: string; finished_at?: string; created_at: string; updated_at: string;
}

const METHOD_LABEL: Record<string, string> = { connector: 'Connector-based', import: 'Imported findings', active: 'Active (authorised)' };
export const MethodBadge = ({ m }: { m: string }) => <Pill tone={m === 'active' ? 'warn' : 'brand'} icon={<Radar aria-hidden />}>{METHOD_LABEL[m] ?? humanize(m)}</Pill>;

function ResultSummary({ s }: { s?: Record<string, any> }) {
  if (!s || !Object.keys(s).length) return <span className="text-muted-foreground">—</span>;
  if (s.cancelled) return <span className="text-xs text-muted-foreground">Cancelled: {s.cancelReason}</span>;
  if (s.error) return <span className="text-xs text-danger">{s.error}</span>;
  const parts = Object.entries(s).filter(([k, v]) => typeof v === 'number' && !['simulated'].includes(k)).slice(0, 4).map(([k, v]) => `${humanize(k.replace(/([A-Z])/g, '_$1').toLowerCase())}: ${v}`);
  return <span className="inline-flex items-center gap-1.5 text-xs">{s.simulated && <SimulatedBadge />}<span className="truncate">{parts.join(' · ')}</span></span>;
}

const COLUMNS: ColumnSpec<JobRow>[] = [
  { key: 'ref', label: 'Job', kind: 'mono', width: 100 },
  { key: 'name', label: 'Assessment', kind: 'title', width: 300, sub: (r) => r.target_scope ?? 'No scope defined' },
  { key: 'method', label: 'Method', width: 170, render: (r) => <MethodBadge m={r.method} /> },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'status', label: 'Status', kind: 'status', width: 150 },
  { key: 'approval_status', label: 'Approval', width: 120, render: (r) => r.method === 'active' ? <StatusBadge value={r.approval_status ?? 'not_requested'} /> : <span className="text-xs text-muted-foreground">Not required</span> },
  { key: 'window_title', label: 'Maintenance window', width: 220 },
  { key: 'result_summary', label: 'Result summary', width: 260, render: (r) => <ResultSummary s={r.result_summary} /> },
  { key: 'policy_name', label: 'Policy', width: 220, hidden: true },
  { key: 'exclusions', label: 'Exclusions', width: 220, hidden: true },
  { key: 'requested_by_name', label: 'Requested by', kind: 'user', width: 150 },
  { key: 'finished_at', label: 'Finished', kind: 'datetime', width: 150, hidden: true },
  { key: 'created_at', label: 'Created', kind: 'relative', width: 120 },
];

export function AssessmentsListPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <Page title="Assessment Jobs" description="Connector syncs, imported results and explicitly authorised active assessments. OT Security Operations never scans on its own: active work requires an approved policy, approval and a maintenance window."
      actions={can('vulns:write') && <Button onClick={() => navigate('/vulnerabilities/assessments/new')}><Plus className="size-4" />Plan assessment</Button>}>
      <ResourceTable<JobRow> resource="assessment_jobs" columns={COLUMNS} defaultSort="-created_at" rowHref={(r) => `/vulnerabilities/assessments/${r.id}`}
        filters={[{ key: 'method' }, { key: 'status' }, { key: 'approval_status' }, { key: 'site_id', label: 'Site' }, { key: 'policy_id', label: 'Policy' }]}
        searchPlaceholder="Search job, name…" exportTitle="Assessment jobs"
        emptyState={<EmptyState icon={<Radar />} title="No assessment jobs" description="Plan a connector sync, an import or an authorised active assessment."
          action={can('vulns:write') && <Button onClick={() => navigate('/vulnerabilities/assessments/new')}><Plus className="size-4" />Plan assessment</Button>} />} />
    </Page>
  );
}

function TargetsPanel({ job }: { job: JobRow }) {
  const t = useQuery({ queryKey: ['r', 'assessment_jobs', 'targets', job.id, job.updated_at], queryFn: () => get<any>(`/assessment-jobs/${job.id}/targets`) });
  const d = t.data;
  return (
    <div className="flex flex-col gap-5">
      {job.status === 'draft' && d && (
        <Panel title="Pre-submission checks">
          <ProblemList problems={d.problems} okText="Policy, scope, exclusions and maintenance window checks pass." />
        </Panel>
      )}
      <RelatedList title={`Resolved targets (${d?.targets?.length ?? 0})`} rows={d?.targets} href={(a) => `/assets/${a.id}`}
        empty={t.isLoading ? 'Resolving scope…' : 'The scope does not resolve to any inventoried asset.'}
        columns={[
          { key: 'ref', label: 'Asset ID', className: 'font-mono text-xs' },
          { key: 'name', label: 'Asset', render: (a) => <span className="inline-flex items-center gap-1.5">{a.name}<SafetyBadge value={a.safety_relevant} /></span> },
          { key: 'category_name', label: 'Category' }, { key: 'zone_name', label: 'Zone' },
          { key: 'criticality', label: 'Criticality', render: (a) => <SeverityBadge value={a.criticality} /> },
          { key: 'blocked', label: 'Policy', render: (a) => a.blocked ? <StatusBadge value="blocked" label="Excluded by policy" /> : <StatusBadge value="approved" label="In scope" /> },
        ]} />
      {d?.policy && (
        <Panel title={`Policy: ${d.policy.name}`}>
          <FieldList items={[
            { label: 'Allowed methods', value: d.policy.allowed_methods.map(humanize).join(', ') },
            { label: 'Excluded categories', value: d.policy.excluded_categories.length ? d.policy.excluded_categories.map(humanize).join(', ') : 'None' },
            { label: 'Safety systems', value: d.policy.exclude_safety_systems ? 'Always excluded' : 'Not excluded by policy' },
            { label: 'Maintenance window', value: d.policy.requires_maintenance_window ? 'Required' : 'Not required' },
            { label: 'Approval rule', value: humanize(d.policy.approval_rule) },
          ]} />
        </Panel>
      )}
    </div>
  );
}

export function AssessmentDetailPage() {
  const { id = '' } = useParams();
  const { can, isDemo } = useAuth();
  const navigate = useNavigate();
  const rec = useRecord<JobRow>('assessment_jobs', id);
  useAiRecordContext(rec.data ? { type: 'assessment_jobs', id, label: `${rec.data.data.ref} ${rec.data.data.name}` } : null);
  const [dlg, setDlg] = useState<null | 'cancel' | 'start'>(null);
  const [reason, setReason] = useState('');
  const submit = useAction(`/assessment-jobs/${id}/submit`, { invalidate: ['assessment_jobs'], success: (r: any) => r.status === 'awaiting_approval' ? 'Submitted for approval' : 'Job scheduled' });
  const cancel = useAction(`/assessment-jobs/${id}/cancel`, { invalidate: ['assessment_jobs'], success: 'Job cancelled', onSuccess: () => setDlg(null) });
  const start = useAction<{ simulateNow?: boolean }>(`/assessment-jobs/${id}/start`, { invalidate: ['assessment_jobs'], success: (r: any) => r.result_summary?.simulated ? 'Simulated run recorded (demo — nothing was scanned)' : 'Job started', onSuccess: () => setDlg(null) });
  const job = rec.data?.data;
  const now = Date.now();
  const winOpen = (r: RecordResult<JobRow>) => {
    const w = r.related.window;
    return w ? new Date(w.starts_at).getTime() <= now && now < new Date(w.ends_at).getTime() : false;
  };
  return (
    <>
      <RecordDetail<JobRow> resource="assessment_jobs" id={id} title={(x) => x.name} crumbs={(x) => [{ title: 'Assessment Jobs', path: '/vulnerabilities/assessments' }, { title: x.ref }]}
        eyebrow={(x) => <span className="text-xs">{x.ref} · {x.site_name ?? 'No site'}</span>}
        badges={(x) => <><MethodBadge m={x.method} /><StatusBadge value={x.status} />{x.result_summary?.simulated && <SimulatedBadge />}</>}
        owner={(x) => x.requested_by_name}
        actions={(r) => can('vulns:write') && (
          <>
            {r.data.status === 'draft' && <Button onClick={() => submit.mutate({})} disabled={submit.isPending}><Send className="size-4" />{r.data.method === 'active' ? 'Submit for approval' : 'Schedule'}</Button>}
            {['approved', 'scheduled'].includes(r.data.status) && r.data.method !== 'import' && can('vulns:execute') && <Button onClick={() => setDlg('start')}><Play className="size-4" />Start</Button>}
            {r.data.method === 'import' && !['completed', 'cancelled'].includes(r.data.status) && <Button onClick={() => navigate(`/vulnerabilities/import?job=${id}`)}><Upload className="size-4" />Import results</Button>}
            {['draft', 'awaiting_approval', 'approved', 'scheduled'].includes(r.data.status) && <Button variant="outline" onClick={() => { setReason(''); setDlg('cancel'); }}><Ban className="size-4" />Cancel job</Button>}
          </>
        )}
        summary={(r) => (
          <>
            <ActionPanel open={dlg === 'cancel'} onOpenChange={(o) => !o && setDlg(null)} title="Cancel assessment job" destructive submitLabel="Cancel job" onSubmit={() => cancel.mutate({ reason })} pending={cancel.isPending} disabled={reason.trim().length < 3}>
              <Field label="Reason (required)" htmlFor="cj-r"><Textarea id="cj-r" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <p className="text-xs text-muted-foreground">A pending approval request is withdrawn automatically.</p>
            </ActionPanel>
            {job && (
              <ActionPanel open={dlg === 'start'} onOpenChange={(o) => !o && setDlg(null)} title={`Start ${job.ref}`} submitLabel={winOpen(r) ? 'Start' : 'Simulate now (demo)'}
                disabled={!winOpen(r) && (!isDemo && job.method === 'active')}
                onSubmit={() => start.mutate({ simulateNow: !winOpen(r) && isDemo })} pending={start.isPending}>
                {job.method === 'active' && !winOpen(r) && <Notice tone="warn" title="Outside the approved maintenance window">{isDemo ? 'In this demonstration organisation you may record a simulated run now. It is labelled “simulated” and nothing is contacted.' : 'Active assessments may only start inside the approved window.'}</Notice>}
                {isDemo ? <Notice tone="info" title="Demo: simulated execution">The run is simulated: no packets are sent and no findings are fabricated. The result summary is labelled as simulated.</Notice>
                  : <Notice tone="info" title="Execution happens outside OT Security Operations">No validated assessment integration is connected. The server will explain how to proceed; run the approved tool and import results against this job.</Notice>}
              </ActionPanel>
            )}
            {r.data.method === 'active' && (
              <Notice tone="warn" title="Active assessment — explicitly authorised only">It runs only after approval by security and plant operations, inside the approved maintenance window, against the resolved scope. {isDemo ? 'In this demonstration organisation execution is simulated; no packets are sent.' : 'OT Security Operations does not send scan traffic itself; run the approved tool and import the results.'}</Notice>
            )}
          </>
        )}
        tabs={[
          { key: 'scope', label: 'Scope & targets', render: (r) => (
            <div className="flex flex-col gap-5">
              <Panel title="Scope">
                <FieldList items={[
                  { label: 'Method', value: METHOD_LABEL[r.data.method] }, { label: 'Policy', value: r.data.policy_name },
                  { label: 'Target scope', value: r.data.target_scope, wide: true }, { label: 'Exclusions', value: r.data.exclusions, wide: true },
                  { label: 'Maintenance window', value: r.data.window_title ? <Link to="/patches/windows" className="hover:text-primary">{r.data.window_title}</Link> : null },
                  { label: 'Started', value: fmtDateTime(r.data.started_at) }, { label: 'Finished', value: fmtDateTime(r.data.finished_at) },
                ]} />
              </Panel>
              <TargetsPanel job={r.data} />
            </div>
          ) },
          { key: 'results', label: 'Result summary', render: (r) => (
            <Panel title="Result summary" actions={r.data.result_summary?.simulated ? <SimulatedBadge /> : null}>
              {r.data.result_summary && Object.keys(r.data.result_summary).length ? (
                <FieldList items={Object.entries(r.data.result_summary).map(([k, v]) => ({ label: humanize(k.replace(/([A-Z])/g, '_$1').toLowerCase()), value: typeof v === 'object' ? JSON.stringify(v) : String(v), wide: typeof v === 'string' && v.length > 40 }))} />
              ) : <p className="text-sm text-muted-foreground">No results yet. Results are recorded only when the run (or import) is confirmed by the server.</p>}
            </Panel>
          ) },
        ]}
        aside={(r) => r.data.approval_id ? <ApprovalPanel approvalId={r.data.approval_id} compact /> : r.data.method === 'active' ? <Panel title="Approval"><p className="text-sm text-muted-foreground">Not yet requested. Submitting this draft starts the Active assessment workflow (security + plant operations).</p></Panel> : null}
      />
    </>
  );
}
