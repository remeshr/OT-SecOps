/**
 * Deterministic topology layout for the network map.
 * - "purdue": horizontal lanes per Purdue level (L5 at the top → L0, then unassigned/unknown); zones are boxes inside a lane.
 * - "zone":   one box per zone arranged in a wrapping grid (Purdue order), useful for single-site reviews.
 * Users can drag nodes; dragged positions override the automatic layout and can be saved as named layouts.
 */
export interface GraphNode {
  id: string; ref: string | null; name: string; primary_ip?: string; category_key?: string; category_name?: string; criticality: string; safety_relevant: boolean;
  zone_id?: string | null; zone_name?: string | null; purdue_level?: string | null; site_id?: string; site_name?: string; management_status: string;
  vuln_count: number; critical_vuln_count: number; open_alerts: number; unapproved_flows: number; unknown?: boolean; vendor?: string; model?: string;
  firmware?: string; last_seen?: string; owner_name?: string; operational_role?: string; monitoring_coverage?: string; hostname?: string;
}
export interface GraphEdge {
  id: string; source: string; target: string; type: 'flow' | 'relationship'; protocols?: string[]; ports?: number[]; flowIds?: string[]; approval?: string;
  unusual?: boolean; origin: string; bytes?: number; last_seen?: string; unapproved?: number; unreviewed?: number; kind?: string; description?: string;
}
export interface GraphZone { id: string; name: string; purdue_level: string; site_id: string; site_name: string; asset_count: number }
export interface GraphData {
  nodes: GraphNode[]; edges: GraphEdge[]; zones: GraphZone[];
  conduits: { id: string; ref: string; name: string; from_zone_id: string; to_zone_id: string; status: string; allowed_protocols: string[] }[];
  stats: { nodes: number; assets: number; unknown: number; flows: number; edges: number; relationships: number; unapproved: number; unreviewed: number; truncated: boolean };
  refreshedAt: string;
}

export interface Box { id: string; label: string; sub?: string; x: number; y: number; w: number; h: number; level?: string }
export interface Lane { id: string; label: string; y: number; h: number }
export interface Layout { pos: Record<string, { x: number; y: number }>; boxes: Box[]; lanes: Lane[]; width: number; height: number }

export const LEVELS = ['L5', 'L4', 'L3.5 DMZ', 'L3', 'L2', 'L1', 'L0'];
export const LEVEL_LABEL: Record<string, string> = {
  L5: 'Level 5 · Enterprise network', L4: 'Level 4 · Business planning & logistics', 'L3.5 DMZ': 'Level 3.5 · Industrial DMZ', L3: 'Level 3 · Site operations',
  L2: 'Level 2 · Supervisory control', L1: 'Level 1 · Basic control', L0: 'Level 0 · Process (field devices)', '?': 'Unassigned level / unknown devices',
};

const STEP = 66;            // node spacing
const PAD = 26;             // inner box padding
const HEADER = 30;          // box title height
const GAP = 34;             // gap between boxes
const LANE_GAP = 26;
const LANE_LABEL_W = 0;
const CRIT: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };

function boxFor(id: string, label: string, sub: string | undefined, nodes: GraphNode[], x: number, y: number, maxCols?: number) {
  const n = Math.max(1, nodes.length);
  const cols = Math.max(1, Math.min(maxCols ?? 99, Math.ceil(Math.sqrt(n * 1.8))));
  const rows = Math.ceil(n / cols);
  const w = Math.max(170, cols * STEP + PAD * 2 - (STEP - 44));
  const h = HEADER + rows * STEP + PAD - 6;
  const pos: Record<string, { x: number; y: number }> = {};
  const sorted = [...nodes].sort((a, b) => (CRIT[a.criticality] ?? 5) - (CRIT[b.criticality] ?? 5) || a.name.localeCompare(b.name));
  sorted.forEach((node, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    pos[node.id] = { x: x + PAD + 22 + c * STEP, y: y + HEADER + 22 + r * STEP };
  });
  return { box: { id, label, sub, x, y, w, h } as Box, pos };
}

export function autoLayout(data: Pick<GraphData, 'nodes' | 'zones'>, mode: 'purdue' | 'zone'): Layout {
  const zoneById = new Map(data.zones.map((z) => [z.id, z]));
  const multiSite = new Set(data.nodes.map((n) => n.site_id).filter(Boolean)).size > 1;
  // Group nodes by zone (or a pseudo-zone per level / site when no zone is assigned).
  const groups = new Map<string, { id: string; label: string; sub?: string; level: string; site: string; nodes: GraphNode[] }>();
  for (const n of data.nodes) {
    let key: string, label: string, level: string, sub: string | undefined;
    if (n.unknown) { key = '__unknown'; label = 'Unknown endpoints (no asset record)'; level = '?'; }
    else if (n.zone_id && zoneById.has(n.zone_id)) {
      const z = zoneById.get(n.zone_id)!; key = z.id; label = z.name; level = LEVELS.includes(z.purdue_level) ? z.purdue_level : '?'; sub = multiSite ? z.site_name : undefined;
    } else {
      level = n.purdue_level && LEVELS.includes(n.purdue_level) ? n.purdue_level : '?';
      key = `__nozone:${level}:${n.site_id ?? ''}`; label = 'No zone assigned'; sub = multiSite ? n.site_name : undefined;
    }
    if (!groups.has(key)) groups.set(key, { id: key, label, sub, level, site: n.site_name ?? '', nodes: [] });
    groups.get(key)!.nodes.push(n);
  }
  const ordered = [...groups.values()].sort((a, b) => a.site.localeCompare(b.site) || a.label.localeCompare(b.label));
  const pos: Layout['pos'] = {};
  const boxes: Box[] = [];
  const lanes: Lane[] = [];
  let width = 0;
  if (mode === 'purdue') {
    let y = 0;
    for (const level of [...LEVELS, '?']) {
      const inLane = ordered.filter((g) => g.level === level);
      if (!inLane.length) continue;
      let x = LANE_LABEL_W + 20;
      let laneH = 0;
      const laneTop = y + 34;
      for (const g of inLane) {
        const r = boxFor(g.id, g.label, g.sub, g.nodes, x, laneTop, 10);
        boxes.push({ ...r.box, level });
        Object.assign(pos, r.pos);
        x += r.box.w + GAP;
        laneH = Math.max(laneH, r.box.h);
      }
      lanes.push({ id: level, label: LEVEL_LABEL[level], y, h: laneH + 34 + 22 });
      width = Math.max(width, x);
      y += laneH + 34 + 22 + LANE_GAP;
    }
    return { pos, boxes, lanes, width: Math.max(width, 600), height: Math.max(y, 400) };
  }
  // Zone grid
  const order = (g: { level: string }) => (g.level === '?' ? 99 : LEVELS.indexOf(g.level));
  const groupsSorted = [...ordered].sort((a, b) => order(a) - order(b) || a.site.localeCompare(b.site) || a.label.localeCompare(b.label));
  const maxW = 1900;
  let x = 20, y = 20, rowH = 0;
  for (const g of groupsSorted) {
    const r0 = boxFor(g.id, g.label, g.sub, g.nodes, 0, 0, 8);
    if (x + r0.box.w > maxW && x > 20) { x = 20; y += rowH + GAP; rowH = 0; }
    const r = boxFor(g.id, `${g.label}`, [g.level === '?' ? null : g.level, g.sub].filter(Boolean).join(' · ') || undefined, g.nodes, x, y, 8);
    boxes.push({ ...r.box, level: g.level });
    Object.assign(pos, r.pos);
    x += r.box.w + GAP; rowH = Math.max(rowH, r.box.h);
    width = Math.max(width, x);
  }
  return { pos, boxes, lanes, width: Math.max(width, 600), height: y + rowH + 40 };
}

/** Bounding box of current positions (used for fit-to-screen and exports). */
export function bounds(pos: Record<string, { x: number; y: number }>, layout: Layout) {
  let minX = 0, minY = 0, maxX = layout.width, maxY = layout.height;
  for (const p of Object.values(pos)) { minX = Math.min(minX, p.x - 40); minY = Math.min(minY, p.y - 40); maxX = Math.max(maxX, p.x + 60); maxY = Math.max(maxY, p.y + 60); }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}
