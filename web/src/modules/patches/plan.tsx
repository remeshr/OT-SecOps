import { useQuery } from '@tanstack/react-query';
import { Fingerprint } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDateTime, humanize } from '@/lib/format';
import { FieldList, Panel } from '@/components/app/record-detail';
import { BoolBadge, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Notice, NumberedList, ProblemList } from '../vulnerabilities/kit';
import { IntegrityBadge, PatchReadiness, updateTypeLabel } from './shared';

export interface DeploymentRecord {
  id: string; ref: string; title: string; patch_id: string; patch_ref?: string; patch_title?: string; update_type?: string; site_id?: string; site_name?: string; window_id?: string;
  window_title?: string; window_start?: string; change_ref?: string; method: string; status: string; approval_status?: string; simulated: boolean; target_count: number; succeeded_count: number;
  failed_count: number; started_at?: string; finished_at?: string; created_by_name?: string; plan: any; approval_id?: string; rollback_plan_id?: string; change_request_id?: string; job_id?: string;
  created_at: string; updated_at: string;
}

export function usePlanCheck(id?: string, enabled = true, refreshKey?: string) {
  return useQuery({ queryKey: ['r', 'deployments', 'plan-check', id, refreshKey], queryFn: () => get<any>(`/deployments/${id}/plan-check`), enabled: !!id && enabled });
}

/** Window in the site timezone and the viewer's timezone. */
export function WindowTimes({ starts, ends, tz }: { starts?: string; ends?: string; tz?: string }) {
  if (!starts) return <span className="text-muted-foreground">No window</span>;
  return (
    <span className="flex flex-col">
      <span>{fmtDateTime(starts, tz)} → {fmtDateTime(ends, tz)}{tz ? <span className="text-xs text-muted-foreground"> ({tz}, site time)</span> : null}</span>
      {tz && <span className="text-xs text-muted-foreground">Your time: {fmtDateTime(starts, undefined, true)}</span>}
    </span>
  );
}

/** Reviewable change plan: exactly what approvers sign off. */
export function ChangePlanReview({ dep, related, check }: { dep: DeploymentRecord; related: Record<string, any>; check?: any }) {
  const plan = dep.plan ?? {};
  const patch = related.patch;
  const rb = related.rollback;
  const w = related.window;
  const targets: any[] = related.targets ?? [];
  const safety = targets.filter((t) => t.safety_relevant);
  return (
    <div className="flex flex-col gap-5">
      {check && (
        <Panel title="Pre-approval checks" actions={check.approval ? <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Fingerprint className="size-3.5" aria-hidden />Plan fingerprint <span className="font-mono">{check.currentFingerprint}</span></span> : null}>
          <ProblemList problems={check.problems} warnings={check.warnings} okText="All blocking checks pass." />
          {check.approval && !check.approval.bound && ['approved', 'pending'].includes(check.approval.status) && (
            <Notice tone="bad" className="mt-3" title="The plan differs from what was approved">Execution will be refused and the approval invalidated. Resubmit the plan.</Notice>
          )}
          {check.approval?.bound && check.approval.status === 'approved' && <Notice tone="good" className="mt-3" title="Approval bound to this exact plan">Fingerprint {check.approval.fingerprint} matches the current plan and targets.</Notice>}
        </Panel>
      )}
      <Panel title="Package">
        <FieldList items={[
          { label: 'Update', value: patch ? <Link to={`/patches/${patch.id}`} className="hover:text-primary">{patch.ref} — {patch.title}</Link> : dep.patch_title },
          { label: 'Type', value: updateTypeLabel(patch?.update_type ?? dep.update_type) },
          { label: 'Target version', value: <span className="font-mono text-xs">{patch?.target_version ?? '—'}</span> },
          { label: 'Integrity', value: <IntegrityBadge value={patch?.integrity_status} /> },
          { label: 'Checksum (SHA-256)', value: patch?.checksum ? <span className="font-mono text-xs break-all">{patch.checksum}</span> : <span className="text-warning">Not recorded</span>, wide: true },
          { label: 'Package source', value: patch?.package_source, wide: true },
          { label: 'Readiness', value: <PatchReadiness compatibility={patch?.compatibility_status} test={patch?.test_status} /> },
          { label: 'Bound at planning', value: plan.package ? <span className="font-mono text-xs">{plan.package.targetVersion} · {String(plan.package.checksum ?? '').slice(0, 16)}…</span> : 'Not recorded (legacy plan)' },
        ]} />
      </Panel>
      <Panel title={`Exact target assets (${targets.length})`} description={safety.length ? `${safety.length} safety-relevant target(s) — operations & safety sign-off is mandatory.` : undefined}>
        <div className="overflow-x-auto -mx-5">
          <table className="w-full text-sm">
            <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">{['#', 'Asset', 'Criticality', 'Current version', 'Zone', 'Dependent systems'].map((h) => <th key={h} scope="col" className="px-5 py-2 font-normal">{h}</th>)}</tr></thead>
            <tbody>
              {targets.map((t, i) => (
                <tr key={t.id ?? t.asset_id} className="border-t border-border">
                  <td className="px-5 py-2 tabular text-muted-foreground">{i + 1}</td>
                  <td className="px-5 py-2"><Link to={`/assets/${t.asset_id}`} className="hover:text-primary font-medium">{t.asset_name}</Link> <SafetyBadge value={t.safety_relevant} /><div className="font-mono text-[0.6875rem] text-muted-foreground">{t.asset_ref}</div></td>
                  <td className="px-5 py-2"><SeverityBadge value={t.criticality} /></td>
                  <td className="px-5 py-2 font-mono text-xs">{t.firmware ?? t.os ?? '—'}</td>
                  <td className="px-5 py-2">{t.zone_name ?? '—'}</td>
                  <td className="px-5 py-2 text-xs">{t.dependents ? <span className="text-warning">{t.dependents}</span> : <span className="text-muted-foreground">None recorded</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Schedule & impact">
          <FieldList columns={1} items={[
            { label: 'Maintenance window', value: w ? <span className="flex flex-col"><span className="font-medium">{w.ref} · {w.title}</span><WindowTimes starts={w.starts_at} ends={w.ends_at} tz={w.site_timezone} /></span> : null },
            { label: 'Production constraints', value: w?.production_constraints },
            { label: 'Expected downtime', value: plan.expectedDowntimeMinutes != null ? `${plan.expectedDowntimeMinutes} minutes per target` : null },
            { label: 'Reboot required', value: <BoolBadge value={patch?.reboot_required} /> },
            { label: 'Dependencies', value: plan.dependencies },
            { label: 'Method', value: humanize(dep.method) },
            { label: 'Backup confirmed', value: <BoolBadge value={plan.backupConfirmed} yes="Confirmed" no="Not confirmed" /> },
          ]} />
        </Panel>
        <Panel title="Pre-checks"><NumberedList items={plan.prechecks} /></Panel>
        <Panel title="Execution steps"><NumberedList items={plan.steps} /></Panel>
        <Panel title="Success criteria"><NumberedList items={plan.successCriteria} /></Panel>
        <Panel title="Abort criteria"><NumberedList items={plan.abortCriteria} /></Panel>
        <Panel title="Rollback procedure" actions={rb ? <StatusBadge value={rb.rollback_supported === 'yes' ? 'supported' : rb.rollback_supported === 'no' ? 'unsupported' : rb.rollback_supported} label={`Rollback: ${humanize(rb.rollback_supported)}`} /> : null}>
          {rb ? (
            <FieldList columns={1} items={[
              { label: 'Plan', value: `${rb.ref} — ${rb.title}` }, { label: 'Prerequisites', value: rb.prerequisites }, { label: 'Steps', value: <p className="whitespace-pre-wrap">{rb.steps}</p> },
              { label: 'Verification', value: rb.verification_criteria }, { label: 'Responsible engineer', value: rb.engineer_name },
            ]} />
          ) : <p className="text-sm text-danger">No rollback plan linked — submission is blocked.</p>}
        </Panel>
      </div>
      <Panel title="Required approvers">
        <p className="text-sm text-muted-foreground">Patch deployment workflow: 1) Security review (patches:approve) · 2) Operations & safety sign-off (patches:approve). The requester cannot approve, and one person cannot approve both stages. Any edit to plan or targets after approval invalidates it.</p>
      </Panel>
    </div>
  );
}
