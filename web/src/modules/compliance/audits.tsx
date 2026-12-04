import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, FilePlus2, Pencil, Plus, Save, Stamp } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, get, put } from '@/lib/api';
import { fmtDate, fmtDateTime, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAction, useInvalidate } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { EnumSelect } from '@/components/app/pickers';
import { FieldList, Panel, RecordDetail } from '@/components/app/record-detail';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState } from '@/components/app/states';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { AssessmentBar, NotCertificationNote } from './shared';
import { ActionPanel, useCreateRedirect } from '@/modules/threats/common';

export const AUDIT_FORM: FormField[] = [
  { key: 'name', required: true, wide: true }, { key: 'audit_type', label: 'Type', required: true }, { key: 'framework_id', label: 'Framework', help: 'The worksheet lists this framework’s controls.' },
  { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } }, { key: 'owner_id', label: 'Audit owner' }, { key: 'lead_auditor', label: 'Lead auditor' },
  { key: 'scheduled_start', label: 'Start' }, { key: 'scheduled_end', label: 'End' }, { key: 'status' }, { key: 'scope', wide: true },
];
const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'name', label: 'Audit', kind: 'title', width: 280, sub: (r) => [humanize(r.audit_type), r.framework_name].filter(Boolean).join(' · ') },
  { key: 'status', label: 'Status', kind: 'status', width: 120 },
  { key: 'scheduled_start', label: 'Start', kind: 'date', width: 120 },
  { key: 'scheduled_end', label: 'End', kind: 'date', width: 120 },
  { key: 'open_finding_count', label: 'Open findings', width: 120, render: (r) => <span className="tabular">{r.open_finding_count} / {r.finding_count}</span> },
  { key: 'lead_auditor', label: 'Lead auditor', width: 150 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'signed_off_at', label: 'Signed off', kind: 'datetime', hidden: true },
];

export function AuditsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  useCreateRedirect('/compliance/audits/new');
  return (
    <Page title="Audit Assessments" description="Audit schedules and assessment worksheets. Results recorded per control update the control’s assessment status."
      actions={can('compliance:write') && <Button onClick={() => navigate('/compliance/audits/new')}><Plus className="size-4" />Plan audit</Button>}>
      <NotCertificationNote />
      <ResourceTable resource="audits" columns={COLUMNS} filters={[{ key: 'status' }, { key: 'audit_type', label: 'Type' }, { key: 'framework_id', label: 'Framework' }, { key: 'site_id', label: 'Site' }, { key: 'scheduled_start', kind: 'daterange' }]}
        rowHref={(r) => `/compliance/audits/${r.id}`} exportTitle="Audit assessments"
        emptyState={<EmptyState icon={<ClipboardList />} title="No audits planned" description="Plan internal, external or self-assessments against a framework and record results per control."
          action={can('compliance:write') && <Button onClick={() => navigate('/compliance/audits/new')}><Plus className="size-4" />Plan audit</Button>} />} />
    </Page>
  );
}

interface WS { worksheet: { controlId: string; result: string; notes?: string | null; reviewer?: string; at?: string }[]; controls: any[]; findings: any[] }
const RESULTS = [{ value: 'not_assessed', label: 'Not assessed' }, { value: 'effective', label: 'Effective' }, { value: 'partially_effective', label: 'Partially effective' }, { value: 'ineffective', label: 'Ineffective' }];

function Worksheet({ audit, canEdit }: { audit: any; canEdit: boolean }) {
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const ws = useQuery({ queryKey: ['r', 'audits', 'worksheet', audit.id], queryFn: () => get<WS>(`/audits/${audit.id}/worksheet`) });
  const [draft, setDraft] = useState<Record<string, { result: string; notes: string }>>({});
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const saved = useMemo(() => Object.fromEntries((ws.data?.worksheet ?? []).map((e) => [e.controlId, e])), [ws.data]);
  useEffect(() => { setDraft({}); }, [ws.data]);
  const readOnly = !canEdit || ['completed', 'cancelled'].includes(audit.status);
  if (!audit.framework_id) return <EmptyState title="No framework linked" description="Edit the audit and choose a framework to build the worksheet." />;
  if (ws.isError) return <ErrorState error={ws.error} onRetry={() => ws.refetch()} />;
  if (!ws.data) return <Skeleton className="h-64 ots-skeleton" />;
  const value = (cid: string) => draft[cid] ?? { result: saved[cid]?.result ?? 'not_assessed', notes: saved[cid]?.notes ?? '' };
  const dirty = Object.keys(draft).length;
  const rows = ws.data.controls.filter((c) => !filter || `${c.control_id} ${c.title} ${c.domain ?? ''}`.toLowerCase().includes(filter.toLowerCase()));
  const applicable = ws.data.controls.filter((c) => c.applicability === 'applicable');
  const count = (r: string) => applicable.filter((c) => value(c.id).result === r).length;
  const save = async () => {
    setSaving(true);
    try {
      const res = await put<{ assessed: number }>(`/audits/${audit.id}/worksheet`, { entries: Object.entries(draft).map(([controlId, v]) => ({ controlId, result: v.result, notes: v.notes || null })) });
      toast.success(`Worksheet saved · ${res.assessed} control assessment(s) updated`);
      qc.invalidateQueries({ queryKey: ['r', 'audits'] }); invalidate('controls', 'frameworks');
    } catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
  };
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Worksheet progress" description="Applicable controls in this audit’s framework. Not-assessed controls are shown separately — they are neither passing nor failing.">
        <AssessmentBar effective={count('effective')} partial={count('partially_effective')} ineffective={count('ineffective')} unassessed={count('not_assessed')} label="This audit" />
      </Panel>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-full sm:w-64" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter controls…" aria-label="Filter worksheet controls" />
        {readOnly && <span className="text-xs text-muted-foreground">{canEdit ? 'Completed audits are read-only.' : 'Read-only — your role cannot record results.'}</span>}
        {!readOnly && <Button className="w-full sm:w-auto sm:ms-auto" disabled={!dirty || saving} onClick={save}><Save className="size-4" />{saving ? 'Saving…' : dirty ? `Save ${dirty} change${dirty === 1 ? '' : 's'}` : 'No changes'}</Button>}
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm min-w-[860px]">
          <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground"><th scope="col" className="px-3 py-2 font-normal w-24">Control</th><th scope="col" className="px-3 py-2 font-normal">Title</th><th scope="col" className="px-3 py-2 font-normal w-48">Result</th><th scope="col" className="px-3 py-2 font-normal">Notes / evidence reference</th><th scope="col" className="px-3 py-2 font-normal w-32">Recorded</th><th className="w-10"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((c) => {
              const v = value(c.id);
              const na = c.applicability !== 'applicable';
              return (
                <tr key={c.id} className="border-t border-border align-top">
                  <td className="px-3 py-2 font-mono text-xs"><Link className="hover:text-primary" to={`/compliance/controls/${c.id}`}>{c.control_id}</Link></td>
                  <td className="px-3 py-2"><div>{c.title}</div><div className="text-xs text-muted-foreground">{[c.domain, c.owner_name, `${c.evidence_count} evidence`].filter(Boolean).join(' · ')}</div></td>
                  <td className="px-3 py-2">{na ? <StatusBadge value={c.applicability} /> : readOnly ? (v.result === 'not_assessed' ? <StatusBadge value="unknown" label="Not assessed" /> : <StatusBadge value={v.result} />) : (
                    <EnumSelect value={v.result} options={RESULTS} onChange={(r) => setDraft((d) => ({ ...d, [c.id]: { ...v, result: r ?? 'not_assessed' } }))} />
                  )}</td>
                  <td className="px-3 py-2">{na || readOnly ? <span className="text-xs whitespace-pre-wrap">{v.notes || '—'}</span> : (
                    <Textarea rows={1} className="min-h-8" aria-label={`Notes for ${c.control_id}`} value={v.notes} onChange={(e) => setDraft((d) => ({ ...d, [c.id]: { ...v, notes: e.target.value } }))} />
                  )}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{saved[c.id]?.reviewer ? <>{saved[c.id].reviewer}<br />{fmtDateTime(saved[c.id].at)}</> : '—'}</td>
                  <td className="px-1 py-2">{!readOnly && !na && <Button variant="ghost" mode="icon" size="sm" aria-label={`Raise finding for ${c.control_id}`} title={dirty ? 'Save worksheet changes before raising a finding' : 'Raise finding'} disabled={dirty > 0} onClick={() => navigate(`/compliance/findings/new?${new URLSearchParams({ audit_id: audit.id, control_id: c.id, ...(audit.site_id ? { site_id: audit.site_id } : {}), heading: `Raise finding — ${c.control_id}`, return: `/compliance/audits/${audit.id}?tab=worksheet` })}`)}><FilePlus2 className="size-4" /></Button>}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">No controls match.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AuditDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [signOff, setSignOff] = useState(false);
  const [comment, setComment] = useState('');
  const sign = useAction(`/audits/${id}/sign-off`, { invalidate: ['audits'], success: 'Audit signed off and completed' });
  const findings = useQuery({ queryKey: ['r', 'audit_findings', 'by-audit', id], queryFn: () => get<WS>(`/audits/${id}/worksheet`) });
  return (
    <RecordDetail<any>
      resource="audits" id={id}
      title={(a) => a.name}
      eyebrow={(a) => [humanize(a.audit_type), a.framework_name, a.site_name].filter(Boolean).join(' · ')}
      badges={(a) => <><span className="font-mono text-xs text-muted-foreground">{a.ref}</span><StatusBadge value={a.status} /></>}
      actions={(rec) => (
        <>
          {rec.permissions.write && <Button variant="outline" onClick={() => navigate(`/compliance/audits/${id}/edit`)}><Pencil className="size-4" />Edit</Button>}
          {rec.permissions.approve && rec.data.status === 'reporting' && <Button onClick={() => { setComment(''); setSignOff(true); }} aria-expanded={signOff}><Stamp className="size-4" />Reviewer sign-off</Button>}
        </>
      )}
      summary={(rec) => (
        <>
        <ActionPanel open={signOff} onOpenChange={setSignOff} title="Reviewer sign-off" submitLabel="Sign off"
          description={<>Completes {rec.data.ref}. The audit owner cannot sign off their own audit{rec.data.owner_id === user?.id ? ' — you are the owner, so the server will refuse.' : '.'}</>}
          onSubmit={() => sign.mutateAsync({ comment: comment || undefined })}>
          <div className="flex flex-col gap-1.5"><Label htmlFor="so-c">Comment</Label><Textarea id="so-c" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} /></div>
        </ActionPanel>
        <Panel>
          <FieldList columns={3} items={[
            { label: 'Schedule', value: `${rec.data.scheduled_start ? fmtDate(String(rec.data.scheduled_start).slice(0, 10)) : '—'} – ${rec.data.scheduled_end ? fmtDate(String(rec.data.scheduled_end).slice(0, 10)) : '—'}` },
            { label: 'Lead auditor', value: rec.data.lead_auditor }, { label: 'Owner', value: rec.data.owner_name },
            { label: 'Findings', value: `${rec.data.open_finding_count} open of ${rec.data.finding_count}` },
            { label: 'Signed off', value: rec.data.signed_off_at ? fmtDateTime(rec.data.signed_off_at) : rec.data.status === 'reporting' ? 'Awaiting reviewer sign-off' : 'Not yet' },
            { label: 'Scope', value: rec.data.scope, wide: true },
          ]} />
        </Panel>
        </>
      )}
      tabs={[
        { key: 'worksheet', label: 'Assessment worksheet', render: (rec) => <Worksheet audit={rec.data} canEdit={rec.permissions.write} /> },
        { key: 'findings', label: 'Findings', count: (rec) => rec.data.finding_count, render: () => (
          <Panel title="Findings raised in this audit">
            {!findings.data?.findings.length ? <p className="text-sm text-muted-foreground">No findings.</p> : (
              <ul className="divide-y divide-border">{findings.data.findings.map((f: any) => (
                <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"><span className="font-mono text-xs">{f.ref}</span><Link className="flex-1 min-w-0 hover:text-primary" to={`/compliance/findings/${f.id}`}>{f.title}</Link><SeverityBadge value={f.severity} /><StatusBadge value={f.status} /></li>
              ))}</ul>
            )}
          </Panel>
        ) },
      ]}
    />
  );
}
