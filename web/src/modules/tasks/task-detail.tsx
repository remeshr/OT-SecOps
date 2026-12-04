import { useEffect, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Link2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { fmtDate, fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useSaveRecord } from '@/hooks/use-resource';
import { EnumSelect } from '@/components/app/pickers';
import { FieldList, Panel, RecordDetail } from '@/components/app/record-detail';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { dayOf } from '@/modules/risks/api';
import { linkHref, linkTypeLabel, STATUS_LABEL, TASK_STATUSES, type TaskLink, type TaskRow } from './lib';
import { ActionPanel, Field } from '@/modules/threats/common';

const LINKABLE = ['asset', 'vulnerability', 'risk', 'incident', 'patch', 'change_request', 'audit_finding'];

function ChecklistEditor({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const save = useSaveRecord('tasks', { silent: true });
  const [items, setItems] = useState(task.checklist ?? []);
  const [text, setText] = useState('');
  useEffect(() => setItems(task.checklist ?? []), [task.checklist]);
  const persist = (next: typeof items) => { const prev = items; setItems(next); save.mutate({ id: task.id, values: { checklist: next } }, { onError: () => setItems(prev) }); };
  const done = items.filter((i) => i.done).length;
  return (
    <Panel title="Checklist" description={items.length ? `${done} of ${items.length} complete` : 'Break the work into verifiable steps.'}>
      {items.length > 0 && <div className="h-1.5 rounded-full bg-accent overflow-hidden mb-3" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={items.length} aria-label="Checklist progress"><div className="h-full bg-success" style={{ width: `${(done / items.length) * 100}%` }} /></div>}
      <ul className="flex flex-col gap-1.5">
        {items.map((it, i) => (
          <li key={it.id} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent/50">
            <Checkbox id={`cl-${it.id}`} checked={it.done} disabled={!canEdit || save.isPending} onCheckedChange={(v) => persist(items.map((x, j) => (j === i ? { ...x, done: !!v } : x)))} />
            <label htmlFor={`cl-${it.id}`} className={cn('flex-1 text-sm', it.done && 'line-through text-muted-foreground')}>{it.text}</label>
            {canEdit && <Button variant="ghost" mode="icon" size="sm" aria-label={`Remove “${it.text}”`} onClick={() => persist(items.filter((_, j) => j !== i))}><X className="size-3.5" /></Button>}
          </li>
        ))}
        {!items.length && <li className="text-sm text-muted-foreground">No checklist items.</li>}
      </ul>
      {canEdit && (
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { persist([...items, { id: `c${Date.now().toString(36)}`, text: text.trim(), done: false }]); setText(''); } }}>
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a checklist item" aria-label="New checklist item" maxLength={300} />
          <Button type="submit" variant="outline" disabled={!text.trim()}><Plus className="size-4" />Add</Button>
        </form>
      )}
    </Panel>
  );
}

function LinksPanel({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const save = useSaveRecord('tasks', { silent: true });
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<string | null>('asset');
  const [term, setTerm] = useState('');
  const targets = useQuery({ queryKey: ['task-link-targets', type, term], queryFn: () => get<{ id: string; ref?: string; label: string }[]>('/tasks/link-targets', { type, q: term }), enabled: adding && !!type });
  const links = task.links ?? [];
  const setLinks = (next: TaskLink[]) => save.mutate({ id: task.id, values: { links: next } });
  return (
    <Panel title="Linked records" actions={canEdit && !adding && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Link2 className="size-3.5" />Link record</Button>}>
      {!links.length && !adding && <p className="text-sm text-muted-foreground">Not linked to any record.</p>}
      <ul className="flex flex-col gap-1.5">
        {links.map((l) => {
          const href = linkHref(l);
          return (
            <li key={`${l.type}-${l.id}`} className="flex items-center gap-2 text-sm">
              <span className="rounded bg-secondary px-1.5 text-[0.6875rem] text-secondary-foreground">{linkTypeLabel(l.type)}</span>
              {href ? <Link to={href} className="text-primary hover:underline truncate">{l.label ?? l.id}</Link> : <span className="truncate">{l.label ?? l.id}</span>}
              {canEdit && <Button variant="ghost" mode="icon" size="sm" className="ms-auto" aria-label={`Unlink ${l.label ?? l.type}`} onClick={() => setLinks(links.filter((x) => !(x.type === l.type && x.id === l.id)))}><Trash2 className="size-3.5" /></Button>}
            </li>
          );
        })}
      </ul>
      {adding && (
        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-dashed border-border p-3">
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <EnumSelect value={type} onChange={setType} options={LINKABLE.map((t) => ({ value: t, label: linkTypeLabel(t) }))} />
            <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by ID or name…" aria-label="Search records to link" />
          </div>
          <ul className="max-h-48 overflow-y-auto divide-y divide-border rounded border border-border">
            {targets.isLoading ? <li className="px-3 py-2 text-xs text-muted-foreground">Searching…</li> : !targets.data?.length ? <li className="px-3 py-2 text-xs text-muted-foreground">No records found (or no access to this module).</li> :
              targets.data.map((t) => (
                <li key={t.id}><button type="button" className="w-full text-left px-3 py-1.5 text-sm hover:bg-accent disabled:opacity-50" disabled={links.some((l) => l.id === t.id)}
                  onClick={() => { setLinks([...links, { type: type!, id: t.id, label: [t.ref, t.label].filter(Boolean).join(' ') }]); setAdding(false); setTerm(''); }}>
                  <span className="font-mono text-xs text-muted-foreground me-2">{t.ref}</span>{t.label}</button></li>
              ))}
          </ul>
          <Button size="sm" variant="ghost" className="self-end" onClick={() => setAdding(false)}>Cancel</Button>
        </div>
      )}
    </Panel>
  );
}

function Dependencies({ ids }: { ids: string[] }) {
  const qs = useQueries({ queries: ids.map((id) => ({ queryKey: ['r', 'tasks', 'one', id], queryFn: () => get<{ data: TaskRow }>(`/r/tasks/${id}`) })) });
  if (!ids.length) return <p className="text-sm text-muted-foreground">No dependencies.</p>;
  return (
    <ul className="flex flex-col gap-1.5">
      {qs.map((q, i) => {
        const t = q.data?.data;
        return (
          <li key={ids[i]} className="flex items-center gap-2 text-sm">
            {t ? <><Link to={`/tasks/${t.id}`} className="text-primary hover:underline truncate"><span className="font-mono text-xs me-1">{t.ref}</span>{t.title}</Link><StatusBadge value={t.status} className="ms-auto" /></>
              : <span className="text-muted-foreground">{q.isError ? 'Not accessible' : 'Loading…'}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Inline completion panel: completion evidence is required to mark the task done. */
function CompletePanel({ task, open, onOpenChange }: { task: TaskRow; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [evidence, setEvidence] = useState(task.completion_evidence ?? '');
  const save = useSaveRecord('tasks', { silent: true });
  useEffect(() => { if (open) setEvidence(task.completion_evidence ?? ''); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const open_ = (task.checklist ?? []).filter((c) => !c.done).length;
  return (
    <ActionPanel open={open} onOpenChange={onOpenChange} title={`Complete ${task.ref}`} submitLabel="Mark done" disabled={!evidence.trim()}
      description="Record what was done and how it was verified. The server checks the checklist and dependencies."
      onSubmit={() => save.mutateAsync({ id: task.id, values: { completion_evidence: evidence, status: 'done' } })}>
      {open_ > 0 && <p className="rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 text-sm text-warning">{open_} checklist item(s) are still open.</p>}
      <Field label="Completion evidence" htmlFor="ce" required help="Attach files in the Evidence tab.">
        <Textarea id="ce" rows={4} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="e.g. Firmware 4.2.1 applied in MW-0012; verified by rescan RS-0042." />
      </Field>
    </ActionPanel>
  );
}

export default function TaskDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [complete, setComplete] = useState(false);
  const save = useSaveRecord('tasks');
  return (
    <RecordDetail<TaskRow>
      resource="tasks" id={id}
      title={(t) => t.title}
      eyebrow={(t) => `${humanize(t.type)} task${t.created_by_name ? ` · created by ${t.created_by_name}` : ''}`}
      badges={(t) => <><span className="font-mono text-xs text-muted-foreground">{t.ref}</span><SeverityBadge value={t.priority} /><StatusBadge value={t.status} />{t.overdue && <StatusBadge value="overdue" />}</>}
      status={(t) => <StatusBadge value={t.status} label={STATUS_LABEL[t.status]} />}
      actions={(rec) => rec.permissions.write && (
        <>
          <Button variant="outline" onClick={() => navigate(`/tasks/${id}/edit`)}><Pencil className="size-4" />Edit</Button>
          {!['done', 'cancelled'].includes(rec.data.status) && <Button onClick={() => setComplete(true)}><CheckCircle2 className="size-4" />Complete</Button>}
        </>
      )}
      summary={(rec) => {
        const t = rec.data;
        return (
          <>
          <CompletePanel task={t} open={complete} onOpenChange={setComplete} />
          <Panel>
            <FieldList columns={3} items={[
              { label: 'Owner', value: t.owner_name ?? 'Unassigned' },
              { label: 'Due', value: t.due_date ? <span className={t.overdue ? 'text-danger font-medium' : ''}>{fmtDate(dayOf(t.due_date))}{t.overdue ? ' · overdue' : ''}</span> : 'No due date' },
              { label: 'Scheduled', value: t.scheduled_for ? fmtDateTime(t.scheduled_for) : null },
              { label: 'Status', value: rec.permissions.write && t.status !== 'done' ? (
                <EnumSelect value={t.status} onChange={(v) => v && v !== t.status && (v === 'done' ? setComplete(true) : save.mutate({ id: t.id, values: { status: v } }))}
                  options={TASK_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
              ) : <StatusBadge value={t.status} label={STATUS_LABEL[t.status]} /> },
              { label: 'Site', value: t.site_name },
              { label: 'Requires retest', value: t.requires_retest ? 'Yes — verify after completion' : 'No' },
            ]} />
          </Panel>
          </>
        );
      }}
      tabs={[
        {
          key: 'overview', label: 'Overview', render: (rec) => {
            const t = rec.data;
            return (
              <div className="flex flex-col gap-5">
                <Panel title="Description"><p className="text-sm whitespace-pre-wrap">{t.description || <span className="text-muted-foreground">No description.</span>}</p></Panel>
                <div className="grid gap-5 lg:grid-cols-2">
                  <ChecklistEditor task={t} canEdit={rec.permissions.write && t.status !== 'done'} />
                  <div className="flex flex-col gap-5">
                    <LinksPanel task={t} canEdit={rec.permissions.write} />
                    <Panel title="Depends on" description="This task cannot be completed until these are done or cancelled."><Dependencies ids={t.dependencies ?? []} /></Panel>
                  </div>
                </div>
                <Panel title="Completion evidence" actions={t.completed_at && <span className="text-xs text-muted-foreground">Completed {fmtDateTime(t.completed_at)}</span>}>
                  <p className="text-sm whitespace-pre-wrap">{t.completion_evidence || <span className="text-muted-foreground">Not yet provided — required to complete the task.</span>}</p>
                </Panel>
              </div>
            );
          },
        },
      ]}
    />
  );
}
