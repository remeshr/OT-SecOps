import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { API_BASE, downloadFile, errorMessage, post } from '@/lib/api';
import { useAuth } from './auth-provider';

export interface JobEvent { id: string; status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; progress: number; title: string; type: string; error?: string; result?: any }
type Status = 'connecting' | 'live' | 'disconnected';

interface Ctx {
  status: Status;
  trackJob: (job: { id: string; title: string }) => void;
  jobs: Record<string, JobEvent>;
}
const LiveCtx = createContext<Ctx>({ status: 'connecting', trackJob: () => {}, jobs: {} });

export function LiveEventsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const [status, setStatus] = useState<Status>('connecting');
  const [jobs, setJobs] = useState<Record<string, JobEvent>>({});
  const tracked = useRef(new Set<string>());

  const showJobToast = useCallback((j: JobEvent) => {
    if (!tracked.current.has(j.id)) return;
    if (j.status === 'completed') {
      tracked.current.delete(j.id);
      const files: { id: string; filename: string; format: string }[] = j.result?.files ?? [];
      toast.success(j.title.replace(/\s*\(.*\)$/, '') + ' is ready', {
        id: j.id,
        description: files.length ? `${files.length} file(s) generated · ${j.result?.rows ?? ''} rows` : 'Completed',
        duration: 15_000,
        action: files[0] ? { label: `Download ${files[0].format.toUpperCase()}`, onClick: () => downloadFile(`/files/${files[0].id}/download`, files[0].filename).catch((e) => toast.error(errorMessage(e))) } : undefined,
        cancel: files[1] ? { label: `Download ${files[1].format.toUpperCase()}`, onClick: () => downloadFile(`/files/${files[1].id}/download`, files[1].filename).catch((e) => toast.error(errorMessage(e))) } : undefined,
      });
    } else if (j.status === 'failed') {
      tracked.current.delete(j.id);
      toast.error(`${j.title} failed`, { id: j.id, description: j.error, duration: 15_000, action: { label: 'Retry', onClick: () => post(`/jobs/${j.id}/retry`).then(() => { tracked.current.add(j.id); toast.loading('Retrying…', { id: j.id }); }).catch((e) => toast.error(errorMessage(e))) } });
    } else if (j.status === 'cancelled') {
      tracked.current.delete(j.id);
      toast.info(`${j.title} was cancelled`, { id: j.id });
    } else {
      toast.loading(j.title, {
        id: j.id,
        description: j.status === 'queued' ? 'Queued…' : `Generating… ${j.progress}%`,
        action: { label: 'Cancel', onClick: () => post(`/jobs/${j.id}/cancel`).catch((e) => toast.error(errorMessage(e))) },
      });
    }
  }, []);

  useEffect(() => {
    if (!me?.authenticated || !me.org) return;
    let es: EventSource | null = null;
    let retry = 1000;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;
    const connect = () => {
      setStatus('connecting');
      es = new EventSource(`${API_BASE}/events`, { withCredentials: true });
      es.addEventListener('ready', () => { setStatus('live'); retry = 1000; });
      es.addEventListener('job', (e) => {
        const j = JSON.parse((e as MessageEvent).data) as JobEvent;
        setJobs((x) => ({ ...x, [j.id]: { ...x[j.id], ...j } }));
        qc.invalidateQueries({ queryKey: ['jobs'] });
        if (j.status === 'completed') qc.invalidateQueries({ queryKey: ['r', 'files'] });
        showJobToast(j);
      });
      es.addEventListener('notification', (e) => {
        const n = JSON.parse((e as MessageEvent).data);
        qc.invalidateQueries({ queryKey: ['notifications'] });
        qc.invalidateQueries({ queryKey: ['badges'] });
        if (n.severity === 'critical' || n.severity === 'high') toast.warning(n.title, { duration: 10_000 });
      });
      es.addEventListener('record', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (d.resource) qc.invalidateQueries({ queryKey: ['r', d.resource] });
      });
      es.onerror = () => {
        es?.close();
        if (closed) return;
        setStatus('disconnected');
        timer = setTimeout(connect, retry);
        retry = Math.min(retry * 2, 30_000);
      };
    };
    connect();
    return () => { closed = true; es?.close(); clearTimeout(timer); };
  }, [me?.authenticated, me?.org?.id, qc, showJobToast]);

  const trackJob = useCallback((job: { id: string; title: string }) => {
    tracked.current.add(job.id);
    toast.loading(job.title, { id: job.id, description: 'Queued…' });
    // Fallback polling in case the live stream is unavailable
    const poll = async (n = 0) => {
      if (!tracked.current.has(job.id) || n > 120) return;
      try {
        const res = await fetch(`${API_BASE}/jobs/${job.id}`, { credentials: 'same-origin' });
        if (res.ok) {
          const j = await res.json();
          if (['completed', 'failed', 'cancelled'].includes(j.status)) { setJobs((x) => ({ ...x, [j.id]: j })); showJobToast(j); return; }
        }
      } catch { /* keep polling */ }
      setTimeout(() => poll(n + 1), 3000);
    };
    setTimeout(() => poll(), 3000);
  }, [showJobToast]);

  return <LiveCtx.Provider value={{ status, trackJob, jobs }}>{children}</LiveCtx.Provider>;
}

export const useLive = () => useContext(LiveCtx);
