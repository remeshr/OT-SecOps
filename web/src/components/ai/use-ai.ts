import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { API_BASE, ApiError, del, errorMessage, get, getApiSiteScope, post } from '@/lib/api';
import type { ActionCardData, AiConversation, AiMessage, AiStatus, Block, ToolActivityItem, TurnContext } from './types';

export function useAiStatus(enabled = true) {
  return useQuery({ queryKey: ['ai', 'status'], queryFn: () => get<AiStatus>('/ai/status'), enabled, staleTime: 30_000, retry: false });
}

export function useAiConversations(enabled = true) {
  return useQuery({ queryKey: ['ai', 'conversations'], queryFn: () => get<{ data: AiConversation[] }>('/ai/conversations'), enabled, staleTime: 10_000, retry: false });
}

export function useAiSuggestions(ctx: TurnContext, enabled = true) {
  const r = ctx.record;
  return useQuery({
    queryKey: ['ai', 'suggestions', ctx.path, r?.type, r?.id],
    queryFn: () => get<{ prompts: string[] }>('/ai/suggestions', { path: ctx.path, recordType: r?.type, recordId: r?.id, recordLabel: r?.label }),
    enabled, staleTime: 60_000,
  });
}

export interface StreamState { text: string; tools: ToolActivityItem[]; blocks: Block[]; mode?: 'llm' | 'deterministic'; label?: string }

/**
 * Conversation state + streaming. Uses fetch with an SSE body (POST cannot use EventSource).
 * `includeSiteScope=false` omits the X-Site-Scope header so the answer covers all permitted sites.
 */
export function useAiChat(initialId: string | null, opts: { onConversation?: (id: string) => void } = {}) {
  const qc = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(initialId);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [stream, setStream] = useState<StreamState | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const convRef = useRef<string | null | undefined>(undefined);
  const onConv = useRef(opts.onConversation);
  onConv.current = opts.onConversation;

  const load = useCallback(async (id: string | null) => {
    convRef.current = id;
    setConversationId(id);
    setError(null);
    setStream(null);
    if (!id) { setMessages([]); return; }
    setLoading(true);
    try {
      const c = await get<AiConversation>(`/ai/conversations/${id}`);
      if (convRef.current === id) setMessages(c.messages ?? []);
    } catch (e) {
      if (convRef.current === id) { setMessages([]); if (e instanceof ApiError && e.status === 404) { convRef.current = null; setConversationId(null); } else setError(e as ApiError); }
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { if (initialId !== convRef.current) void load(initialId); }, [initialId, load]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(async (content: string, context: TurnContext, includeSiteScope = true) => {
    const text = content.trim();
    if (!text || abortRef.current) return;
    setError(null);
    const tempId = `tmp-${Date.now()}`;
    setMessages((m) => [...m, { id: tempId, role: 'user', content: text, blocks: [{ type: 'context', ...context }], pending: true }]);
    setStream({ text: '', tools: [], blocks: [] });
    const ctl = new AbortController();
    abortRef.current = ctl;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-Requested-With': 'ot-sentinel' };
    const scope = getApiSiteScope();
    if (scope && includeSiteScope) headers['X-Site-Scope'] = scope;
    let gotDone = false;
    try {
      const res = await fetch(`${API_BASE}/ai/conversations/${convRef.current ?? 'new'}/messages`, {
        method: 'POST', headers, credentials: 'same-origin', body: JSON.stringify({ content: text, context }), signal: ctl.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new ApiError(res.status, body?.error?.code ?? 'error', body?.error?.message ?? res.statusText);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, idx); buf = buf.slice(idx + 2);
          let ev = ''; let data = '';
          for (const line of raw.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (!ev || !data) continue;
          let d: any; try { d = JSON.parse(data); } catch { continue; }
          if (ev === 'meta' && d.conversationId && convRef.current !== d.conversationId) {
            convRef.current = d.conversationId; setConversationId(d.conversationId); onConv.current?.(d.conversationId);
            setMessages((m) => m.map((x) => (x.id === tempId ? { ...x, id: d.userMessageId ?? tempId, pending: false } : x)));
          } else if (ev === 'meta') {
            setMessages((m) => m.map((x) => (x.id === tempId ? { ...x, id: d.userMessageId ?? tempId, pending: false } : x)));
          } else if (ev === 'start') setStream((s) => (s ? { ...s, mode: d.mode, label: d.label } : s));
          else if (ev === 'delta') setStream((s) => (s ? { ...s, text: s.text + d.text } : s));
          else if (ev === 'tool') setStream((s) => {
            if (!s) return s;
            const tools = s.tools.some((t) => t.id === d.id) ? s.tools.map((t) => (t.id === d.id ? { ...t, ...d } : t)) : [...s.tools, d];
            return { ...s, tools };
          });
          else if (ev === 'block') setStream((s) => (s && d.type === 'notice' ? { ...s, blocks: [...s.blocks, d] } : s));
          else if (ev === 'done') {
            gotDone = true;
            setMessages((m) => [...m.map((x) => (x.id === tempId ? { ...x, pending: false } : x)), d.message]);
            setStream(null);
          } else if (ev === 'error') setError(new ApiError(500, d.code ?? 'error', d.message ?? 'The assistant failed'));
        }
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        setError(e instanceof ApiError ? e : new ApiError(0, 'network', errorMessage(e)));
        if (e instanceof ApiError && (e.status === 429 || e.status === 403)) qc.invalidateQueries({ queryKey: ['ai', 'status'] });
      }
    } finally {
      abortRef.current = null;
      if (!gotDone) {
        setStream(null);
        setMessages((m) => m.map((x) => (x.id === tempId ? { ...x, pending: false } : x)));
        if (convRef.current) void load(convRef.current);
      }
      qc.invalidateQueries({ queryKey: ['ai', 'conversations'] });
      qc.invalidateQueries({ queryKey: ['ai', 'status'] });
    }
  }, [qc, load]);

  const stop = useCallback(async () => {
    const id = convRef.current;
    if (id) await post(`/ai/conversations/${id}/cancel`).catch(() => {});
    // The server persists the partial answer and ends the stream; hard-abort if it does not within 4s.
    const ctl = abortRef.current;
    setTimeout(() => { if (abortRef.current === ctl) ctl?.abort(); }, 4000);
  }, []);

  const clear = useCallback(async () => {
    const id = convRef.current;
    if (!id) { setMessages([]); return; }
    await del(`/ai/conversations/${id}?mode=clear`);
    setMessages([]);
    qc.invalidateQueries({ queryKey: ['ai', 'conversations'] });
  }, [qc]);

  const updateCard = useCallback((card: ActionCardData) => {
    setMessages((ms) => ms.map((m) => ({ ...m, blocks: m.blocks.map((b) => (b.type === 'actions' ? { ...b, items: b.items.map((i) => (i.id === card.id ? { ...i, ...card } : i)) } : b)) })));
  }, []);

  const setFeedback = useCallback(async (messageId: string, value: 'up' | 'down' | null) => {
    setMessages((ms) => ms.map((m) => (m.id === messageId ? { ...m, feedback: value } : m)));
    try { await post(`/ai/messages/${messageId}/feedback`, { value }); if (value) toast.success('Thanks — feedback recorded'); }
    catch (e) { toast.error(errorMessage(e)); }
  }, []);

  return { conversationId, messages, stream, error, loading, busy: !!stream, send, stop, clear, load, updateCard, setFeedback, setError };
}

export function useActionCard(id: string, onChange: (c: ActionCardData) => void) {
  const qc = useQueryClient();
  const view = useQuery({ queryKey: ['ai', 'action', id], queryFn: () => get<ActionCardData>(`/ai/actions/${id}`), staleTime: 5_000 });
  useEffect(() => { if (view.data) onChange(view.data); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [view.data]);
  const act = useMutation({
    mutationFn: ({ op, comment }: { op: 'approve' | 'reject' | 'execute' | 'cancel'; comment?: string }) => post<ActionCardData>(`/ai/actions/${id}/${op}`, comment ? { comment } : {}),
    onSuccess: (card, { op }) => {
      qc.setQueryData(['ai', 'action', id], card);
      onChange(card);
      const msg = op === 'execute' ? (card.status === 'completed' ? 'Action executed and verified' : 'Action failed — see verification') : op === 'approve'
        ? (card.approval_required ? 'Submitted for approval' : 'Confirmed — ready to execute') : op === 'reject' ? 'Proposal rejected' : 'Proposal cancelled';
      (card.status === 'failed' ? toast.error : toast.success)(msg);
      if (op === 'execute') { qc.invalidateQueries({ queryKey: ['r'] }); qc.invalidateQueries({ queryKey: ['badges'] }); }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return { view, act };
}
