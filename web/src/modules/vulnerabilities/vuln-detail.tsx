import { useState } from 'react';
import { ClipboardPlus, FlaskConical, MoreHorizontal, RotateCcw, ShieldCheck, ShieldQuestion, Stethoscope, UserRoundCog } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fmtDate, fmtDateTime, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useRecord, useSaveRecord, type RecordResult } from '@/hooks/use-resource';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { UserSelect } from '@/components/app/pickers';
import { BoolBadge, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ActionPanel, Field, Notice } from './kit';
import {
  ConfidenceBadge, ExploitInfo, MitigatePanel, PriorityBreakdown, RetestPanel, usePriorityModel, type VulnRow,
} from './shared';
import { PatchReadiness } from '../patches/shared';

const mono = (v?: string | null) => (v ? <span className="font-mono text-xs">{v}</span> : null);
const pre = (v?: string | null) => (v ? <p className="whitespace-pre-wrap">{v}</p> : null);

function AssignPanel({ v, open, onOpenChange }: { v: VulnRow; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [owner, setOwner] = useState<string | null>(v.owner_id ?? null);
  const [due, setDue] = useState<string>(v.due_date?.slice(0, 10) ?? '');
  const save = useSaveRecord('vulnerabilities', { onSuccess: () => onOpenChange(false) });
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Assign ${v.ref}`} onSubmit={() => save.mutate({ id: v.id, values: { owner_id: owner, due_date: due || null } })} pending={save.isPending} submitLabel="Save assignment">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Owner" htmlFor="as-owner"><UserSelect id="as-owner" value={owner} onChange={setOwner} permission="vulns:read" /></Field>
        <Field label="Due date" htmlFor="as-due"><Input id="as-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
    </ActionPanel>
  );
}

function Overview({ r }: { r: RecordResult<VulnRow> }) {
  const v = r.data;
  const adv = r.related.advisory;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Technical description" className="lg:col-span-2">
        <FieldList items={[
          { label: 'Description', value: pre(v.description), wide: true },
          { label: 'Identifier', value: mono(v.cve) },
          { label: 'Vendor / product', value: [v.vendor, v.product].filter(Boolean).join(' · ') || null },
          { label: 'Affected versions', value: mono(v.affected_versions) },
          { label: 'Fixed versions', value: v.fixed_versions ? mono(v.fixed_versions) : <span className="text-muted-foreground">No fixed version published</span> },
        ]} />
      </Panel>
      <Panel title="Scoring & evidence">
        <FieldList columns={1} items={[
          { label: 'Severity', value: <span className="inline-flex items-center gap-2"><SeverityBadge value={v.severity} />{v.cvss_score ? <span className="tabular text-sm">CVSS {Number(v.cvss_score).toFixed(1)}</span> : null}</span> },
          { label: 'Scoring source', value: v.scoring_source },
          { label: 'CVSS vector', value: mono(v.cvss_vector) },
          { label: 'Evidence confidence', value: <ConfidenceBadge value={v.confidence} /> },
          { label: 'Discovery source', value: v.discovery_source },
          { label: 'Exploit information', value: <ExploitInfo status={v.exploit_status} source={v.exploit_source} />, hint: 'Shown only where a connected or cited source supports it' },
        ]} />
      </Panel>
      <Panel title="Lifecycle">
        <FieldList columns={1} items={[
          { label: 'First detected', value: fmtDateTime(v.first_detected) },
          { label: 'Last verified', value: v.last_verified ? fmtDateTime(v.last_verified) : <span className="text-warning">Never verified</span> },
          { label: 'Due', value: v.due_date ? <span className={v.overdue ? 'text-danger font-medium' : ''}>{fmtDate(v.due_date)}{v.overdue ? ' (overdue)' : ''}</span> : null },
          { label: 'Network exposure', value: <StatusBadge value={v.network_exposure} /> },
          { label: 'Vendor advisory', value: adv ? <Link className="hover:text-primary" to={`/patches/advisories/${adv.id}`}>{adv.advisory_id} — {adv.title}</Link> : null },
          { label: 'References', value: v.reference_urls?.length ? <ul className="flex flex-col gap-0.5">{v.reference_urls.map((u) => <li key={u}><a href={u} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline break-all text-xs">{u}</a></li>)}</ul> : null },
        ]} />
      </Panel>
    </div>
  );
}

function ImpactTab({ r }: { r: RecordResult<VulnRow> }) {
  const v = r.data;
  const model = usePriorityModel();
  const safety = (r.related.assets ?? []).filter((a: any) => a.safety_relevant);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Business & operational impact">
        <FieldList columns={1} items={[
          { label: 'Operational impact', value: pre(v.operational_impact) },
          { label: 'Highest affected asset criticality', value: <SeverityBadge value={['unknown', 'low', 'medium', 'high', 'critical'][v.max_asset_criticality ?? 0]} /> },
          { label: 'Safety-relevant assets affected', value: safety.length ? <span className="text-danger">{safety.map((a: any) => a.name).join(', ')}</span> : 'None recorded' },
          { label: 'Compensating controls', value: pre(v.compensating_controls) },
        ]} />
      </Panel>
      <Panel title="Priority" description={<>How this finding's score is built. <Link to="/vulnerabilities/prioritisation" className="text-primary hover:underline">See the model</Link></>}>
        <PriorityBreakdown v={v} model={model.data} />
      </Panel>
    </div>
  );
}

function RemediationTab({ r }: { r: RecordResult<VulnRow> }) {
  const v = r.data;
  return (
    <div className="flex flex-col gap-5">
      <Panel title="Recommended remediation"><p className="text-sm whitespace-pre-wrap">{v.remediation ?? <span className="text-muted-foreground">No recommendation recorded.</span>}</p></Panel>
      <RelatedList title="Patch availability" rows={r.related.patches} href={(p) => `/patches/${p.id}`} empty={v.patch_available ? 'Vendor reports a fix, but no update record is linked yet.' : 'No patch or update is linked to this finding.'}
        columns={[
          { key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'title', label: 'Update' }, { key: 'update_type', label: 'Type', render: (p) => humanize(p.update_type) },
          { key: 'readiness', label: 'Deployment readiness', render: (p) => <PatchReadiness compatibility={p.compatibility_status} test={p.test_status} /> },
          { key: 'approval_status', label: 'Approval', render: (p) => <StatusBadge value={p.approval_status} /> },
        ]} />
      <RelatedList title="Remediation tasks" rows={r.related.tasks} href={(t) => `/vulnerabilities/remediation?task=${t.id}`} empty="No tasks yet. Create a remediation task to track ownership and closure."
        columns={[{ key: 'ref', label: 'Task', className: 'font-mono text-xs' }, { key: 'title', label: 'Title' }, { key: 'status', label: 'Status', render: (t) => <StatusBadge value={t.status} /> }, { key: 'owner_name', label: 'Owner' }, { key: 'due_date', label: 'Due', render: (t) => fmtDate(t.due_date) }]} />
      <Panel title="Retest evidence" actions={<StatusBadge value={v.retest_status} />}>
        {v.retest_evidence ? <p className="text-sm whitespace-pre-wrap">{v.retest_evidence}</p> : <p className="text-sm text-muted-foreground">No retest recorded. Closing as remediated requires retest evidence.</p>}
      </Panel>
    </div>
  );
}

export default function VulnDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const rec = useRecord<VulnRow>('vulnerabilities', id);
  useAiRecordContext(rec.data ? { type: 'vulnerabilities', id, label: `${rec.data.data.ref} ${rec.data.data.title}` } : null);
  const [dlg, setDlg] = useState<null | 'assign' | 'retest-request' | 'retest-record' | 'mitigate'>(null);
  const close = (o: boolean) => !o && setDlg(null);
  const v = rec.data?.data;
  const closed = v ? ['remediated', 'false_positive'].includes(v.status) : true;
  const w = can('vulns:write');
  return (
    <>
      <RecordDetail<VulnRow>
        resource="vulnerabilities" id={id}
        title={(x) => x.title}
        crumbs={(x) => [{ title: x.ref }]}
        eyebrow={(x) => <span className="font-mono text-xs">{x.ref}{x.cve ? ` · ${x.cve}` : ''}{x.site_name ? ` · ${x.site_name}` : ''}</span>}
        badges={(x) => <><SeverityBadge value={x.severity} /><SeverityBadge value={x.priority} prefix="Priority" /><ConfidenceBadge value={x.confidence} /><StatusBadge value={x.status} /></>}
        lastObserved={(x) => x.last_verified}
        actions={(r) => w && (
          <>
            {['open'].includes(r.data.status) && <Button onClick={() => navigate(`/vulnerabilities/${id}/triage`)}><Stethoscope className="size-4" />Triage</Button>}
            {!closed && <Button variant="outline" onClick={() => navigate(`/vulnerabilities/${id}/remediation/new`)}><ClipboardPlus className="size-4" />Create remediation task</Button>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" mode="icon" aria-label="More actions"><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem disabled={closed || r.data.status === 'risk_accepted'} onSelect={() => navigate(`/vulnerabilities/${id}/triage`)}><Stethoscope className="size-4" />Re-triage</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDlg('assign')}><UserRoundCog className="size-4" />Assign owner & due date</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={closed} onSelect={() => setDlg('retest-request')}><RotateCcw className="size-4" />Request retest</DropdownMenuItem>
                <DropdownMenuItem disabled={r.data.status === 'false_positive'} onSelect={() => setDlg('retest-record')}><FlaskConical className="size-4" />Record retest result</DropdownMenuItem>
                <DropdownMenuItem disabled={closed || ['risk_accepted', 'mitigated'].includes(r.data.status)} onSelect={() => setDlg('mitigate')}><ShieldCheck className="size-4" />Mark mitigated</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={closed || r.related.exceptions?.some((e: any) => ['pending', 'approved'].includes(e.status))} onSelect={() => navigate(`/vulnerabilities/exceptions/new?vuln=${id}`)}><ShieldQuestion className="size-4" />Request exception</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        summary={(r) => (<>
          <AssignPanel key={`assign-${dlg === 'assign'}`} v={r.data} open={dlg === 'assign'} onOpenChange={close} />
          <RetestPanel v={r.data} mode="request" open={dlg === 'retest-request'} onOpenChange={close} />
          <RetestPanel v={r.data} mode="record" open={dlg === 'retest-record'} onOpenChange={close} />
          <MitigatePanel v={r.data} open={dlg === 'mitigate'} onOpenChange={close} />
          {r.data.status === 'risk_accepted' ? (
          <Notice tone="warn" title="Risk accepted under an approved exception">The vulnerability is still present. See the Exceptions tab for expiry and review dates.</Notice>
        ) : r.data.confidence !== 'confirmed' && !closed ? (
          <Notice tone="info" title={r.data.confidence === 'suspected' ? 'Suspected version match — not yet confirmed on the asset' : 'Needs validation'}>Validate the evidence before acting on it. Triage the finding once the version or behaviour is verified.</Notice>
        ) : null}
        </>)}
        tabs={[
          { key: 'overview', label: 'Overview', render: (r) => <Overview r={r} /> },
          { key: 'assets', label: 'Affected assets', count: (r) => r.related.assets?.length, render: (r) => (
            <RelatedList rows={r.related.assets} href={(a) => `/assets/${a.id}`} empty="No assets linked."
              columns={[
                { key: 'ref', label: 'Asset ID', className: 'font-mono text-xs' },
                { key: 'name', label: 'Asset', render: (a) => <span className="inline-flex items-center gap-1.5">{a.name}<SafetyBadge value={a.safety_relevant} /></span> },
                { key: 'criticality', label: 'Criticality', render: (a) => <SeverityBadge value={a.criticality} /> },
                { key: 'site_name', label: 'Site / zone', render: (a) => [a.site_name, a.zone_name].filter(Boolean).join(' · ') },
                { key: 'detected_version', label: 'Detected version', className: 'font-mono text-xs' },
                { key: 'evidence', label: 'Evidence', render: (a) => <span className="text-xs text-secondary-foreground line-clamp-2" title={a.evidence}>{a.evidence ?? '—'}</span> },
                { key: 'status', label: 'Status', render: (a) => <StatusBadge value={a.status} /> },
              ]} />
          ) },
          { key: 'impact', label: 'Impact & priority', render: (r) => <ImpactTab r={r} /> },
          { key: 'remediation', label: 'Remediation', count: (r) => r.related.tasks?.length, render: (r) => <RemediationTab r={r} /> },
          { key: 'exceptions', label: 'Exceptions', count: (r) => r.related.exceptions?.length, render: (r) => (
            <RelatedList rows={r.related.exceptions} href={() => '/vulnerabilities/exceptions'} empty="No exceptions have been requested for this finding."
              columns={[{ key: 'ref', label: 'Exception', className: 'font-mono text-xs' }, { key: 'status', label: 'Status', render: (e) => <StatusBadge value={e.status} /> },
                { key: 'reason', label: 'Reason', render: (e) => <span className="line-clamp-2">{e.reason}</span> }, { key: 'owner_name', label: 'Owner' }, { key: 'approver_name', label: 'Approver' },
                { key: 'expires_at', label: 'Expires', render: (e) => fmtDate(e.expires_at) }, { key: 'created_at', label: 'Requested', render: (e) => fmtDate(e.created_at) }]} />
          ) },
          { key: 'risks', label: 'Related risks', count: (r) => r.related.risks?.length, render: (r) => (
            <RelatedList rows={r.related.risks} href={(x) => `/risks/${x.id}`} empty="No risk register entries reference the affected assets."
              columns={[{ key: 'ref', label: 'Risk', className: 'font-mono text-xs' }, { key: 'title', label: 'Title' }, { key: 'rating', label: 'Rating', render: (x) => <SeverityBadge value={x.rating} /> }, { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> }]} />
          ) },
        ]}
        aside={(r) => (
          <Panel title="At a glance">
            <FieldList columns={1} items={[
              { label: 'Affected assets', value: <span className="tabular">{r.data.affected_asset_count}</span> },
              { label: 'Patch available', value: <BoolBadge value={r.data.patch_available} /> },
              { label: 'Retest', value: <StatusBadge value={r.data.retest_status} /> },
              { label: 'Priority score', value: <span className="tabular">{r.data.priority_score ?? '—'} / 100</span> },
            ]} />
            <Button variant="ghost" size="sm" className="mt-3" onClick={() => navigate(`/vulnerabilities/prioritisation?focus=${r.data.id}`)}>Compare with other findings</Button>
          </Panel>
        )}
      />
    </>
  );
}
