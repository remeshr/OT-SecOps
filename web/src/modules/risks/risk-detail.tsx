import { useEffect, useState } from 'react';
import { CheckCircle2, Link2, Pencil, Plus, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, put } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAction, useInvalidate } from '@/hooks/use-resource';
import { Chart } from '@/components/app/charts';
import { InlinePanel } from '@/components/app/form-page';
import { RefSelect } from '@/components/app/pickers';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EnumSelect } from '@/components/app/pickers';
import { newTaskHref } from '@/modules/tasks/task-form';
import { DEFAULT_MODEL, IMPACT_DIMS, dayOf, useRiskModel, type RiskModel, type RiskRow } from './api';
import { ImpactLevel, SafetyDisclaimer, SafetyReviewBadge, ScorePill } from './components';

function ScoreExplain({ label, l, i, score, model }: { label: string; l?: number | null; i?: number | null; score?: number | null; model: RiskModel }) {
  return (
    <div className="rounded-lg border border-border p-3 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{label}</span><ScorePill score={score} l={l} i={i} model={model} /></div>
      {l && i ? (
        <p className="text-sm">
          Likelihood <span className="font-medium tabular">{l}</span> <span className="text-muted-foreground">({model.likelihood[l - 1]})</span> ×
          impact <span className="font-medium tabular">{i}</span> <span className="text-muted-foreground">({model.impact[i - 1]})</span> = <span className="font-semibold tabular">{l * i}</span>
        </p>
      ) : <p className="text-sm text-muted-foreground">Not scored yet — residual risk is unknown until existing controls are assessed.</p>}
    </div>
  );
}

const maxExpiry = () => { const d = new Date(); d.setMonth(d.getMonth() + 12); return d.toISOString().slice(0, 10); };
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };

/** Inline acceptance request (rationale, compensating controls, expiry) — replaces the former pop-up. */
function AcceptancePanel({ risk, open, onOpenChange }: { risk: RiskRow; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [rationale, setRationale] = useState('');
  const [controls, setControls] = useState('');
  const [expiry, setExpiry] = useState('');
  const req = useAction(`/risks/${risk.id}/request-acceptance`, { invalidate: ['risks', 'approvals'], success: 'Acceptance requested — approvers have been notified', onSuccess: () => onOpenChange(false) });
  useEffect(() => { if (open) { setRationale(''); setControls(''); const d = new Date(); d.setMonth(d.getMonth() + 6); setExpiry(d.toISOString().slice(0, 10)); } }, [open]);
  const blocked = risk.safety_review_status === 'pending' ? 'A qualified safety review must be completed first.' : risk.residual_score == null ? 'Score the residual likelihood and impact first.' : null;
  return (
    <InlinePanel open={open} onCancel={() => onOpenChange(false)} title="Request risk acceptance"
      description={`${risk.ref} · residual ${risk.residual_score ?? 'not scored'}. Acceptance goes through the risk owner and executive stages, is time-limited (≤ 12 months) and is invalidated if the residual score or treatment changes.`}
      submitLabel="Submit for approval" busy={req.isPending} disabled={!!blocked || rationale.trim().length < 20 || !expiry}
      onSubmit={() => req.mutate({ rationale, expiry, compensatingControls: controls || undefined })}>
      <div className="flex flex-col gap-3">
        {blocked && <div role="alert" className="rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-sm text-warning">{blocked}</div>}
        <div className="flex flex-col gap-1.5"><Label htmlFor="acc-rationale">Rationale (required)</Label>
          <Textarea id="acc-rationale" rows={4} value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="Why is the residual risk acceptable for this period?" />
          <p className="text-xs text-muted-foreground">{rationale.trim().length}/20 characters minimum</p></div>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="flex flex-col gap-1.5"><Label htmlFor="acc-controls">Compensating controls</Label>
            <Textarea id="acc-controls" rows={2} value={controls} onChange={(e) => setControls(e.target.value)} /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="acc-expiry">Acceptance expires</Label>
            <Input id="acc-expiry" type="date" min={tomorrow()} max={maxExpiry()} value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            <p className="text-xs text-muted-foreground">Maximum {fmtDate(maxExpiry())}. The risk returns to the open register when acceptance expires.</p></div>
        </div>
      </div>
    </InlinePanel>
  );
}

/** Inline qualified safety review (outcome + notes) — replaces the former pop-up. */
function SafetyReviewPanel({ risk, open, onOpenChange }: { risk: RiskRow; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [notes, setNotes] = useState('');
  const [outcome, setOutcome] = useState<string | null>('confirmed');
  const act = useAction(`/risks/${risk.id}/safety-review`, { invalidate: ['risks'], success: 'Safety review recorded', onSuccess: () => onOpenChange(false) });
  useEffect(() => { if (open) { setNotes(''); setOutcome('confirmed'); } }, [open]);
  return (
    <InlinePanel open={open} onCancel={() => onOpenChange(false)} title="Record qualified safety review" description={`${risk.ref} · ${risk.title}`}
      submitLabel="Record review" busy={act.isPending} disabled={notes.trim().length < 10} onSubmit={() => act.mutate({ notes, outcome })}>
      <div className="flex flex-col gap-3">
        <SafetyDisclaimer />
        <p className="text-xs text-muted-foreground">By recording this review you confirm you are a qualified safety reviewer and are not the risk owner. Your name, the time and your notes are recorded in the immutable audit log.</p>
        <div className="flex flex-col gap-1.5 sm:max-w-sm"><Label htmlFor="sr-outcome">Outcome</Label>
          <EnumSelect id="sr-outcome" value={outcome} onChange={setOutcome} options={[{ value: 'confirmed', label: 'Ratings confirmed' }, { value: 'adjusted', label: 'Ratings require adjustment' }, { value: 'escalated', label: 'Escalated to process safety' }]} /></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="sr-notes">Review notes (required)</Label>
          <Textarea id="sr-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Basis of the decision: safety functions, independence of SIS, HAZOP/LOPA references…" /></div>
      </div>
    </InlinePanel>
  );
}

function AssetsEditor({ risk, current, canEdit }: { risk: RiskRow; current: { id: string }[]; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const invalidate = useInvalidate();
  const [saving, setSaving] = useState(false);
  if (!canEdit) return null;
  return editing ? (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3">
      <Label>Linked assets</Label>
      <RefSelect resource="assets" multiple value={ids} onChange={setIds} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
        <Button size="sm" disabled={saving} onClick={async () => {
          setSaving(true);
          try { await put(`/risks/${risk.id}/assets`, { assetIds: ids }); invalidate('risks'); setEditing(false); }
          catch (e) { toast.error(errorMessage(e)); } finally { setSaving(false); }
        }}>{saving ? 'Saving…' : 'Save assets'}</Button>
      </div>
    </div>
  ) : <Button size="sm" variant="outline" onClick={() => { setIds(current.map((a) => a.id)); setEditing(true); }}><Link2 className="size-3.5" />Edit linked assets</Button>;
}

export default function RiskDetailPage() {
  const { id = '' } = useParams();
  const { can, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const model = useRiskModel().data ?? DEFAULT_MODEL;
  const navigate = useNavigate();
  const [accept, setAccept] = useState(params.get('accept') === '1');
  const [review, setReview] = useState(false);
  const clear = (k: string) => { if (params.get(k)) { const p = new URLSearchParams(params); p.delete(k); setParams(p, { replace: true }); } };

  return (
    <RecordDetail<RiskRow>
      resource="risks" id={id}
      title={(r) => r.title}
      eyebrow={(r) => r.statement}
      badges={(r) => <><span className="font-mono text-xs text-muted-foreground">{r.ref}</span><SeverityBadge value={r.rating} /><StatusBadge value={r.status} /><SafetyReviewBadge value={r.safety_review_status} /></>}
      actions={(rec) => {
        const r = rec.data;
        const acc = rec.related.acceptance;
        const pendingAcc = (rec.related.approvals ?? []).find((a: any) => a.status === 'pending');
        return (
          <>
            {rec.permissions.write && <Button variant="outline" onClick={() => navigate(`/risks/${id}/edit`)}><Pencil className="size-4" />Edit</Button>}
            {rec.permissions.approve && r.safety_review_status === 'pending' && (
              acc?.owner_id === user?.id
                ? <Button variant="outline" disabled title="Separation of duties: the risk owner cannot perform the safety review"><ShieldAlert className="size-4" />Safety review (owner)</Button>
                : <Button variant="outline" onClick={() => { setAccept(false); setReview(true); }}><ShieldAlert className="size-4" />Record safety review</Button>
            )}
            {rec.permissions.write && r.status !== 'closed' && r.status !== 'accepted' && (
              pendingAcc ? <Button variant="outline" asChild><Link to={`/tasks/approvals/${pendingAcc.id}`}><ShieldCheck className="size-4" />Acceptance pending</Link></Button>
                : <Button onClick={() => { setReview(false); setAccept(true); }}><ShieldCheck className="size-4" />Request acceptance</Button>
            )}
          </>
        );
      }}
      summary={(rec) => {
        const r = rec.data;
        return (
          <div className="flex flex-col gap-4">
          <NewTaskRedirect risk={r} />
          <AcceptancePanel risk={r} open={accept} onOpenChange={(o) => { setAccept(o); if (!o) clear('accept'); }} />
          <SafetyReviewPanel risk={r} open={review} onOpenChange={setReview} />
          <div className="grid gap-4 md:grid-cols-3">
            <ScoreExplain label="Inherent risk" l={r.likelihood} i={r.impact} score={r.inherent_score} model={model} />
            <ScoreExplain label="Residual risk" l={r.residual_likelihood} i={r.residual_impact} score={r.residual_score} model={model} />
            <div className="rounded-lg border border-border p-3 flex flex-col gap-2">
              <span className="text-xs text-muted-foreground">Treatment</span>
              <div className="flex items-center gap-2 flex-wrap"><StatusBadge value={r.treatment} />{r.status === 'accepted' && r.acceptance_expiry && <span className="text-xs">until {fmtDate(dayOf(r.acceptance_expiry))}</span>}</div>
              <p className="text-xs text-muted-foreground">Review {r.review_date ? `${fmtDate(dayOf(r.review_date))}${r.review_overdue ? ' — overdue' : ''}` : 'not scheduled'}</p>
            </div>
          </div>
          </div>
        );
      }}
      tabs={[
        {
          key: 'overview', label: 'Overview', render: (rec) => {
            const r = rec.data;
            const hist = rec.related.history ?? [];
            return (
              <div className="flex flex-col gap-5">
                <Panel title="Risk details">
                  <FieldList items={[
                    { label: 'Risk statement', value: r.statement, wide: true },
                    { label: 'Threat scenario', value: r.threat_scenario, wide: true },
                    { label: 'Existing controls', value: r.existing_controls, wide: true },
                    { label: 'Category', value: r.category },
                    { label: 'Site', value: r.site_name },
                    { label: 'Risk owner', value: r.owner_name },
                    { label: 'Review date', value: r.review_date ? fmtDate(dayOf(r.review_date)) : null },
                  ]} />
                </Panel>
                <Panel title="Score history" description="Monthly snapshots recorded whenever the risk is scored.">
                  {hist.length < 2 ? <p className="text-sm text-muted-foreground">Not enough history yet ({hist.length} snapshot{hist.length === 1 ? '' : 's'}).</p> : (
                    <Chart type="line" height={200} ariaLabel="Inherent and residual score by month"
                      series={[{ name: 'Inherent', data: hist.map((h: any) => h.inherent_score) }, { name: 'Residual', data: hist.map((h: any) => h.residual_score) }]}
                      options={{ xaxis: { categories: hist.map((h: any) => String(h.month).slice(0, 7)) }, yaxis: { min: 0, max: 25 }, markers: { size: 3 }, legend: { position: 'top' } }} />
                  )}
                </Panel>
              </div>
            );
          },
        },
        {
          key: 'impact', label: 'Impacts & safety', render: (rec) => {
            const r = rec.data as any;
            return (
              <div className="flex flex-col gap-5">
                <Panel title="Operational impact" description="0 = none, 5 = severe. Unassessed dimensions are shown as such, never as zero.">
                  <dl className="grid gap-3 sm:grid-cols-2">
                    {IMPACT_DIMS.map((d) => <div key={d.key} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"><dt className="text-sm">{d.label}</dt><dd><ImpactLevel value={r[d.key]} label={d.label} /></dd></div>)}
                  </dl>
                </Panel>
                <Panel title="Safety review" actions={<SafetyReviewBadge value={r.safety_review_status} />}>
                  <div className="flex flex-col gap-3">
                    <SafetyDisclaimer />
                    <FieldList items={[
                      { label: 'Review threshold', value: `Safety impact ≥ ${model.safetyReviewThreshold}` },
                      { label: 'Qualified reviewer', value: r.safety_reviewer_name },
                      { label: 'Review notes', value: r.safety_review_notes, wide: true },
                    ]} />
                    {r.safety_review_status === 'pending' && !can('risks:approve') && <p className="text-xs text-muted-foreground">A holder of risks:approve who is not the risk owner must record the review.</p>}
                  </div>
                </Panel>
              </div>
            );
          },
        },
        {
          key: 'assets', label: 'Assets', count: (rec) => rec.related.assets?.length, render: (rec) => (
            <div className="flex flex-col gap-3">
              <div className="flex justify-end"><AssetsEditor risk={rec.data} current={rec.related.assets ?? []} canEdit={rec.permissions.write} /></div>
              <RelatedList title="Affected assets" rows={rec.related.assets} href={(a: any) => `/assets/${a.id}`} empty="No assets linked to this risk."
                columns={[
                  { key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'name', label: 'Asset' }, { key: 'category_name', label: 'Category' },
                  { key: 'criticality', label: 'Criticality', render: (a: any) => <span className="inline-flex gap-1"><SeverityBadge value={a.criticality} />{a.safety_relevant && <SafetyBadge value />}</span> },
                  { key: 'site_name', label: 'Site' },
                ]} />
              <RelatedList title="Open vulnerabilities on these assets" rows={rec.related.vulnerabilities} href={(v: any) => `/vulnerabilities/${v.id}`} empty="No open vulnerabilities on the linked assets."
                columns={[{ key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'title', label: 'Vulnerability' }, { key: 'severity', label: 'Severity', render: (v: any) => <SeverityBadge value={v.severity} /> }, { key: 'status', label: 'Status', render: (v: any) => <StatusBadge value={v.status} /> }]} />
            </div>
          ),
        },
        {
          key: 'mitigation', label: 'Mitigation tasks', count: (rec) => rec.related.tasks?.length, render: (rec) => (
            <RelatedList title="Tasks linked to this risk" rows={rec.related.tasks} href={(t: any) => `/tasks/${t.id}`} empty="No tasks yet. Create a mitigation task to track treatment."
              actions={can('tasks:write') && <Button size="sm" onClick={() => navigate(mitigationTaskHref(rec.data))}><Plus className="size-3.5" />Create mitigation task</Button>}
              columns={[
                { key: 'ref', label: 'Task', className: 'font-mono text-xs' }, { key: 'title', label: 'Title' }, { key: 'type', label: 'Type', render: (t: any) => humanize(t.type) },
                { key: 'status', label: 'Status', render: (t: any) => <StatusBadge value={t.status} /> }, { key: 'owner_name', label: 'Owner', render: (t: any) => t.owner_name ?? 'Unassigned' },
                { key: 'due_date', label: 'Due', render: (t: any) => <span className={t.overdue ? 'text-danger font-medium' : ''}>{t.due_date ? fmtDate(dayOf(t.due_date)) : '—'}{t.overdue ? ' · overdue' : ''}</span> },
              ]} />
          ),
        },
        {
          key: 'acceptance', label: 'Acceptance', count: (rec) => rec.related.approvals?.length, render: (rec) => {
            const r = rec.data;
            const acc = rec.related.acceptance;
            return (
              <div className="flex flex-col gap-5">
                {r.status === 'accepted' && (
                  <Panel title="Current acceptance" actions={<StatusBadge value="accepted" />}>
                    <FieldList items={[
                      { label: 'Accepted by (final approver)', value: acc?.accepted_by_name },
                      { label: 'Expires', value: r.acceptance_expiry ? `${fmtDate(dayOf(r.acceptance_expiry))} (${fmtRelative(dayOf(r.acceptance_expiry))})` : null },
                      { label: 'Approval', value: acc?.acceptance_approval_id ? <Link className="text-primary hover:underline" to={`/tasks/approvals/${acc.acceptance_approval_id}`}>View approval record</Link> : null },
                    ]} />
                  </Panel>
                )}
                <RelatedList title="Acceptance history" rows={rec.related.approvals} href={(a: any) => `/tasks/approvals/${a.id}`} empty="No acceptance has been requested for this risk."
                  columns={[
                    { key: 'ref', label: 'Approval', className: 'font-mono text-xs' },
                    { key: 'status', label: 'Outcome', render: (a: any) => <StatusBadge value={a.status} /> },
                    { key: 'expiry', label: 'Requested expiry', render: (a: any) => a.payload?.expiry ? fmtDate(a.payload.expiry) : '—' },
                    { key: 'requested_by_name', label: 'Requested by' },
                    { key: 'created_at', label: 'Requested', render: (a: any) => fmtDateTime(a.created_at) },
                    { key: 'decided_at', label: 'Decided', render: (a: any) => a.decided_at ? fmtDateTime(a.decided_at) : a.status === 'pending' ? `Awaiting ${a.current_stage_name}` : '—' },
                  ]} />
                <p className="text-xs text-muted-foreground flex items-center gap-1.5"><CheckCircle2 className="size-3.5" />Changing the residual likelihood, residual impact or treatment invalidates a pending or granted acceptance.</p>
              </div>
            );
          },
        },
      ]}
      aside={(rec) => (
        <Panel title="Scales in use">
          <p className="text-xs text-muted-foreground">Likelihood: {model.likelihood.map((l, i) => `${i + 1} ${l}`).join(' · ')}</p>
          <p className="text-xs text-muted-foreground mt-2">Impact: {model.impact.map((l, i) => `${i + 1} ${l}`).join(' · ')}</p>
          <p className="text-xs text-muted-foreground mt-2">Ratings: critical ≥ {model.thresholds.critical}, high ≥ {model.thresholds.high}, medium ≥ {model.thresholds.medium}. Rating uses residual when scored.</p>
          {rec.data.asset_count === 0 && <p className="text-xs text-warning mt-2">No assets linked — impact on specific systems is unknown.</p>}
        </Panel>
      )}
    />
  );
}

const mitigationTaskHref = (r: RiskRow) => newTaskHref({
  title: 'New mitigation task',
  links: [{ type: 'risk', id: r.id, label: `${r.ref} ${r.title}` }],
  initial: { type: 'mitigation', priority: ['critical', 'high'].includes(r.rating) ? 'high' : 'medium', site_id: (r as any).site_id, owner_id: (r as any).owner_id },
  returnTo: `/risks/${r.id}?tab=mitigation`,
});

/** Legacy deep link `?newTask=1` → the New task page, pre-linked to this risk. */
function NewTaskRedirect({ risk }: { risk: RiskRow }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const wanted = params.get('newTask') === '1';
  useEffect(() => { if (wanted) navigate(mitigationTaskHref(risk), { replace: true }); }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
