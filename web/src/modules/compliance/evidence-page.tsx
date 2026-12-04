import { useMemo, useState } from 'react';
import { Download, FileCheck2, Lock, Pencil, Upload } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { downloadFile, errorMessage } from '@/lib/api';
import { fmtBytes, fmtDate, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { RefSelect } from '@/components/app/pickers';
import { FieldList } from '@/components/app/record-detail';
import type { FormField } from '@/components/app/record-form';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { isoDay } from '@/modules/tasks/lib';
import { TASK_COLUMNS } from '@/modules/tasks/tasks-page';
import { validity } from './control-detail';
import { useComplianceSummary } from './shared';
import { ActionPanel } from '@/modules/threats/common';

export const EVIDENCE_FORM: FormField[] = [
  { key: 'title', required: true, wide: true }, { key: 'kind', label: 'Type' }, { key: 'status' },
  { key: 'valid_from', label: 'Valid from' }, { key: 'valid_until', label: 'Valid until' }, { key: 'review_date', label: 'Review date' },
  { key: 'restricted', label: 'Restricted (only compliance writers and administrators can download)' }, { key: 'description', wide: true },
];
const COLUMNS: ColumnSpec<any>[] = [
  { key: 'ref', label: 'ID', kind: 'mono', width: 100 },
  { key: 'title', label: 'Evidence', kind: 'title', width: 280, sub: (r) => [humanize(r.kind), r.filename ? `${r.filename} · ${fmtBytes(r.size_bytes)}` : 'Metadata only'].join(' · ') },
  { key: 'valid_until', label: 'Validity', width: 180, sortable: true, render: (r) => { const v = validity(r); return <StatusBadge value={v.label} label={v.label} tone={v.tone} />; } },
  { key: 'review_date', label: 'Review date', width: 130, sortable: true, render: (r) => r.review_date ? <span className={cn('tabular', String(r.review_date).slice(0, 10) < isoDay(new Date()) && 'text-danger font-medium')}>{fmtDate(String(r.review_date).slice(0, 10))}</span> : <span className="text-muted-foreground">—</span> },
  { key: 'status', label: 'Status', kind: 'status', width: 110 },
  { key: 'restricted', label: 'Access', width: 110, render: (r) => r.restricted ? <span className="inline-flex items-center gap-1 text-xs text-warning"><Lock className="size-3" />Restricted</span> : <span className="text-xs text-muted-foreground">Standard</span> },
  { key: 'record_type', label: 'Attached to', width: 140, render: (r) => r.record_type ? humanize(r.record_type) : '—' },
  { key: 'uploaded_by_name', label: 'Uploaded by', kind: 'user', width: 150 },
  { key: 'created_at', label: 'Added', kind: 'date', width: 120 },
  { key: 'sha256', label: 'SHA-256', kind: 'mono', hidden: true },
];

const ROUTE: Record<string, string> = { controls: '/compliance/controls/', policies: '/compliance/policies/', audits: '/compliance/audits/', risks: '/risks/', tasks: '/tasks/', backup_records: '/backups/status/', change_requests: '/tasks/changes/', assets: '/assets/' };

export default function EvidencePage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const sum = useComplianceSummary();
  const e = sum.data?.evidence;
  const [tab, setTab] = useState<'all' | 'expiring' | 'expired' | 'requests'>('all');
  const [upload, setUpload] = useState(false);
  const [control, setControl] = useState<string | null>(null);
  const today = isoDay(new Date());
  const in30 = useMemo(() => isoDay(new Date(Date.now() + 30 * 86_400_000)), []);
  const base = tab === 'expiring' ? { valid_until: { gte: today, lte: in30 }, status: { nin: ['requested', 'rejected'] } } : tab === 'expired' ? { valid_until: { lt: today }, status: { nin: ['requested', 'rejected'] } } : undefined;
  return (
    <Page title="Evidence" description="Evidence supporting controls, audits and records — with validity and review dates. Files are hashed and stored per organisation; restricted evidence is downloadable only by compliance writers and administrators."
      actions={can('compliance:write') && <Button onClick={() => { setControl(null); setUpload(true); }} aria-expanded={upload}><Upload className="size-4" />Upload evidence</Button>}>
      <ActionPanel open={upload} onOpenChange={setUpload} title="Upload evidence" submitLabel="Continue to control" disabled={!control}
        description="Evidence is uploaded against the control it supports, so it is linked and counted for that control."
        onSubmit={async () => navigate(`/compliance/controls/${control}?tab=evidence`)}>
        <div className="flex flex-col gap-1.5"><Label htmlFor="ev-control">Control</Label><RefSelect id="ev-control" resource="controls" value={control} onChange={setControl} placeholder="Choose a control" /></div>
      </ActionPanel>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard index={0} icon={<FileCheck2 />} label="Evidence items" value={e?.total} definition="All evidence records in the organisation." />
        <KpiCard index={1} label="Expiring ≤ 30 days" value={e?.expiring} tone={e?.expiring ? 'warn' : 'neutral'} definition="Evidence whose validity ends within 30 days." />
        <KpiCard index={2} label="Expired" value={e?.expired} tone={e?.expired ? 'bad' : 'neutral'} definition="Evidence past its valid-until date. It no longer supports a control." />
        <KpiCard index={3} label="Without expiry" value={e?.no_expiry} tone={e?.no_expiry ? 'warn' : 'neutral'} definition="Evidence without a valid-until date — validity is unknown." footnote={e ? `${e.review_overdue} review overdue` : undefined} />
      </div>
      <div role="tablist" aria-label="Evidence views" className="flex gap-1 border-b border-border overflow-x-auto">
        {([['all', 'All evidence'], ['expiring', 'Expiring'], ['expired', 'Expired'], ['requests', 'Open requests']] as const).map(([k, l]) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('px-3 py-2 text-sm -mb-px border-b-2 whitespace-nowrap', tab === k ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>
        ))}
      </div>
      {tab === 'requests' ? (
        can('tasks:read') ? <ResourceTable key="req" resource="tasks" stateKey="evidence-requests" columns={TASK_COLUMNS} baseFilters={{ type: ['evidence_request'], status: { nin: ['done', 'cancelled'] } }}
          filters={[{ key: 'owner_id', label: 'Owner' }, { key: 'overdue' }]} rowHref={(r) => `/tasks/${r.id}`} exportTitle="Open evidence requests"
          emptyState={<EmptyState title="No open evidence requests" description="Request evidence from a control owner on the control page." />} />
          : <EmptyState title="Requests need Tasks access" description="Evidence requests are tasks; your role does not include tasks:read." />
      ) : (
        <ResourceTable key={tab} resource="evidence" stateKey={`evidence-${tab}`} columns={COLUMNS} baseFilters={base} defaultSort="-created_at"
          filters={[{ key: 'status' }, { key: 'kind' }, { key: 'restricted' }, { key: 'record_type', kind: 'enum', facet: true }, { key: 'valid_until', kind: 'daterange' }, { key: 'review_date', kind: 'daterange' }]}
          exportTitle="Compliance evidence" searchPlaceholder="Search evidence…"
          drawer={(r, close) => (
            <div className="p-5 flex flex-col gap-4">
              <FieldList columns={1} items={[
                { label: 'Type', value: humanize(r.kind) }, { label: 'Validity', value: validity(r).label }, { label: 'Review date', value: r.review_date ? fmtDate(String(r.review_date).slice(0, 10)) : null },
                { label: 'Attached to', value: r.record_type ? (ROUTE[r.record_type] && r.record_id ? <button type="button" className="text-primary hover:underline" onClick={() => navigate(`${ROUTE[r.record_type]}${r.record_id}`)}>{humanize(r.record_type)}</button> : humanize(r.record_type)) : null },
                { label: 'File', value: r.filename ? `${r.filename} (${fmtBytes(r.size_bytes)})` : 'Metadata only' }, { label: 'SHA-256', value: r.sha256 && <span className="font-mono text-xs break-all">{r.sha256}</span> },
                { label: 'Restricted', value: r.restricted ? 'Yes' : 'No' }, { label: 'Uploaded by', value: r.uploaded_by_name }, { label: 'Description', value: r.description },
              ]} />
              <div className="flex flex-wrap gap-2">
                {r.filename && <Button variant="outline" onClick={() => downloadFile(`/evidence/${r.id}/download`, r.filename).catch((x) => toast.error(errorMessage(x)))}><Download className="size-4" />Download</Button>}
                {can('compliance:write') && <Button variant="outline" onClick={() => { close(); navigate(`/compliance/evidence/${r.id}/edit`); }}><Pencil className="size-4" />Edit validity & review</Button>}
              </div>
            </div>
          )}
          emptyState={<EmptyState icon={<FileCheck2 />} title="No evidence yet" description="Upload evidence on a control page — it is linked to the control automatically." />} />
      )}
    </Page>
  );
}
