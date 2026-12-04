import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * List state (filters, search, sort, page, page size) lives in the URL so it survives navigation,
 * can be shared as an authorised link and is restored with the browser back button.
 * Filters are a JSON object in `f`, matching the server's `filters` parameter exactly.
 */
export type Filters = Record<string, any>;
export interface ListState {
  filters: Filters;
  q: string;
  sort: string;
  page: number;
  pageSize: number;
  view?: string;
}

const MEMORY = new Map<string, string>(); // last state per list for navigation persistence

export function useListState(key: string, defaults: Partial<ListState> = {}) {
  const [params, setParams] = useSearchParams();
  // Restore remembered state when arriving without params
  const effective = useMemo(() => {
    if (![...params.keys()].length && MEMORY.has(key)) return new URLSearchParams(MEMORY.get(key)!);
    return params;
  }, [params, key]);

  const state: ListState = useMemo(() => {
    let filters: Filters = defaults.filters ?? {};
    const raw = effective.get('f');
    if (raw) {
      try { filters = JSON.parse(raw); } catch { /* ignore malformed links */ }
    }
    return {
      filters,
      q: effective.get('q') ?? defaults.q ?? '',
      sort: effective.get('sort') ?? defaults.sort ?? '',
      page: Number(effective.get('page')) || 1,
      pageSize: Number(effective.get('ps')) || defaults.pageSize || 25,
      view: effective.get('view') ?? defaults.view,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effective]);

  const update = useCallback(
    (patch: Partial<ListState>, opts: { resetPage?: boolean } = { resetPage: true }) => {
      const next = { ...state, ...patch };
      if (opts.resetPage !== false && !('page' in patch)) next.page = 1;
      const p = new URLSearchParams(params);
      const cleanFilters = Object.fromEntries(Object.entries(next.filters).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
      if (Object.keys(cleanFilters).length) p.set('f', JSON.stringify(cleanFilters)); else p.delete('f');
      if (next.q) p.set('q', next.q); else p.delete('q');
      if (next.sort) p.set('sort', next.sort); else p.delete('sort');
      if (next.page > 1) p.set('page', String(next.page)); else p.delete('page');
      if (next.pageSize !== (defaults.pageSize ?? 25)) p.set('ps', String(next.pageSize)); else p.delete('ps');
      if (next.view) p.set('view', next.view); else p.delete('view');
      MEMORY.set(key, p.toString());
      setParams(p, { replace: true });
    },
    [state, params, setParams, key, defaults.pageSize],
  );

  const setFilter = useCallback((field: string, value: any) => update({ filters: { ...state.filters, [field]: value } }), [state.filters, update]);
  const clearFilters = useCallback(() => update({ filters: {}, q: '' }), [update]);
  const activeCount = Object.values(state.filters).filter((v) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)).length + (state.q ? 1 : 0);

  return { state, update, setFilter, clearFilters, activeCount };
}

export const filterLink = (path: string, filters: Filters) => `${path}?f=${encodeURIComponent(JSON.stringify(filters))}`;
