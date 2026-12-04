import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRightLeft, UserRoundX, Users } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { get, post } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useRecord } from '@/hooks/use-resource';
import { KpiCard } from '@/components/app/kpi-card';
import { Page } from '@/components/app/page';
import { EnumSelect, UserSelect } from '@/components/app/pickers';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { UserChip } from '@/components/app/resource-table/cells';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { ASSET_COLUMNS, type AssetRow } from './assets-list';
import { ActionPanel, DialogField } from './asset-actions';

interface OwnerRow { id: string; name: string; email: string; job_title?: string; department?: string; primary_count: number; backup_count: number; critical_count: number }

const count = (filters: Record<string, any>) => get<{ total: number }>('/r/assets/count', { filters });

export function ReassignPanel({ open, onOpenChange, from, assetIds, defaultRole = 'primary' }: {
  open: boolean; onOpenChange: (o: boolean) => void; from: { id: string | null; name: string }; assetIds?: string[]; defaultRole?: 'primary' | 'backup';
}) {
  const invalidate = useInvalidate();
  const [to, setTo] = useState<string | null>(null);
  const [role, setRole] = useState<'primary' | 'backup'>(defaultRole);
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) { setTo(null); setRole(defaultRole); setReason(''); } }, [open, defaultRole]);
  const scope = assetIds?.length ? `${assetIds.length} selected asset(s)` : `all assets where ${from.name} is the ${role} owner`;
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={from.id ? `Reassign assets from ${from.name}` : 'Assign unowned assets'} submitLabel="Reassign" disabled={!to || to === from.id}
      description={`Moves ownership of ${scope} (within your site scope). Every change is validated and audited per asset.`}
      onSubmit={async () => {
        const r = await post<{ updated: number; failed: { error: string }[] }>('/assets/owners/reassign', { fromUserId: from.id, toUserId: to, role, assetIds: assetIds?.length ? assetIds : undefined, reason: reason || undefined });
        invalidate('assets', 'asset_owners');
        if (r.failed.length) toast.warning(`${r.updated} reassigned, ${r.failed.length} failed`, { description: r.failed[0]?.error }); else toast.success(`${r.updated} asset(s) reassigned`);
      }}>
      <DialogField label="Ownership role" htmlFor="ra-role">
        <EnumSelect id="ra-role" value={role} onChange={(v) => setRole((v as any) ?? 'primary')} options={[{ value: 'primary', label: 'Primary owner' }, { value: 'backup', label: 'Backup owner' }]} />
      </DialogField>
      <DialogField label="New owner" htmlFor="ra-to" required error={to && to === from.id ? 'Choose a different person' : undefined}><UserSelect id="ra-to" value={to} onChange={(v) => setTo(v)} permission="assets:read" /></DialogField>
      <DialogField label="Reason" htmlFor="ra-reason" help="Recorded in the audit log, e.g. role change or leaver."><Textarea id="ra-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></DialogField>
    </ActionPanel>
  );
}

/** Owner detail page (`/assets/owners/:id`) — replaces the former side sheet. */
function OwnerDetail({ id }: { id: string }) {
  const rec = useRecord<OwnerRow>('asset_owners', id);
  const { can } = useAuth();
  const navigate = useNavigate();
  const [role, setRole] = useState<'primary' | 'backup'>('primary');
  const [reassign, setReassign] = useState<string[] | null>(null);
  const o = rec.data?.data;
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !o) return <Page title="Owner unavailable" crumbs={[{ title: 'Unavailable' }]}><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  return (
    <Page title={o.name} crumbs={[{ title: o.name }]} description={[o.job_title, o.department, o.email].filter(Boolean).join(' · ')}
      actions={<Button variant="ghost" onClick={() => navigate('/assets/owners')}><ArrowLeft className="size-4" />All owners</Button>}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        {[['Primary owner of', o.primary_count], ['Backup owner of', o.backup_count], ['Critical (primary)', o.critical_count]].map(([l, v]) => (
          <div key={l as string} className="rounded-xl border border-border bg-card px-4 py-3 shadow-[var(--shadow-card)]"><div className="text-xl font-semibold tabular text-mono">{fmtNumber(v)}</div><div className="text-xs text-muted-foreground">{l}</div></div>
        ))}
      </div>
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
        <div className="inline-flex self-start rounded-md border border-input overflow-hidden" role="group" aria-label="Ownership role">
          {(['primary', 'backup'] as const).map((r, i) => (
            <button key={r} type="button" aria-pressed={role === r} onClick={() => { setRole(r); setReassign(null); }} className={`h-8 px-3 text-xs ${i ? 'border-s border-input' : ''} ${role === r ? 'bg-accent text-primary font-medium' : 'hover:bg-accent'}`}>{r === 'primary' ? 'Primary owner of' : 'Backup owner of'}</button>
          ))}
        </div>
        {can('assets:write') && <Button size="sm" variant="outline" className="sm:ms-auto self-start sm:self-auto" onClick={() => setReassign([])} disabled={!(role === 'primary' ? o.primary_count : o.backup_count)}><ArrowRightLeft className="size-3.5" />Reassign all</Button>}
      </div>
      <ReassignPanel key={`${role}-${reassign?.join(',') ?? ''}`} open={reassign !== null} onOpenChange={(x) => !x && setReassign(null)} from={{ id: o.id, name: o.name }} assetIds={reassign ?? undefined} defaultRole={role} />
      <ResourceTable<AssetRow> key={role} resource="assets" stateKey={`owner-${role}-${id}`} compact pageSize={10}
        columns={ASSET_COLUMNS.filter((c) => ['ref', 'name', 'site_name', 'criticality', 'management_status'].includes(c.key))}
        baseFilters={role === 'primary' ? { owner_id: [id] } : { backup_owner_id: [id] }} defaultSort="-criticality" rowHref={(a) => `/assets/${a.id}`}
        bulkActions={[{ label: 'Reassign selected', icon: ArrowRightLeft, perm: 'assets:write', run: (ids) => setReassign(ids) }]}
        exportTitle={`Assets owned by ${o.name}`}
        emptyState={<EmptyState title={`No assets as ${role} owner`} className="py-8" />} />
    </Page>
  );
}

const COLUMNS: ColumnSpec<OwnerRow>[] = [
  { key: 'name', label: 'Person', width: 240, render: (r) => <span className="flex flex-col min-w-0"><UserChip name={r.name} /><span className="text-xs text-muted-foreground truncate ps-6.5">{r.email}</span></span> },
  { key: 'job_title', label: 'Job title', width: 180 },
  { key: 'department', label: 'Department', width: 160 },
  { key: 'primary_count', label: 'Primary assets', kind: 'number', width: 130, align: 'right' },
  { key: 'backup_count', label: 'Backup assets', kind: 'number', width: 130, align: 'right' },
  { key: 'critical_count', label: 'Critical (primary)', width: 140, align: 'right', render: (r) => <span className={r.critical_count ? 'tabular text-danger font-medium' : 'tabular text-muted-foreground'}>{r.critical_count}</span> },
];

export default function OwnersPage() {
  const { can } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const [assignUnowned, setAssignUnowned] = useState(false);
  const k = useQuery({ enabled: !id,
    queryKey: ['owner-kpis'],
    queryFn: async () => {
      const base = { lifecycle_status: { neq: 'retired' } };
      const [noOwner, noBackup, critNoOwner, total] = await Promise.all([
        count({ ...base, owner_id: ['__null__'] }), count({ ...base, backup_owner_id: ['__null__'] }),
        count({ ...base, owner_id: ['__null__'], criticality: ['critical', 'high'] }), count(base),
      ]);
      return { noOwner: noOwner.total, noBackup: noBackup.total, critNoOwner: critNoOwner.total, total: total.total };
    },
  });
  if (id) return <OwnerDetail key={id} id={id} />;
  const unownedHref = `/assets?f=${encodeURIComponent(JSON.stringify({ owner_id: ['__null__'] }))}`;
  return (
    <Page title="Asset Owners" description="Accountability for every asset: primary owners receive approvals and alerts; backup owners cover absences."
      actions={can('assets:write') && k.data?.noOwner ? <Button onClick={() => setAssignUnowned(true)}><Users className="size-4" />Assign unowned assets</Button> : undefined}>
      <div className="grid gap-3 sm:gap-4 grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4">
        <KpiCard index={0} label="Assets with an owner" value={k.data ? Math.round(((k.data.total - k.data.noOwner) / Math.max(1, k.data.total)) * 1000) / 10 : null} unit="%"
          definition="Share of active (non-retired) assets with a primary owner." tone={!k.data ? 'neutral' : k.data.noOwner ? 'warn' : 'good'} />
        <KpiCard index={1} label="Assets without an owner" value={k.data?.noOwner ?? null} definition="Active assets with no primary owner. Unowned assets have nobody to approve changes or receive alerts." tone={k.data?.noOwner ? 'bad' : 'good'} href={unownedHref} icon={<UserRoundX />} />
        <KpiCard index={2} label="Critical/high without owner" value={k.data?.critNoOwner ?? null} definition="Unowned active assets with criticality critical or high." tone={k.data?.critNoOwner ? 'bad' : 'good'}
          href={`/assets?f=${encodeURIComponent(JSON.stringify({ owner_id: ['__null__'], criticality: ['critical', 'high'] }))}`} />
        <KpiCard index={3} label="Without a backup owner" value={k.data?.noBackup ?? null} definition="Active assets with no backup owner to cover absences." tone={k.data?.noBackup ? 'warn' : 'good'}
          href={`/assets?f=${encodeURIComponent(JSON.stringify({ backup_owner_id: ['__null__'] }))}`} />
      </div>
      <ReassignPanel open={assignUnowned} onOpenChange={setAssignUnowned} from={{ id: null, name: 'Unassigned' }} />
      <ResourceTable<OwnerRow>
        resource="asset_owners" columns={COLUMNS} defaultSort="-primary_count" selectable={false}
        filters={[{ key: 'department', kind: 'enum', facet: true }, { key: 'job_title', kind: 'enum', facet: true }, { key: 'primary_count', label: 'Primary assets', kind: 'numberrange' }]}
        onRowClick={(r) => navigate(`/assets/owners/${r.id}`)} searchPlaceholder="Search people…" exportTitle="Asset owners"
        rowActions={(r) => [
          { label: 'View owned assets', onSelect: () => navigate(`/assets/owners/${r.id}`) },
          { label: 'Open in All Assets', onSelect: () => navigate(`/assets?f=${encodeURIComponent(JSON.stringify({ owner_id: [r.id] }))}`) },
        ]}
        emptyState={<EmptyState icon={<Users />} title="No people in this organisation" description="Invite users in Administration › Users & Roles, then assign them as asset owners." action={<Button variant="outline" asChild><Link to="/admin/users">Users & Roles</Link></Button>} />}
      />
    </Page>
  );
}
