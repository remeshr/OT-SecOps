import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Clock, Mail, Pencil, Phone, Plus, Trash2, Users } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { get, patch } from '@/lib/api';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { useAiRecordContext } from '@/providers/ai-panel-provider';
import { useInvalidate, useRecord, useResourceList } from '@/hooks/use-resource';
import { KpiCard } from '@/components/app/kpi-card';
import { FieldList, Panel, RecordDetail, RelatedList } from '@/components/app/record-detail';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ASSET_COLUMNS, ASSET_FILTERS, type AssetRow } from '../assets-list';
import { ActionPanel } from '../asset-actions';
import { CollectorHealth } from '../discovery/collectors-tab';
import { SiteTree, type SiteNode } from './site-tree';

interface Contact { name: string; role?: string; phone?: string; email?: string }
interface SiteRow extends SiteNode { location?: string; country?: string; timezone: string; owner_name?: string; owner_id?: string; contacts: Contact[]; description?: string; parent_name?: string; latitude?: number; longitude?: number; [k: string]: any }
interface Summary {
  posture: { total: number; critical: number; high: number; safety: number; unmanaged: number; no_owner: number; unsupported: number; last_seen: string | null };
  byCategory: { name: string; count: number }[];
  zones: { id: string; name: string; purdue_level: string; asset_count: number; owner_name?: string }[];
  collectors: { id: string; name: string; status: string; version?: string; last_heartbeat?: string; is_demo: boolean; mode: string }[];
  windows: { id: string; ref: string; title: string; kind: string; starts_at: string; ends_at: string; status: string; production_constraints?: string }[] | null;
}

function LocalTime({ tz }: { tz: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  let s = '—';
  try { s = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', weekday: 'short', timeZoneName: 'short' }).format(now); } catch { /* invalid tz */ }
  return <span className="inline-flex items-center gap-1.5"><Clock className="size-3.5 text-muted-foreground" aria-hidden />{s}</span>;
}

function ContactsPanel({ open, onOpenChange, site }: { open: boolean; onOpenChange: (o: boolean) => void; site: SiteRow }) {
  const invalidate = useInvalidate();
  const [rows, setRows] = useState<Contact[]>([]);
  useEffect(() => { if (open) setRows(site.contacts?.length ? site.contacts : [{ name: '', role: '', phone: '', email: '' }]); }, [open, site.contacts]);
  const set = (i: number, k: keyof Contact, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Contacts — ${site.name}`} submitLabel="Save contacts"
      description="Operational contacts for this location (control room, shift lead, site security). Do not store personal data beyond what is needed."
      onSubmit={async () => { await patch(`/r/sites/${site.id}`, { contacts: rows.filter((r) => r.name.trim()) }); invalidate('sites'); toast.success('Contacts saved'); }}>
      {rows.map((r, i) => (
        <fieldset key={i} className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border border-border p-3">
          <legend className="sr-only">Contact {i + 1}</legend>
          <Input aria-label="Name" placeholder="Name" value={r.name} onChange={(e) => set(i, 'name', e.target.value)} />
          <Input aria-label="Role" placeholder="Role (e.g. Control room)" value={r.role ?? ''} onChange={(e) => set(i, 'role', e.target.value)} />
          <Input aria-label="Phone" placeholder="Phone" value={r.phone ?? ''} onChange={(e) => set(i, 'phone', e.target.value)} />
          <div className="flex gap-1.5">
            <Input aria-label="Email" placeholder="Email" value={r.email ?? ''} onChange={(e) => set(i, 'email', e.target.value)} />
            <Button type="button" variant="ghost" mode="icon" aria-label={`Remove contact ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
          </div>
        </fieldset>
      ))}
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setRows([...rows, { name: '', role: '', phone: '', email: '' }])}><Plus className="size-3.5" />Add contact</Button>
    </ActionPanel>
  );
}

export default function SiteDetailPage() {
  const { id = '' } = useParams();
  const { can, org } = useAuth();
  const navigate = useNavigate();
  const rec = useRecord<SiteRow>('sites', id);
  useAiRecordContext(rec.data ? { type: 'sites', id, label: rec.data.data.name } : null);
  const summary = useQuery({ queryKey: ['site-summary', id], queryFn: () => get<Summary>(`/sites/${id}/summary`), enabled: !!id });
  const all = useResourceList<SiteNode>('sites', { pageSize: 500, sort: 'code' });
  const [contacts, setContacts] = useState(false);
  const s = summary.data;
  return (
    <RecordDetail<SiteRow>
      resource="sites" id={id}
      title={(r) => r.name}
      crumbs={(r) => [{ title: r.name }]}
      eyebrow={(r) => <span className="inline-flex flex-wrap gap-x-2"><span className="font-mono text-xs">{r.code}</span><span>·</span><span className="capitalize">{r.kind === 'area' ? 'Production area' : r.kind}</span>{r.parent_name && <><span>·</span><span>in {r.parent_name}</span></>}{r.location && <><span>·</span><span>{r.location}</span></>}</span>}
      badges={(r) => <StatusBadge value={r.status} />}
      hideBuiltins={[]}
      actions={(r) => (
        <>
          {r.permissions.write && r.data.kind !== 'area' && <Button variant="outline" onClick={() => navigate(`/assets/sites/new?parent=${id}`)}><Plus className="size-4" />Add {r.data.kind === 'site' ? 'plant' : 'production area'}</Button>}
          {r.permissions.write && <Button variant="outline" onClick={() => setContacts(true)}><Users className="size-4" />Contacts</Button>}
          {r.permissions.write && <Button onClick={() => navigate(`/assets/sites/${id}/edit`)}><Pencil className="size-4" />Edit</Button>}
        </>
      )}
      summary={(r) => (
        <>
        <ContactsPanel open={contacts} onOpenChange={setContacts} site={r.data} />
        <div className="grid gap-3 sm:gap-4 grid-cols-1 min-[420px]:grid-cols-2 xl:grid-cols-4">
          <KpiCard index={0} label="Active assets" value={s?.posture.total ?? null} definition="Non-retired assets at this level and every plant/area below it." href={`/assets?f=${encodeURIComponent(JSON.stringify(rec.data?.data.kind === 'site' ? { site_id: [id] } : rec.data?.data.kind === 'plant' ? { plant_id: [id] } : { area_id: [id] }))}`} />
          <KpiCard index={1} label="Critical / safety" value={s ? s.posture.critical : null} unit={s ? ` · ${s.posture.safety} safety` : undefined} definition="Assets with criticality critical, and assets flagged as safety relevant." tone={s?.posture.safety ? 'warn' : 'neutral'} />
          <KpiCard index={2} label="Unmanaged or unowned" value={s ? s.posture.unmanaged + s.posture.no_owner : null} definition="Assets not yet approved as managed plus assets without a primary owner (an asset can count in both)." tone={s && s.posture.unmanaged + s.posture.no_owner ? 'warn' : 'good'} />
          <KpiCard index={3} label="Unsupported / end of life" value={s?.posture.unsupported ?? null} definition="Active assets whose vendor support has ended or that are past end of life." tone={s?.posture.unsupported ? 'bad' : 'good'} href="/assets/lifecycle" />
        </div>
        </>
      )}
      aside={(r) => (
        <Panel title="Hierarchy">
          {all.data ? <SiteTree sites={all.data.data} orgName={org?.name ?? 'Organisation'} selectedId={r.data.id} onSelect={(x) => navigate(`/assets/sites/${x}`)} /> : <p className="text-sm text-muted-foreground">Loading…</p>}
        </Panel>
      )}
      tabs={[
        { key: 'overview', label: 'Overview', render: (r) => (
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Location">
              <FieldList items={[
                { label: 'Code', value: <span className="font-mono text-xs">{r.data.code}</span> },
                { label: 'Level', value: <span className="capitalize">{r.data.kind === 'area' ? 'Production area' : r.data.kind}</span> },
                { label: 'Location', value: r.data.location, wide: true },
                { label: 'Country', value: r.data.country },
                { label: 'Coordinates', value: r.data.latitude !== null && r.data.latitude !== undefined ? <span className="font-mono text-xs">{r.data.latitude}, {r.data.longitude}</span> : null },
                { label: 'Timezone', value: r.data.timezone },
                { label: 'Local time now', value: <LocalTime tz={r.data.timezone} /> },
                { label: 'Description', value: r.data.description, wide: true },
              ]} />
            </Panel>
            <Panel title="Ownership & contacts" actions={r.permissions.write && <Button size="sm" variant="outline" onClick={() => setContacts(true)}><Pencil className="size-3.5" />Edit contacts</Button>}>
              <FieldList columns={1} items={[{ label: 'Site owner', value: r.data.owner_name ?? <span className="text-warning">Unassigned</span> }]} />
              <div className="mt-4">
                <div className="text-xs text-muted-foreground mb-2">Contacts</div>
                {!r.data.contacts?.length ? <p className="text-sm text-muted-foreground">No contacts recorded.</p> : (
                  <ul className="flex flex-col divide-y divide-border">
                    {r.data.contacts.map((c, i) => (
                      <li key={i} className="py-2 text-sm">
                        <div className="font-medium">{c.name}{c.role && <span className="text-muted-foreground font-normal"> · {c.role}</span>}</div>
                        <div className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                          {c.phone && <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 hover:text-primary"><Phone className="size-3" />{c.phone}</a>}
                          {c.email && <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1 hover:text-primary"><Mail className="size-3" />{c.email}</a>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
            <Panel title="Assets by category" className="lg:col-span-2">
              {!s ? <p className="text-sm text-muted-foreground">Loading…</p> : !s.byCategory.length ? <p className="text-sm text-muted-foreground">No assets recorded at this level.</p> : (
                <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
                  {s.byCategory.map((c) => {
                    const pct = s.posture.total ? (c.count / s.posture.total) * 100 : 0;
                    return (
                      <li key={c.name} className="text-sm">
                        <div className="flex justify-between"><span>{c.name}</span><span className="tabular text-muted-foreground">{c.count}</span></div>
                        <div className="h-1.5 rounded-full bg-accent mt-1 overflow-hidden"><div className="h-full rounded-full bg-primary/70" style={{ width: `${pct}%` }} /></div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
        ) },
        { key: 'children', label: 'Plants & areas', hidden: (r) => r.data.kind === 'area', count: () => all.data?.data.filter((x) => x.parent_id === id).length, render: (r) => (
          <RelatedList title={r.data.kind === 'site' ? 'Plants' : 'Production areas'} rows={all.data?.data.filter((x) => x.parent_id === id) as any[]} href={(x) => `/assets/sites/${x.id}`}
            empty={`No ${r.data.kind === 'site' ? 'plants' : 'production areas'} defined yet.`}
            actions={r.permissions.write && <Button size="sm" variant="outline" onClick={() => navigate(`/assets/sites/new?parent=${id}`)}><Plus className="size-3.5" />Add</Button>}
            columns={[
              { key: 'code', label: 'Code', render: (x) => <span className="font-mono text-xs">{x.code}</span> },
              { key: 'name', label: 'Name', render: (x) => <span className="font-medium">{x.name}</span> },
              { key: 'asset_count', label: 'Assets', render: (x) => <span className="tabular">{x.asset_count ?? 0}</span> },
              { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> },
            ]} />
        ) },
        { key: 'assets', label: 'Associated assets', count: () => s?.posture.total, render: (r) => (
          <ResourceTable<AssetRow> resource="assets" stateKey={`site-assets-${id}`} columns={ASSET_COLUMNS.filter((c) => c.key !== 'site_name')} filters={ASSET_FILTERS.filter((f) => f.key !== 'site_id')}
            baseFilters={r.data.kind === 'site' ? { site_id: [id] } : r.data.kind === 'plant' ? { plant_id: [id] } : { area_id: [id] }}
            defaultSort="-criticality" rowHref={(a) => `/assets/${a.id}`} exportTitle={`Assets — ${r.data.name}`} />
        ) },
        { key: 'zones', label: 'Zones & collectors', count: () => s?.zones.length, render: () => (
          <div className="flex flex-col gap-5">
            <RelatedList title="Network zones" rows={s?.zones} href={(z) => `/network/zones/${z.id}`} empty="No zones are defined for this site."
              actions={<Button size="sm" variant="outline" asChild><Link to="/network/zones">Zones & conduits</Link></Button>}
              columns={[
                { key: 'name', label: 'Zone', render: (z) => <span className="font-medium">{z.name}</span> },
                { key: 'purdue_level', label: 'Purdue level' },
                { key: 'asset_count', label: 'Assets', render: (z) => <span className="tabular">{z.asset_count}</span> },
                { key: 'owner_name', label: 'Owner' },
              ]} />
            <RelatedList title="Collectors" rows={s?.collectors} href={can('integrations:read') ? (c) => `/integrations/collectors/${c.id}` : undefined}
              empty="No passive collectors are registered for this site. Assets here are known only from imports and manual entries."
              columns={[
                { key: 'name', label: 'Collector', render: (c) => <span className="font-medium">{c.name}</span> },
                { key: 'status', label: 'Health', render: (c) => <CollectorHealth c={c} /> },
                { key: 'last_heartbeat', label: 'Heartbeat', render: (c) => <span className="text-xs tabular">{c.last_heartbeat ? fmtRelative(c.last_heartbeat) : 'Never'}</span> },
                { key: 'version', label: 'Version', render: (c) => <span className="font-mono text-xs">{c.version ?? '—'}</span> },
              ]} />
          </div>
        ) },
        { key: 'calendar', label: 'Maintenance calendar', count: () => s?.windows?.length, render: (r) => !s ? <p className="text-sm text-muted-foreground">Loading…</p> : s.windows === null ? (
          <EmptyState icon={<CalendarClock />} title="No access to maintenance windows" description="Maintenance windows are managed in Patch & Update Management." />
        ) : !s.windows.length ? (
          <EmptyState icon={<CalendarClock />} title="No upcoming windows" description={`No maintenance, shutdown or blackout windows are scheduled for ${r.data.name}.`}
            action={can('tasks:write') && <Button variant="outline" asChild><Link to="/patches/windows?create=1">Schedule a window</Link></Button>} />
        ) : (
          <Panel title="Upcoming windows" description={`Times shown in the site timezone (${r.data.timezone}).`} actions={<Button size="sm" variant="outline" asChild><Link to="/patches/windows">All windows</Link></Button>}>
            <ol className="flex flex-col gap-3">
              {s.windows.map((w) => (
                <li key={w.id} className="flex gap-3 rounded-lg border border-border p-3">
                  <div className="flex w-14 shrink-0 flex-col items-center justify-center rounded-md bg-accent py-1.5">
                    <span className="text-[0.6875rem] uppercase text-muted-foreground">{new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: r.data.timezone }).format(new Date(w.starts_at))}</span>
                    <span className="text-lg font-semibold tabular text-mono leading-none">{new Intl.DateTimeFormat('en-GB', { day: '2-digit', timeZone: r.data.timezone }).format(new Date(w.starts_at))}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{w.title}</span><StatusBadge value={w.kind === 'blackout' ? 'blocked' : w.status} label={w.kind === 'blackout' ? 'Blackout' : humanize(w.status)} /><span className="text-xs text-muted-foreground font-mono">{w.ref}</span></div>
                    <div className="text-xs text-muted-foreground mt-0.5">{fmtDateTime(w.starts_at, r.data.timezone)} → {fmtDateTime(w.ends_at, r.data.timezone, true)} · {humanize(w.kind)}</div>
                    {w.production_constraints && <p className="text-xs mt-1">{w.production_constraints}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        ) },
      ]}
    />
  );
}
