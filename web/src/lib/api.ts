/**
 * API client. All requests carry the anti-forgery header and the current site scope.
 * The browser never sees connector, SMTP or AI secrets — only masked hints.
 */
export const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
  }
  get fieldErrors(): Record<string, string> {
    return this.details?.fields ?? {};
  }
}

let siteScope: string | null = null;
export const setApiSiteScope = (s: string | null) => {
  siteScope = s;
};
export const getApiSiteScope = () => siteScope;

type Listener = (e: { status: number; code: string }) => void;
const listeners = new Set<Listener>();
/** Global listener for auth/network failures (session expired, disconnected). */
export const onApiFailure = (fn: Listener) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; query?: Record<string, unknown>; signal?: AbortSignal; raw?: boolean } = {},
): Promise<T> {
  const url = new URL(API_BASE + path, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    url.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  const headers: Record<string, string> = { 'X-Requested-With': 'ot-sentinel' };
  if (siteScope) headers['X-Site-Scope'] = siteScope;
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  if (opts.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      credentials: 'same-origin',
      body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    listeners.forEach((l) => l({ status: 0, code: 'network' }));
    throw new ApiError(0, 'network', 'Cannot reach the OT Security Operations server. Check your connection.');
  }
  if (opts.raw) return res as any;
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    const err = data?.error ?? {};
    const e = new ApiError(res.status, err.code ?? 'error', err.message ?? res.statusText, err.details);
    if (res.status === 401 || res.status === 503) listeners.forEach((l) => l({ status: res.status, code: e.code }));
    throw e;
  }
  return data as T;
}

export const get = <T = any>(path: string, query?: Record<string, unknown>, signal?: AbortSignal) => api<T>(path, { query, signal });
export const post = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const patch = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

/** Trigger a browser download of an authorised file (permission re-checked server-side). */
export async function downloadFile(path: string, fallbackName = 'download') {
  const res: Response = await api(path, { raw: true });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Download failed');
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? fallbackName;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}
