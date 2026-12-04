import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Page-aware context for the AI assistant panel. Pages register the record they show with
 * `useAiRecordContext`, so the assistant can scope its answers without navigating away.
 */
export interface AiRecordRef { type: string; id: string; label: string }
export interface AiPageContext { path: string; title?: string; record?: AiRecordRef | null; filters?: Record<string, unknown> }

interface Ctx {
  open: boolean;
  setOpen: (o: boolean) => void;
  toggle: () => void;
  expanded: boolean;
  setExpanded: (e: boolean) => void;
  width: number;
  setWidth: (w: number) => void;
  page: AiPageContext;
  setRecord: (r: AiRecordRef | null) => void;
  setPageFilters: (f: Record<string, unknown> | undefined) => void;
  /** Prompt queued from elsewhere in the UI (e.g. "Ask AI about this"). */
  pendingPrompt: string | null;
  ask: (prompt: string) => void;
  consumePrompt: () => string | null;
}

const AiCtx = createContext<Ctx | null>(null);
const WIDTH_KEY = 'ots_ai_width';

export function AiPanelProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidthState] = useState(() => { try { return Number(localStorage.getItem(WIDTH_KEY)) || 420; } catch { return 420; } });
  const [record, setRecord] = useState<AiRecordRef | null>(null);
  const [filters, setPageFilters] = useState<Record<string, unknown> | undefined>();
  const [pendingPrompt, setPending] = useState<string | null>(null);

  useEffect(() => { setRecord(null); setPageFilters(undefined); }, [pathname]);

  const setWidth = useCallback((w: number) => {
    const clamped = Math.max(340, Math.min(760, Math.round(w)));
    setWidthState(clamped);
    try { localStorage.setItem(WIDTH_KEY, String(clamped)); } catch { /* ignore */ }
  }, []);

  const value = useMemo<Ctx>(() => ({
    open, setOpen, toggle: () => setOpen((o) => !o), expanded, setExpanded, width, setWidth,
    page: { path: pathname, title: typeof document !== 'undefined' ? document.title.split(' · ')[0] : undefined, record, filters },
    setRecord, setPageFilters, pendingPrompt,
    ask: (p) => { setPending(p); setOpen(true); },
    consumePrompt: () => { const p = pendingPrompt; setPending(null); return p; },
  }), [open, expanded, width, setWidth, pathname, record, filters, pendingPrompt]);

  return <AiCtx.Provider value={value}>{children}</AiCtx.Provider>;
}

export function useAiPanel() {
  const c = useContext(AiCtx);
  if (!c) throw new Error('useAiPanel must be used within AiPanelProvider');
  return c;
}

/** Register the record currently shown so the assistant can use it as context. */
export function useAiRecordContext(rec: AiRecordRef | null | undefined) {
  const { setRecord } = useAiPanel();
  useEffect(() => {
    if (rec?.id) setRecord(rec);
    return () => setRecord(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec?.id, rec?.type, rec?.label]);
}
