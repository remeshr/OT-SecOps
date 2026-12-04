import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useTheme } from 'next-themes';
import { cssVar } from '@/components/app/charts';
import { iconForCategory } from '@/modules/assets/shared';
import { bounds, type GraphEdge, type GraphNode, type Layout } from './layout';

export type Overlay = 'status' | 'risk' | 'none';
export interface CanvasHandle {
  fit: () => void;
  zoomBy: (f: number) => void;
  centerOn: (id: string, zoom?: number) => void;
  svg: () => SVGSVGElement | null;
  view: () => { x: number; y: number; k: number; width: number; height: number };
}
interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  layout: Layout;
  positions: Record<string, { x: number; y: number }>;
  onMove: (id: string, p: { x: number; y: number }) => void;
  selected: { type: 'node' | 'edge'; id: string } | null;
  onSelect: (s: { type: 'node' | 'edge'; id: string } | null) => void;
  overlay: Overlay;
  showFlows: boolean;
  showRelationships: boolean;
  showLabels: boolean;
  matches: Set<string>;
  height: number | string;
}

export function usePalette() {
  const { resolvedTheme } = useTheme();
  return useMemo(() => {
    const v = (n: string, fb: string) => cssVar(n) || fb;
    return {
      fg: v('--foreground', '#111'), muted: v('--muted-foreground', '#666'), border: v('--border', '#ddd'), card: v('--card', '#fff'), bg: v('--background', '#fff'),
      accent: v('--accent', '#f3f3f3'), primary: v('--primary', '#1E4E8C'), danger: v('--danger', '#d33'), warning: v('--warning', '#d80'), success: v('--success', '#2a7'),
      info: v('--info', '#27c'), lane: v('--muted', '#f6f6f6'),
      crit: { critical: v('--sev-critical', '#c00'), high: v('--sev-high', '#e60'), medium: v('--sev-medium', '#da0'), low: v('--sev-low', '#3a6'), unknown: v('--muted-foreground', '#888') } as Record<string, string>,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedTheme]);
}
export type Palette = ReturnType<typeof usePalette>;

const R = 17;

function edgeColor(e: GraphEdge, p: Palette, overlay: Overlay) {
  if (e.type === 'relationship') return p.muted;
  if (overlay === 'none') return p.muted;
  if (e.approval === 'unapproved' || e.approval === 'escalated') return p.danger;
  if (e.approval === 'unreviewed') return p.warning;
  return p.muted;
}

const NodeView = memo(function NodeView({ n, x, y, p, overlay, selected, dim, match, showLabel, onPointerDown, onKey }: {
  n: GraphNode; x: number; y: number; p: Palette; overlay: Overlay; selected: boolean; dim: boolean; match: boolean; showLabel: boolean;
  onPointerDown: (e: React.PointerEvent, id: string) => void; onKey: (e: React.KeyboardEvent, id: string) => void;
}) {
  const Icon = iconForCategory(n.unknown ? 'unknown' : n.category_key);
  const ring = p.crit[n.criticality] ?? p.crit.unknown;
  const label = n.name.length > 20 ? `${n.name.slice(0, 19)}…` : n.name;
  const desc = `${n.name}${n.ref ? ` (${n.ref})` : ''}, ${n.unknown ? 'unknown device' : n.category_name ?? 'uncategorised'}, criticality ${n.criticality}${n.safety_relevant ? ', safety relevant' : ''}${n.critical_vuln_count ? `, ${n.critical_vuln_count} critical vulnerabilities` : ''}${n.open_alerts ? `, ${n.open_alerts} open alerts` : ''}${n.unapproved_flows ? `, ${n.unapproved_flows} unapproved flows` : ''}`;
  return (
    <g transform={`translate(${x},${y})`} opacity={dim ? 0.22 : 1} style={{ cursor: 'pointer', color: n.unknown ? p.muted : p.fg }}
      role="button" tabIndex={0} aria-label={desc} aria-pressed={selected} data-node={n.id}
      onPointerDown={(e) => onPointerDown(e, n.id)} onKeyDown={(e) => onKey(e, n.id)}>
      {(selected || match) && <circle r={R + 7} fill="none" stroke={selected ? p.primary : p.warning} strokeWidth={selected ? 2.5 : 2} strokeDasharray={selected ? undefined : '3 3'} />}
      {overlay === 'status' && n.unapproved_flows > 0 && <circle r={R + 3.5} fill="none" stroke={p.danger} strokeWidth={1.5} strokeDasharray="2 2" />}
      <circle r={R} fill={p.card} stroke={n.unknown ? p.muted : ring} strokeWidth={n.unknown ? 1.5 : 3} strokeDasharray={n.unknown ? '4 3' : undefined} />
      {n.management_status !== 'managed' && !n.unknown && <circle r={R - 4} fill="none" stroke={p.warning} strokeWidth={1} strokeDasharray="2 2" />}
      <Icon x={-8} y={-8} width={16} height={16} strokeWidth={1.8} aria-hidden />
      {n.safety_relevant && (
        <g transform={`translate(${R - 3},${-R + 3})`} style={{ color: '#fff' }}>
          <circle r={7} fill={p.danger} stroke={p.card} strokeWidth={1.5} />
          <ShieldAlert x={-4.5} y={-4.5} width={9} height={9} strokeWidth={2.4} aria-hidden />
        </g>
      )}
      {overlay === 'risk' && n.critical_vuln_count > 0 && (
        <g transform={`translate(${R - 2},${R - 4})`}><circle r={7} fill={p.danger} stroke={p.card} strokeWidth={1.5} /><text textAnchor="middle" dy={3} fontSize={8.5} fontWeight={700} fill="#fff">{n.critical_vuln_count > 9 ? '9+' : n.critical_vuln_count}</text></g>
      )}
      {overlay === 'risk' && !n.critical_vuln_count && n.vuln_count > 0 && <circle cx={R - 2} cy={R - 4} r={4.5} fill={p.warning} stroke={p.card} strokeWidth={1.5} />}
      {overlay !== 'none' && n.open_alerts > 0 && (
        <g transform={`translate(${-R + 2},${R - 4})`}><circle r={7} fill={p.warning} stroke={p.card} strokeWidth={1.5} /><text textAnchor="middle" dy={3} fontSize={8.5} fontWeight={700} fill="#fff">{n.open_alerts > 9 ? '9+' : n.open_alerts}</text></g>
      )}
      {showLabel && <text y={R + 14} textAnchor="middle" fontSize={10.5} fill={p.fg} style={{ paintOrder: 'stroke' }} stroke={p.bg} strokeWidth={3} strokeLinejoin="round">{label}</text>}
    </g>
  );
});

export const TopologyCanvas = forwardRef<CanvasHandle, Props>(function TopologyCanvas(props, ref) {
  const { nodes, edges, layout, positions, onMove, selected, onSelect, overlay, showFlows, showRelationships, showLabels, matches } = props;
  const p = usePalette();
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 20, y: 20, k: 0.8 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const drag = useRef<null | { kind: 'pan' | 'node'; id?: string; edge?: string | null; sx: number; sy: number; ox: number; oy: number; moved: boolean }>(null);
  const size = () => { const r = wrapRef.current?.getBoundingClientRect(); return { w: r?.width ?? 800, h: r?.height ?? 600 }; };

  const fit = useCallback(() => {
    const b = bounds(positions, layout);
    const { w, h } = size();
    const k = Math.max(0.15, Math.min(1.4, Math.min(w / (b.w + 40), h / (b.h + 40))));
    setView({ k, x: (w - b.w * k) / 2 - b.minX * k, y: (h - b.h * k) / 2 - b.minY * k });
  }, [positions, layout]);

  const zoomAt = useCallback((f: number, cx?: number, cy?: number) => {
    const { w, h } = size();
    const px = cx ?? w / 2, py = cy ?? h / 2;
    setView((v) => {
      const k = Math.max(0.12, Math.min(3, v.k * f));
      return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    });
  }, []);

  useImperativeHandle(ref, () => ({
    fit,
    zoomBy: (f) => zoomAt(f),
    centerOn: (id, zoom) => {
      const pt = positions[id];
      if (!pt) return;
      const { w, h } = size();
      const k = zoom ?? Math.max(viewRef.current.k, 1.1);
      setView({ k, x: w / 2 - pt.x * k, y: h / 2 - pt.y * k });
    },
    svg: () => svgRef.current,
    view: () => ({ ...viewRef.current, width: size().w, height: size().h }),
  }), [fit, zoomAt, positions]);

  // Fit once the first layout is known.
  const fitted = useRef(false);
  useEffect(() => { if (!fitted.current && Object.keys(positions).length) { fitted.current = true; fit(); } }, [positions, fit]);

  // Wheel zoom (non-passive so the page does not scroll).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onNodeDown = useCallback((e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const pt = positions[id];
    drag.current = { kind: 'node', id, sx: e.clientX, sy: e.clientY, ox: pt?.x ?? 0, oy: pt?.y ?? 0, moved: false };
  }, [positions]);
  const onNodeKey = useCallback((e: React.KeyboardEvent, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect({ type: 'node', id }); }
  }, [onSelect]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const edge = (e.target as Element).closest?.('[data-edge]')?.getAttribute('data-edge') ?? null;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'pan', edge, sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
  };
  const raf = useRef(0);
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      if (d.kind === 'pan') setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
      else if (d.id) onMove(d.id, { x: d.ox + dx / viewRef.current.k, y: d.oy + dy / viewRef.current.k });
    });
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      if (d.kind === 'node' && d.id) onSelect({ type: 'node', id: d.id });
      else if (d.kind === 'pan') onSelect(d.edge ? { type: 'edge', id: d.edge } : null);
    }
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as Element).closest('[data-node]')) return;
    const step = 60;
    if (e.key === '+' || e.key === '=') zoomAt(1.2);
    else if (e.key === '-') zoomAt(1 / 1.2);
    else if (e.key === 'ArrowLeft') setView((v) => ({ ...v, x: v.x + step }));
    else if (e.key === 'ArrowRight') setView((v) => ({ ...v, x: v.x - step }));
    else if (e.key === 'ArrowUp') setView((v) => ({ ...v, y: v.y + step }));
    else if (e.key === 'ArrowDown') setView((v) => ({ ...v, y: v.y - step }));
    else if (e.key === '0') fit();
    else if (e.key === 'Escape') onSelect(null);
    else return;
    e.preventDefault();
  };

  // Focus context: when a node is selected, highlight it and its neighbours.
  const neighbours = useMemo(() => {
    if (!selected) return null;
    const s = new Set<string>();
    if (selected.type === 'node') {
      s.add(selected.id);
      for (const e of edges) if (e.source === selected.id || e.target === selected.id) { s.add(e.source); s.add(e.target); }
    } else {
      const e = edges.find((x) => x.id === selected.id);
      if (e) { s.add(e.source); s.add(e.target); }
    }
    return s;
  }, [selected, edges]);

  const pairs = useMemo(() => new Set(edges.filter((e) => e.type === 'flow').map((e) => `${e.source}>${e.target}`)), [edges]);
  const visibleEdges = edges.filter((e) => (e.type === 'flow' ? showFlows : showRelationships) && positions[e.source] && positions[e.target]);
  const labelsOn = showLabels && view.k >= 0.55;
  const markers = [['m-muted', p.muted], ['m-danger', p.danger], ['m-warning', p.warning], ['m-primary', p.primary]] as const;

  return (
    <div ref={wrapRef} className="relative w-full overflow-hidden rounded-lg bg-background touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ height: props.height }} tabIndex={0} onKeyDown={onKeyDown}
      aria-label="Network topology. Use arrow keys to pan, plus and minus to zoom, 0 to fit, Tab to move between devices and Enter to open one.">
      <svg ref={svgRef} width="100%" height="100%" role="group" aria-label="Network topology diagram" xmlns="http://www.w3.org/2000/svg"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { drag.current = null; }}
        style={{ fontFamily: 'Nunito, ui-sans-serif, system-ui, sans-serif', cursor: drag.current?.kind === 'pan' ? 'grabbing' : 'grab' }}>
        <defs>
          {markers.map(([id, c]) => (
            <marker key={id} id={id} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={c} />
            </marker>
          ))}
        </defs>
        <rect data-bg x={0} y={0} width="100%" height="100%" fill={p.bg} />
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {layout.lanes.map((l) => (
            <g key={l.id}>
              <rect x={0} y={l.y} width={Math.max(layout.width, 600) + 20} height={l.h} rx={10} fill={p.lane} opacity={0.55} />
              <text x={16} y={l.y + 21} fontSize={12} fontWeight={600} fill={p.muted}>{l.label}</text>
            </g>
          ))}
          {layout.boxes.map((b) => (
            <g key={b.id}>
              <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={8} fill={p.card} stroke={b.id === '__unknown' ? p.warning : p.border} strokeDasharray={b.id === '__unknown' || b.id.startsWith('__nozone') ? '5 4' : undefined} />
              <text x={b.x + 10} y={b.y + 18} fontSize={11} fontWeight={600} fill={p.fg}>{b.label.length > 34 ? `${b.label.slice(0, 33)}…` : b.label}</text>
              {b.sub && <text x={b.x + b.w - 10} y={b.y + 18} fontSize={10} textAnchor="end" fill={p.muted}>{b.sub}</text>}
            </g>
          ))}
          <g>
            {visibleEdges.map((e) => {
              const a = positions[e.source], b = positions[e.target];
              const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
              const ux = dx / len, uy = dy / len;
              const bend = e.type === 'relationship' ? -22 : pairs.has(`${e.target}>${e.source}`) ? 12 : 0;
              const x1 = a.x + ux * (R + 2), y1 = a.y + uy * (R + 2), x2 = b.x - ux * (R + 5), y2 = b.y - uy * (R + 5);
              const mx = (x1 + x2) / 2 - uy * bend, my = (y1 + y2) / 2 + ux * bend;
              const d = bend ? `M${x1},${y1} Q${mx},${my} ${x2},${y2}` : `M${x1},${y1} L${x2},${y2}`;
              const color = edgeColor(e, p, overlay);
              const isSel = selected?.type === 'edge' && selected.id === e.id;
              const dim = neighbours && !(neighbours.has(e.source) && neighbours.has(e.target) && (selected?.type === 'edge' ? isSel : true));
              const documented = e.origin !== 'observed';
              const marker = isSel ? 'm-primary' : color === p.danger ? 'm-danger' : color === p.warning ? 'm-warning' : 'm-muted';
              return (
                <g key={e.id} data-edge={e.id} opacity={dim ? 0.12 : 1} style={{ cursor: 'pointer' }}>
                  <path d={d} stroke="transparent" strokeWidth={10} fill="none" />
                  <path d={d} fill="none" stroke={isSel ? p.primary : color} strokeWidth={(e.type === 'relationship' ? 1.1 : e.unusual ? 2.4 : 1.5) + (isSel ? 1 : 0)}
                    strokeDasharray={documented ? (e.type === 'relationship' ? '2 4' : '6 4') : undefined} opacity={e.type === 'relationship' ? 0.75 : 0.9}
                    markerEnd={e.type === 'flow' ? `url(#${marker})` : undefined} />
                </g>
              );
            })}
          </g>
          {nodes.map((n) => {
            const pt = positions[n.id];
            if (!pt) return null;
            const isSel = selected?.type === 'node' && selected.id === n.id;
            return (
              <NodeView key={n.id} n={n} x={pt.x} y={pt.y} p={p} overlay={overlay} selected={isSel} dim={!!neighbours && !neighbours.has(n.id)}
                match={matches.has(n.id)} showLabel={labelsOn || isSel || matches.has(n.id)} onPointerDown={onNodeDown} onKey={onNodeKey} />
            );
          })}
        </g>
      </svg>
      <div className="pointer-events-none absolute bottom-2 start-2 rounded bg-card/80 px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground tabular">{Math.round(view.k * 100)}%</div>
    </div>
  );
});
