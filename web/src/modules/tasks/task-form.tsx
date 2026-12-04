import { useMemo } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { RecordFormPage, type FormSectionSpec } from '@/components/app/form-page';
import type { FormField } from '@/components/app/record-form';
import { TASK_TYPES, linkTypeLabel, type TaskLink } from './lib';

export const TASK_FORM: FormField[] = [
  { key: 'title', required: true, wide: true },
  { key: 'type', options: TASK_TYPES },
  { key: 'priority', options: ['critical', 'high', 'medium', 'low'] },
  { key: 'owner_id', label: 'Owner' },
  { key: 'site_id', label: 'Site', refFilters: { kind: ['site'] } },
  { key: 'due_date', label: 'Due date' },
  { key: 'scheduled_for', label: 'Scheduled for', help: 'Optional start time, e.g. inside a maintenance window.' },
  { key: 'dependencies', label: 'Depends on', resource: 'tasks', kind: 'multiref', help: 'The task cannot be completed until these are done or cancelled.' },
  { key: 'description', wide: true },
  { key: 'requires_retest', label: 'Requires retest / verification after completion' },
];

const TASK_SECTIONS: FormSectionSpec[] = [
  { title: 'Task', description: 'What needs to be done and how urgent it is.', fields: ['title', 'type', 'priority', 'description'] },
  { title: 'Ownership & schedule', description: 'Who is accountable and when the work is due.', fields: ['owner_id', 'site_id', 'due_date', 'scheduled_for'] },
  { title: 'Dependencies & verification', fields: ['dependencies', 'requires_retest'] },
];

/** Prefill keys accepted by /tasks/new as query parameters. */
const PREFILL_KEYS = ['title', 'type', 'priority', 'owner_id', 'site_id', 'due_date', 'scheduled_for', 'description'] as const;

/**
 * Build the URL of the "New task" page, optionally pre-linked to records (risk, asset, finding…) and prefilled.
 * `returnTo` is where the user lands after saving or cancelling (defaults to the new task's page / the task list).
 */
export function newTaskHref(opts: { links?: TaskLink[]; initial?: Record<string, any>; title?: string; returnTo?: string } = {}) {
  const q = new URLSearchParams();
  for (const k of PREFILL_KEYS) { const v = opts.initial?.[k]; if (v !== undefined && v !== null && v !== '') q.set(k, String(v)); }
  if (opts.links?.length) q.set('links', JSON.stringify(opts.links));
  if (opts.title) q.set('heading', opts.title);
  if (opts.returnTo) q.set('return', opts.returnTo);
  const qs = q.toString();
  return `/tasks/new${qs ? `?${qs}` : ''}`;
}

const safePath = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') ? v : undefined);
function parseLinks(v: string | null): TaskLink[] {
  if (!v) return [];
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) ? arr.filter((l) => l && typeof l.type === 'string' && typeof l.id === 'string').map((l) => ({ type: l.type, id: l.id, label: typeof l.label === 'string' ? l.label : null })) : [];
  } catch { return []; }
}

/** /tasks/new — create a task (prefill and record links come from the query string, see `newTaskHref`). */
export function NewTaskPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const links = useMemo(() => parseLinks(params.get('links')), [params]);
  const returnTo = safePath(params.get('return'));
  const initial = useMemo(() => {
    const out: Record<string, any> = { type: 'general', priority: 'medium', status: 'todo', ...(user ? { owner_id: user.id } : {}) };
    for (const k of PREFILL_KEYS) { const v = params.get(k); if (v) out[k] = v; }
    return out;
  }, [params, user]);
  return (
    <RecordFormPage key={params.toString()} resource="tasks" fields={TASK_FORM} sections={TASK_SECTIONS} initial={initial}
      title={params.get('heading') ?? 'New task'}
      description={links.length ? `Linked to ${links.map((l) => l.label ?? linkTypeLabel(l.type)).join(', ')}.` : 'Tasks are assigned to an owner and tracked to completion with evidence.'}
      crumbs={[{ title: 'New task' }]} backTo={returnTo ?? '/tasks'} submitLabel="Create task"
      transform={(v) => ({ ...v, ...(links.length ? { links } : {}) })}
      onSaved={(row) => navigate(returnTo ?? `/tasks/${row.id}`)} />
  );
}

/** /tasks/:id/edit */
export function EditTaskPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return (
    <RecordFormPage resource="tasks" id={id} fields={TASK_FORM} sections={TASK_SECTIONS} backTo={`/tasks/${id}`}
      crumbs={[{ title: 'Edit task' }]} onSaved={() => navigate(`/tasks/${id}`)} />
  );
}

