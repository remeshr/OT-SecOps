import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Boxes, Filter, Pencil, Plus, Trash2, UserMinus, Users } from 'lucide-react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ApiError, del, errorMessage, get, patch, post } from '@/lib/api';
import { fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useMeta, useRecord } from '@/hooks/use-resource';
import { ConfirmStrip, FormPage, FormSection } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { RefSelect, UserSelect } from '@/components/app/pickers';
import { FieldList, Panel } from '@/components/app/record-detail';
import { ResourceTable, type ColumnSpec } from '@/components/app/resource-table';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { Pill, SafetyBadge, SeverityBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ASSET_COLUMNS, ASSET_FILTERS, type AssetRow } from './assets-list';
import { DialogField } from './asset-actions';
import { AssetLink } from './shared';

interface GroupRow { id: string; name: string; kind: 'static' | 'dynamic'; rule: Record<string, any> | null; description?: string; owner_id?: string; owner_name?: string; member_count: number; updated_at: string }

// ---- Rule builder (same filter JSON as the asset list API) ------------------------------------------
const RULE_FIELDS: { key: string; label: string; type: 'enum' | 'ref' | 'text' | 'bool'; resource?: string; refFilters?: Record<string, unknown> }[] = [
  { key: 'site_id', label: 'Site', type: 'ref', resource: 'sites', refFilters: { kind: ['site'] } },
  { key: 'plant_id', label: 'Plant', type: 'ref', resource: 'sites', refFilters: { kind: ['plant'] } },
  { key: 'category_id', label: 'Category', type: 'ref', resource: 'asset_categories' },
  { key: 'zone_id', label: 'Zone', type: 'ref', resource: 'zones' },
  { key: 'criticality', label: 'Criticality', type: 'enum' },
  { key: 'safety_relevant', label: 'Safety relevant', type: 'bool' },
  { key: 'purdue_level', label: 'Purdue level', type: 'enum' },
  { key: 'management_status', label: 'Management status', type: 'enum' },
  { key: 'lifecycle_status', label: 'Lifecycle', type: 'enum' },
  { key: 'support_status', label: 'Support', type: 'enum' },
  { key: 'patch_status', label: 'Patch status', type: 'enum' },
  { key: 'vendor', label: 'Vendor', type: 'text' },
  { key: 'model', label: 'Model', type: 'text' },
  { key: 'protocols', label: 'Protocols (any of)', type: 'text' },
  { key: 'tags', label: 'Tags (any of)', type: 'text' },
];

export function describeRule(rule: Record<string, any> | null | undefined) {
  if (!rule || !Object.keys(rule).length) return 'No conditions';
  return Object.entries(rule).map(([k, v]) => {
    const f = RULE_FIELDS.find((x) => x.key === k);
    const val = Array.isArray(v) ? (f?.type === 'ref' ? `${v.length} selected` : v.map((x) => humanize(x)).join(' or ')) : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return `${f?.label ?? humanize(k)}: ${val}`;
  }).join(' · ');
}

function RuleBuilder({ value, onChange }: { value: Record<string, any>; onChange: (v: Record<string, any>) => void }) {
  const { meta } = useMeta('assets');
  const [advanced, setAdvanced] = useState(false);
  const [raw, setRaw] = useState(JSON.stringify(value, null, 2));
  const [rawErr, setRawErr] = useState<string | null>(null);
  useEffect(() => { if (!advanced) setRaw(JSON.stringify(value, null, 2)); }, [value, advanced]);
  const active = Object.keys(value);
  const unused = RULE_FIELDS.filter((f) => !active.includes(f.key));
  const preview = useQuery({
    queryKey: ['group-preview', value], enabled: active.length > 0,
    queryFn: () => post<{ total: number; sample: any[] }>('/assets/groups/preview', { rule: value }),
  });
  const set = (k: string, v: any) => {
    const n = { ...value };
    if (v === undefined || v === null || (Array.isArray(v) && !v.length)) delete n[k]; else n[k] = v;
    onChange(n);
  };
  return (
    <div className="flex flex-col gap-3">
      {advanced ? (
        <DialogField label="Rule (filter JSON)" htmlFor="rule-json" error={rawErr ?? undefined} help='Same format as the asset list "filters" parameter, e.g. {"criticality":["critical"],"protocols":{"overlaps":["S7comm"]}}'>
          <Textarea id="rule-json" rows={7} className="font-mono text-xs" value={raw} onChange={(e) => {
            setRaw(e.target.value);
            try { const j = JSON.parse(e.target.value); if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(); setRawErr(null); onChange(j); } catch { setRawErr('Not a valid JSON object'); }
          }} />
        </DialogField>
      ) : (
        <>
          {active.map((k) => {
            const f = RULE_FIELDS.find((x) => x.key === k);
            const v = value[k];
            return (
              <div key={k} className="rounded-lg border border-border p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between text-sm font-medium">{f?.label ?? humanize(k)}
                  <Button type="button" variant="ghost" mode="icon" size="sm" aria-label={`Remove condition ${f?.label ?? k}`} onClick={() => set(k, undefined)}><Trash2 className="size-3.5" /></Button>
                </div>
                {!f ? <code className="text-xs">{JSON.stringify(v)}</code>
                  : f.type === 'ref' ? <RefSelect multiple resource={f.resource!} value={Array.isArray(v) ? v : []} onChange={(x) => set(k, x)} filters={f.refFilters} />
                  : f.type === 'bool' ? (
                    <div className="flex gap-4 text-sm">{[true, false].map((b) => <label key={String(b)} className="flex items-center gap-2"><Checkbox checked={v === b} onCheckedChange={() => set(k, b)} />{b ? 'Yes' : 'No'}</label>)}</div>
                  ) : f.type === 'enum' ? (
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                      {(meta?.fields[k]?.enum ?? []).map((opt) => {
                        const arr: string[] = Array.isArray(v) ? v : [];
                        return <label key={opt} className="flex items-center gap-2"><Checkbox checked={arr.includes(opt)} onCheckedChange={(c) => set(k, c ? [...arr, opt] : arr.filter((x) => x !== opt))} />{humanize(opt)}</label>;
                      })}
                    </div>
                  ) : (
                    <Input aria-label={f.label} defaultValue={Array.isArray(v) ? v.join(', ') : Array.isArray(v?.overlaps) ? v.overlaps.join(', ') : ''} placeholder="Comma-separated values (exact match)"
                      onBlur={(e) => { const arr = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); set(k, arr.length ? arr : undefined); }} />
                  )}
              </div>
            );
          })}
          {unused.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground me-1">Add condition:</span>
              {unused.map((f) => <Button key={f.key} type="button" size="sm" variant="dashed" className="h-7 text-xs" onClick={() => set(f.key, f.type === 'bool' ? true : [])}><Plus className="size-3" />{f.label}</Button>)}
            </div>
          )}
          <p className="text-xs text-muted-foreground">All conditions must match (AND); several values within a condition match any of them (OR).</p>
        </>
      )}
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="dim" size="sm" className="px-0 h-6 text-xs" onClick={() => setAdvanced(!advanced)}>{advanced ? 'Use the condition builder' : 'Edit as JSON'}</Button>
      </div>
      <div className="rounded-lg border border-border bg-muted/40 p-3" aria-live="polite">
        <div className="text-xs font-medium mb-1.5">Live preview {preview.data && <span className="text-muted-foreground font-normal">— {fmtNumber(preview.data.total)} matching asset(s)</span>}</div>
        {!active.length ? <p className="text-xs text-muted-foreground">Add at least one condition.</p>
          : preview.isLoading ? <Skeleton className="h-10 ots-skeleton" />
          : preview.isError ? <p className="text-xs text-danger">{errorMessage(preview.error)}</p>
          : !preview.data?.sample.length ? <p className="text-xs text-muted-foreground">No assets match these conditions.</p>
          : <ul className="text-xs flex flex-col gap-1">{preview.data.sample.map((a) => <li key={a.id} className="flex items-center gap-2"><SeverityBadge value={a.criticality} /><span className="font-medium">{a.name}</span><span className="text-muted-foreground truncate">{a.category_name} · {a.site_name}</span></li>)}</ul>}
      </div>
    </div>
  );
}

/** Create (`/assets/groups/new`) or edit (`/assets/groups/:id/edit`) an asset group as a full page. */
export function GroupFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const rec = useRecord<GroupRow>('asset_groups', id);
  if (id && rec.isLoading) return <PageSkeleton />;
  if (id && (rec.isError || !rec.data)) return <Page title="Group unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  const group = rec.data?.data ?? null;
  return <GroupForm key={id ?? 'new'} group={group} onDone={(gid) => navigate(gid ? `/assets/groups/${gid}` : '/assets/groups')} />;
}

function GroupForm({ group, onDone }: { group: GroupRow | null; onDone: (id?: string) => void }) {
  const invalidate = useInvalidate();
  const [name, setName] = useState(group?.name ?? '');
  const [kind, setKind] = useState<'static' | 'dynamic'>(group?.kind ?? 'static');
  const [desc, setDesc] = useState(group?.description ?? '');
  const [owner, setOwner] = useState<string | null>(group?.owner_id ?? null);
  const [rule, setRule] = useState<Record<string, any>>(group?.rule ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState<string | undefined>();
  const submit = async () => {
    setError(null); setNameErr(undefined);
    if (!name.trim()) { setNameErr('Name is required'); setError('Please complete the required fields.'); return; }
    if (kind === 'dynamic' && !Object.keys(rule).length) { setError('A dynamic group needs at least one rule condition.'); return; }
    setBusy(true);
    try {
      const body = { name: name.trim(), kind, description: desc || null, owner_id: owner, rule: kind === 'dynamic' ? rule : null };
      const res = group ? await patch<{ data: any }>(`/r/asset_groups/${group.id}`, body) : await post<{ data: any }>('/r/asset_groups', body);
      invalidate('asset_groups'); toast.success(group ? 'Group saved' : 'Group created'); onDone(res.data?.id ?? group?.id);
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors?.name) setNameErr(err.fieldErrors.name);
      setError(err instanceof ApiError ? [errorMessage(err), ...Object.values(err.fieldErrors ?? {})].filter((x, i, a) => x && a.indexOf(x) === i).join(' — ') : errorMessage(err));
    } finally { setBusy(false); }
  };
  return (
    <FormPage title={group ? `Edit ${group.name}` : 'New asset group'} crumbs={group ? [{ title: group.name, path: `/assets/groups/${group.id}` }, { title: 'Edit' }] : [{ title: 'New group' }]}
      description="Static groups have hand-picked members. Dynamic groups are defined by a rule and their members are computed live from the inventory."
      backTo={group ? `/assets/groups/${group.id}` : '/assets/groups'} onSubmit={submit} busy={busy} error={error} submitLabel={group ? 'Save group' : 'Create group'}>
      <FormSection title="Group">
        <div className="grid gap-4 sm:grid-cols-2">
          <DialogField label="Name" htmlFor="g-name" required error={nameErr}><Input id="g-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} /></DialogField>
          <DialogField label="Owner" htmlFor="g-owner"><UserSelect id="g-owner" value={owner} onChange={(v) => setOwner(v)} /></DialogField>
          <div className="sm:col-span-2"><DialogField label="Description" htmlFor="g-desc"><Textarea id="g-desc" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} /></DialogField></div>
        </div>
      </FormSection>
      <FormSection title="Membership" description={group ? 'The group type cannot be changed after creation.' : 'Choose how members are maintained.'}>
        <div className="flex flex-col gap-4">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Group type">
            {(['static', 'dynamic'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={!!group && kind !== k} onClick={() => !group && setKind(k)}
                className={`rounded-lg border p-3 text-left text-sm disabled:opacity-50 ${kind === k ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent'}`}>
                <div className="font-medium flex items-center gap-1.5">{k === 'static' ? <Users className="size-4" /> : <Filter className="size-4" />}{humanize(k)}</div>
                <div className="text-xs text-muted-foreground mt-0.5">{k === 'static' ? 'Add and remove members by hand' : 'Members follow a rule automatically'}</div>
              </button>
            ))}
          </div>
          {kind === 'dynamic' ? <RuleBuilder value={rule} onChange={setRule} />
            : <p className="text-xs text-muted-foreground">{group ? 'Manage members on the group page.' : 'After creating the group you can add members on its page.'}</p>}
        </div>
      </FormSection>
    </FormPage>
  );
}

function StaticMembers({ group, canWrite }: { group: GroupRow; canWrite: boolean }) {
  const invalidate = useInvalidate();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [add, setAdd] = useState<string[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const list = useQuery({ queryKey: ['r', 'asset_groups', 'members', group.id, q, page], queryFn: () => get<{ data: any[]; total: number }>(`/assets/groups/${group.id}/members`, { q: q || undefined, page, pageSize: 25, sort: '-criticality' }) });
  const refresh = () => { list.refetch(); invalidate('asset_groups', 'assets'); };
  const doAdd = async () => { try { const r = await post<{ added: number }>(`/assets/groups/${group.id}/members`, { assetIds: add }); toast.success(`${r.added} member(s) added`); setAdd([]); refresh(); } catch (e) { toast.error(errorMessage(e)); } };
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const doRemove = async () => {
    setRemoving(true);
    try { const r = await post<{ removed: number }>(`/assets/groups/${group.id}/members/remove`, { assetIds: sel }); toast.success(`${r.removed} member(s) removed`); setSel([]); setConfirmRemove(false); refresh(); } catch (e) { toast.error(errorMessage(e)); }
    finally { setRemoving(false); }
  };
  const total = list.data?.total ?? 0;
  return (
    <div className="flex flex-col gap-3">
      {canWrite && (
        <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3">
          <span className="text-xs font-medium">Add assets</span>
          <RefSelect multiple resource="assets" value={add} onChange={setAdd} placeholder="Search assets to add…" />
          <Button size="sm" className="self-end" disabled={!add.length} onClick={doAdd}><Plus className="size-3.5" />Add {add.length || ''}</Button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Input aria-label="Search members" placeholder="Search members…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="h-8 min-w-0" />
        {canWrite && sel.length > 0 && <Button size="sm" variant="outline" className="shrink-0" onClick={() => setConfirmRemove(true)}><UserMinus className="size-3.5" />Remove {sel.length}</Button>}
      </div>
      <ConfirmStrip open={confirmRemove && sel.length > 0} message={`Remove ${sel.length} asset(s) from ${group.name}? The assets themselves are not changed.`}
        confirmLabel="Remove from group" busy={removing} onConfirm={doRemove} onCancel={() => setConfirmRemove(false)} />
      {list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} className="py-6" /> : list.isLoading ? <Skeleton className="h-40 ots-skeleton" /> : !list.data?.data.length ? (
        <p className="text-sm text-muted-foreground py-6 text-center">{q ? 'No members match.' : 'This group has no members yet.'}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {list.data.data.map((a) => (
            <li key={a.id} className="flex items-center gap-2.5 px-3 py-2">
              {canWrite && <Checkbox aria-label={`Select ${a.name}`} checked={sel.includes(a.id)} onCheckedChange={(c) => setSel(c ? [...sel, a.id] : sel.filter((x) => x !== a.id))} />}
              <div className="min-w-0 flex-1"><AssetLink id={a.id} name={a.name} refId={a.ref} className="block text-sm" /><span className="text-xs text-muted-foreground">{a.category_name ?? '—'} · {a.site_name}</span></div>
              {a.safety_relevant && <SafetyBadge value />}
              <SeverityBadge value={a.criticality} />
            </li>
          ))}
        </ul>
      )}
      {total > 25 && (
        <div className="flex items-center justify-between text-xs"><span className="text-muted-foreground tabular">{(page - 1) * 25 + 1}–{Math.min(total, page * 25)} of {total}</span>
          <div className="flex gap-1.5"><Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page * 25 >= total} onClick={() => setPage(page + 1)}>Next</Button></div>
        </div>
      )}
    </div>
  );
}

/** Group detail page (`/assets/groups/:id`) — replaces the former side sheet. */
function GroupDetail({ id }: { id: string }) {
  const rec = useRecord<GroupRow>('asset_groups', id);
  const { can } = useAuth();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const g = rec.data?.data;
  const canWrite = !!rec.data?.permissions.write;
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !g) return <Page title="Group unavailable" crumbs={[{ title: 'Unavailable' }]}><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  const remove = async () => {
    setDeleting(true);
    try { await del(`/r/asset_groups/${g.id}`); invalidate('asset_groups'); toast.success('Group deleted'); navigate('/assets/groups'); }
    catch (e) { toast.error(errorMessage(e)); setDeleting(false); }
  };
  return (
    <Page title={g.name} crumbs={[{ title: g.name }]}
      meta={<Pill tone={g.kind === 'dynamic' ? 'info' : 'neutral'} icon={false}>{humanize(g.kind)}</Pill>}
      description={g.description ?? (g.kind === 'dynamic' ? 'Members are computed from the rule each time the group is used.' : 'Members are maintained by hand.')}
      actions={<>
        <Button variant="ghost" onClick={() => navigate('/assets/groups')}><ArrowLeft className="size-4" />All groups</Button>
        {canWrite && <Button variant="outline" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" />Delete</Button>}
        {canWrite && <Button onClick={() => navigate(`/assets/groups/${g.id}/edit`)}><Pencil className="size-4" />Edit</Button>}
      </>}>
      <ConfirmStrip open={confirmDelete} message={`Delete group ${g.name}? Assets are not affected.`} confirmLabel="Delete group" busy={deleting}
        onConfirm={remove} onCancel={() => setConfirmDelete(false)} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Panel title={g.kind === 'dynamic' ? 'Matching assets' : 'Members'} className="min-w-0">
          {g.kind === 'dynamic' ? (
            <div className="flex flex-col gap-4">
              <div className="rounded-lg border border-info/25 bg-info-soft px-3 py-2 text-xs text-info break-words"><span className="font-medium">Rule:</span> {describeRule(g.rule)}</div>
              <ResourceTable<AssetRow> resource="assets" stateKey={`group-${g.id}`} compact selectable={false} pageSize={10}
                columns={ASSET_COLUMNS.filter((c) => ['ref', 'name', 'site_name', 'criticality', 'management_status'].includes(c.key))}
                filters={ASSET_FILTERS} baseFilters={g.rule ?? {}} defaultSort="-criticality" rowHref={(a) => `/assets/${a.id}`} exportTitle={`Asset group — ${g.name}`} />
              {can('assets:read') && <Button size="sm" variant="outline" className="self-start" asChild><Link to={`/assets?f=${encodeURIComponent(JSON.stringify(g.rule ?? {}))}`}>Open in All Assets</Link></Button>}
            </div>
          ) : <StaticMembers group={g} canWrite={canWrite} />}
        </Panel>
        <Panel title="Details">
          <FieldList columns={1} items={[
            { label: 'Type', value: humanize(g.kind) },
            { label: 'Owner', value: g.owner_name ?? <span className="text-warning">Unassigned</span> },
            { label: 'Members', value: g.kind === 'dynamic' ? <DynamicCount rule={g.rule} /> : <span className="tabular">{g.member_count}</span> },
            { label: 'Updated', value: fmtRelative(g.updated_at) },
          ]} />
        </Panel>
      </div>
    </Page>
  );
}

const COLUMNS: ColumnSpec<GroupRow>[] = [
  { key: 'name', label: 'Group', kind: 'title', width: 260, sub: (r) => r.description ?? '' },
  { key: 'kind', label: 'Type', width: 110, render: (r) => <Pill tone={r.kind === 'dynamic' ? 'info' : 'neutral'} icon={false}>{humanize(r.kind)}</Pill> },
  { key: 'member_count', label: 'Members', width: 110, align: 'right', render: (r) => r.kind === 'dynamic' ? <DynamicCount rule={r.rule} /> : <span className="tabular">{r.member_count}</span> },
  { key: 'rule', label: 'Rule', width: 360, render: (r) => r.kind === 'dynamic' ? <span className="text-xs truncate">{describeRule(r.rule)}</span> : <span className="text-muted-foreground text-xs">Hand-picked</span> },
  { key: 'owner_name', label: 'Owner', kind: 'user', width: 160 },
  { key: 'updated_at', label: 'Updated', kind: 'relative', width: 120 },
];

function DynamicCount({ rule }: { rule: Record<string, any> | null }) {
  const q = useQuery({ queryKey: ['r', 'assets', 'count', rule], queryFn: () => get<{ total: number }>('/r/assets/count', { filters: rule ?? {} }), enabled: !!rule, staleTime: 60_000 });
  return <span className="tabular" title="Computed live from the rule">{q.data ? fmtNumber(q.data.total) : q.isError ? <span className="text-danger">Invalid rule</span> : '…'}</span>;
}

export default function GroupsPage() {
  const { can } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  if (params.get('create') === '1') {
    const p = new URLSearchParams(params); p.delete('create');
    const qs = p.toString();
    return <Navigate to={`/assets/groups/new${qs ? `?${qs}` : ''}`} replace />;
  }
  if (id) return <GroupDetail key={id} id={id} />;
  return (
    <Page title="Asset Groups" description="Static groups for hand-picked sets of assets, and dynamic groups whose members follow a rule (same filters as the asset list)."
      actions={can('assets:write') && <Button onClick={() => navigate('/assets/groups/new')}><Plus className="size-4" />New group</Button>}>
      <ResourceTable<GroupRow>
        resource="asset_groups" columns={COLUMNS} defaultSort="name" filters={[{ key: 'kind', label: 'Type' }, { key: 'owner_id', label: 'Owner' }]}
        onRowClick={(r) => navigate(`/assets/groups/${r.id}`)} searchPlaceholder="Search groups…" exportTitle="Asset groups"
        emptyState={<EmptyState icon={<Boxes />} title="No asset groups yet" description="Group assets by line, system, vendor contract or any rule — groups can be used to filter the inventory and scope work."
          action={can('assets:write') && <Button onClick={() => navigate('/assets/groups/new')}><Plus className="size-4" />New group</Button>} />}
      />
    </Page>
  );
}

