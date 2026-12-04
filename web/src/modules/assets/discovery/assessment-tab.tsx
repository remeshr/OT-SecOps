import { ExternalLink, Plus, ShieldAlert } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ForbiddenState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { DiscoveryOverview } from './discovery-page';

interface JobRow { id: string; ref: string; name: string; status: string; approval_status?: string; site_name?: string; window_title?: string; target_scope?: string; requested_by_name?: string; created_at: string }

const COLUMNS: ColumnSpec<JobRow>[] = [
  { key: 'ref', label: 'Request', kind: 'mono', width: 110 },
  { key: 'name', label: 'Name', kind: 'title', width: 260, sub: (r) => r.target_scope?.slice(0, 80) ?? '' },
  { key: 'status', label: 'Status', kind: 'status', width: 160 },
  { key: 'approval_status', label: 'Approval', kind: 'status', width: 130 },
  { key: 'site_name', label: 'Site', width: 160 },
  { key: 'window_title', label: 'Maintenance window', width: 200 },
  { key: 'requested_by_name', label: 'Requested by', kind: 'user', width: 150 },
  { key: 'created_at', label: 'Created', kind: 'datetime', width: 160 },
];

export function AssessmentTab({ overview }: { overview?: DiscoveryOverview }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  if (!can('vulns:read')) return <Card><ForbiddenState message="Active assessment requests are managed with Vulnerability Management. Ask for read access to see them." /></Card>;
  return (
    <div className="flex flex-col gap-4">
      <div role="note" className="flex flex-col sm:flex-row items-start gap-3 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
        <ShieldAlert className="size-4 mt-0.5 shrink-0" aria-hidden />
        <div className="flex-1">
          <span className="font-medium">Active assessment is separately controlled.</span>{' '}
          <span className="opacity-90">Passive discovery remains the default. Each active request needs {overview?.policy?.activeAssessmentRequiresApproval === false ? 'approval per organisation policy' : 'multi-stage approval (security and plant operations)'}, a defined scope with exclusions, and an approved maintenance window. In demonstration organisations execution is simulated.</span>
        </div>
        <Button size="sm" variant="outline" className="shrink-0" asChild><Link to="/vulnerabilities/assessments"><ExternalLink className="size-3.5" />Assessment Jobs</Link></Button>
      </div>
      <ResourceTable<JobRow>
        resource="assessment_jobs" stateKey="discovery-active-assessments" columns={COLUMNS} defaultSort="-created_at" selectable={false}
        baseFilters={{ method: 'active' }} filters={[{ key: 'status' }, { key: 'approval_status' }, { key: 'site_id', label: 'Site' }]}
        rowHref={(r) => `/vulnerabilities/assessments/${r.id}`} exportTitle="Active assessment requests"
        toolbar={can('vulns:write') && <Button size="sm" className="h-8" onClick={() => navigate('/assets/discovery/assessments/new')}><Plus className="size-3.5" />Request active assessment</Button>}
        emptyState={<EmptyState icon={<ShieldAlert />} title="No active assessment requests" description="Use passive discovery first. Request an active assessment only where passive data cannot identify a device, and only within a maintenance window."
          action={can('vulns:write') && <Button variant="outline" onClick={() => navigate('/assets/discovery/assessments/new')}><Plus className="size-4" />Request active assessment</Button>} />}
      />
    </div>
  );
}
