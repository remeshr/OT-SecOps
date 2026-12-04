import { FlaskConical, Pencil, Rocket } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { fmtDate, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useRecord, type RecordResult } from '@/hooks/use-resource';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { BoolBadge, SafetyBadge, SeverityBadge, StatusBadge, Tags } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Notice } from '../vulnerabilities/kit';
import { IntegrityBadge, PatchReadiness, readiness, updateTypeLabel, type PatchRow } from './shared';

function Overview({ r }: { r: RecordResult<PatchRow> }) {
  const p = r.data;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Package & integrity">
        <FieldList items={[
          { label: 'Patch identifier', value: <span className="font-mono text-xs">{p.patch_identifier}</span> }, { label: 'Type', value: updateTypeLabel(p.update_type) },
          { label: 'Target version', value: <span className="font-mono text-xs">{p.target_version ?? '—'}</span> }, { label: 'Applicable versions', value: p.applicable_versions },
          { label: 'Products', value: <Tags values={p.products} max={8} />, wide: true },
          { label: 'Package source', value: p.package_source, wide: true },
          { label: 'Checksum (SHA-256)', value: p.checksum ? <span className="font-mono text-xs break-all">{p.checksum}</span> : null, wide: true },
          { label: 'Integrity', value: <IntegrityBadge value={p.integrity_status} /> }, { label: 'Released', value: fmtDate(p.release_date) },
        ]} />
      </Panel>
      <Panel title="Operational considerations">
        <FieldList items={[
          { label: 'Reboot required', value: <BoolBadge value={p.reboot_required} /> }, { label: 'Expected downtime', value: p.downtime_minutes != null ? `${p.downtime_minutes} min` : null },
          { label: 'Vendor qualified', value: <StatusBadge value={p.vendor_qualified} /> }, { label: 'Deployment method', value: humanize(p.deployment_method) },
          { label: 'Prerequisites', value: p.prerequisites, wide: true }, { label: 'Vendor guidance', value: p.vendor_guidance, wide: true },
          { label: 'Advisory', value: p.advisory_id ? <Link to={`/patches/advisories/${p.advisory_id}`} className="hover:text-primary">{p.advisory_code}</Link> : null },
        ]} />
      </Panel>
      <Panel title="Validation status" className="lg:col-span-2">
        <FieldList columns={3} items={[
          { label: 'Deployment readiness', value: <PatchReadiness compatibility={p.compatibility_status} test={p.test_status} /> },
          { label: 'Compatibility', value: <StatusBadge value={p.compatibility_status} /> }, { label: 'Test status', value: <StatusBadge value={p.test_status} /> },
          { label: 'Approval', value: <StatusBadge value={p.approval_status} /> }, { label: 'Lifecycle', value: <StatusBadge value={p.lifecycle} /> },
          { label: 'Rollback plans', value: r.related.rollback?.length ? `${r.related.rollback.length} recorded` : <span className="text-warning">None — required before deployment</span> },
        ]} />
      </Panel>
    </div>
  );
}

export default function PatchDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const rec = useRecord<PatchRow>('patches', id);
  useAiRecordContext(rec.data ? { type: 'patches', id, label: `${rec.data.data.ref} ${rec.data.data.title}` } : null);
  return (
    <>
      <RecordDetail<PatchRow> resource="patches" id={id} title={(p) => p.title} crumbs={(p) => [{ title: p.ref }]}
        eyebrow={(p) => <span className="text-xs">{p.ref} · {p.vendor} · {updateTypeLabel(p.update_type)}</span>}
        badges={(p) => <><SeverityBadge value={p.severity} /><PatchReadiness compatibility={p.compatibility_status} test={p.test_status} /><StatusBadge value={p.lifecycle} /></>}
        status={(p) => <StatusBadge value={p.lifecycle} />}
        actions={(r) => can('patches:write') && (
          <>
            <Button variant="outline" onClick={() => navigate(`/patches/${id}/edit`)}><Pencil className="size-4" />Edit</Button>
            <Button variant="outline" onClick={() => navigate(`/patches/testing/new?patch=${id}`)}><FlaskConical className="size-4" />Record test</Button>
            <Button onClick={() => navigate(`/patches/deployments/new?patch=${id}`)} disabled={r.data.affected_asset_count === 0}><Rocket className="size-4" />Plan deployment</Button>
          </>
        )}
        summary={(r) => readiness(r.data.compatibility_status, r.data.test_status) === 'not_validated'
          ? <Notice tone="warn" title="Not validated for deployment">There is no compatibility evidence with a passed, signed-off test yet. Do not assume this update is safe for OT assets.</Notice>
          : readiness(r.data.compatibility_status, r.data.test_status) === 'blocked' ? <Notice tone="bad" title="Blocked">Testing failed or the update is incompatible. See Compatibility tests.</Notice> : null}
        tabs={[
          { key: 'overview', label: 'Overview', render: (r) => <Overview r={r} /> },
          { key: 'assets', label: 'Applicable assets', count: (r) => r.related.assets?.length, render: (r) => (
            <RelatedList rows={r.related.assets} href={(a) => `/assets/${a.id}`} empty="No assets are mapped to this update."
              columns={[{ key: 'ref', label: 'Asset ID', className: 'font-mono text-xs' }, { key: 'name', label: 'Asset', render: (a) => <span className="inline-flex items-center gap-1.5">{a.name}<SafetyBadge value={a.safety_relevant} /></span> },
                { key: 'criticality', label: 'Criticality', render: (a) => <SeverityBadge value={a.criticality} /> }, { key: 'site_name', label: 'Site' },
                { key: 'installed_version', label: 'Installed version', className: 'font-mono text-xs' }, { key: 'status', label: 'Status', render: (a) => <StatusBadge value={a.status} /> }]} />
          ) },
          { key: 'vulns', label: 'Vulnerabilities addressed', count: (r) => r.related.vulnerabilities?.length, render: (r) => (
            <RelatedList rows={r.related.vulnerabilities} href={(v) => `/vulnerabilities/${v.id}`} empty="No findings are linked to this update."
              columns={[{ key: 'ref', label: 'Finding', className: 'font-mono text-xs' }, { key: 'cve', label: 'Identifier', className: 'font-mono text-xs' }, { key: 'title', label: 'Title' }, { key: 'severity', label: 'Severity', render: (v) => <SeverityBadge value={v.severity} /> }, { key: 'status', label: 'Status', render: (v) => <StatusBadge value={v.status} /> }]} />
          ) },
          { key: 'tests', label: 'Compatibility tests', count: (r) => r.related.tests?.length, render: (r) => (
            <RelatedList rows={r.related.tests} href={(t) => `/patches/testing?f=${encodeURIComponent(JSON.stringify({ patch_id: [id] }))}&open=${t.id}`} empty="No tests recorded. Record a lab or staging test before planning a deployment."
              columns={[{ key: 'ref', label: 'Test', className: 'font-mono text-xs' }, { key: 'environment', label: 'Environment' }, { key: 'outcome', label: 'Outcome', render: (t) => <StatusBadge value={t.outcome} /> },
                { key: 'operational_acceptance', label: 'Acceptance', render: (t) => <StatusBadge value={t.operational_acceptance} /> }, { key: 'tested_by_name', label: 'Tester' }, { key: 'signed_off_by_name', label: 'Signed off by', render: (t) => t.signed_off_by_name ?? <span className="text-muted-foreground">Not signed off</span> }]} />
          ) },
          { key: 'rollback', label: 'Rollback', count: (r) => r.related.rollback?.length, render: (r) => (
            <RelatedList rows={r.related.rollback} href={() => '/patches/rollback'} empty="No rollback plan. Deployments cannot be submitted without one."
              columns={[{ key: 'ref', label: 'Plan', className: 'font-mono text-xs' }, { key: 'title', label: 'Title' }, { key: 'rollback_supported', label: 'Supported', render: (x) => <StatusBadge value={x.rollback_supported === 'yes' ? 'supported' : x.rollback_supported === 'no' ? 'unsupported' : x.rollback_supported} label={humanize(x.rollback_supported)} /> }, { key: 'engineer_name', label: 'Engineer' }, { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> }]} />
          ) },
          { key: 'deployments', label: 'Deployments', count: (r) => r.related.deployments?.length, render: (r) => (
            <RelatedList rows={r.related.deployments} href={(d) => `/patches/deployments/${d.id}`} empty="No deployments planned."
              columns={[{ key: 'ref', label: 'Deployment', className: 'font-mono text-xs' }, { key: 'title', label: 'Title' }, { key: 'status', label: 'Status', render: (d) => <StatusBadge value={d.status} /> }, { key: 'target_count', label: 'Targets' }, { key: 'succeeded_count', label: 'Succeeded' }, { key: 'failed_count', label: 'Failed' }]} />
          ) },
        ]}
      />
    </>
  );
}
