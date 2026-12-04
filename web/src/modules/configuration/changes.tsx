import { useEffect, useState } from 'react';
import { History, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fmtDateTime } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAction } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { FieldList } from '@/components/app/record-detail';
import { EnumSelect, RefSelect, UserSelect } from '@/components/app/pickers';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Field, Notice, Segmented } from '../vulnerabilities/kit';
import { DiffViewer } from './diff-viewer';
import { AuthorisationBadge } from './shared';

interface ChangeRow {
  id: string; ref: string; summary: string; config_item_id: string; config_name?: string; asset_id: string; asset_ref?: string; asset_name?: string; site_name?: string; from_version?: number; to_version: number;
  detected_at: string; authorised: string; change_request_id?: string; change_ref?: string; owner_id?: string; owner_name?: string; status: string; created_at: string; updated_at: string;
}

const COLUMNS: ColumnSpec<ChangeRow>[] = [
  { key: 'ref', label: 'Change', kind: 'mono', width: 100 },
  { key: 'summary', label: 'Summary', kind: 'title', width: 300, sub: (r) => `${r.config_name ?? ''} · v${r.from_version ?? '?'} → v${r.to_version}` },
  { key: 'asset_name', label: 'Asset', width: 170, render: (r) => <Link to={`/assets/${r.asset_id}`} onClick={(e) => e.stopPropagation()} className="hover:text-primary">{r.asset_name}</Link> },
  { key: 'site_name', label: 'Site', width: 150 },
  { key: 'detected_at', label: 'Detected', kind: 'datetime', width: 150 },
  { key: 'authorised', label: 'Authorisation', width: 150, render: (r) => <AuthorisationBadge value={r.authorised} /> },
  { key: 'change_ref', label: 'Change request', kind: 'mono', width: 130 },
  { key: 'status', label: 'Review', kind: 'status', width: 130 },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 150 },
];

function ReviewPanel({ c, close }: { c: ChangeRow; close: () => void }) {
  const { can } = useAuth();
  const [s, setS] = useState<any>({});
  useEffect(() => setS({ authorised: c.authorised === 'unknown' ? 'authorised' : c.authorised, status: c.status === 'unreviewed' ? 'accepted' : c.status, change_request_id: c.change_request_id ?? null, owner_id: c.owner_id ?? null, note: '', create_task: false }), [c.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = useAction(`/config/changes/${c.id}/review`, { invalidate: ['config_changes', 'config_items', 'tasks'], success: (r: any) => r.taskRef ? `Review recorded · investigation task ${r.taskRef} created` : 'Review recorded', onSuccess: close });
  const needsJustification = (s.authorised === 'authorised' && !s.change_request_id) || (s.authorised === 'unauthorised' && s.status === 'accepted') || s.status === 'reverted';
  return (
    <div className="p-4 sm:p-5 flex flex-col gap-5 min-w-0">
      <div className="flex flex-wrap gap-1.5"><AuthorisationBadge value={c.authorised} /><StatusBadge value={c.status} /></div>
      <FieldList columns={1} items={[
        { label: 'Configuration', value: <Link to={`/configuration/${c.config_item_id}?tab=compare`} className="hover:text-primary">{c.config_name}</Link> },
        { label: 'Asset', value: c.asset_name }, { label: 'Detected', value: fmtDateTime(c.detected_at) }, { label: 'Versions', value: `v${c.from_version ?? '?'} → v${c.to_version}` },
      ]} />
      {c.from_version && <DiffViewer itemId={c.config_item_id} versions={Array.from({ length: c.to_version }, (_, i) => ({ version: i + 1, collected_at: '', source: '' })).filter((v) => v.version === c.from_version || v.version === c.to_version)} current={c.to_version} initialFrom={c.from_version} />}
      {can('config:write') ? (
        <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <h3 className="text-sm font-semibold flex items-center gap-2"><ShieldCheck className="size-4 text-primary" />Review & ownership</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Authorisation" htmlFor="cr-a"><EnumSelect id="cr-a" value={s.authorised} onChange={(v) => setS({ ...s, authorised: v })} options={[{ value: 'authorised', label: 'Authorised' }, { value: 'unauthorised', label: 'Unauthorised' }, { value: 'unknown', label: 'Not yet determined' }]} /></Field>
            <Field label="Review outcome" htmlFor="cr-s"><EnumSelect id="cr-s" value={s.status} onChange={(v) => setS({ ...s, status: v })} options={[{ value: 'accepted', label: 'Accepted' }, { value: 'investigating', label: 'Investigate' }, { value: 'reverted', label: 'Reverted (manually)' }, { value: 'unreviewed', label: 'Unreviewed' }]} /></Field>
            <Field label="Authorising change request" htmlFor="cr-cr" className="sm:col-span-2"><RefSelect id="cr-cr" resource="change_requests" value={s.change_request_id} onChange={(v) => setS({ ...s, change_request_id: v })} placeholder="Link a change request" /></Field>
            <Field label="Owner" htmlFor="cr-o" className="sm:col-span-2"><UserSelect id="cr-o" value={s.owner_id} onChange={(v) => setS({ ...s, owner_id: v })} permission="config:read" /></Field>
            <Field label={needsJustification ? 'Justification (required)' : 'Note'} htmlFor="cr-n" className="sm:col-span-2"><Textarea id="cr-n" rows={3} value={s.note} onChange={(e) => setS({ ...s, note: e.target.value })} /></Field>
            {s.status === 'investigating' && (
              <label className="sm:col-span-2 flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">Create an investigation task (security analysts are notified for unauthorised changes)
                <Switch checked={s.create_task} onCheckedChange={(v) => setS({ ...s, create_task: v })} aria-label="Create investigation task" /></label>
            )}
          </div>
          {s.status === 'reverted' && <Notice tone="info">Reverting is done manually through an approved restore; OT Security Operations does not write configuration. Use “Request restore” on the configuration.</Notice>}
          <div className="flex flex-col sm:flex-row sm:justify-end"><Button onClick={() => act.mutate({ ...s, note: s.note || undefined })} disabled={act.isPending || (needsJustification && (s.note?.trim().length ?? 0) < 10)}>{act.isPending ? 'Saving…' : 'Record review'}</Button></div>
        </div>
      ) : <Notice tone="info">Reviewing changes requires config:write.</Notice>}
    </div>
  );
}

export default function ConfigChangesPage() {
  const [view, setView] = useState('');
  const base = view === 'unreviewed' ? { status: ['unreviewed'] } : view === 'unauthorised' ? { authorised: ['unauthorised'] } : view === 'investigating' ? { status: ['investigating'] } : undefined;
  return (
    <Page title="Configuration Changes" description="Detected changes between collected versions, with ownership, link to the authorising change request, authorisation status and investigation.">
      <ResourceTable<ChangeRow> resource="config_changes" stateKey={`config_changes:${view}`} columns={COLUMNS} defaultSort="-detected_at" baseFilters={base} exportTitle="Configuration changes"
        toolbar={<Segmented label="Change view" value={view} onChange={setView} options={[{ value: '', label: 'All' }, { value: 'unreviewed', label: 'Unreviewed' }, { value: 'unauthorised', label: 'Unauthorised' }, { value: 'investigating', label: 'Investigating' }]} />}
        filters={[{ key: 'authorised' }, { key: 'status' }, { key: 'site_id', label: 'Site' }, { key: 'asset_id', label: 'Asset' }, { key: 'owner_id', label: 'Owner' }, { key: 'detected_at', kind: 'daterange' }]}
        searchPlaceholder="Search change, summary, asset…"
        bulkActions={[{ label: 'Assign owner', perm: 'config:write', prompt: { field: 'owner_id', label: 'Owner', kind: 'user' } }]}
        drawerTitle={(r) => `${r.ref} · ${r.summary}`} drawer={(r, close) => <ReviewPanel c={r} close={close} />}
        emptyState={<EmptyState icon={<History />} title="No configuration changes" description="Changes appear when a newly collected version differs from the previous one." />} />
    </Page>
  );
}
