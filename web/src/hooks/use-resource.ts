import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import type { Filters } from '@/lib/list-state';

export interface FieldMeta {
  label: string;
  type: 'text' | 'longtext' | 'number' | 'integer' | 'date' | 'datetime' | 'bool' | 'enum' | 'ref' | 'array' | 'json' | 'uuid';
  enum?: string[];
  ref?: string;
  labelField?: string;
  filter: boolean;
  sort: boolean;
  write: boolean;
  required: boolean;
  arrayOf?: 'text' | 'uuid' | 'integer';
  noExport?: boolean;
}
export interface ResourceMeta {
  name: string;
  label: string;
  plural: string;
  module: string;
  titleField: string;
  route?: string;
  defaultSort?: string;
  create: boolean;
  update: boolean;
  remove: boolean;
  canWrite: boolean;
  canExport: boolean;
  description?: string;
  fields: Record<string, FieldMeta>;
}

export function useResourceMeta() {
  return useQuery({
    queryKey: ['meta', 'resources'],
    queryFn: () => get<ResourceMeta[]>('/meta/resources'),
    staleTime: 10 * 60_000,
    select: (rows) => Object.fromEntries(rows.map((r) => [r.name, r])) as Record<string, ResourceMeta>,
  });
}
export function useMeta(resource: string) {
  const q = useResourceMeta();
  return { ...q, meta: q.data?.[resource] };
}

export interface ListResult<T = any> { data: T[]; total: number; page: number; pageSize: number; refreshedAt: string }

export function useResourceList<T = any>(
  resource: string,
  params: { filters?: Filters; q?: string; sort?: string; page?: number; pageSize?: number; columns?: string[] },
  opts: { enabled?: boolean; refetchInterval?: number } = {},
) {
  return useQuery({
    queryKey: ['r', resource, 'list', params],
    queryFn: ({ signal }) => get<ListResult<T>>(`/r/${resource}`, {
      filters: params.filters && Object.keys(params.filters).length ? params.filters : undefined,
      q: params.q, sort: params.sort, page: params.page, pageSize: params.pageSize,
    }, signal),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
    refetchInterval: opts.refetchInterval,
  });
}

export interface RecordResult<T = any> {
  data: T;
  related: Record<string, any>;
  counts: { comments: number; evidence: number };
  permissions: { write: boolean; approve: boolean; execute: boolean; export: boolean };
}
export function useRecord<T = any>(resource: string, id?: string) {
  return useQuery({
    queryKey: ['r', resource, 'one', id],
    queryFn: () => get<RecordResult<T>>(`/r/${resource}/${id}`),
    enabled: !!id,
  });
}

export function useOptions(resource: string, q = '', filters?: Filters, enabled = true) {
  return useQuery({
    queryKey: ['r', resource, 'options', q, filters],
    queryFn: () => get<{ id: string; label: string; ref?: string; sub?: string }[]>(`/r/${resource}/options`, { q, filters, pageSize: 50 }),
    enabled,
    staleTime: 30_000,
  });
}

/** Invalidate every cached query for a resource (lists, records, options) plus dashboards. */
export function useInvalidate() {
  const qc = useQueryClient();
  return (...resources: string[]) => {
    for (const r of resources) qc.invalidateQueries({ queryKey: ['r', r] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['badges'] });
  };
}

export function useSaveRecord(resource: string, opts: { onSuccess?: (row: any) => void; silent?: boolean } = {}) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, values }: { id?: string; values: Record<string, unknown> }) =>
      id ? patch<{ data: any }>(`/r/${resource}/${id}`, values) : post<{ data: any }>(`/r/${resource}`, values),
    onSuccess: (res, vars) => {
      invalidate(resource);
      if (!opts.silent) toast.success(vars.id ? 'Changes saved' : 'Record created');
      opts.onSuccess?.(res.data);
    },
    onError: (e) => { if (!opts.silent) toast.error(errorMessage(e)); },
  });
}

export function useDeleteRecord(resource: string, onDone?: () => void) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => del(`/r/${resource}/${id}`),
    onSuccess: () => { invalidate(resource); toast.success('Deleted'); onDone?.(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** Generic action mutation (POST to a workflow endpoint) with toast + invalidation. */
export function useAction<TBody = any, TRes = any>(path: string | ((b: TBody) => string), opts: { invalidate?: string[]; success?: string | ((r: TRes) => string); onSuccess?: (r: TRes) => void } = {}) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (body: TBody) => post<TRes>(typeof path === 'function' ? path(body) : path, body),
    onSuccess: (r) => {
      invalidate(...(opts.invalidate ?? []));
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      opts.onSuccess?.(r);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}
