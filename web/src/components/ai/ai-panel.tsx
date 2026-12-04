import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Bot, ChevronUp, Eraser, History, Maximize2, MessageSquare, Sparkles, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useIsMobile } from '@/hooks/use-mobile';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAiPanel } from '@/providers/ai-panel-provider';
import { useAuth } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { ConfirmStrip } from '@/components/app/form-page';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ConversationView, NewConversationButton, useTurnContext } from './conversation';
import type { AiConversation, AiStatus } from './types';
import { useAiChat, useAiConversations, useAiStatus } from './use-ai';

const CONV_KEY = 'ots_ai_conversation';
const readConv = () => { try { return sessionStorage.getItem(CONV_KEY); } catch { return null; } };
const writeConv = (id: string | null) => { try { if (id) sessionStorage.setItem(CONV_KEY, id); else sessionStorage.removeItem(CONV_KEY); } catch { /* ignore */ } };

export function ModeBadge({ status }: { status?: AiStatus }) {
  if (!status?.permitted) return null;
  const llm = status.mode === 'llm';
  return (
    <span title={llm ? `Language model: ${status.model} (prompt ${status.promptVersion})` : `${status.label}${status.modeReason ? ` — ${status.modeReason}` : ''}`}
      className={cn('inline-flex max-w-[11rem] items-center gap-1 truncate rounded-full border px-1.5 py-px text-[0.625rem] font-medium', llm ? 'border-primary/30 bg-primary/[0.06] text-primary' : 'border-border bg-muted text-muted-foreground')}>
      <span className={cn('size-1.5 shrink-0 rounded-full', llm ? 'bg-primary' : 'bg-muted-foreground')} aria-hidden />
      <span className="truncate">{llm ? status.model : status.budgetReached ? 'Deterministic · budget reached' : 'Deterministic'}</span>
    </span>
  );
}

/** Inline (non-modal) conversation history that expands under the panel header. */
export function HistoryInline({ open, current, onSelect, onClose }: { open: boolean; current: string | null; onSelect: (id: string) => void; onClose: () => void }) {
  const list = useAiConversations(open);
  if (!open) return null;
  return (
    <section aria-label="Conversation history" className="ots-fade border-b border-border bg-muted/40 px-1.5 py-1.5">
      <div className="flex items-center justify-between px-2 py-1">
        <span className="text-xs font-semibold">Recent conversations</span>
        <Button variant="ghost" mode="icon" size="sm" aria-label="Hide history" onClick={onClose}><ChevronUp className="size-4" /></Button>
      </div>
      <div className="max-h-[40vh] overflow-y-auto">
        <ConversationList items={list.data?.data} loading={list.isLoading} current={current} onSelect={(id) => { onSelect(id); onClose(); }} />
      </div>
    </section>
  );
}

export function ConversationList({ items, loading, current, onSelect }: { items?: AiConversation[]; loading?: boolean; current: string | null; onSelect: (id: string) => void }) {
  if (loading) return <p className="px-2 py-3 text-xs text-muted-foreground">Loading…</p>;
  if (!items?.length) return <p className="px-2 py-3 text-xs text-muted-foreground">No conversations yet.</p>;
  return (
    <ul className="max-h-[60vh] overflow-y-auto">
      {items.map((c) => (
        <li key={c.id}>
          <button type="button" onClick={() => onSelect(c.id)} aria-current={c.id === current ? 'true' : undefined}
            className={cn('flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent', c.id === current && 'bg-primary/[0.06]')}>
            <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium">{c.title}</span>
              {c.preview && <span className="block truncate text-[0.6875rem] text-muted-foreground">{c.preview}</span>}
              <span className="block text-[0.625rem] text-muted-foreground">{fmtRelative(c.updated_at)} · {c.message_count ?? 0} messages</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Right-side, resizable assistant panel. Opens without navigating; the shell reserves `--ai-width`. */
export function AiPanel() {
  const ai = useAiPanel();
  const { can } = useAuth();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onWorkspace = pathname === '/ai' || pathname.startsWith('/ai/');
  const visible = ai.open && can('ai:read') && !onWorkspace;
  const status = useAiStatus(visible);
  const [convId, setConvId] = useState<string | null>(() => readConv());
  const chat = useAiChat(visible ? convId : null, { onConversation: (id) => { setConvId(id); writeConv(id); } });
  const turn = useTurnContext();
  const asideRef = useRef<HTMLElement>(null);
  const [dragging, setDragging] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  // Leaving to the workspace closes the panel (the workspace shows the same conversation full width).
  useEffect(() => { if (ai.open && onWorkspace) ai.setOpen(false); }, [onWorkspace]); // eslint-disable-line react-hooks/exhaustive-deps

  // Prompts queued from elsewhere ("Ask AI about this").
  useEffect(() => {
    if (!visible || !ai.pendingPrompt || !status.data?.permitted || chat.busy) return;
    const p = ai.consumePrompt();
    if (p) void chat.send(p, turn.ctx, turn.opts.includeSite);
  }, [visible, ai.pendingPrompt, status.data?.permitted]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!visible) return null;

  const select = (id: string | null) => { setConvId(id); writeConv(id); };
  const close = () => { ai.setOpen(false); document.querySelector<HTMLButtonElement>('button[aria-label="AI assistant"]')?.focus(); };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDragging(true);
    const move = (ev: PointerEvent) => ai.setWidth(window.innerWidth - ev.clientX - 4);
    const up = () => { setDragging(false); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const onHandleKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 80 : 24;
    if (e.key === 'ArrowLeft') { e.preventDefault(); ai.setWidth(ai.width + step); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); ai.setWidth(ai.width - step); }
    else if (e.key === 'Home') { e.preventDefault(); ai.setWidth(760); }
    else if (e.key === 'End') { e.preventDefault(); ai.setWidth(340); }
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('[data-radix-popper-content-wrapper]')) close();
  };

  return (
    <aside ref={asideRef} aria-label="AI assistant" onKeyDown={onKeyDown}
      className={cn('fixed z-20 flex flex-col border-s border-border bg-background shadow-lg', isMobile ? 'inset-x-0 bottom-0 top-(--header-height)' : 'top-(--header-height) end-0 bottom-0 w-(--ai-width)',
        dragging && 'select-none')}>
      {!isMobile && !ai.expanded && (
        <div role="separator" aria-orientation="vertical" aria-label="Resize assistant panel" aria-valuemin={340} aria-valuemax={760} aria-valuenow={ai.width} tabIndex={0}
          onPointerDown={onPointerDown} onKeyDown={onHandleKey} onDoubleClick={() => ai.setWidth(420)}
          className="group absolute inset-y-0 -start-1.5 z-10 w-3 cursor-col-resize outline-none">
          <span className={cn('absolute inset-y-0 start-1.5 w-px bg-transparent transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary', dragging && 'bg-primary')} />
          <span className="absolute top-1/2 start-0.5 h-8 w-1 -translate-y-1/2 rounded-full bg-border group-hover:bg-primary/60 group-focus-visible:bg-primary" aria-hidden />
        </div>
      )}
      <header className="flex items-center gap-1 border-b border-border px-3 py-2">
        <span className="flex size-7 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden><Sparkles className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-mono">AI Assistant</h2>
          <ModeBadge status={status.data} />
        </div>
        <NewConversationButton onClick={() => select(null)} disabled={chat.busy} />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" mode="icon" size="sm" aria-label="Conversation history" aria-expanded={historyOpen} onClick={() => setHistoryOpen((o) => !o)} className={cn(historyOpen && 'bg-accent text-foreground')}><History className="size-4" /></Button>
          </TooltipTrigger>
          <TooltipContent>Conversation history</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" mode="icon" size="sm" aria-label="Clear conversation" disabled={chat.busy || !chat.messages.length} onClick={() => setConfirmClear(true)}><Eraser className="size-4" /></Button>
          </TooltipTrigger>
          <TooltipContent>Clear conversation</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" mode="icon" size="sm" aria-label="Open in full workspace" onClick={() => { navigate(chat.conversationId ? `/ai?c=${chat.conversationId}` : '/ai'); }}><Maximize2 className="size-4" /></Button>
          </TooltipTrigger>
          <TooltipContent>Open in workspace</TooltipContent>
        </Tooltip>
        <Button variant="ghost" mode="icon" size="sm" aria-label="Close assistant" onClick={close}><X className="size-4" /></Button>
      </header>
      <HistoryInline open={historyOpen} current={chat.conversationId} onSelect={select} onClose={() => setHistoryOpen(false)} />
      {confirmClear && (
        <div className="border-b border-border p-2">
          <ConfirmStrip open message="Clear all messages in this conversation?" confirmLabel="Clear" onCancel={() => setConfirmClear(false)}
            onConfirm={() => { setConfirmClear(false); void chat.clear(); }} />
        </div>
      )}
      {status.isLoading ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground"><Bot className="me-1.5 size-4" aria-hidden />Connecting…</div>
      ) : (
        <ConversationView chat={chat} turn={turn} status={status.data} className="flex-1" autoFocus />
      )}
    </aside>
  );
}
