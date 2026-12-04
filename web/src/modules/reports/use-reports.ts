import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, get, post } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { useLive } from '@/providers/live-events';
import type { CatalogType, CustomDefinition, CustomPreview, CustomSource, CustomTemplate, ExportFormat, HistoryJob, ReportDoc, ReportRequest, ReportsOverview } from './types';

export function useCatalog() {
  const { siteScope } = useAuth();
  return useQuery({ queryKey: ['reports', 'catalog', siteScope], queryFn: () => get<{ types: CatalogType[] }>('/reports/catalog'), staleTime: 10 * 60_000, select: (r) => r.types });
}

/** Preview with the exact request used for generation (server builds both from the same dataset builder). */
export function usePreview(req: ReportRequest | null, enabled = true) {
  const { siteScope } = useAuth();
  return useQuery({
    queryKey: ['reports', 'preview', req, siteScope],
    queryFn: () => post<{ doc: ReportDoc; rowCount: number; request: ReportRequest }>('/reports/preview', req),
    enabled: !!req && enabled,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 60_000,
  });
}

/** Report jobs + files for the current user. Key starts with 'jobs' so live job events refresh it. */
export function useReportHistory(types?: string[], limit = 50) {
  return useQuery({
    queryKey: ['jobs', 'report-history', types?.join(',') ?? 'all', limit],
    queryFn: () => get<{ data: HistoryJob[] }>('/reports/history', { types: types?.join(','), limit }),
    select: (r) => r.data,
    refetchInterval: (q) => ((q.state.data as any)?.data?.some((j: HistoryJob) => j.status === 'queued' || j.status === 'running') ? 4000 : false),
  });
}

export function useGenerate() {
  const { trackJob } = useLive();
  return async (req: ReportRequest, formats: ExportFormat[]) => {
    try {
      const res = await post<{ job: { id: string; title: string } }>('/reports/generate', { ...req, formats });
      trackJob(res.job);
      return res.job;
    } catch (e) {
      toast.error(errorMessage(e));
      return null;
    }
  };
}

// ---- Dashboard & custom reports ----------------------------------------------------------------

export function useReportsOverview() {
  const { siteScope } = useAuth();
  return useQuery({ queryKey: ['reports', 'overview', siteScope], queryFn: () => get<ReportsOverview>('/reports/overview'), staleTime: 60_000 });
}

export function useCustomSources() {
  return useQuery({ queryKey: ['reports', 'custom-sources'], queryFn: () => get<{ sources: CustomSource[] }>('/reports/custom/sources'), staleTime: 10 * 60_000, select: (r) => r.sources });
}

export function useCustomTemplate(id?: string) {
  return useQuery({ queryKey: ['reports', 'custom-template', id], queryFn: () => get<{ data: CustomTemplate }>(`/reports/custom/templates/${id}`), enabled: !!id, select: (r) => r.data });
}

/** Live preview of a custom definition (and optional drill-down into one group). */
export function useCustomPreview(def: CustomDefinition | null, drill: { value: string | null } | null) {
  const { siteScope } = useAuth();
  return useQuery({
    queryKey: ['reports', 'custom-preview', def, drill, siteScope],
    queryFn: () => post<CustomPreview>('/reports/custom/preview', { definition: def, drill }),
    enabled: !!def && !!def.source && def.columns.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 30_000,
  });
}

export function useGenerateCustom() {
  const { trackJob } = useLive();
  return async (body: { definition?: CustomDefinition; templateId?: string }, formats: ExportFormat[]) => {
    try {
      const res = await post<{ job: { id: string; title: string } }>('/reports/custom/generate', { ...body, formats });
      trackJob(res.job);
      return res.job;
    } catch (e) {
      toast.error(errorMessage(e));
      return null;
    }
  };
}

export function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Remove empty values so URLs and saved templates stay clean. */
export function cleanFilters<T extends Record<string, any>>(f: T): T {
  return Object.fromEntries(Object.entries(f ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length))) as T;
}
