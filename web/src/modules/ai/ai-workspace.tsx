import { useState } from 'react';
import { Eraser, History, Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { del, errorMessage } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { ConfirmStrip } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { CardSkeleton } from '@/components/app/states';
import { ConversationList, HistoryInline, ModeBadge } from '@/components/ai/ai-panel';
import { AiUnavailable, ConversationView, useTurnContext } from '@/components/ai/conversation';
import { useAiChat, useAiConversations, useAiStatus } from '@/components/ai/use-ai';
import { Button } from '@/components/ui/button';

/** Full-width assistant workspace with history sidebar (/ai?c=<conversation>). */
export default function AiWorkspace() {
  const [params, setParams] = useSearchParams();
  const current = params.get('c');
  const status = useAiStatus();
  const permitted = !!status.data?.permitted;
  const list = useAiConversations(permitted);
  const qc = useQueryClient();
  const select = (id: string | null) => setParams(id ? { c: id } : {}, { replace: false });
  const chat = useAiChat(current, { onConversation: (id) => setParams({ c: id }, { replace: true }) });
  const turn = useTurnContext();
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState<null | 'clear' | 'delete'>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const remove = async () => {
    if (!chat.conversationId) return;
    setConfirm(null);
    setDeleting(true);
    try { await del(`/ai/conversations/${chat.conversationId}`); qc.invalidateQueries({ queryKey: ['ai', 'conversations'] }); select(null); toast.success('Conversation deleted'); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setDeleting(false); }
  };

  const u = status.data?.usage;
  return (
    <Page title="AI Assistant" description="Ask questions about your OT estate. Answers cite the records they use; proposed actions need your confirmation and, where required, approval."
      meta={<ModeBadge status={status.data} />}
      actions={permitted && (
        <>
          {u && <span className="text-xs text-muted-foreground">Today {fmtNumber(u.today.requests)}{u.today.limit ? ` / ${fmtNumber(u.today.limit)}` : ''} requests{u.month.budgetUsd ? ` · month $${u.month.costUsd.toFixed(2)} / $${u.month.budgetUsd}` : ''}</span>}
          <Button variant="outline" size="sm" onClick={() => setConfirm('clear')} disabled={!chat.messages.length || chat.busy}><Eraser />Clear</Button>
          <Button variant="outline" size="sm" onClick={() => setConfirm('delete')} disabled={!chat.conversationId || chat.busy || deleting}><Trash2 />Delete</Button>
          <Button variant="outline" size="sm" className="lg:hidden" aria-expanded={historyOpen} onClick={() => setHistoryOpen((o) => !o)}><History />History</Button>
          <Button size="sm" onClick={() => select(null)} disabled={chat.busy}><Plus />New conversation</Button>
        </>
      )}>
      <ConfirmStrip open={confirm === 'clear'} message="Clear all messages in this conversation?" confirmLabel="Clear messages"
        onConfirm={() => { setConfirm(null); void chat.clear(); }} onCancel={() => setConfirm(null)} />
      <ConfirmStrip open={confirm === 'delete'} message="Delete this conversation permanently?" confirmLabel="Delete conversation" busy={deleting}
        onConfirm={() => void remove()} onCancel={() => setConfirm(null)} />
      {permitted && historyOpen && <div className="lg:hidden rounded-xl border border-border bg-card overflow-hidden"><HistoryInline open current={chat.conversationId} onSelect={select} onClose={() => setHistoryOpen(false)} /></div>}
      {status.isLoading ? <CardSkeleton rows={6} /> : !permitted ? (
        <div className="rounded-xl border border-border bg-card"><AiUnavailable status={status.data} error={status.error as any} /></div>
      ) : (
        <div className="grid min-h-[calc(100vh-15rem)] grid-cols-1 gap-4 lg:grid-cols-[17rem_1fr]">
          <nav aria-label="Conversation history" className="hidden rounded-xl border border-border bg-card p-1.5 lg:block">
            <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">History</div>
            <ConversationList items={list.data?.data} loading={list.isLoading} current={chat.conversationId} onSelect={select} />
            {status.data && <p className="px-2 pt-3 text-[0.625rem] text-muted-foreground">Conversations are kept for {status.data.retentionDays} days.</p>}
          </nav>
          <div className="flex min-h-0 flex-col rounded-xl border border-border bg-card">
            <ConversationView chat={chat} turn={turn} status={status.data} className="h-[calc(100vh-15rem)] min-h-[28rem] mx-auto w-full max-w-4xl" autoFocus />
          </div>
        </div>
      )}
    </Page>
  );
}
