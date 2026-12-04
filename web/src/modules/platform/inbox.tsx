import { useState } from 'react';
import { AtSign, Inbox as InboxIcon } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Page } from '@/components/app/page';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApprovalsList, ErrorState, RequestsList, TasksList, useApprovalDrawer, useMyWork, WorkSkeleton } from '../account/work-lists';
import { NotificationRow, useMarkRead, useNotifications, type Notification } from './notifications';

export default function InboxPage() {
  const navigate = useNavigate();
  const w = useMyWork();
  const n = useNotifications();
  const mark = useMarkRead();
  const { open, drawer } = useApprovalDrawer();
  const [tab, setTab] = useState('all');
  const unread = (n.data?.data ?? []).filter((x) => !x.read_at);
  const mentions = w.data?.mentions ?? [];
  const openN = (x: Notification) => { if (!x.read_at) mark.mutate([x.id]); if (x.link?.startsWith('/')) navigate(x.link); };
  const counts = { approvals: w.data?.awaiting.length ?? 0, tasks: w.data?.tasks.length ?? 0, updates: unread.length };
  const NotifList = ({ items, empty }: { items: Notification[]; empty: string }) => (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-border"><AtSign className="size-4 text-muted-foreground" aria-hidden /><h2 className="text-sm font-semibold text-mono">Updates & mentions</h2><span className="rounded-full bg-accent px-2 text-xs tabular">{items.length}</span>
        <Button size="sm" variant="ghost" className="ms-auto" asChild><Link to="/notifications">Notification centre</Link></Button></div>
      {items.length ? <ul className="divide-y divide-border">{items.map((x) => <NotificationRow key={x.id} n={x} onOpen={openN} />)}</ul> : <EmptyState icon={<InboxIcon />} title={empty} className="py-8" />}
    </Card>
  );
  const merged = [...new Map([...mentions.map((m) => [m.id, m as Notification] as const), ...unread.map((u) => [u.id, u] as const)]).values()].sort((a, b) => b.created_at.localeCompare(a.created_at));

  return (
    <Page title="My Inbox" description="One place for decisions waiting for you, your open tasks and unread updates.">
      {drawer}
      {w.isError ? <Card><ErrorState error={w.error} onRetry={() => w.refetch()} /></Card> : !w.data ? <WorkSkeleton /> : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList variant="line" className="max-w-full overflow-x-auto">
            <TabsTrigger value="all">Everything</TabsTrigger>
            <TabsTrigger value="approvals">Approvals ({counts.approvals})</TabsTrigger>
            <TabsTrigger value="tasks">Tasks ({counts.tasks})</TabsTrigger>
            <TabsTrigger value="updates">Updates ({counts.updates})</TabsTrigger>
            <TabsTrigger value="requests">My requests</TabsTrigger>
          </TabsList>
          <TabsContent value="all" className="mt-4 grid gap-5 xl:grid-cols-2">
            <ApprovalsList w={w.data} onOpen={open} />
            <NotifList items={merged.slice(0, 15)} empty="No unread updates" />
            <div className="xl:col-span-2"><TasksList w={w.data} /></div>
          </TabsContent>
          <TabsContent value="approvals" className="mt-4"><ApprovalsList w={w.data} onOpen={open} /></TabsContent>
          <TabsContent value="tasks" className="mt-4"><TasksList w={w.data} /></TabsContent>
          <TabsContent value="updates" className="mt-4"><NotifList items={merged} empty="No unread updates or mentions" /></TabsContent>
          <TabsContent value="requests" className="mt-4"><RequestsList w={w.data} onOpen={open} /></TabsContent>
        </Tabs>
      )}
    </Page>
  );
}
