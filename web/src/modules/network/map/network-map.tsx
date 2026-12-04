import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown, Download, Expand, ImageDown, LayoutTemplate, Map as MapIcon, Maximize2, Minimize2, Minus, Plus, RotateCcw, Save, Search, Share2, Trash2, X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage, get, post } from '@/lib/api';
import { fmtBytes, fmtDateTime, fmtNumber, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Freshness, Page } from '@/components/app/page';
import { EmptyState, ErrorState } from '@/components/app/states';
import { DemoBadge, Pill, SafetyBadge, SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ActionPanel, DialogField } from '@/modules/assets/asset-actions';
import { ConfirmStrip } from '@/components/app/form-page';
import { iconForCategory, REL_KIND_LABEL } from '@/modules/assets/shared';
import { autoLayout, type GraphData, type GraphEdge } from './layout';
import { TopologyCanvas, usePalette, type CanvasHandle, type Overlay } from './topology-canvas';

interface SavedLayout { id: string; name: string; site_id: string | null; positions: Record<string, { x: number; y: number }>; options: Record<string, any>; shared: boolean; owner_name?: string; user_id: string | null }

const CRITS = ['critical', 'high', 'medium', 'low', 'unknown'];
const flowsLink = (f: Record<string, any>) => `/network/flows?f=${encodeURIComponent(JSON.stringify(f))}`;

function Legend({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const p = usePalette();
  const line = (color: string, dash?: string, w = 2) => <svg width="28" height="8" aria-hidden><line x1="0" y1="4" x2="28" y2="4" stroke={color} strokeWidth={w} strokeDasharray={dash} /></svg>;
  const ring = (color: string, dash?: string) => <svg width="16" height="16" aria-hidden><circle cx="8" cy="8" r="6" fill={p.card} stroke={color} strokeWidth={2.5} strokeDasharray={dash} /></svg>;
  return (
    <div className="absolute bottom-3 start-3 z-10 max-w-[260px] rounded-lg border border-border bg-card/95 shadow-[var(--shadow-pop)] backdrop-blur text-xs">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2 font-medium">Legend<ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} /></button>
      {open && (
        <div className="flex flex-col gap-1.5 px-3 pb-3">
          <div className="flex items-center gap-2">{line(p.muted)}Observed communication</div>
          <div className="flex items-center gap-2">{line(p.muted, '6 4')}Documented flow (not observed)</div>
          <div className="flex items-center gap-2">{line(p.muted, '2 4', 1.2)}Documented dependency</div>
          <div className="flex items-center gap-2">{line(p.warning)}Unreviewed flow</div>
          <div className="flex items-center gap-2">{line(p.danger)}Unapproved / escalated flow</div>
          <div className="flex items-center gap-2">{line(p.muted, undefined, 3)}Thick: unusual vs baseline</div>
          <div className="mt-1 text-muted-foreground">Ring colour = criticality</div>
          <div className="flex flex-wrap gap-x-3 gap-y-1">{CRITS.map((c) => <span key={c} className="inline-flex items-center gap-1">{ring(p.crit[c])}{humanize(c)}</span>)}</div>
          <div className="flex items-center gap-2">{ring(p.muted, '3 2')}Unknown device (no asset record)</div>
          <div className="flex items-center gap-2"><svg width="16" height="16" aria-hidden><circle cx="8" cy="8" r="6" fill={p.danger} /></svg>Safety-relevant marker</div>
          <div className="flex items-center gap-2"><svg width="16" height="16" aria-hidden><circle cx="8" cy="8" r="6" fill={p.danger} /><text x="8" y="11" fontSize="8" textAnchor="middle" fill="#fff" fontWeight="700">3</text></svg>Critical vulns (risk overlay)</div>
          <div className="flex items-center gap-2"><svg width="16" height="16" aria-hidden><circle cx="8" cy="8" r="6" fill={p.warning} /><text x="8" y="11" fontSize="8" textAnchor="middle" fill="#fff" fontWeight="700">2</text></svg>Open alerts</div>
        </div>
      )}
    </div>
  );
}

function DetailPanel({ data, sel, onSelect, onClose }: { data: GraphData; sel: { type: 'node' | 'edge'; id: string }; onSelect: (s: { type: 'node' | 'edge'; id: string }) => void; onClose: () => void }) {
  const nodeById = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes]);
  const name = (id: string) => nodeById.get(id)?.name ?? id.replace(/^ip:/, '');
  if (sel.type === 'edge') {
    const e = data.edges.find((x) => x.id === sel.id);
    if (!e) return null;
    const s = nodeById.get(e.source), t = nodeById.get(e.target);
    const filter: Record<string, any> = {};
    if (s?.unknown) filter.src_ip = [s.primary_ip]; else filter.src_asset_id = [e.source];
    if (t?.unknown) filter.dst_ip = [t.primary_ip]; else filter.dst_asset_id = [e.target];
    return (
      <PanelShell title={e.type === 'flow' ? 'Communication' : 'Dependency'} onClose={onClose}>
        <div className="text-sm"><button type="button" className="font-medium hover:text-primary" onClick={() => onSelect({ type: 'node', id: e.source })}>{name(e.source)}</button>
          <span className="text-muted-foreground"> {e.type === 'flow' ? '→' : REL_KIND_LABEL[e.kind ?? '']?.out ?? e.kind} </span>
          <button type="button" className="font-medium hover:text-primary" onClick={() => onSelect({ type: 'node', id: e.target })}>{name(e.target)}</button></div>
        <div className="flex flex-wrap gap-1.5">
          <Pill tone={e.origin === 'observed' ? 'info' : 'neutral'} icon={false}>{e.origin === 'observed' ? 'Observed' : 'Documented'}</Pill>
          {e.type === 'flow' && <StatusBadge value={e.approval} />}
          {e.unusual && <StatusBadge value="flagged" label="Unusual" tone="warn" />}
        </div>
        {e.type === 'flow' ? (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            <div><dt className="text-xs text-muted-foreground">Protocols</dt><dd>{e.protocols?.join(', ')}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Ports</dt><dd className="font-mono text-xs">{e.ports?.length ? e.ports.join(', ') : '—'}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Flows</dt><dd className="tabular">{e.flowIds?.length ?? 0}{e.unapproved ? <span className="text-danger"> · {e.unapproved} unapproved</span> : null}{e.unreviewed ? <span className="text-warning"> · {e.unreviewed} unreviewed</span> : null}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Volume</dt><dd className="tabular">{e.bytes ? fmtBytes(e.bytes) : 'Unknown'}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-muted-foreground">Last seen</dt><dd>{e.last_seen ? `${fmtDateTime(e.last_seen)} (${fmtRelative(e.last_seen)})` : 'Never observed'}</dd></div>
          </dl>
        ) : <p className="text-sm text-muted-foreground">{e.description ?? 'No notes recorded.'}</p>}
        <div className="flex flex-col gap-1.5">
          {e.type === 'flow' && e.flowIds?.length === 1 && <Button size="sm" asChild><Link to={`/network/flows/${e.flowIds[0]}`}>Open flow</Link></Button>}
          {e.type === 'flow' && (e.flowIds?.length ?? 0) > 1 && <Button size="sm" asChild><Link to={flowsLink(filter)}>View {e.flowIds?.length} flows</Link></Button>}
          {e.type === 'relationship' && !s?.unknown && <Button size="sm" variant="outline" asChild><Link to={`/assets/${e.source}?tab=network`}>Open dependencies</Link></Button>}
        </div>
      </PanelShell>
    );
  }
  const n = nodeById.get(sel.id);
  if (!n) return null;
  const Icon = iconForCategory(n.unknown ? 'unknown' : n.category_key);
  const links = data.edges.filter((e) => e.source === n.id || e.target === n.id);
  return (
    <PanelShell title={n.name} onClose={onClose} icon={<Icon className="size-4 text-muted-foreground" aria-hidden />}>
      <div className="flex flex-wrap gap-1.5">
        {n.unknown ? <StatusBadge value="unidentified" label="Unknown device" /> : <><SeverityBadge value={n.criticality} /><SafetyBadge value={n.safety_relevant} /><StatusBadge value={n.management_status} /></>}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        {n.ref && <div><dt className="text-xs text-muted-foreground">Asset ID</dt><dd className="font-mono text-xs">{n.ref}</dd></div>}
        <div><dt className="text-xs text-muted-foreground">IP</dt><dd className="font-mono text-xs">{n.primary_ip ?? '—'}</dd></div>
        {!n.unknown && <>
          <div><dt className="text-xs text-muted-foreground">Category</dt><dd>{n.category_name ?? '—'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Vendor / model</dt><dd className="truncate">{[n.vendor, n.model].filter(Boolean).join(' ') || '—'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Zone</dt><dd>{n.zone_name ?? 'Not assigned'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Purdue level</dt><dd>{n.purdue_level ?? '—'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Site</dt><dd>{n.site_name ?? '—'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Owner</dt><dd>{n.owner_name ?? <span className="text-warning">Unassigned</span>}</dd></div>
          <div className="col-span-2"><dt className="text-xs text-muted-foreground">Last seen</dt><dd>{n.last_seen ? fmtRelative(n.last_seen) : 'Never observed'}</dd></div>
        </>}
      </dl>
      {!n.unknown && (
        <div className="grid grid-cols-3 gap-2 text-center">
          <Link to={`/assets/${n.id}?tab=vulns`} className="rounded-lg border border-border px-2 py-1.5 hover:border-primary/40"><div className={cn('font-semibold tabular', n.critical_vuln_count && 'text-danger')}>{n.vuln_count}</div><div className="text-[0.6875rem] text-muted-foreground">Open vulns</div></Link>
          <Link to={`/assets/${n.id}?tab=alerts`} className="rounded-lg border border-border px-2 py-1.5 hover:border-primary/40"><div className={cn('font-semibold tabular', n.open_alerts && 'text-warning')}>{n.open_alerts}</div><div className="text-[0.6875rem] text-muted-foreground">Open alerts</div></Link>
          <div className="rounded-lg border border-border px-2 py-1.5"><div className={cn('font-semibold tabular', n.unapproved_flows && 'text-danger')}>{n.unapproved_flows}</div><div className="text-[0.6875rem] text-muted-foreground">Unapproved</div></div>
        </div>
      )}
      <div>
        <div className="text-xs font-semibold mb-1.5">Connections ({links.length})</div>
        <ul className="flex flex-col gap-1 max-h-56 overflow-y-auto">
          {links.map((e) => {
            const other = e.source === n.id ? e.target : e.source;
            return (
              <li key={e.id}>
                <button type="button" onClick={() => onSelect({ type: 'edge', id: e.id })} className="w-full flex items-center gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-accent">
                  <span className="text-muted-foreground w-4">{e.type === 'relationship' ? '⋯' : e.source === n.id ? '→' : '←'}</span>
                  <span className="truncate flex-1">{name(other)}</span>
                  <span className="text-muted-foreground truncate max-w-28">{e.type === 'flow' ? e.protocols?.join(', ') : humanize(e.kind)}</span>
                  {e.type === 'flow' && e.approval !== 'approved' && <span className={cn('size-2 rounded-full shrink-0', e.approval === 'unreviewed' ? 'bg-warning' : 'bg-danger')} aria-label={humanize(e.approval)} />}
                </button>
              </li>
            );
          })}
          {!links.length && <li className="text-xs text-muted-foreground">No connections in the current view.</li>}
        </ul>
      </div>
      <div className="flex flex-col gap-1.5">
        {n.unknown ? (
          <>
            <p className="text-xs text-muted-foreground">This address communicates with known assets but has no asset record. Investigate it in the review queue.</p>
            <Button size="sm" asChild><Link to={`/network/unknown?tab=endpoints&q=${encodeURIComponent(n.primary_ip ?? '')}`}>Investigate connections</Link></Button>
          </>
        ) : (
          <>
            <Button size="sm" asChild><Link to={`/assets/${n.id}`}>Open asset</Link></Button>
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="sm" variant="outline" asChild><Link to={flowsLink({ src_asset_id: [n.id] })}>Outbound flows</Link></Button>
              <Button size="sm" variant="outline" asChild><Link to={flowsLink({ dst_asset_id: [n.id] })}>Inbound flows</Link></Button>
            </div>
          </>
        )}
      </div>
    </PanelShell>
  );
}

function PanelShell({ title, icon, children, onClose }: { title: string; icon?: React.ReactNode; children: React.ReactNode; onClose: () => void }) {
  return (
    <aside aria-label={`${title} details`} className="absolute inset-y-3 end-3 z-20 flex w-[min(340px,calc(100%-24px))] flex-col rounded-xl border border-border bg-card shadow-[var(--shadow-pop)] ots-fade">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        {icon}<h2 className="flex-1 truncate text-sm font-semibold text-mono">{title}</h2>
        <Button variant="ghost" mode="icon" size="sm" aria-label="Close details" onClick={onClose}><X className="size-4" /></Button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3">{children}</div>
    </aside>
  );
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export default function NetworkMapPage() {
  const { can, sites, isDemo, org } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const site = params.get('site');
  const zone = params.get('zone');
  const proto = params.get('protocol');
  const crit = params.get('crit')?.split(',').filter(Boolean) ?? [];
  const groupBy = (params.get('group') as 'purdue' | 'zone') || 'purdue';
  const overlay = (params.get('overlay') as Overlay) || 'status';
  const focus = params.get('focus');
  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };

  const graph = useQuery({
    queryKey: ['network-graph', site, zone, proto, crit.join(',')],
    queryFn: () => get<GraphData>('/network/graph', { site: site || undefined, zone: zone || undefined, protocol: proto || undefined, criticality: crit.join(',') || undefined }),
    placeholderData: (prev) => prev,
  });
  const protocols = useQuery({ queryKey: ['network-protocols'], queryFn: () => get<{ protocol: string; count: number }[]>('/network/protocols'), staleTime: 300_000 });
  const layouts = useQuery({ queryKey: ['network-layouts'], queryFn: () => get<SavedLayout[]>('/network/layouts') });

  const data = graph.data;
  const auto = useMemo(() => (data ? autoLayout(data, groupBy) : null), [data, groupBy]);
  const [overrides, setOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [activeLayout, setActiveLayout] = useState<SavedLayout | null>(null);
  const positions = useMemo(() => {
    if (!auto || !data) return {};
    const out: Record<string, { x: number; y: number }> = {};
    for (const n of data.nodes) out[n.id] = overrides[n.id] ?? auto.pos[n.id];
    return out;
  }, [auto, data, overrides]);
  const onMove = useCallback((id: string, pt: { x: number; y: number }) => setOverrides((o) => ({ ...o, [id]: pt })), []);

  const [sel, setSel] = useState<{ type: 'node' | 'edge'; id: string } | null>(null);
  const [q, setQ] = useState('');
  const [showFlows, setShowFlows] = useState(true);
  const [showRel, setShowRel] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [legend, setLegend] = useState(true);
  const [full, setFull] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [layoutName, setLayoutName] = useState('');
  const [layoutShared, setLayoutShared] = useState(false);
  const canvas = useRef<CanvasHandle>(null);
  const shell = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2 || !data) return new Set<string>();
    return new Set(data.nodes.filter((n) => [n.name, n.ref, n.primary_ip, n.hostname, n.vendor, n.model].some((v) => v && String(v).toLowerCase().includes(s))).map((n) => n.id));
  }, [q, data]);

  // Focus via ?focus=<assetId>
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || !data || focused.current === focus || !positions[focus]) {
      if (focus && data && !data.nodes.some((n) => n.id === focus) && focused.current !== focus) {
        focused.current = focus;
        toast.info('The requested asset is not in the current view', { description: 'It may be filtered out, retired or outside your site scope.' });
      }
      return;
    }
    focused.current = focus;
    setSel({ type: 'node', id: focus });
    setTimeout(() => canvas.current?.centerOn(focus, 1.3), 50);
  }, [focus, data, positions]);

  // Re-fit when the filtered node set changes (not on routine refreshes, so the user's pan/zoom is kept).
  const fitKey = data ? `${site}|${zone}|${proto}|${crit.join(',')}|${groupBy}|${data.nodes.length}` : '';
  const lastFit = useRef('');
  useEffect(() => {
    if (!fitKey || lastFit.current === fitKey) return;
    const first = !lastFit.current;
    lastFit.current = fitKey;
    if (!first && !(focus && focused.current !== focus)) setTimeout(() => canvas.current?.fit(), 30);
  }, [fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onFs = () => { setFull(document.fullscreenElement === shell.current); setTimeout(() => canvas.current?.fit(), 80); };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else shell.current?.requestFullscreen?.().catch(() => toast.error('Fullscreen is not available in this browser'));
  };

  const applyLayout = (l: SavedLayout | null) => {
    setActiveLayout(l);
    setOverrides(l ? l.positions : {});
    if (l?.options?.groupBy && l.options.groupBy !== groupBy) setParam('group', l.options.groupBy);
    setTimeout(() => canvas.current?.fit(), 50);
    if (l) toast.success(`Layout “${l.name}” applied`);
  };
  const saveLayout = async (asNew: boolean) => {
    const body = { id: asNew ? undefined : activeLayout?.id, name: asNew ? layoutName.trim() : activeLayout!.name, site_id: site || null, positions, options: { groupBy, overlay, site, zone, protocol: proto, crit }, shared: asNew ? layoutShared : activeLayout!.shared };
    const row = await post<SavedLayout>('/network/layouts', body);
    qc.invalidateQueries({ queryKey: ['network-layouts'] });
    setActiveLayout({ ...row, shared: !row.user_id });
    toast.success(asNew ? 'Layout saved' : 'Layout updated');
  };
  const [pendingDelete, setPendingDelete] = useState<SavedLayout | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deleteLayout = (l: SavedLayout) => { setSaveOpen(false); setPendingDelete(l); };
  const confirmDelete = async () => {
    const l = pendingDelete; if (!l) return;
    setDeleting(true);
    try { await del(`/network/layouts/${l.id}`); qc.invalidateQueries({ queryKey: ['network-layouts'] }); if (activeLayout?.id === l.id) setActiveLayout(null); toast.success('Layout deleted'); setPendingDelete(null); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setDeleting(false); }
  };

  /** Serialise exactly what is on screen (current zoom/pan, overlays, filters) into a standalone SVG. */
  const snapshot = () => {
    const svg = canvas.current?.svg();
    const v = canvas.current?.view();
    if (!svg || !v) return null;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const w = Math.round(v.width), h = Math.round(v.height) + 28;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(w)); clone.setAttribute('height', String(h)); clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
    clone.querySelectorAll('[tabindex]').forEach((el) => el.removeAttribute('tabindex'));
    const bg = clone.querySelector('rect[data-bg]');
    if (bg) { bg.setAttribute('width', String(w)); bg.setAttribute('height', String(h)); }
    const ns = 'http://www.w3.org/2000/svg';
    const foot = document.createElementNS(ns, 'text');
    foot.setAttribute('x', '10'); foot.setAttribute('y', String(h - 10)); foot.setAttribute('font-size', '11');
    foot.setAttribute('fill', getComputedStyle(document.documentElement).getPropertyValue('--muted-foreground') || '#666');
    const filt = [site && `site ${sites.find((s) => s.id === site)?.name ?? site}`, zone && `zone ${data?.zones.find((z) => z.id === zone)?.name ?? zone}`, proto && `protocol ${proto}`, crit.length && `criticality ${crit.join('/')}`].filter(Boolean).join(', ');
    foot.textContent = `${org?.name ?? ''} · OT Security Operations network map · ${new Date().toLocaleString()} · ${data?.stats.nodes ?? 0} nodes · ${filt || 'no filters'}${isDemo ? ' · DEMONSTRATION DATA' : ''} · CONFIDENTIAL`;
    clone.appendChild(foot);
    return { markup: new XMLSerializer().serializeToString(clone), w, h };
  };
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const exportSvg = () => {
    const s = snapshot(); if (!s) return;
    download(new Blob([s.markup], { type: 'image/svg+xml;charset=utf-8' }), `network-map-${stamp()}.svg`);
  };
  const exportPng = () => {
    const s = snapshot(); if (!s) return;
    const img = new Image();
    const url = URL.createObjectURL(new Blob([s.markup], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      const scale = 2;
      const c = document.createElement('canvas');
      c.width = s.w * scale; c.height = s.h * scale;
      const ctx = c.getContext('2d');
      if (!ctx) { toast.error('PNG export is not supported in this browser'); return; }
      ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? download(b, `network-map-${stamp()}.png`) : toast.error('PNG export failed')), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast.error('PNG export failed — use SVG export instead'); };
    img.src = url;
  };

  const topSites = sites.filter((s) => s.kind === 'site');
  const height = full ? 'calc(100vh - 64px)' : 'calc(100vh - 290px)';
  const filtered = !!(site || zone || proto || crit.length);
  return (
    <Page title="Network Map" description="Observed communication and documented dependencies between OT assets, grouped by Purdue level and zone."
      meta={isDemo ? <DemoBadge /> : undefined}
      actions={<Freshness at={data?.refreshedAt} onRefresh={() => graph.refetch()} refreshing={graph.isFetching} />}>
      <div ref={shell} className={cn('flex flex-col gap-3', full && 'bg-background p-3')}>
        <Card className="flex flex-wrap items-center gap-2 px-3 py-2.5">
          <div className="relative w-full sm:w-auto">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, IP, ID…" aria-label="Search devices on the map" className="h-8 w-full sm:w-56 ps-8"
              onKeyDown={(e) => { if (e.key === 'Enter' && matches.size) { const id = [...matches][0]; setSel({ type: 'node', id }); canvas.current?.centerOn(id, 1.3); } }} />
            {q.trim().length >= 2 && <span className="absolute end-2 top-1/2 -translate-y-1/2 text-[0.6875rem] text-muted-foreground tabular">{matches.size}</span>}
          </div>
          <Select value={site ?? '__all'} onValueChange={(v) => { const n = new URLSearchParams(params); if (v === '__all') n.delete('site'); else n.set('site', v); n.delete('zone'); setParams(n, { replace: true }); }}>
            <SelectTrigger className="h-8 w-48" aria-label="Site"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="__all">All permitted sites</SelectItem>{topSites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={zone ?? '__all'} onValueChange={(v) => setParam('zone', v === '__all' ? null : v)}>
            <SelectTrigger className="h-8 w-48" aria-label="Zone"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">All zones</SelectItem>
              <SelectItem value="__none__">No zone assigned</SelectItem>
              {(data?.zones ?? []).map((z) => <SelectItem key={z.id} value={z.id}>{z.name}{!site ? ` · ${z.site_name}` : ''}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={proto ?? '__all'} onValueChange={(v) => setParam('protocol', v === '__all' ? null : v)}>
            <SelectTrigger className="h-8 w-44" aria-label="Protocol"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="__all">All protocols</SelectItem>{(protocols.data ?? []).map((p) => <SelectItem key={p.protocol} value={p.protocol}>{p.protocol} ({p.count})</SelectItem>)}</SelectContent>
          </Select>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-8">Criticality{crit.length ? `: ${crit.length}` : ''}<ChevronDown className="size-3.5" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent>
              {CRITS.map((c) => <DropdownMenuCheckboxItem key={c} checked={crit.includes(c)} onSelect={(e) => e.preventDefault()}
                onCheckedChange={(v) => setParam('crit', (v ? [...crit, c] : crit.filter((x) => x !== c)).join(',') || null)}>{humanize(c)}</DropdownMenuCheckboxItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
          {filtered && <Button variant="ghost" size="sm" className="h-8" onClick={() => { const n = new URLSearchParams(params); ['site', 'zone', 'protocol', 'crit'].forEach((k) => n.delete(k)); setParams(n, { replace: true }); }}><X className="size-3.5" />Clear</Button>}
          <div className="ms-auto flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-md border border-input overflow-hidden" role="group" aria-label="Group by">
              {(['purdue', 'zone'] as const).map((g, i) => (
                <button key={g} type="button" aria-pressed={groupBy === g} onClick={() => { setParam('group', g === 'purdue' ? null : g); setOverrides({}); setActiveLayout(null); setTimeout(() => canvas.current?.fit(), 50); }}
                  className={cn('h-8 px-2.5 text-xs', i && 'border-s border-input', groupBy === g ? 'bg-accent text-primary font-medium' : 'hover:bg-accent')}>{g === 'purdue' ? 'Purdue lanes' : 'Zones'}</button>
              ))}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-8"><MapIcon className="size-3.5" />View<ChevronDown className="size-3.5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel>Overlay</DropdownMenuLabel>
                {(['status', 'risk', 'none'] as const).map((o) => (
                  <DropdownMenuCheckboxItem key={o} checked={overlay === o} onCheckedChange={() => setParam('overlay', o === 'status' ? null : o)}>
                    {o === 'status' ? 'Status (approval of flows)' : o === 'risk' ? 'Risk (vulnerabilities & alerts)' : 'None'}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Show</DropdownMenuLabel>
                <DropdownMenuCheckboxItem checked={showFlows} onCheckedChange={(v) => setShowFlows(!!v)}>Communication flows</DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem checked={showRel} onCheckedChange={(v) => setShowRel(!!v)}>Documented dependencies</DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem checked={showLabels} onCheckedChange={(v) => setShowLabels(!!v)}>Labels (when zoomed in)</DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem checked={legend} onCheckedChange={(v) => setLegend(!!v)}>Legend</DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-8"><LayoutTemplate className="size-3.5" />{activeLayout ? activeLayout.name : 'Layouts'}<ChevronDown className="size-3.5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel>Saved layouts</DropdownMenuLabel>
                {layouts.isError && <DropdownMenuItem disabled>Could not load layouts</DropdownMenuItem>}
                {!layouts.data?.length && !layouts.isError && <DropdownMenuItem disabled>No saved layouts yet</DropdownMenuItem>}
                {layouts.data?.map((l) => (
                  <DropdownMenuItem key={l.id} onSelect={() => applyLayout(l)} className="flex items-center gap-2">
                    <span className="flex-1 truncate">{l.name}</span>
                    {l.shared && <Share2 className="size-3 text-muted-foreground" aria-label="Shared with organisation" />}
                    {(l.user_id || can('network:write')) && <button type="button" aria-label={`Delete ${l.name}`} className="rounded p-0.5 hover:bg-danger-soft hover:text-danger" onClick={(e) => { e.preventDefault(); e.stopPropagation(); deleteLayout(l); }}><Trash2 className="size-3" /></button>}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => { setLayoutName(''); setLayoutShared(false); setPendingDelete(null); setSaveOpen(true); }}><Save className="size-4" />Save current layout as…</DropdownMenuItem>
                {activeLayout && <DropdownMenuItem onSelect={() => saveLayout(false).catch((e) => toast.error(errorMessage(e)))}><Save className="size-4" />Update “{activeLayout.name}”</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => applyLayout(null)}><RotateCcw className="size-4" />Reset to automatic layout</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-8" disabled={!data?.nodes.length}><Download className="size-3.5" />Snapshot</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Exports the current view</DropdownMenuLabel>
                <DropdownMenuItem onSelect={exportSvg}><Download className="size-4" />Download SVG</DropdownMenuItem>
                <DropdownMenuItem onSelect={exportPng}><ImageDown className="size-4" />Download PNG</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </Card>
          <ConfirmStrip open={!!pendingDelete} message={<>Delete the saved layout <strong>“{pendingDelete?.name}”</strong>? Node positions stored in it are lost; the map itself is not changed.</>}
            confirmLabel="Delete layout" busy={deleting} onConfirm={confirmDelete} onCancel={() => setPendingDelete(null)} />
        <ActionPanel open={saveOpen} onOpenChange={setSaveOpen} title="Save map layout" submitLabel="Save layout" disabled={!layoutName.trim()}
          description="Saves node positions, grouping, overlay and filters so you can return to this view."
          onSubmit={() => saveLayout(true)}>
          <DialogField label="Name" htmlFor="layout-name" required><Input id="layout-name" value={layoutName} onChange={(e) => setLayoutName(e.target.value)} maxLength={80} placeholder="e.g. NFD control network (audit view)" /></DialogField>
          {can('network:write') && <label className="flex items-center gap-2 text-sm"><Checkbox checked={layoutShared} onCheckedChange={(v) => setLayoutShared(!!v)} />Share with everyone in the organisation</label>}
        </ActionPanel>

        <Card className="relative overflow-hidden p-0">
          {graph.isLoading ? <Skeleton className="w-full ots-skeleton" style={{ height }} /> : graph.isError ? <ErrorState error={graph.error} onRetry={() => graph.refetch()} /> : !data?.nodes.length ? (
            <EmptyState icon={<MapIcon />} title={filtered ? 'No devices match these filters' : 'No assets to map yet'}
              description={filtered ? 'Widen the filters to see more of the network.' : 'The map is built from the asset inventory, observed flows and documented dependencies.'}
              guidance={filtered ? undefined : ['Register a passive collector in Asset Discovery.', 'Import your asset register and document key dependencies.']}
              action={filtered ? <Button variant="outline" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Clear filters</Button> : <Button asChild><Link to="/assets/discovery">Asset Discovery</Link></Button>} />
          ) : auto && (
            <>
              <TopologyCanvas ref={canvas} nodes={data.nodes} edges={data.edges as GraphEdge[]} layout={auto} positions={positions} onMove={onMove}
                selected={sel} onSelect={setSel} overlay={overlay} showFlows={showFlows} showRelationships={showRel} showLabels={showLabels} matches={matches} height={height} />
              <div className="absolute top-3 start-3 z-10 flex flex-col gap-1 rounded-lg border border-border bg-card/95 p-1 shadow-[var(--shadow-card)]">
                <Button variant="ghost" mode="icon" size="sm" aria-label="Zoom in" onClick={() => canvas.current?.zoomBy(1.25)}><Plus className="size-4" /></Button>
                <Button variant="ghost" mode="icon" size="sm" aria-label="Zoom out" onClick={() => canvas.current?.zoomBy(0.8)}><Minus className="size-4" /></Button>
                <Button variant="ghost" mode="icon" size="sm" aria-label="Fit to screen" onClick={() => canvas.current?.fit()}><Expand className="size-4" /></Button>
                <Button variant="ghost" mode="icon" size="sm" aria-label={full ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFull}>{full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</Button>
              </div>
              <Legend open={legend} onToggle={() => setLegend(!legend)} />
              {sel && <DetailPanel data={data} sel={sel} onSelect={setSel} onClose={() => setSel(null)} />}
              {graph.isFetching && !graph.isLoading && <div className="absolute top-3 start-1/2 -translate-x-1/2 z-10 rounded-full bg-card px-3 py-1 text-xs text-muted-foreground shadow">Updating…</div>}
            </>
          )}
        </Card>
        {data && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
            <span className="tabular">{fmtNumber(data.stats.assets)} assets</span>
            {data.stats.unknown > 0 && <Link to="/network/unknown?tab=endpoints" className="tabular text-warning hover:underline">{data.stats.unknown} unknown endpoints</Link>}
            <span className="tabular">{fmtNumber(data.stats.flows)} flows on {fmtNumber(data.stats.edges)} paths</span>
            <span className="tabular">{fmtNumber(data.stats.relationships)} documented dependencies</span>
            {data.stats.unapproved > 0 && <Link to={flowsLink({ approval_status: ['unapproved', 'escalated'] })} className="tabular text-danger hover:underline">{data.stats.unapproved} unapproved</Link>}
            {data.stats.unreviewed > 0 && <Link to={flowsLink({ approval_status: ['unreviewed'] })} className="tabular text-warning hover:underline">{data.stats.unreviewed} unreviewed</Link>}
            {data.stats.truncated && <span className="text-warning">Showing the first 1,500 assets — narrow by site or zone.</span>}
            {Object.keys(overrides).length > 0 && <span>{Object.keys(overrides).length} node(s) positioned manually{activeLayout ? ` · layout “${activeLayout.name}”` : ' (unsaved)'}</span>}
            <Link to="/network/flows" className="ms-auto hover:text-primary">Table view of flows →</Link>
          </div>
        )}
      </div>
    </Page>
  );
}
