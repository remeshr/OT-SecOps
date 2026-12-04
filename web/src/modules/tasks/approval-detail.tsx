import { ArrowUpRight, Fingerprint, ShieldCheck, Users } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { ApprovalPanel, useApproval } from '@/components/app/approval-panel';
import { Page } from '@/components/app/page';
import { FieldList, Panel } from '@/components/app/record-detail';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SUBJECT_LABEL, subjectHref } from './lib';

const HIDDEN = new Set(['changeId', 'riskId', 'policyId', 'id', 'asset_ids', 'window_id', 'site_id', 'content']);

function renderValue(v: unknown) {
  if (v === null || v === undefined || v === '') return null;
  if (Array.isArray(v)) return v.length ? `${v.length} item${v.length === 1 ? '' : 's'}` : 'None';
  if (typeof v === 'object') return <code className="text-xs break-all">{JSON.stringify(v)}</code>;
  if (typeof v === 'string' && v.length > 160) return <span className="whitespace-pre-wrap">{v}</span>;
  return String(v);
}

export default function ApprovalDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const ap = useApproval(id);
  if (ap.isLoading) return <PageSkeleton />;
  if (ap.isError || !ap.data) return <Page title="Approval unavailable"><Card><ErrorState error={ap.error} onRetry={() => ap.refetch()} /></Card></Page>;
  const a = ap.data as any;
  const href = subjectHref(a.subject_type, a.subject_id);
  const payload = a.payload && typeof a.payload === 'object' ? Object.entries(a.payload).filter(([k]) => !HIDDEN.has(k)) : [];
  const assetCount = Array.isArray(a.payload?.asset_ids) ? a.payload.asset_ids.length : null;
  const expired = a.expires_at && new Date(a.expires_at) < new Date();
  return (
    <Page title={a.title} crumbs={[{ title: a.ref }]}
      meta={<div className="flex items-center gap-1.5 flex-wrap"><span className="font-mono text-xs text-muted-foreground">{a.ref}</span><StatusBadge value={a.status} /><Pill tone="brand" icon={false}>{SUBJECT_LABEL[a.subject_type] ?? humanize(a.subject_type)}</Pill></div>}
      description={a.summary}
      actions={href && <Button variant="outline" asChild><Link to={href}><ArrowUpRight className="size-4" />Open {SUBJECT_LABEL[a.subject_type]?.toLowerCase() ?? 'subject'}{a.subject_ref ? ` ${a.subject_ref}` : ''}</Link></Button>}>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5 min-w-0">
          {a.status === 'invalidated' && <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger"><span className="font-semibold">Invalidated.</span> The subject changed materially after this request was made. A new request must be submitted for the changed plan.</div>}
          {a.status === 'pending' && expired && <div role="alert" className="rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">This request passed its expiry ({fmtDateTime(a.expires_at)}). It will be marked expired and cannot be approved.</div>}
          <Panel title="What is being approved" description="The exact plan submitted for approval. Its fingerprint binds the decision; any material change invalidates it.">
            {payload.length ? <FieldList items={payload.map(([k, v]) => ({ label: humanize(k), value: renderValue(v), wide: typeof v === 'string' && v.length > 80 }))} /> : <p className="text-sm text-muted-foreground">No plan details were recorded with this request.</p>}
            {assetCount !== null && <p className="text-xs text-muted-foreground mt-3">{assetCount} asset(s) in scope — see the subject record for details.</p>}
            {a.payload?.content && <details className="mt-3"><summary className="text-sm cursor-pointer text-primary">Show submitted content</summary><pre className="mt-2 whitespace-pre-wrap text-xs rounded-lg bg-muted p-3 max-h-96 overflow-auto">{a.payload.content}</pre></details>}
          </Panel>
          <Panel title="Request">
            <FieldList items={[
              { label: 'Requested by', value: a.requested_by_name },
              { label: 'Requested', value: `${fmtDateTime(a.created_at, undefined, true)} (${fmtRelative(a.created_at)})` },
              { label: 'Expires', value: a.expires_at ? `${fmtDateTime(a.expires_at, undefined, true)}${a.status === 'pending' ? ` (${fmtRelative(a.expires_at)})` : ''}` : 'No expiry' },
              { label: 'Decided', value: a.decided_at ? fmtDateTime(a.decided_at, undefined, true) : null },
              { label: 'Site', value: a.site_name ?? 'All sites' },
              { label: 'Plan fingerprint', value: <span className="inline-flex items-center gap-1 font-mono text-xs"><Fingerprint className="size-3.5" />{String(a.payload_hash).slice(0, 16)}…</span> },
            ]} />
          </Panel>
        </div>
        <aside className="flex flex-col gap-5">
          <ApprovalPanel approvalId={id} onDecided={() => ap.refetch()} />
          <Panel title={<span className="inline-flex items-center gap-2"><Users className="size-4" />Controls</span>}>
            <ul className="text-xs text-muted-foreground flex flex-col gap-1.5 list-disc ps-4">
              <li>Separation of duties: the requester cannot approve, and one person cannot approve two stages{a.requested_by === user?.id ? ' — you requested this, so you can only withdraw it' : ''}.</li>
              <li>Delegation is limited to people holding the stage permission; delegations are recorded.</li>
              <li>Rejection requires a reason. Decisions and comments are immutable.</li>
              <li>Requests expire if not decided in time.</li>
            </ul>
          </Panel>
          {href && <Panel title={<span className="inline-flex items-center gap-2"><ShieldCheck className="size-4" />Subject</span>}><Link className="text-sm text-primary hover:underline" to={href}>{a.subject_ref ?? SUBJECT_LABEL[a.subject_type] ?? a.subject_type}</Link></Panel>}
        </aside>
      </div>
    </Page>
  );
}
