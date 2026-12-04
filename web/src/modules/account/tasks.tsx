import { Link } from 'react-router-dom';
import { Page } from '@/components/app/page';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ApprovalsList, ErrorState, RequestsList, TasksList, useApprovalDrawer, useMyWork, WorkSkeleton } from './work-lists';

export default function MyTasksPage() {
  const w = useMyWork();
  const { open, drawer } = useApprovalDrawer();
  return (
    <Page title="My Tasks & Approvals" description="Work assigned to you, decisions waiting for you and the approvals you have requested."
      actions={<Button variant="outline" asChild><Link to="/inbox">Open inbox</Link></Button>}>
      {drawer}
      {w.isError ? <Card><ErrorState error={w.error} onRetry={() => w.refetch()} /></Card> : !w.data ? <WorkSkeleton /> : (
        <div className="grid gap-5 xl:grid-cols-2">
          <div className="xl:col-span-2"><ApprovalsList w={w.data} onOpen={open} /></div>
          <TasksList w={w.data} />
          <RequestsList w={w.data} onOpen={open} />
        </div>
      )}
    </Page>
  );
}
