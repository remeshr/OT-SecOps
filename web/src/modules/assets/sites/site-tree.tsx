import { useMemo } from 'react';
import { hotkeysCoreFeature, selectionFeature, syncDataLoaderFeature } from '@headless-tree/core';
import { useTree } from '@headless-tree/react';
import { Building2, Factory, LayoutGrid, Network } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tree, TreeItem, TreeItemLabel } from '@/components/ui/tree';

export interface SiteNode { id: string; name: string; code: string; kind: 'site' | 'plant' | 'area'; parent_id: string | null; asset_count?: number; status?: string }
interface Item { id: string; name: string; kind: 'org' | SiteNode['kind']; count?: number; code?: string; children: string[]; status?: string }

const ICON = { org: Network, site: Building2, plant: Factory, area: LayoutGrid };

function TreeInner({ items, rootLabel, selectedId, onSelect, expanded }: { items: Record<string, Item>; rootLabel: string; selectedId?: string; onSelect: (id: string) => void; expanded: string[] }) {
  const tree = useTree<Item>({
    rootItemId: '__root',
    initialState: { expandedItems: expanded, selectedItems: selectedId ? [selectedId] : [] },
    indent: 18,
    getItemName: (item) => item.getItemData()?.name ?? '',
    isItemFolder: (item) => (item.getItemData()?.children?.length ?? 0) > 0,
    dataLoader: { getItem: (id) => items[id], getChildren: (id) => items[id]?.children ?? [] },
    onPrimaryAction: (item) => { if (item.getId() !== '__org') onSelect(item.getId()); },
    features: [syncDataLoaderFeature, selectionFeature, hotkeysCoreFeature],
  });
  return (
    <Tree tree={tree} indent={18} className="relative" aria-label={`${rootLabel} site hierarchy`}>
      {tree.getItems().map((item) => {
        const d = item.getItemData();
        if (!d) return null;
        const Icon = ICON[d.kind];
        return (
          <TreeItem key={item.getId()} item={item} className="w-full text-left">
            <TreeItemLabel className={cn('w-full', item.getId() === selectedId && 'bg-accent text-primary')}>
              <Icon className="size-4 text-muted-foreground me-1" aria-hidden />
              <span className="truncate flex-1">{d.name}</span>
              {d.code && <span className="font-mono text-[0.6875rem] text-muted-foreground ms-1">{d.code}</span>}
              {d.count !== undefined && <span className="ms-2 rounded-full bg-accent px-1.5 text-[0.6875rem] text-muted-foreground tabular" title="Assets">{d.count}</span>}
            </TreeItemLabel>
          </TreeItem>
        );
      })}
    </Tree>
  );
}

/** Organisation → site → plant → production area tree (Metronic ReUI tree + headless-tree). */
export function SiteTree({ sites, orgName, selectedId, onSelect }: { sites: SiteNode[]; orgName: string; selectedId?: string; onSelect: (id: string) => void }) {
  const { items, key, expanded } = useMemo(() => {
    const map: Record<string, Item> = {
      __root: { id: '__root', name: 'root', kind: 'org', children: ['__org'] },
      __org: { id: '__org', name: orgName, kind: 'org', children: [] },
    };
    const sorted = [...sites].sort((a, b) => a.code.localeCompare(b.code));
    for (const s of sorted) map[s.id] = { id: s.id, name: s.name, code: s.code, kind: s.kind, count: s.kind === 'site' ? undefined : s.asset_count, children: [], status: s.status };
    for (const s of sorted) {
      const parent = s.parent_id && map[s.parent_id] ? s.parent_id : '__org';
      map[parent].children.push(s.id);
    }
    // Site totals: the site's own count already includes plant/area assets (v_sites counts site_id, plant_id or area_id).
    for (const s of sorted) if (s.kind === 'site') map[s.id].count = s.asset_count;
    const exp = ['__org', ...sorted.filter((s) => s.kind === 'site').map((s) => s.id)];
    if (selectedId) { let cur = sites.find((s) => s.id === selectedId); while (cur?.parent_id) { exp.push(cur.parent_id); cur = sites.find((s) => s.id === cur!.parent_id); } }
    return { items: map, key: sorted.map((s) => `${s.id}${s.parent_id}${s.name}${s.asset_count}`).join('|'), expanded: exp };
  }, [sites, orgName, selectedId]);
  // Re-mount when the hierarchy changes so the tree cache is rebuilt.
  return <TreeInner key={key} items={items} rootLabel={orgName} selectedId={selectedId} onSelect={onSelect} expanded={expanded} />;
}
