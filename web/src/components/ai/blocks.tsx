import { Fragment, useState, type ReactNode } from 'react';
import {
  AlertTriangle, Ban, Bot, CheckCircle2, ChevronDown, CircleDashed, ClipboardCheck, Clock, ExternalLink, FileText, Info, Link2, Lightbulb, ListChecks,
  Loader2, ShieldAlert, ShieldCheck, UserRoundCog, Wrench, XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { fmtDateTime, fmtRelative, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { ApprovalPanel } from '@/components/app/approval-panel';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { ActionCardData, Block, Citation, ToolActivityItem } from './types';
import { useActionCard } from './use-ai';

// ------------------------------------------------------------------------------------------------
// Text: a deliberately small markdown subset (paragraphs, "-"/"1." lists, **bold**), with record references linked.
// ------------------------------------------------------------------------------------------------
const REF_RE = /\b([A-Z]{2,4}-\d{3,6})\b/g;

function inline(text: string, refs: Map<string, string>, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  text.split(/(\*\*[^*]+\*\*)/g).forEach((part, i) => {
    const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const body = bold ? part.slice(2, -2) : part;
    const pieces: ReactNode[] = [];
    let last = 0;
    for (const m of body.matchAll(REF_RE)) {
      const href = refs.get(m[1]);
      if (!href) continue;
      pieces.push(body.slice(last, m.index));
      pieces.push(<Link key={`${key}-${i}-${m.index}`} to={href} className="font-medium text-primary hover:underline">{m[1]}</Link>);
      last = (m.index ?? 0) + m[1].length;
    }
    pieces.push(body.slice(last));
    out.push(bold ? <strong key={`${key}-b${i}`} className="font-semibold text-mono">{pieces}</strong> : <Fragment key={`${key}-t${i}`}>{pieces}</Fragment>);
  });
  return out;
}

export function refMap(blocks: Block[]) {
  const m = new Map<string, string>();
  for (const b of blocks) {
    const cites: Citation[] = b.type === 'citations' ? b.items : b.type === 'facts' ? b.items.flatMap((f) => f.citations ?? []) : b.type === 'actions' ? b.items.flatMap((a) => a.records) : [];
    for (const c of cites) {
      const ref = /^([A-Z]{2,4}-\d{3,6})\b/.exec(c.label)?.[1];
      if (ref && c.href && !m.has(ref)) m.set(ref, c.href);
    }
  }
  return m;
}

export function RichText({ text, refs = new Map(), className }: { text: string; refs?: Map<string, string>; className?: string }) {
  const paras = text.replace(/\r/g, '').split(/\n{2,}/).filter((p) => p.trim());
  return (
    <div className={cn('space-y-2 text-sm leading-relaxed text-foreground break-words', className)}>
      {paras.map((p, i) => {
        const lines = p.split('\n');
        if (lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l))) {
          const ordered = /^\s*\d/.test(lines[0]);
          const L = ordered ? 'ol' : 'ul';
          return (
            <L key={i} className={cn('space-y-1 ps-5', ordered ? 'list-decimal' : 'list-disc')}>
              {lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''), refs, `${i}-${j}`)}</li>)}
            </L>
          );
        }
        return <p key={i}>{lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, refs, `${i}-${j}`)}</Fragment>)}</p>;
      })}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
function CitationLink({ c, compact }: { c: Citation; compact?: boolean }) {
  const body = (
    <>
      <Link2 className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{c.label}</span>
      {c.timestamp && !compact && <span className="shrink-0 text-muted-foreground" title={`Evidence timestamp ${fmtDateTime(c.timestamp)}`}>· {fmtRelative(c.timestamp)}</span>}
    </>
  );
  const cls = 'inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5 text-[0.6875rem] leading-4';
  if (!c.href) return <span className={cn(cls, 'text-muted-foreground')}>{body}</span>;
  if (/^https?:/.test(c.href)) return <a href={c.href} target="_blank" rel="noreferrer noopener" className={cn(cls, 'text-primary hover:border-primary/40')}>{body}<ExternalLink className="size-3" aria-hidden /></a>;
  return <Link to={c.href} className={cn(cls, 'text-primary hover:border-primary/40')}>{body}</Link>;
}

function Section({ icon, title, children, tone = 'neutral', className }: { icon: ReactNode; title: ReactNode; children: ReactNode; tone?: 'neutral' | 'brand' | 'warn' | 'info'; className?: string }) {
  return (
    <section className={cn('rounded-lg border p-3', tone === 'brand' ? 'border-primary/20 bg-primary/[0.03]' : tone === 'warn' ? 'border-warning/30 bg-warning/[0.05]' : tone === 'info' ? 'border-info/25 bg-info/[0.04]' : 'border-border bg-card', className)}>
      <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground [&_svg]:size-3.5">{icon}{title}</h4>
      {children}
    </section>
  );
}

export function FactsBlock({ title, items }: { title?: string; items: { text: string; citations?: Citation[] }[] }) {
  return (
    <Section icon={<ClipboardCheck className="text-primary" />} title={title ? <span className="normal-case tracking-normal text-foreground">Observed facts · {title}</span> : 'Observed facts'} tone="brand">
      <ul className="space-y-2">
        {items.map((f, i) => (
          <li key={i} className="text-[0.8125rem] leading-snug">
            <span className="text-foreground">{f.text}</span>
            {!!f.citations?.length && <span className="mt-1 flex flex-wrap gap-1">{f.citations.slice(0, 6).map((c, j) => <CitationLink key={j} c={c} />)}</span>}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function SuggestionsBlock({ items, onPrompt, disabled }: { items: { text: string; prompt?: string; href?: string }[]; onPrompt?: (p: string) => void; disabled?: boolean }) {
  return (
    <Section icon={<Lightbulb className="text-warning" />} title="Suggested next steps">
      <ul className="flex flex-col gap-1.5">
        {items.map((s, i) => (
          <li key={i}>
            {s.prompt && onPrompt ? (
              <button type="button" disabled={disabled} onClick={() => onPrompt(s.prompt!)}
                className="w-full rounded-md border border-dashed border-border px-2.5 py-1.5 text-left text-[0.8125rem] hover:border-primary/50 hover:bg-primary/[0.04] disabled:opacity-60">
                {s.text}
              </button>
            ) : s.href ? <Link to={s.href} className="text-[0.8125rem] text-primary hover:underline">{s.text}</Link> : <span className="text-[0.8125rem]">• {s.text}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[0.6875rem] text-muted-foreground">Suggestions are not actions — nothing happens until you choose one.</p>
    </Section>
  );
}

export function LimitationsBlock({ items }: { items: string[] }) {
  return (
    <Section icon={<AlertTriangle className="text-warning" />} title="Limitations & missing data" tone="warn">
      <ul className="list-disc space-y-1 ps-4 text-[0.8125rem] text-secondary-foreground">{items.map((l, i) => <li key={i}>{l}</li>)}</ul>
    </Section>
  );
}

export function NoticeBlock({ tone, title, text }: { tone: 'info' | 'warn' | 'danger'; title: string; text: string }) {
  const Icon = tone === 'danger' ? ShieldAlert : tone === 'warn' ? Ban : Info;
  return (
    <div role="note" className={cn('flex gap-2 rounded-lg border p-3 text-[0.8125rem]', tone === 'danger' ? 'border-danger/30 bg-danger/[0.05]' : tone === 'warn' ? 'border-warning/30 bg-warning/[0.06]' : 'border-info/25 bg-info/[0.05]')}>
      <Icon className={cn('mt-0.5 size-4 shrink-0', tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warning' : 'text-info')} aria-hidden />
      <div><div className="font-semibold text-mono">{title}</div><div className="text-secondary-foreground">{text}</div></div>
    </div>
  );
}

export function CitationsBlock({ items }: { items: Citation[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground" aria-label={`Sources, ${items.length} records`}>
        <FileText className="size-3.5" aria-hidden />Sources ({items.length})<ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-2 flex flex-wrap gap-1">{items.map((c, i) => <CitationLink key={i} c={c} />)}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const TOOL_ICON: Record<ToolActivityItem['status'], ReactNode> = {
  running: <Loader2 className="size-3.5 animate-spin text-primary motion-reduce:animate-none" aria-label="running" />,
  ok: <CheckCircle2 className="size-3.5 text-success" aria-label="completed" />,
  error: <XCircle className="size-3.5 text-danger" aria-label="failed" />,
  denied: <Ban className="size-3.5 text-warning" aria-label="not permitted" />,
  timeout: <Clock className="size-3.5 text-warning" aria-label="timed out" />,
};

export function ToolActivity({ items, defaultOpen }: { items: ToolActivityItem[]; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const running = items.filter((t) => t.status === 'running').length;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        {running ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Wrench className="size-3.5" aria-hidden />}
        {running ? `Working · ${items[items.length - 1]?.summary ?? ''}` : `Tool activity (${items.length})`}
        <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="mt-2 space-y-1 border-s border-border ps-3">
          {items.map((t) => (
            <li key={t.id} className="flex items-start gap-2 text-xs">
              <span className="mt-0.5">{TOOL_ICON[t.status]}</span>
              <span className="min-w-0 flex-1">
                <span className="text-foreground">{t.summary}</span>
                {t.resultSummary && <span className="block text-muted-foreground">{t.resultSummary}</span>}
              </span>
              {t.durationMs != null && <span className="shrink-0 tabular-nums text-muted-foreground">{t.durationMs < 1000 ? `${t.durationMs} ms` : `${(t.durationMs / 1000).toFixed(1)} s`}</span>}
            </li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

// ------------------------------------------------------------------------------------------------
const KIND: Record<string, { icon: ReactNode; label: string }> = {
  create_task: { icon: <ListChecks />, label: 'Create task' },
  draft_change_request: { icon: <Wrench />, label: 'Draft change request' },
  draft_report: { icon: <FileText />, label: 'Report draft' },
  assign_owner: { icon: <UserRoundCog />, label: 'Assign owner' },
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 text-[0.8125rem]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

export function ActionCard({ card: initial, onChange }: { card: ActionCardData; onChange: (c: ActionCardData) => void }) {
  const { can } = useAuth();
  const { view, act } = useActionCard(initial.id, onChange);
  const card = { ...initial, ...(view.data ?? {}) };
  const perms = card.permissions;
  const k = KIND[card.kind] ?? { icon: <Bot />, label: humanize(card.kind) };
  const busy = act.isPending;
  const pendingApproval = card.approval?.status === 'pending';
  const created = card.result?.created ?? card.result?.updated;
  const reportHref = card.kind === 'draft_report' ? (card.result?.href ?? (card as any).payload?.href) : null;
  return (
    <article className="rounded-lg border border-border bg-card shadow-xs" aria-label={`Proposed action: ${card.intent}`}>
      <header className="flex items-start gap-2 border-b border-border px-3 py-2">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary [&_svg]:size-4" aria-hidden>{k.icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">Proposed action · {k.label}</div>
          <div className="text-sm font-semibold text-mono">{card.intent}</div>
        </div>
        <StatusBadge value={card.status} />
      </header>
      <dl className="space-y-1.5 px-3 py-2.5">
        {!!card.records.length && <Field label="Affected records"><span className="flex flex-wrap gap-1">{card.records.slice(0, 12).map((c, i) => <CitationLink key={i} c={c} compact />)}{card.records.length > 12 && <span className="text-xs text-muted-foreground">+{card.records.length - 12} more</span>}</span></Field>}
        {card.reason && <Field label="Reason">{card.reason}</Field>}
        {card.expected_effect && <Field label="Expected effect">{card.expected_effect}</Field>}
        <Field label="Required permission"><code className="rounded bg-muted px-1 text-xs">{card.required_permission}</code>{perms && !perms.hasPermission && <span className="ms-1 text-xs text-danger">— you do not hold this</span>}</Field>
        <Field label="Approval">
          {card.approval_required
            ? card.approval ? <span className="inline-flex items-center gap-1.5"><StatusBadge value={card.approval.status} /><Link className="text-xs text-primary hover:underline" to={`/tasks/approvals/${card.approval.id}`}>{card.approval.ref}</Link></span>
              : <Pill tone="info" icon={<ShieldCheck aria-hidden />}>Human approval required</Pill>
            : <span className="text-muted-foreground">Your confirmation only</span>}
        </Field>
        {card.verification && (
          <Field label="Verification">
            <span className={cn('inline-flex items-start gap-1', card.status === 'completed' ? 'text-success' : card.status === 'failed' ? 'text-danger' : 'text-foreground')}>
              {card.status === 'completed' ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : card.status === 'failed' ? <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <CircleDashed className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
              <span>{card.verification}</span>
            </span>
          </Field>
        )}
        {created?.href && <Field label="Result"><Link to={created.href} className="text-primary hover:underline">{created.label}</Link></Field>}
      </dl>
      {pendingApproval && card.approval && can('tasks:approve') && (
        <div className="border-t border-border px-3 py-2"><ApprovalPanel approvalId={card.approval.id} compact onDecided={() => view.refetch()} /></div>
      )}
      <footer className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-2">
        {perms?.approve && (
          <Button size="sm" disabled={busy} onClick={() => act.mutate({ op: 'approve' })}>
            <ShieldCheck />{card.approval_required ? (card.approval && card.approval.status !== 'pending' ? 'Resubmit for approval' : 'Submit for approval') : 'Approve'}
          </Button>
        )}
        {perms?.execute && (
          <Button size="sm" disabled={busy} onClick={() => act.mutate({ op: 'execute' })}>
            {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <CheckCircle2 />}Execute
          </Button>
        )}
        {reportHref && card.status === 'completed' && <Button size="sm" variant="outline" asChild><Link to={reportHref}><ExternalLink />Open report builder</Link></Button>}
        {perms?.reject && <Button size="sm" variant="outline" disabled={busy} onClick={() => act.mutate({ op: 'reject' })}><XCircle />Reject</Button>}
        {perms?.cancel && <Button size="sm" variant="ghost" disabled={busy} onClick={() => act.mutate({ op: 'cancel' })}>Cancel</Button>}
        {pendingApproval && !can('tasks:approve') && <span className="text-xs text-muted-foreground">Waiting for an approver ({card.approval?.ref}).</span>}
        {card.status === 'approved' && !perms?.execute && <span className="text-xs text-muted-foreground">Approved — only the requester can execute.</span>}
        {view.isFetching && !busy && <Loader2 className="ms-auto size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Refreshing" />}
      </footer>
    </article>
  );
}

// ------------------------------------------------------------------------------------------------
export function MetaBadge({ block }: { block: Extract<Block, { type: 'meta' }> }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
      <Bot className="size-3.5" aria-hidden />
      {block.mode === 'llm' ? `${block.label}` : block.label}
      {block.confidence && <span>· confidence {block.confidence}</span>}
    </span>
  );
}

export function AssistantBlocks({ blocks, onPrompt, onCard, busy }: { blocks: Block[]; onPrompt: (p: string) => void; onCard: (c: ActionCardData) => void; busy?: boolean }) {
  return (
    <div className="space-y-2.5">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'notice': return <NoticeBlock key={i} {...b} />;
          case 'facts': return <FactsBlock key={i} title={b.title} items={b.items} />;
          case 'actions': return <div key={i} className="space-y-2">{b.items.map((c) => <ActionCard key={c.id} card={c} onChange={onCard} />)}</div>;
          case 'suggestions': return <SuggestionsBlock key={i} items={b.items} onPrompt={onPrompt} disabled={busy} />;
          case 'limitations': return <LimitationsBlock key={i} items={b.items} />;
          default: return null;
        }
      })}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {blocks.map((b, i) => (b.type === 'citations' ? <CitationsBlock key={i} items={b.items} /> : b.type === 'tool_activity' ? <ToolActivity key={i} items={b.items} /> : null))}
      </div>
    </div>
  );
}
