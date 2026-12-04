import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Lock, MessageSquare, Paperclip, Send, Upload } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { api, downloadFile, errorMessage, get, post } from '@/lib/api';
import { fmtBytes, fmtDate, fmtDateTime, fmtRelative, humanize, initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useRecord, type RecordResult } from '@/hooks/use-resource';
import { HScroll } from '@/components/app/h-scroll';
import { Page, type Crumb } from '@/components/app/page';
import { EmptyState, ErrorState, PageSkeleton } from '@/components/app/states';
import { StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

export interface FieldItem { label: string; value: ReactNode; wide?: boolean; hint?: string }

export function FieldList({ items, columns = 2, className }: { items: (FieldItem | false | null | undefined)[]; columns?: 1 | 2 | 3; className?: string }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', columns === 2 && 'sm:grid-cols-2', columns === 3 && 'sm:grid-cols-2 lg:grid-cols-3', className)}>
      {items.filter(Boolean).map((it) => {
        const i = it as FieldItem;
        const empty = i.value === null || i.value === undefined || i.value === '';
        return (
          <div key={i.label} className={cn('flex flex-col gap-1 min-w-0', i.wide && 'sm:col-span-full')}>
            <dt className="text-xs text-muted-foreground" title={i.hint}>{i.label}</dt>
            <dd className="text-sm text-foreground break-words">{empty ? <span className="text-muted-foreground">Not recorded</span> : i.value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function Panel({ title, actions, children, className, description }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; description?: ReactNode }) {
  return (
    <Card className={className}>
      {(title || actions) && (
        <CardHeader className="min-h-12 py-2">
          <div className="min-w-0 flex-1">
            <CardTitle className="text-sm font-semibold">{title}</CardTitle>
            {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
          </div>
          {actions}
        </CardHeader>
      )}
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export interface DetailTab<T> { key: string; label: string; count?: number | ((r: RecordResult<T>) => number | undefined); render: (r: RecordResult<T>) => ReactNode; hidden?: (r: RecordResult<T>) => boolean }

export interface RecordDetailProps<T> {
  resource: string;
  id: string;
  crumbs?: (r: T) => Crumb[];
  title: (r: T) => ReactNode;
  titleText?: (r: T) => string;
  eyebrow?: (r: T) => ReactNode;
  badges?: (r: T) => ReactNode;
  actions?: (r: RecordResult<T>) => ReactNode;
  summary?: (r: RecordResult<T>) => ReactNode;
  tabs: DetailTab<T>[];
  aside?: (r: RecordResult<T>) => ReactNode;
  /** Timestamps shown in the details rail */
  lastObserved?: (r: T) => string | null | undefined;
  owner?: (r: T) => ReactNode;
  status?: (r: T) => ReactNode;
  recordType?: string;
  hideBuiltins?: ('evidence' | 'comments' | 'activity')[];
  /** Options for the built-in Evidence tab. */
  evidence?: { defaultRestricted?: boolean; warning?: ReactNode; onUploaded?: (ev: { id: string; ref: string; title: string }) => void };
}

/** Standard detail page: summary, status & ownership, tabs incl. evidence, comments and activity history. */
export function RecordDetail<T extends Record<string, any>>(p: RecordDetailProps<T>) {
  const rec = useRecord<T>(p.resource, p.id);
  const [params, setParams] = useSearchParams();
  if (rec.isLoading) return <PageSkeleton />;
  if (rec.isError || !rec.data) return <Page title="Record unavailable"><Card><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Card></Page>;
  const r = rec.data;
  const row = r.data;
  const tabs = p.tabs.filter((t) => !t.hidden?.(r));
  const builtins: DetailTab<T>[] = [];
  const type = p.recordType ?? p.resource;
  if (!p.hideBuiltins?.includes('evidence')) builtins.push({ key: 'evidence', label: 'Evidence', count: r.counts.evidence, render: () => <EvidencePanel type={type} id={p.id} canUpload={r.permissions.write} {...p.evidence} /> });
  if (!p.hideBuiltins?.includes('comments')) builtins.push({ key: 'comments', label: 'Notes & comments', count: r.counts.comments, render: () => <CommentsPanel type={type} id={p.id} /> });
  if (!p.hideBuiltins?.includes('activity')) builtins.push({ key: 'activity', label: 'Activity', render: () => <ActivityPanel resource={p.resource} id={p.id} /> });
  const all = [...tabs, ...builtins];
  const active = params.get('tab') && all.some((t) => t.key === params.get('tab')) ? params.get('tab')! : all[0]?.key;
  const titleText = p.titleText?.(row) ?? (typeof p.title(row) === 'string' ? (p.title(row) as string) : row.ref ?? row.name ?? 'Record');
  return (
    <Page title={titleText} crumbs={p.crumbs?.(row) ?? [{ title: row.ref ?? titleText }]} bare={false}
      meta={<div className="flex items-center gap-1.5 flex-wrap">{p.badges?.(row)}</div>}
      description={p.eyebrow?.(row)}
      actions={p.actions?.(r)}>
      {/* Container query: the details rail sits beside the tabs only when the content area is ≥ 64rem; otherwise it stacks below. */}
      <div className="@container min-w-0"><div className="grid gap-4 sm:gap-5 @5xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-4 sm:gap-5 min-w-0">
          {p.summary?.(r)}
          <Tabs value={active} onValueChange={(v) => { const n = new URLSearchParams(params); n.set('tab', v); setParams(n, { replace: true }); }}>
            <HScroll watch={[active, all.length]} className="-mx-1 px-1">
              <TabsList variant="line" className="min-w-max max-w-none overflow-visible">
                {all.map((t) => {
                  const c = typeof t.count === 'function' ? t.count(r) : t.count;
                  return <TabsTrigger key={t.key} value={t.key}>{t.label}{c !== undefined && c > 0 && <span className="ms-1.5 rounded-full bg-accent px-1.5 text-[0.6875rem] text-muted-foreground">{c}</span>}</TabsTrigger>;
                })}
              </TabsList>
            </HScroll>
            {all.map((t) => <TabsContent key={t.key} value={t.key} className="mt-4">{t.render(r)}</TabsContent>)}
          </Tabs>
        </div>
        <aside className="flex flex-col gap-4 sm:gap-5 min-w-0">
          <Panel title="Status & ownership">
            <FieldList columns={1} items={[
              p.status ? { label: 'Status', value: p.status(row) } : row.status !== undefined ? { label: 'Status', value: <StatusBadge value={row.status} /> } : null,
              { label: 'Owner', value: p.owner?.(row) ?? row.owner_name },
              row.site_name !== undefined ? { label: 'Site', value: row.site_name } : null,
              { label: 'Created', value: fmtDateTime(row.created_at) },
              { label: 'Last updated', value: `${fmtDateTime(row.updated_at)} (${fmtRelative(row.updated_at)})` },
              p.lastObserved ? { label: 'Last observed', value: p.lastObserved(row) ? `${fmtDateTime(p.lastObserved(row))} (${fmtRelative(p.lastObserved(row))})` : null } : null,
            ]} />
          </Panel>
          {p.aside?.(r)}
        </aside>
      </div></div>
    </Page>
  );
}

// ---------------------------------------------------------------------------------------------

export function EvidencePanel({ type, id, canUpload, defaultRestricted = false, warning, onUploaded }: {
  type: string; id: string; canUpload: boolean;
  /** Start with "Restricted" ticked (e.g. backups, where contents may be sensitive). */
  defaultRestricted?: boolean;
  /** Extra guidance shown above the upload controls. */
  warning?: ReactNode;
  onUploaded?: (evidence: { id: string; ref: string; title: string }) => void;
}) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [restricted, setRestricted] = useState(defaultRestricted);
  const list = useQuery({ queryKey: ['evidence', type, id], queryFn: () => get<any[]>(`/records/${type}/${id}/evidence`) });
  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('title', title || file.name);
      fd.append('restricted', String(restricted));
      fd.append('file', file);
      return api(`/records/${type}/${id}/evidence`, { method: 'POST', body: fd });
    },
    onSuccess: (ev: any) => { toast.success('Evidence uploaded'); setTitle(''); setRestricted(defaultRestricted); qc.invalidateQueries({ queryKey: ['evidence', type, id] }); qc.invalidateQueries({ queryKey: ['r', type, 'one', id] }); onUploaded?.(ev); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Panel title="Evidence & attachments" description="Files are stored in tenant-isolated storage with a SHA-256 hash. Never upload passwords or private keys.">
      {canUpload && warning && <div role="note" className="mb-3 rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-xs text-warning">{warning}</div>}
      {canUpload && (
        <div className="flex flex-wrap items-end gap-2 mb-4 rounded-lg border border-dashed border-border p-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground flex-1 min-w-48">Title<Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Retest scan output" /></label>
          <label className="flex items-center gap-2 text-xs h-8.5"><Checkbox checked={restricted} onCheckedChange={(v) => setRestricted(!!v)} /><Lock className="size-3.5" />Restricted</label>
          <input ref={fileRef} type="file" className="sr-only" aria-label="Choose evidence file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.xlsx,.docx,.json,.log,.xml,.zip"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
          <Button size="sm" onClick={() => fileRef.current?.click()} disabled={upload.isPending}><Upload className="size-3.5" />{upload.isPending ? 'Uploading…' : 'Upload file'}</Button>
        </div>
      )}
      {list.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !list.data?.length ? (
        <EmptyState icon={<Paperclip />} title="No evidence attached" description="Attach test records, screenshots, exports or attestations that support this record." className="py-8" />
      ) : (
        <ul className="divide-y divide-border">
          {list.data.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2.5">
              <FileText className="size-4 text-muted-foreground shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{e.title} {e.restricted && <Lock className="inline size-3 text-warning" aria-label="Restricted" />}</div>
                <div className="text-xs text-muted-foreground">{e.ref} · {humanize(e.kind)} · {fmtBytes(e.size_bytes)} · {e.uploaded_by_name ?? 'System'} · {fmtDate(e.created_at)}{e.valid_until ? ` · valid until ${fmtDate(e.valid_until)}` : ''}</div>
              </div>
              <StatusBadge value={e.status} />
              {e.filename && !e.restrictedHidden ? (
                <Button variant="ghost" mode="icon" size="sm" aria-label={`Download ${e.title}`} onClick={() => downloadFile(`/evidence/${e.id}/download`, e.filename).catch((x) => toast.error(errorMessage(x)))}><Download className="size-4" /></Button>
              ) : <span className="text-xs text-muted-foreground">{e.restrictedHidden ? 'Restricted' : 'Metadata only'}</span>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function CommentsPanel({ type, id }: { type: string; id: string }) {
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const list = useQuery({ queryKey: ['comments', type, id], queryFn: () => get<any[]>(`/records/${type}/${id}/comments`) });
  const add = useMutation({
    mutationFn: () => post(`/records/${type}/${id}/comments`, { body }),
    onSuccess: () => { setBody(''); qc.invalidateQueries({ queryKey: ['comments', type, id] }); qc.invalidateQueries({ queryKey: ['r', type, 'one', id] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Panel title="Notes & comments">
      <div className="flex flex-col gap-4">
        {!list.data?.length && !list.isLoading && <EmptyState icon={<MessageSquare />} title="No comments yet" description="Discuss this record with your team. Comments are recorded in the audit history." className="py-6" />}
        {list.data?.map((c) => (
          <div key={c.id} className="flex gap-3">
            <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-semibold">{initials(c.author_name)}</span>
            <div className="flex-1 min-w-0">
              <div className="text-xs"><span className="font-medium text-foreground">{c.author_name ?? 'Unknown'}</span><span className="text-muted-foreground"> · {fmtRelative(c.created_at)}</span></div>
              <p className="text-sm whitespace-pre-wrap mt-0.5">{c.body}</p>
            </div>
          </div>
        ))}
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate(); }}>
          <label htmlFor={`comment-${id}`} className="sr-only">Add a comment</label>
          <Textarea id={`comment-${id}`} rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a note for your team…" maxLength={5000} />
          <div className="flex justify-end"><Button size="sm" type="submit" disabled={!body.trim() || add.isPending}><Send className="size-3.5" />Post comment</Button></div>
        </form>
      </div>
    </Panel>
  );
}

export function ActivityPanel({ resource, id }: { resource: string; id: string }) {
  const list = useQuery({ queryKey: ['activity', resource, id], queryFn: () => get<any[]>(`/r/${resource}/${id}/activity`) });
  return (
    <Panel title="Activity history" description="Immutable audit trail of changes to this record. Sensitive values are masked.">
      {!list.data?.length ? <p className="text-sm text-muted-foreground">{list.isLoading ? 'Loading…' : 'No recorded activity.'}</p> : <Timeline items={list.data.map((e) => ({
        id: e.id, at: e.at, title: `${e.actor_label ?? 'System'} — ${humanize(String(e.action).split('.').slice(1).join(' ') || e.action)}`,
        detail: e.changes ? Object.entries(e.changes).slice(0, 6).map(([k, v]: any) => `${humanize(k)}: ${v && typeof v === 'object' && 'to' in v ? `${fmtVal(v.from)} → ${fmtVal(v.to)}` : fmtVal(v)}`).join(' · ') : undefined,
        tone: e.outcome === 'success' ? 'neutral' : 'bad', badge: e.source !== 'ui' ? humanize(e.source) : undefined,
      }))} />}
    </Panel>
  );
}
const fmtVal = (v: unknown) => (v === null || v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 60));

export interface TimelineItem { id: string; at: string; title: ReactNode; detail?: ReactNode; tone?: 'neutral' | 'bad' | 'good' | 'warn' | 'info'; badge?: string; actor?: string }
export function Timeline({ items }: { items: TimelineItem[] }) {
  const dot = { neutral: 'bg-border', bad: 'bg-danger', good: 'bg-success', warn: 'bg-warning', info: 'bg-info' };
  return (
    <ol className="relative flex flex-col gap-4 ps-5 before:absolute before:start-[5px] before:top-1.5 before:bottom-1.5 before:w-px before:bg-border">
      {items.map((it) => (
        <li key={it.id} className="relative">
          <span aria-hidden className={cn('absolute -start-5 top-1.5 size-[11px] rounded-full border-2 border-card', dot[it.tone ?? 'neutral'])} />
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-medium text-foreground">{it.title}</span>
            {it.badge && <span className="text-[0.6875rem] rounded bg-accent px-1.5 text-muted-foreground">{it.badge}</span>}
          </div>
          <div className="text-xs text-muted-foreground tabular">{fmtDateTime(it.at, undefined, true)}{it.actor ? ` · ${it.actor}` : ''}</div>
          {it.detail && <div className="text-sm text-secondary-foreground mt-1">{it.detail}</div>}
        </li>
      ))}
    </ol>
  );
}

/** Compact related-records table used inside detail tabs. */
export function RelatedList<T extends Record<string, any>>({ rows, columns, href, empty = 'No related records', title, actions }: {
  rows: T[] | undefined; columns: { key: string; label: string; render?: (r: T) => ReactNode; className?: string }[]; href?: (r: T) => string; empty?: string; title?: ReactNode; actions?: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <Card>
      {(title || actions) && <CardHeader className="min-h-12"><CardTitle className="text-sm font-semibold">{title}</CardTitle>{actions}</CardHeader>}
      {!rows?.length ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">{empty}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">{columns.map((c) => <th key={c.key} scope="col" className="px-4 py-2 font-normal">{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id ?? i} className={cn('border-t border-border', href && 'cursor-pointer hover:bg-accent/50')} onClick={() => href && navigate(href(r))}
                  tabIndex={href ? 0 : undefined} onKeyDown={(e) => { if (href && e.key === 'Enter') navigate(href(r)); }}>
                  {columns.map((c) => <td key={c.key} className={cn('px-4 py-2.5 align-middle', c.className)}>{c.render ? c.render(r) : r[c.key] ?? <span className="text-muted-foreground">—</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
