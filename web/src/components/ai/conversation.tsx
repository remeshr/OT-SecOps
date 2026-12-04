import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, Bot, FileSearch, Globe, MapPin, Paperclip, Plus, Search, ShieldOff, Sparkles, Square, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { useOptions } from '@/hooks/use-resource';
import { usePrefersReducedMotion } from '@/hooks/use-motion';
import { fmtRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAiPanel } from '@/providers/ai-panel-provider';
import { useSiteScope } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { AssistantBlocks, NoticeBlock, refMap, RichText, ToolActivity } from './blocks';
import type { AiStatus, TurnContext } from './types';
import { useAiChat, useAiSuggestions } from './use-ai';

type Chat = ReturnType<typeof useAiChat>;

export interface ContextOptions { includePage: boolean; includeRecord: boolean; includeSite: boolean }
export interface Attachment { type: string; id: string; label: string }

/** Page-aware turn context with user-controlled inclusion and attached records. */
export function useTurnContext() {
  const { page } = useAiPanel();
  const [opts, setOpts] = useState<ContextOptions>({ includePage: true, includeRecord: true, includeSite: true });
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const ctx: TurnContext = useMemo(() => ({
    ...(opts.includePage ? { path: page.path, title: page.title, filters: page.filters } : {}),
    record: opts.includeRecord && page.record ? page.record : null,
    attachments: attachments.length ? attachments : undefined,
  }), [opts, page, attachments]);
  return { ctx, opts, setOpts, attachments, setAttachments, page };
}
type TurnCtx = ReturnType<typeof useTurnContext>;

// ------------------------------------------------------------------------------------------------
function AttachPicker({ status, onAdd }: { status?: AiStatus; onAdd: (a: Attachment) => void }) {
  const resources = status?.resources ?? [];
  const [resource, setResource] = useState(resources.find((r) => r.name === 'assets')?.name ?? resources[0]?.name ?? 'assets');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const opts = useOptions(resource, q, undefined, open && !!resource);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" aria-label="Attach records"><Paperclip className="size-3.5" />Attach</Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <div className="mb-2 flex gap-1.5">
          <label className="sr-only" htmlFor="ai-attach-resource">Record type</label>
          <select id="ai-attach-resource" value={resource} onChange={(e) => setResource(e.target.value)} className="h-8 w-32 rounded-md border border-input bg-background px-1.5 text-xs">
            {resources.map((r) => <option key={r.name} value={r.name}>{r.plural}</option>)}
          </select>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-2 top-2 size-3.5 text-muted-foreground" aria-hidden />
            <input aria-label="Search records" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-8 w-full rounded-md border border-input bg-background ps-7 pe-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/30" />
          </div>
        </div>
        <ul className="max-h-64 overflow-y-auto" role="listbox" aria-label="Matching records">
          {opts.isLoading && <li className="p-2 text-xs text-muted-foreground">Searching…</li>}
          {opts.data?.length === 0 && <li className="p-2 text-xs text-muted-foreground">No matching records you can access.</li>}
          {opts.data?.map((o) => (
            <li key={o.id} role="option" aria-selected={false}>
              <button type="button" className="flex w-full flex-col rounded px-2 py-1.5 text-left hover:bg-accent"
                onClick={() => { onAdd({ type: resource, id: o.id, label: o.ref ? `${o.ref} · ${o.label}` : o.label }); setOpen(false); setQ(''); }}>
                <span className="truncate text-xs font-medium">{o.ref ? `${o.ref} · ` : ''}{o.label}</span>
                {o.sub && <span className="truncate text-[0.6875rem] text-muted-foreground">{o.sub}</span>}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function ContextBar({ turn, status }: { turn: TurnCtx; status?: AiStatus }) {
  const { site } = useSiteScope();
  const { opts, setOpts, page, attachments, setAttachments } = turn;
  const rows: { key: keyof ContextOptions; label: string; detail: string; icon: React.ReactNode; available: boolean }[] = [
    { key: 'includePage', label: 'Current page', detail: page.title ?? page.path, icon: <Globe className="size-3.5" />, available: true },
    { key: 'includeRecord', label: 'Selected record', detail: page.record?.label ?? 'None on this page', icon: <FileSearch className="size-3.5" />, available: !!page.record },
    { key: 'includeSite', label: 'Site scope', detail: site ? site.name : 'All permitted sites', icon: <MapPin className="size-3.5" />, available: !!site },
  ];
  const active = rows.filter((r) => r.available && opts[r.key]);
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-xs hover:border-primary/40" aria-label="Choose what context the assistant uses">
            <Sparkles className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate">{active.length ? active.map((r) => r.key === 'includeRecord' ? r.detail : r.key === 'includeSite' ? r.detail : r.detail).join(' · ') : 'No page context'}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-3">
          <div className="mb-2 text-xs font-semibold">Context sent with your question</div>
          <ul className="space-y-2.5">
            {rows.map((r) => (
              <li key={r.key} className="flex items-center gap-2">
                <span className="text-muted-foreground" aria-hidden>{r.icon}</span>
                <label htmlFor={`ai-ctx-${r.key}`} className="min-w-0 flex-1">
                  <span className="block text-xs font-medium">{r.label}</span>
                  <span className="block truncate text-[0.6875rem] text-muted-foreground">{r.detail}</span>
                </label>
                <Switch id={`ai-ctx-${r.key}`} size="sm" checked={r.available && opts[r.key]} disabled={!r.available} onCheckedChange={(v) => setOpts({ ...opts, [r.key]: !!v })} />
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[0.6875rem] text-muted-foreground">The assistant can only read records your role and site access allow, within the data categories your administrator permitted.</p>
        </PopoverContent>
      </Popover>
      {attachments.map((a) => (
        <span key={`${a.type}:${a.id}`} className="inline-flex max-w-[12rem] items-center gap-1 rounded-full border border-primary/30 bg-primary/[0.05] ps-2 pe-0.5 py-0.5 text-xs">
          <span className="truncate">{a.label}</span>
          <button type="button" className="rounded-full p-0.5 hover:bg-primary/10" aria-label={`Remove ${a.label}`} onClick={() => setAttachments(attachments.filter((x) => x !== a))}><X className="size-3" /></button>
        </span>
      ))}
      {attachments.length < 10 && <AttachPicker status={status} onAdd={(a) => !attachments.some((x) => x.id === a.id) && setAttachments([...attachments, a])} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
export function AiUnavailable({ status, error }: { status?: AiStatus; error?: { message: string } | null }) {
  const title = status?.code === 'ai_disabled' ? 'AI assistant disabled' : status?.code === 'ai_role' ? 'Not available for your role' : status?.code === 'ai_permission' ? 'No AI permission' : 'Assistant unavailable';
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center" role="status">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted"><ShieldOff className="size-5 text-muted-foreground" aria-hidden /></span>
      <div className="text-sm font-semibold">{title}</div>
      <p className="max-w-xs text-xs text-muted-foreground">{status?.reason ?? error?.message ?? 'The assistant could not be reached.'}</p>
    </div>
  );
}

function EmptyIntro({ status, prompts, onPrompt, disabled }: { status?: AiStatus; prompts: string[]; onPrompt: (p: string) => void; disabled?: boolean }) {
  return (
    <div className="px-1 py-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary"><Bot className="size-4.5" aria-hidden /></span>
        <div>
          <div className="text-sm font-semibold text-mono">How can I help?</div>
          <div className="text-xs text-muted-foreground">Answers cite the records they use. I prepare tasks and draft changes — you approve and execute.</div>
        </div>
      </div>
      {status?.mode === 'deterministic' && (
        <p className="mb-3 rounded-md border border-border bg-muted/50 px-2.5 py-2 text-[0.6875rem] text-muted-foreground">
          {status.label}. {status.modeReason ? `${status.modeReason}. ` : ''}It recognises common requests (exposure, advisories, vulnerabilities, overdue work, drift, incidents, trends, reports) and uses the same permission-checked data.
        </p>
      )}
      <div className="text-[0.6875rem] font-semibold uppercase tracking-wide text-muted-foreground">Suggested for this page</div>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {prompts.map((p) => (
          <li key={p}>
            <button type="button" disabled={disabled} onClick={() => onPrompt(p)} className="w-full rounded-lg border border-border bg-card px-3 py-2 text-left text-[0.8125rem] hover:border-primary/50 hover:bg-primary/[0.03] disabled:opacity-60">{p}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Feedback({ value, onChange }: { value?: 'up' | 'down' | null; onChange: (v: 'up' | 'down' | null) => void }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      <Button variant="ghost" mode="icon" size="sm" className={cn('size-6', value === 'up' && 'text-success')} aria-label="Helpful" aria-pressed={value === 'up'} onClick={() => onChange(value === 'up' ? null : 'up')}><ThumbsUp className="size-3.5" /></Button>
      <Button variant="ghost" mode="icon" size="sm" className={cn('size-6', value === 'down' && 'text-danger')} aria-label="Not helpful" aria-pressed={value === 'down'} onClick={() => onChange(value === 'down' ? null : 'down')}><ThumbsDown className="size-3.5" /></Button>
    </span>
  );
}

// ------------------------------------------------------------------------------------------------
export function ConversationView({ chat, turn, status, className, autoFocus }: { chat: Chat; turn: TurnCtx; status?: AiStatus; className?: string; autoFocus?: boolean }) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const reduced = usePrefersReducedMotion();
  const { ctx, opts } = turn;
  const suggestions = useAiSuggestions(ctx, !!status?.permitted);
  const canSend = !!status?.permitted && !!status?.canWrite && !status?.limitReached;
  const [announce, setAnnounce] = useState('');

  const send = (text: string) => {
    if (!text.trim() || chat.busy || !canSend) return;
    void chat.send(text, ctx, opts.includeSite);
    setDraft('');
  };

  useEffect(() => { if (autoFocus) inputRef.current?.focus(); }, [autoFocus]);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    // Wait for the new message (and its structured blocks) to lay out before scrolling to it.
    const raf = requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' }));
    return () => cancelAnimationFrame(raf);
  }, [chat.messages.length, chat.stream?.text, chat.stream?.tools.length, !!chat.stream, reduced]);
  useEffect(() => {
    if (chat.stream) setAnnounce('Assistant is responding…');
    else if (chat.messages.length && chat.messages[chat.messages.length - 1].role === 'assistant') setAnnounce('Answer ready.');
  }, [!!chat.stream, chat.messages.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(draft); }
  };

  if (status && !status.permitted) return <div className={className}><AiUnavailable status={status} /></div>;

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <ContextBar turn={turn} status={status} />
      <div ref={listRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3" aria-busy={chat.busy}>
        <span className="sr-only" aria-live="polite" role="status">{announce}</span>
        {chat.loading && <p className="text-xs text-muted-foreground">Loading conversation…</p>}
        {!chat.loading && !chat.messages.length && !chat.stream && (
          <EmptyIntro status={status} prompts={suggestions.data?.prompts ?? []} onPrompt={send} disabled={!canSend} />
        )}
        {chat.messages.map((m) => (
          m.role === 'user' ? (
            <div key={m.id} className="flex justify-end">
              <div className={cn('max-w-[85%] rounded-2xl rounded-ee-sm bg-primary px-3 py-2 text-sm text-primary-foreground whitespace-pre-wrap break-words', m.pending && 'opacity-80')}>{m.content}</div>
            </div>
          ) : (
            <AssistantMessage key={m.id} message={m} chat={chat} onPrompt={send} />
          )
        ))}
        {chat.stream && (
          <div className="space-y-2" aria-label="Assistant response in progress">
            <div className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground"><Bot className="size-3.5" aria-hidden />{chat.stream.label ?? 'Assistant'}</div>
            {chat.stream.blocks.map((b, i) => (b.type === 'notice' ? <NoticeBlock key={i} {...b} /> : null))}
            {chat.stream.text ? <RichText text={chat.stream.text} /> : !chat.stream.tools.length && <p className="text-sm text-muted-foreground motion-safe:animate-pulse">Thinking…</p>}
            {!!chat.stream.tools.length && <ToolActivity items={chat.stream.tools} defaultOpen />}
          </div>
        )}
        {chat.error && (
          <div role="alert" className="rounded-lg border border-danger/30 bg-danger/[0.05] px-3 py-2 text-xs text-danger">
            {chat.error.message}
            <button type="button" className="ms-2 underline" onClick={() => chat.setError(null)}>Dismiss</button>
          </div>
        )}
      </div>
      <div className="border-t border-border p-3">
        {status?.limitReached && <p className="mb-2 text-xs text-warning">You have reached today’s request limit ({status.usage?.today.limit}). It resets at midnight.</p>}
        {status && !status.canWrite && <p className="mb-2 text-xs text-muted-foreground">Your role can view assistant conversations but not send requests (ai:write).</p>}
        <div className="flex items-end gap-2 rounded-xl border border-input bg-background p-1.5 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20">
          <label htmlFor="ai-composer" className="sr-only">Ask the assistant</label>
          <Textarea id="ai-composer" ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} rows={2} maxLength={4000}
            placeholder={canSend ? 'Ask about exposure, advisories, overdue work… (Enter to send)' : 'Assistant unavailable'} disabled={!canSend}
            className="min-h-[2.5rem] max-h-40 resize-none border-0 bg-transparent p-1.5 shadow-none focus-visible:ring-0" />
          {chat.busy ? (
            <Button mode="icon" size="sm" variant="outline" onClick={() => void chat.stop()} aria-label="Stop generating"><Square className="size-3.5 fill-current" /></Button>
          ) : (
            <Button mode="icon" size="sm" onClick={() => send(draft)} disabled={!draft.trim() || !canSend} aria-label="Send"><ArrowUp className="size-4" /></Button>
          )}
        </div>
        <p className="mt-1.5 text-[0.625rem] text-muted-foreground">AI output can be wrong — check the cited records. The assistant never acts on OT systems.</p>
      </div>
    </div>
  );
}

function AssistantMessage({ message: m, chat, onPrompt }: { message: Chat['messages'][number]; chat: Chat; onPrompt: (p: string) => void }) {
  const meta = m.blocks.find((b) => b.type === 'meta') as Extract<typeof m.blocks[number], { type: 'meta' }> | undefined;
  const refs = useMemo(() => refMap(m.blocks), [m.blocks]);
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
        <Bot className="size-3.5" aria-hidden />
        <span>{meta ? meta.label : 'Assistant'}</span>
        {meta?.confidence && <span>· confidence {meta.confidence}</span>}
        {m.created_at && <span>· {fmtRelative(m.created_at)}</span>}
        <span className="ms-auto"><Feedback value={m.feedback} onChange={(v) => void chat.setFeedback(m.id, v)} /></span>
      </div>
      <RichText text={m.content} refs={refs} />
      <AssistantBlocks blocks={m.blocks} onPrompt={onPrompt} onCard={chat.updateCard} busy={chat.busy} />
    </div>
  );
}

export function NewConversationButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <Button variant="ghost" mode="icon" size="sm" onClick={onClick} disabled={disabled} aria-label="New conversation"><Plus className="size-4" /></Button>;
}
