import { useState } from 'react';
import { ExternalLink, FileCheck2, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { useRecord } from '@/hooks/use-resource';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { Page } from '@/components/app/page';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Segmented } from '../vulnerabilities/kit';
import { DEP_COLUMNS } from './deployments';
import { ChangePlanReview, usePlanCheck, type DeploymentRecord } from './plan';

function Review({ id }: { id: string }) {
  const rec = useRecord<DeploymentRecord>('deployments', id);
  const check = usePlanCheck(id, true, rec.data?.data.updated_at);
  if (!rec.data) return <div className="p-5"><Skeleton className="h-64 w-full ots-skeleton" /></div>;
  return (
    <div className="p-5 flex flex-col gap-5">
      <div className="flex justify-end"><Button size="sm" variant="outline" asChild><Link to={`/patches/deployments/${id}`}><ExternalLink className="size-3.5" />Open deployment</Link></Button></div>
      {rec.data.data.approval_id && <ApprovalPanel approvalId={rec.data.data.approval_id} onDecided={() => rec.refetch()} />}
      <ChangePlanReview dep={rec.data.data} related={rec.data.related} check={check.data} />
    </div>
  );
}

export default function DeploymentApprovalsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [view, setView] = useState('pending_approval');
  const base = view ? { status: view === 'draft' ? ['draft'] : view === 'approved' ? ['approved'] : ['pending_approval'] } : { status: ['draft', 'pending_approval', 'approved'] };
  return (
    <Page title="Deployment Approvals" description="Reviewable change plans: exact targets, package and checksum, prechecks, backup, dependencies, downtime, window, steps, success and abort criteria, rollback and required approvers."
      actions={can('patches:write') && <Button onClick={() => navigate('/patches/deployments/new')}><Plus className="size-4" />Plan deployment</Button>}>
      <ResourceTable<DeploymentRecord> resource="deployments" stateKey={`deployments:approvals:${view}`} columns={DEP_COLUMNS} defaultSort="-updated_at" baseFilters={base} selectable={false}
        toolbar={<Segmented label="Approval state" value={view} onChange={setView} options={[{ value: 'pending_approval', label: 'Awaiting approval' }, { value: 'approved', label: 'Approved, not executed' }, { value: 'draft', label: 'Drafts' }, { value: '', label: 'All' }]} />}
        filters={[{ key: 'site_id', label: 'Site' }, { key: 'method' }, { key: 'update_type' }]}
        drawerTitle={(r) => `${r.ref} · ${r.title}`} drawer={(r) => <Review id={r.id} />}
        exportTitle="Deployment change plans"
        emptyState={<EmptyState icon={<FileCheck2 />} title="Nothing in this view" description="Submitted deployment plans appear here for security and operations review." />} />
    </Page>
  );
}
