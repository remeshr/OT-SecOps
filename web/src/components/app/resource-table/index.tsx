import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  type ColumnDef, type ColumnOrderState, type ColumnPinningState, type ColumnSizingState, getCoreRowModel, type RowSelectionState, type SortingState, useReactTable, type VisibilityState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, Columns3, Download, EllipsisVertical, LayoutGrid, LayoutList, Rows3, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, post } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { useListState, type Filters } from '@/lib/list-state';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useMeta, useResourceList } from '@/hooks/use-resource';
import { HScroll } from '@/components/app/h-scroll';
import { Freshness } from '@/components/app/page';
import { BP, useMediaQuery } from '@/components/app/use-media-query';
import { EmptyState, ErrorState, FilteredEmpty } from '@/components/app/states';
import { EnumSelect, UserSelect } from '@/components/app/pickers';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { DataGrid } from '@/components/ui/data-grid';
import { DataGridColumnHeader } from '@/components/ui/data-grid-column-header';
import { DataGridPagination } from '@/components/ui/data-grid-pagination';
import { DataGridTable, DataGridTableRowSelect, DataGridTableRowSelectAll } from '@/components/ui/data-grid-table';
import { ConfirmStrip, InlinePanel } from '@/components/app/form-page';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { inferKind, renderCell } from './cells';
import { ExportDialog } from './export-dialog';
import { describeFilter, FilterChips, FilterControls, resolveFilters, SearchBox } from './filter-bar';
import { SavedViewsMenu } from './saved-views';
import type { BulkAction, ColumnSpec, FilterSpec, RowAction } from './types';

export type { BulkAction, ColumnSpec, FilterSpec, RowAction } from './types';

export interface ResourceTableProps<T = any> {
  resource: string;
  /** Distinguishes several tables on the same resource (URL memory, saved views, column prefs). */
  stateKey?: string;
  columns: ColumnSpec<T>[];
  filters?: FilterSpec[];
  defaultSort?: string;
  /** Always-applied filters for sub-pages (not shown as removable chips). */
  baseFilters?: Filters;
  searchPlaceholder?: string;
  rowHref?: (row: T) => string | undefined;
  onRowClick?: (row: T) => void;
  /** Render a detail drawer instead of navigating. */
  drawer?: (row: T, close: () => void) => ReactNode;
  drawerTitle?: (row: T) => ReactNode;
  bulkActions?: BulkAction<T>[];
  rowActions?: (row: T) => RowAction<T>[];
  toolbar?: ReactNode;
  exportTitle?: string;
  emptyState?: ReactNode;
  renderCard?: (row: T) => ReactNode;
  selectable?: boolean;
  pageSize?: number;
  refetchInterval?: number;
  className?: string;
  /** Hide filter controls row (e.g. compact embedded tables). */
  compact?: boolean;
}

export function ResourceTable<T extends { id: string }>(props: ResourceTableProps<T>) {
  const {
    resource, columns: specs, filters: filterSpecs = [], baseFilters, rowHref, drawer, bulkActions = [], rowActions, toolbar, renderCard,
    selectable = true, compact,
  } = props;
  const key = props.stateKey ?? resource;
  const navigate = useNavigate();
  const { can, prefs, savePrefs } = useAuth();
  const { meta } = useMeta(resource);
  const { state, update, setFilter, clearFilters } = useListState(key, { sort: props.defaultSort ?? meta?.defaultSort, pageSize: props.pageSize ?? 25 });
  const invalidate = useInvalidate();
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [selectedRows, setSelectedRows] = useState<Record<string, T>>({});
  const [drawerRow, setDrawerRow] = useState<T | null>(null);
  const [exportOpen, setExportOpen] = useState<false | 'pdf' | 'xlsx'>(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [prompt, setPrompt] = useState<{ action: BulkAction<T>; value: any } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{ action: BulkAction<T>; value: any } | null>(null);

  const effectiveFilters = useMemo(() => ({ ...state.filters, ...(baseFilters ?? {}) }), [state.filters, baseFilters]);
  const list = useResourceList<T>(resource, { filters: effectiveFilters, q: state.q, sort: state.sort || props.defaultSort || meta?.defaultSort, page: state.page, pageSize: state.pageSize }, { refetchInterval: props.refetchInterval });
  const rows = list.data?.data ?? [];
  const total = list.data?.total ?? 0;
  // Phones prefer the card layout when the page provides one; an explicit choice (URL ?view=) always wins.
  const phone = useMediaQuery(`(max-width: ${BP.sm - 0.02}px)`);
  const view = renderCard && (state.view === 'cards' || (!state.view && phone)) ? 'cards' : 'table';

  // ---- column preferences (visibility, order, widths) persisted per user ----
  const colPrefs = prefs.tableColumns?.[key];
  const [visibility, setVisibility] = useState<VisibilityState>(() => {
    const hidden = new Set(colPrefs?.hidden ?? specs.filter((c) => c.hidden).map((c) => c.key));
    return Object.fromEntries(specs.map((c) => [c.key, !hidden.has(c.key)]));
  });
  const [order, setOrder] = useState<ColumnOrderState>(() => ['select', ...(colPrefs?.order ?? specs.map((c) => c.key)), 'actions']);
  const [sizing, setSizing] = useState<ColumnSizingState>(colPrefs?.widths ?? {});
  // Sticky identity column (selection + first data column) and row actions while the table scrolls sideways (sm+).
  const [pinning, setPinning] = useState<ColumnPinningState>(() => {
    const first = order.find((k) => k !== 'select' && k !== 'actions' && visibility[k] !== false);
    return { left: [...(selectable ? ['select'] : []), ...(first ? [first] : [])], right: rowActions ? ['actions'] : [] };
  });
  const firstPrefs = useRef(true);
  useEffect(() => {
    if (firstPrefs.current) { firstPrefs.current = false; return; }
    const t = setTimeout(() => savePrefs({
      tableColumns: { ...(prefs.tableColumns ?? {}), [key]: { hidden: Object.entries(visibility).filter(([, v]) => !v).map(([k]) => k), order: order.filter((k) => k !== 'select' && k !== 'actions'), widths: sizing } },
    }), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibility, order, sizing]);

  const sorting: SortingState = useMemo(() => {
    const s = state.sort || props.defaultSort || meta?.defaultSort || '';
    return s.split(',').filter(Boolean).slice(0, 1).map((p) => {
      const desc = p.startsWith('-'); const id = desc ? p.slice(1) : p;
      const col = specs.find((c) => (c.sortKey ?? c.key) === id);
      return { id: col?.key ?? id, desc };
    });
  }, [state.sort, props.defaultSort, meta?.defaultSort, specs]);

  const columns = useMemo<ColumnDef<T>[]>(() => {
    const cols: ColumnDef<T>[] = [];
    if (selectable) {
      cols.push({
        id: 'select', header: () => <DataGridTableRowSelectAll size="sm" />, cell: ({ row }) => <span onClick={(e) => e.stopPropagation()}><DataGridTableRowSelect row={row} size="sm" /></span>,
        enableSorting: false, enableHiding: false, enableResizing: false, size: 40, meta: { headerTitle: 'Select' },
      });
    }
    for (const c of specs) {
      const field = meta?.fields[c.key];
      const spec = { ...c, kind: c.kind ?? inferKind(c.key, field?.type), label: c.label ?? field?.label ?? c.key };
      cols.push({
        id: c.key,
        accessorFn: (r: any) => r[c.key],
        header: ({ column }) => <DataGridColumnHeader title={spec.label} column={column} visibility />,
        cell: ({ row }) => renderCell(spec, row.original, rowHref),
        enableSorting: c.sortable ?? (field ? field.sort : false),
        size: c.width ?? (spec.kind === 'title' ? 260 : spec.kind === 'severity' || spec.kind === 'status' ? 130 : 150),
        minSize: 70,
        meta: { headerTitle: spec.label, skeleton: <Skeleton className="h-4 w-3/4 ots-skeleton" />, cellClassName: c.align === 'right' ? 'text-right' : undefined },
      });
    }
    if (rowActions) {
      cols.push({
        id: 'actions', header: () => <span className="sr-only">Actions</span>, enableSorting: false, enableHiding: false, enableResizing: false, size: 48,
        cell: ({ row }) => {
          const actions = rowActions(row.original).filter((a) => (!a.perm || can(a.perm)) && !a.hidden?.(row.original));
          if (!actions.length) return null;
          return (
            <span onClick={(e) => e.stopPropagation()}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" mode="icon" size="sm" aria-label="Row actions"><EllipsisVertical className="size-4" /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {actions.map((a) => (
                    <DropdownMenuItem key={a.label} onSelect={() => a.onSelect(row.original)} className={cn(a.destructive && 'text-danger')}>
                      {a.icon && <a.icon className="size-4" />}{a.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          );
        },
      });
    }
    return cols;
  }, [specs, meta, selectable, rowActions, rowHref, can]);

  const table = useReactTable<T>({
    data: rows, columns, getRowId: (r) => r.id,
    state: { sorting, rowSelection: selection, columnVisibility: visibility, columnOrder: order, columnSizing: sizing, columnPinning: pinning, pagination: { pageIndex: state.page - 1, pageSize: state.pageSize } },
    pageCount: Math.max(1, Math.ceil(total / state.pageSize)),
    manualPagination: true, manualSorting: true, enableRowSelection: selectable, columnResizeMode: 'onChange', enableColumnResizing: true,
    onSortingChange: (u) => {
      const next = typeof u === 'function' ? u(sorting) : u;
      const s = next[0];
      const col = s ? specs.find((c) => c.key === s.id) : undefined;
      update({ sort: s ? `${s.desc ? '-' : ''}${col?.sortKey ?? s.id}` : '' });
    },
    onPaginationChange: (u) => {
      const next = typeof u === 'function' ? u({ pageIndex: state.page - 1, pageSize: state.pageSize }) : u;
      update({ page: next.pageIndex + 1, pageSize: next.pageSize }, { resetPage: next.pageSize !== state.pageSize });
    },
    onRowSelectionChange: (u) => {
      const next = typeof u === 'function' ? u(selection) : u;
      setSelection(next);
      setSelectedRows((prev) => {
        const out: Record<string, T> = {};
        for (const id of Object.keys(next)) if (next[id]) out[id] = prev[id] ?? rows.find((r) => r.id === id)!;
        return out;
      });
    },
    onColumnVisibilityChange: setVisibility,
    onColumnOrderChange: setOrder,
    onColumnSizingChange: setSizing,
    onColumnPinningChange: setPinning,
    getCoreRowModel: getCoreRowModel(),
  });

  const resolvedFilters = useMemo(() => resolveFilters(filterSpecs, meta), [filterSpecs, meta]);
  const selectedIds = Object.keys(selection).filter((k) => selection[k]);
  const visibleCols = specs.filter((c) => visibility[c.key] !== false);
  const filterLabels = resolvedFilters.map((f) => ({ label: f.label, value: describeFilter(f, state.filters[f.key]) })).filter((x) => x.value);

  const openRow = (row: T) => {
    if (props.onRowClick) return props.onRowClick(row);
    if (drawer) return setDrawerRow(row);
    const href = rowHref?.(row);
    if (href) navigate(href);
  };

  const runBulk = async (a: BulkAction<T>, value?: any, confirmed = false) => {
    const ids = selectedIds;
    if (a.confirm && !confirmed) { setPendingConfirm({ action: a, value }); return; }
    try {
      if (a.run) await a.run(ids, ids.map((i) => selectedRows[i]).filter(Boolean));
      else {
        const patch = a.prompt ? { ...(a.patch ?? {}), [a.prompt.field]: value } : a.patch;
        const res = await post<{ updated: number; failed: { id: string; error: string }[] }>(`/r/${resource}/bulk`, { ids, patch });
        if (res.failed.length) toast.warning(`${res.updated} updated, ${res.failed.length} could not be updated`, { description: res.failed[0]?.error });
        else toast.success(`${res.updated} record${res.updated === 1 ? '' : 's'} updated`);
      }
      setSelection({}); setSelectedRows({});
      invalidate(resource);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const hasData = total > 0 || list.isLoading;
  const isFiltered = Object.keys(state.filters).length > 0 || !!state.q;

  return (
    <Card className={cn('overflow-hidden', props.className)}>
      {/* Toolbar */}
      {/* Phones: search (full width) → filters (one horizontally scrolling row) → tools. sm+: everything wraps in one flow. */}
      <div className="flex flex-col gap-2.5 sm:gap-3 px-3 sm:px-4 py-3 border-b border-border min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <SearchBox value={state.q} onChange={(q) => update({ q })} placeholder={props.searchPlaceholder ?? `Search ${meta?.plural?.toLowerCase() ?? ''}…`} />
          {!compact && resolvedFilters.length > 0 && (
            <HScroll watch={[resolvedFilters.length]} followActive={false} className="w-[calc(100%+1.5rem)] -mx-3 px-3 sm:contents">
              <FilterControls resource={resource} filters={resolvedFilters} values={state.filters} q={state.q} onChange={(k, v) => setFilter(k, v)}
                className="max-sm:flex-nowrap max-sm:w-max" />
            </HScroll>
          )}
          <div className="ms-auto flex flex-wrap items-center justify-end gap-2 w-full sm:w-auto min-w-0">
            <span className="me-auto sm:me-0"><Freshness at={list.data?.refreshedAt} onRefresh={() => list.refetch()} refreshing={list.isFetching} /></span>
            {toolbar}
            {renderCard && (
              <div className="inline-flex rounded-md border border-input overflow-hidden" role="group" aria-label="Layout">
                <button type="button" aria-pressed={view === 'table'} aria-label="Table view" onClick={() => update({ view: 'table' }, { resetPage: false })} className={cn('h-8 px-2 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:px-3 hover:bg-accent', view === 'table' && 'bg-accent text-primary')}><LayoutList className="size-4" /></button>
                <button type="button" aria-pressed={view === 'cards'} aria-label="Card view" onClick={() => update({ view: 'cards' }, { resetPage: false })} className={cn('h-8 px-2 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:px-3 border-s border-input hover:bg-accent', view === 'cards' && 'bg-accent text-primary')}><LayoutGrid className="size-4" /></button>
              </div>
            )}
            <SavedViewsMenu viewKey={key} current={{ filters: state.filters, q: state.q, sort: state.sort, pageSize: state.pageSize, columns: visibleCols.map((c) => c.key) }}
              onApply={(s) => {
                update({ filters: s.filters ?? {}, q: s.q ?? '', sort: s.sort ?? '', pageSize: s.pageSize ?? state.pageSize });
                if (s.columns) setVisibility(Object.fromEntries(specs.map((c) => [c.key, s.columns!.includes(c.key)])));
              }} />
            <Button variant="outline" size="sm" className="h-8" onClick={() => setColumnsOpen(true)} aria-label="Columns and density"><Columns3 className="size-3.5" /><span className="hidden xl:inline">Columns</span></Button>
            {meta?.canExport !== false && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-8" aria-label="Export"><Download className="size-3.5" /><span className="max-sm:sr-only">Export</span></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setExportOpen('xlsx')}>Export to Excel…</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setExportOpen('pdf')}>Export to PDF…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        <FilterChips filters={resolvedFilters} values={state.filters} q={state.q}
          onRemove={(k) => (k === '__q' ? update({ q: '' }) : setFilter(k, undefined))} onClearAll={clearFilters} />
      </div>

      {/* Inline panels (no pop-ups): export, columns, bulk prompt, selected record */}
      {(exportOpen || columnsOpen || prompt || drawerRow) && (
        <div className="flex flex-col gap-3 py-3 border-b border-border bg-muted/30">
          <ExportDialog open={!!exportOpen} initialFormat={exportOpen || undefined} onOpenChange={(o) => !o && setExportOpen(false)} req={{
            resource, title: props.exportTitle ?? `${meta?.plural ?? 'Records'}`, filters: effectiveFilters, q: state.q, sort: state.sort, total, selectedIds,
            columns: visibleCols.filter((c) => meta?.fields[c.key] && !meta.fields[c.key].noExport && !['json', 'ref', 'uuid'].includes(meta.fields[c.key].type)).map((c) => ({ key: c.key, label: c.label ?? meta?.fields[c.key]?.label ?? c.key })),
            filterLabels,
          }} />
          <ColumnsPanel open={columnsOpen} onOpenChange={setColumnsOpen} specs={specs} metaLabel={(k) => meta?.fields[k]?.label ?? k}
            visibility={visibility} setVisibility={setVisibility} order={order} setOrder={setOrder}
            density={prefs.density ?? 'comfortable'} setDensity={(d) => savePrefs({ density: d })}
            onReset={() => { setVisibility(Object.fromEntries(specs.map((c) => [c.key, !c.hidden]))); setOrder(['select', ...specs.map((c) => c.key), 'actions']); setSizing({}); }} />
          <InlinePanel open={!!prompt} title={prompt?.action.label ?? ''} className="mx-3 sm:mx-4"
            description={`Applies to ${selectedIds.length} selected record(s). Each change is validated and recorded in the audit log.`}
            onCancel={() => setPrompt(null)} submitLabel="Apply" disabled={!prompt?.value}
            onSubmit={() => { const p = prompt!; setPrompt(null); runBulk(p.action, p.value); }}>
            <div className="max-w-md">
              {prompt?.action.prompt?.kind === 'user' && <UserSelect value={prompt.value} onChange={(v) => setPrompt({ ...prompt, value: v })} />}
              {prompt?.action.prompt?.kind === 'enum' && <EnumSelect value={prompt.value} options={prompt.action.prompt.options ?? []} onChange={(v) => setPrompt({ ...prompt, value: v })} />}
              {prompt?.action.prompt?.kind === 'date' && <Input type="date" value={prompt.value ?? ''} onChange={(e) => setPrompt({ ...prompt, value: e.target.value })} />}
              {prompt?.action.prompt?.kind === 'text' && <Input value={prompt.value ?? ''} onChange={(e) => setPrompt({ ...prompt, value: e.target.value })} />}
            </div>
          </InlinePanel>
          {drawer && drawerRow && (
            <InlinePanel open title={props.drawerTitle?.(drawerRow) ?? (drawerRow as any)[meta?.titleField ?? 'name']} onCancel={() => setDrawerRow(null)} className="mx-3 sm:mx-4">
              <div className="-mx-4 sm:-mx-5">{drawer(drawerRow, () => setDrawerRow(null))}</div>
            </InlinePanel>
          )}
        </div>
      )}

      {pendingConfirm && selectedIds.length > 0 && (
        <div className="px-3 sm:px-4 py-2 border-b border-border">
          <ConfirmStrip open message={pendingConfirm.action.confirm!.replace('{n}', String(selectedIds.length))} confirmLabel={pendingConfirm.action.label}
            tone={pendingConfirm.action.destructive ? 'danger' : 'default'} onCancel={() => setPendingConfirm(null)}
            onConfirm={() => { const p = pendingConfirm; setPendingConfirm(null); runBulk(p.action, p.value, true); }} />
        </div>
      )}

      {/* Selection bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2 bg-primary/5 border-b border-primary/15 text-sm ots-fade min-w-0" role="region" aria-label="Bulk actions">
          <span className="font-medium text-primary">{fmtNumber(selectedIds.length)} selected</span>
          <span className="text-muted-foreground">of {fmtNumber(total)}</span>
          <div className="order-last sm:order-none basis-full sm:basis-auto flex flex-wrap gap-1.5 sm:ms-2 min-w-0">
            {bulkActions.filter((a) => !a.perm || can(a.perm)).map((a) => (
              <Button key={a.label} variant={a.destructive ? 'destructive' : 'outline'} size="sm" onClick={() => (a.prompt ? setPrompt({ action: a, value: null }) : runBulk(a))}>
                {a.icon && <a.icon className="size-3.5" />}{a.label}
              </Button>
            ))}
            <Button variant="outline" size="sm" onClick={() => setExportOpen('xlsx')}><Download className="size-3.5" />Export selected</Button>
          </div>
          <Button variant="ghost" size="sm" className="ms-auto" onClick={() => { setSelection({}); setSelectedRows({}); }} aria-label="Clear selection"><X className="size-3.5" /><span className="max-sm:sr-only">Clear selection</span></Button>
        </div>
      )}

      {/* Body */}
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !hasData && !isFiltered && !baseFilters ? (
        props.emptyState ?? <EmptyState title={`No ${meta?.plural?.toLowerCase() ?? 'records'} yet`} description="Records will appear here once they are created, imported or discovered." />
      ) : !hasData ? (
        <FilteredEmpty onClear={clearFilters} />
      ) : view === 'cards' && renderCard ? (
        <div className="@container p-3 sm:p-4"><div className="grid gap-3 sm:gap-4 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
          {list.isLoading ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-36 ots-skeleton" />) : rows.map((r) => (
            <div key={r.id} role="button" tabIndex={0} onClick={() => openRow(r)} onKeyDown={(e) => { if (e.key === 'Enter') openRow(r); }} className="text-left rounded-xl focus-visible:outline-2">
              {renderCard(r)}
            </div>
          ))}
        </div></div>
      ) : (
        <DataGrid table={table} recordCount={total} isLoading={list.isLoading} onRowClick={openRow}
          tableLayout={{ columnsResizable: true, columnsVisibility: true, columnsMovable: true, columnsPinnable: !phone, headerSticky: true, dense: prefs.density === 'compact', width: 'fixed' }}>
          <ScrollArea>
            <div className={cn('relative transition-opacity', list.isFetching && !list.isLoading && 'opacity-70')} aria-busy={list.isFetching}>
              <DataGridTable />
            </div>
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
          <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-t border-border">
            <DataGridPagination sizes={[10, 25, 50, 100]} moreLimit={phone ? 3 : 5} info={`{from} – {to} of ${fmtNumber(total)}`} />
          </div>
        </DataGrid>
      )}

    </Card>
  );
}

function ColumnsPanel({ open, onOpenChange, specs, metaLabel, visibility, setVisibility, order, setOrder, density, setDensity, onReset }: {
  open: boolean; onOpenChange: (o: boolean) => void; specs: ColumnSpec[]; metaLabel: (k: string) => string; visibility: VisibilityState; setVisibility: (v: VisibilityState) => void;
  order: ColumnOrderState; setOrder: (o: ColumnOrderState) => void; density: string; setDensity: (d: 'comfortable' | 'compact') => void; onReset: () => void;
}) {
  const ordered = order.filter((k) => specs.some((s) => s.key === k));
  const missing = specs.filter((s) => !ordered.includes(s.key)).map((s) => s.key);
  const list = [...ordered, ...missing];
  const move = (k: string, dir: -1 | 1) => {
    const arr = [...list];
    const i = arr.indexOf(k), j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    setOrder(['select', ...arr, 'actions']);
  };
  return (
    <InlinePanel open={open} onCancel={() => onOpenChange(false)} title="Columns & density" description="Show, hide and reorder columns. Drag column edges in the table to resize." className="mx-3 sm:mx-4">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-sm">
            <Rows3 className="size-4 text-muted-foreground" />Density
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="ms-auto">{density === 'compact' ? 'Compact' : 'Comfortable'}</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Table density</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup value={density} onValueChange={(v) => setDensity(v as any)}>
                  <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="compact">Compact</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border max-h-80 overflow-y-auto sm:columns-1">
            {list.map((k, i) => {
              const s = specs.find((x) => x.key === k)!;
              return (
                <li key={k} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <Checkbox id={`col-${k}`} checked={visibility[k] !== false} onCheckedChange={(v) => setVisibility({ ...visibility, [k]: !!v })} />
                  <label htmlFor={`col-${k}`} className="flex-1 truncate">{s.label ?? metaLabel(k)}</label>
                  <Button variant="ghost" mode="icon" size="sm" disabled={i === 0} onClick={() => move(k, -1)} aria-label={`Move ${s.label ?? k} up`}><ArrowUp className="size-3.5" /></Button>
                  <Button variant="ghost" mode="icon" size="sm" disabled={i === list.length - 1} onClick={() => move(k, 1)} aria-label={`Move ${s.label ?? k} down`}><ArrowDown className="size-3.5" /></Button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="ghost" onClick={onReset}>Reset to default</Button>
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        </div>
    </InlinePanel>
  );
}
