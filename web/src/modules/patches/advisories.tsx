import { useState } from 'react';
import { ExternalLink, FileWarning, Plus } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { fmtDate } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAction } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { SafetyBadge, SeverityBadge, StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { EnumSelect } from '@/components/app/pickers';
import { ActionPanel, Field } from '../vulnerabilities/kit';
import { PatchReadiness, updateTypeLabel } from './shared';

interface AdvRow { id: string; ref: string; advisory_id: string; vendor: string; title: string; summary?: string; severity: string; products: string[]; cves: string[]; url?: string; source: string; published_at: string; matched_asset_count: number; review_status: string; created_at: string; updated_at: string }

const COLUMNS: ColumnSpec<AdvRow>[] = [
  { key: 'advisory_id', label: 'Advisory', kind: 'mono', width: 170 },
  { key: 'title', label: 'Title', kind: 'title', width: 320, sub: (r) => r.vendor },
  { key: 'severity', label: 'Severity', kind: 'severity', width: 110 },
  { key: 'matched_asset_count', label: 'Matched assets', width: 130, align: 'right', render: (r) => <span className={r.matched_asset_count ? 'tabular font-medium' : 'tabular text-muted-foreground'}>{r.matched_asset_count}</span> },
  { key: 'cves', label: 'Identifiers', width: 200, render: (r) => <Tags values={r.cves} max={2} /> },
  { key: 'products', label: 'Products', width: 220, render: (r) => <Tags values={r.products} max={2} /> },
  { key: 'review_status', label: 'Review', kind: 'status', width: 120 },
  { key: 'source', label: 'Source', width: 160 },
  { key: 'published_at', label: 'Published', kind: 'date', width: 120 },
];

export function AdvisoriesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  return (
    <Page title="Vendor Advisories" description="Vendor and authority advisories matched against the asset inventory. Matches are evidence for findings — review each advisory for applicability."
      actions={can('vulns:write') && <Button onClick={() => navigate('/patches/advisories/new')}><Plus className="size-4" />Add advisory</Button>}>
      <ResourceTable<AdvRow> resource="vendor_advisories" columns={COLUMNS} defaultSort="-published_at" rowHref={(r) => `/patches/advisories/${r.id}`} exportTitle="Vendor advisories"
        filters={[{ key: 'severity' }, { key: 'vendor', kind: 'enum', facet: true }, { key: 'review_status' }, { key: 'source', kind: 'enum', facet: true }, { key: 'published_at', kind: 'daterange' }, { key: 'matched_asset_count', kind: 'numberrange' }]}
        searchPlaceholder="Search advisory, vendor, product, identifier…"
        bulkActions={[{ label: 'Mark reviewed', perm: 'vulns:write', patch: { review_status: 'reviewed' } }]}
        emptyState={<EmptyState icon={<FileWarning />} title="No advisories" description="Connect an advisory feed in Integrations, or add advisories manually from vendor PSIRT notices." />} />
    </Page>
  );
}

export function AdvisoryDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<{ review_status: string; note: string }>({ review_status: 'reviewed', note: '' });
  const review = useAction(`/patches/advisories/${id}/review`, { invalidate: ['vendor_advisories'], success: 'Review recorded', onSuccess: () => setOpen(false) });
  return (
    <RecordDetail<AdvRow> resource="vendor_advisories" id={id} title={(a) => a.title} crumbs={(a) => [{ title: 'Vendor Advisories', path: '/patches/advisories' }, { title: a.advisory_id }]}
        eyebrow={(a) => <span className="font-mono text-xs">{a.advisory_id} · {a.vendor} · published {fmtDate(a.published_at)}</span>}
        badges={(a) => <><SeverityBadge value={a.severity} /><StatusBadge value={a.review_status} /></>} status={(a) => <StatusBadge value={a.review_status} />}
        summary={() => (
          <ActionPanel open={open} onOpenChange={setOpen} title="Record advisory review" onSubmit={() => review.mutate(s)} pending={review.isPending} disabled={s.review_status === 'not_applicable' && !s.note.trim()}>
            <Field label="Outcome" htmlFor="adv-o"><EnumSelect id="adv-o" value={s.review_status} onChange={(v) => setS({ ...s, review_status: v ?? 'reviewed' })} options={['reviewed', 'actioned', 'not_applicable']} /></Field>
            <Field label={s.review_status === 'not_applicable' ? 'Why it is not applicable (required)' : 'Note'} htmlFor="adv-n"><Textarea id="adv-n" rows={3} value={s.note} onChange={(e) => setS({ ...s, note: e.target.value })} /></Field>
          </ActionPanel>
        )}
        actions={(r) => <>
          {r.data.url && <Button variant="outline" asChild><a href={r.data.url} target="_blank" rel="noreferrer noopener"><ExternalLink className="size-4" />Open source</a></Button>}
          {can('vulns:write') && <Button onClick={() => { setS({ review_status: 'reviewed', note: '' }); setOpen(true); }}>Record review</Button>}
        </>}
        tabs={[
          { key: 'summary', label: 'Summary', render: (r) => (
            <Panel title="Advisory">
              <FieldList items={[{ label: 'Summary', value: r.data.summary, wide: true }, { label: 'Products', value: <Tags values={r.data.products} max={10} />, wide: true },
                { label: 'Identifiers', value: <Tags values={r.data.cves} max={10} />, wide: true }, { label: 'Source', value: r.data.source }, { label: 'Matched assets', value: r.data.matched_asset_count }]} />
            </Panel>
          ) },
          { key: 'assets', label: 'Matched assets', count: (r) => r.related.assets?.length, render: (r) => (
            <RelatedList rows={r.related.assets} href={(a) => `/assets/${a.id}`} empty="No inventoried asset matches this advisory."
              columns={[{ key: 'ref', label: 'Asset ID', className: 'font-mono text-xs' }, { key: 'name', label: 'Asset', render: (a) => <span className="inline-flex items-center gap-1.5">{a.name}<SafetyBadge value={a.safety_relevant} /></span> },
                { key: 'model', label: 'Model', render: (a) => [a.vendor, a.model].filter(Boolean).join(' ') }, { key: 'detected_version', label: 'Detected version', className: 'font-mono text-xs' },
                { key: 'criticality', label: 'Criticality', render: (a) => <SeverityBadge value={a.criticality} /> }, { key: 'site_name', label: 'Site' }, { key: 'status', label: 'Status', render: (a) => <StatusBadge value={a.status} /> }]} />
          ) },
          { key: 'vulns', label: 'Findings', count: (r) => r.related.vulnerabilities?.length, render: (r) => (
            <RelatedList rows={r.related.vulnerabilities} href={(v) => `/vulnerabilities/${v.id}`} empty="No findings reference this advisory."
              columns={[{ key: 'ref', label: 'Finding', className: 'font-mono text-xs' }, { key: 'title', label: 'Title' }, { key: 'severity', label: 'Severity', render: (v) => <SeverityBadge value={v.severity} /> }, { key: 'site_name', label: 'Site' }, { key: 'status', label: 'Status', render: (v) => <StatusBadge value={v.status} /> }]} />
          ) },
          { key: 'patches', label: 'Updates', count: (r) => r.related.patches?.length, render: (r) => (
            <RelatedList rows={r.related.patches} href={(p) => `/patches/${p.id}`} empty="No update linked to this advisory."
              columns={[{ key: 'ref', label: 'ID', className: 'font-mono text-xs' }, { key: 'title', label: 'Update' }, { key: 'update_type', label: 'Type', render: (p) => updateTypeLabel(p.update_type) }, { key: 'target_version', label: 'Target', className: 'font-mono text-xs' }, { key: 'readiness', label: 'Readiness', render: (p) => <PatchReadiness compatibility={p.compatibility_status} test={p.test_status} /> }]} />
          ) },
        ]} />
  );
}
