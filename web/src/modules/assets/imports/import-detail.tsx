import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, Info, RefreshCw, Upload, XCircle } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { downloadFile, errorMessage, get, post } from '@/lib/api';
import { fmtDateTime, fmtNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate } from '@/hooks/use-resource';
import { ConfirmStrip, InlinePanel } from '@/components/app/form-page';
import { Page } from '@/components/app/page';
import { Panel } from '@/components/app/record-detail';
import { EnumSelect } from '@/components/app/pickers';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Pill, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { AssetLink } from '../shared';

interface PreviewRow {
  row: number; raw: Record<string, string>; values: Record<string, any>; display: Record<string, string>;
  errors: { field: string; message: string }[]; warnings: string[];
  duplicate?: { id: string; ref: string; name: string; matchedBy: string; fingerprintMatch: boolean; site_name?: string } | null;
  ipNote?: string | null; action: 'create' | 'update' | 'skip';
}
interface ImportRun {
  id: string; ref: string; filename: string; status: string; total_rows: number; valid_rows: number; error_rows: number; duplicate_rows: number;
  created_rows: number; updated_rows: number; created_by_name?: string; created_at: string; finished_at?: string; errors: any[];
  headers: string[]; mapping: Record<string, string>; rows: PreviewRow[]; fields: { key: string; label: string; required?: boolean }[];
  results: { row: number; outcome: string; assetId?: string; ref?: string; error?: string }[] | null;
  job: { id: string; status: string; progress: number; error?: string } | null;
}

const FILTERS = [
  { key: 'all', label: 'All rows' }, { key: 'errors', label: 'Errors' }, { key: 'matches', label: 'Matches existing' },
  { key: 'new', label: 'New assets' }, { key: 'warnings', label: 'Warnings' },
] as const;
const PAGE = 50;

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('text-xl font-semibold tabular text-mono mt-1', value ? tone : '')}>{fmtNumber(value)}</div>
    </div>
  );
}

function MappingPanel({ run, canWrite, onSaved }: { run: ImportRun; canWrite: boolean; onSaved: () => void }) {
  const [map, setMap] = useState<Record<string, string>>(run.mapping);
  const [busy, setBusy] = useState(false);
  useEffect(() => setMap(run.mapping), [run.mapping]);
  const dirty = JSON.stringify(map) !== JSON.stringify(run.mapping);
  const used = Object.values(map);
  const missingRequired = run.fields.filter((f) => f.required && !used.includes(f.key));
  const dupes = used.filter((k, i) => k && used.indexOf(k) !== i);
  const save = async () => {
    setBusy(true);
    try { const r = await post<{ error_rows: number; duplicate_rows: number }>(`/imports/${run.id}/remap`, { mapping: map }); toast.success('Validation re-run', { description: `${r.error_rows} rows with errors · ${r.duplicate_rows} matches` }); onSaved(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title="Field mapping" description="Columns were matched to asset fields from their headers. Change a mapping and re-run validation if needed."
      actions={canWrite && <Button size="sm" onClick={save} disabled={!dirty || busy || dupes.length > 0}><RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />Re-validate</Button>}>
      {(missingRequired.length > 0 || dupes.length > 0) && (
        <div role="alert" className="mb-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
          {missingRequired.length > 0 && <div>Required fields without a column: {missingRequired.map((f) => f.label).join(', ')}.</div>}
          {dupes.length > 0 && <div>A field is mapped to more than one column.</div>}
        </div>
      )}
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
        {run.headers.map((h, i) => (
          <div key={i} className="flex items-center gap-2 min-w-0">
            <span className="w-36 shrink-0 truncate text-sm font-mono text-xs" title={h}>{h}</span>
            <span aria-hidden className="text-muted-foreground">→</span>
            <div className="flex-1 min-w-0">
              <EnumSelect id={`map-${i}`} value={map[String(i)] ?? '__ignore'} disabled={!canWrite || run.status !== 'ready'}
                onChange={(v) => setMap({ ...map, [String(i)]: v ?? '__ignore' })}
                options={[{ value: '__ignore', label: 'Ignore column' }, ...run.fields.map((f) => ({ value: f.key, label: `${f.label}${f.required ? ' *' : ''}` }))]} />
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export default function ImportDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const q = useQuery({
    queryKey: ['import', id], queryFn: () => get<ImportRun>(`/imports/${id}`),
    refetchInterval: (query) => (query.state.data?.status === 'importing' ? 2000 : false),
  });
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [page, setPage] = useState(1);
  const [decisions, setDecisions] = useState<Record<string, 'create' | 'update' | 'skip'>>({});
  const [confirm, setConfirm] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = q.data;
  useEffect(() => { setDecisions({}); }, [run?.mapping]);
  useEffect(() => { if (run?.status === 'completed') invalidate('assets', 'import_runs', 'discovery_jobs'); }, [run?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const decisionOf = (r: PreviewRow) => decisions[String(r.row)] ?? r.action;
  const rows = useMemo(() => (run?.rows ?? []).filter((r) =>
    filter === 'all' ? true : filter === 'errors' ? r.errors.length > 0 : filter === 'matches' ? !!r.duplicate : filter === 'new' ? !r.duplicate && !r.errors.length : r.warnings.length > 0 || !!r.ipNote), [run?.rows, filter]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !run) return <Page title="Import"><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></Page>;
  const canWrite = can('assets:write');
  const editable = run.status === 'ready' && canWrite;
  const counts = { create: 0, update: 0, skip: 0 };
  for (const r of run.rows) counts[decisionOf(r)]++;
  const pageRows = rows.slice((page - 1) * PAGE, page * PAGE);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const setAllMatches = (d: 'update' | 'skip' | 'create') => {
    const next = { ...decisions };
    for (const r of run.rows) if (r.duplicate && !r.errors.length && !(d === 'create' && r.duplicate.fingerprintMatch)) next[String(r.row)] = d;
    setDecisions(next);
  };
  const commit = async () => {
    setBusy(true);
    try {
      const res = await post<{ planned: number }>(`/imports/${run.id}/commit`, { decisions });
      toast.success(`Import started for ${res.planned} rows`, { description: 'You can leave this page; you will be notified when it finishes.' });
      setConfirm(false); qc.invalidateQueries({ queryKey: ['import', id] });
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const cancel = async () => {
    setBusy(true);
    try { await post(`/imports/${run.id}/cancel`); toast.success('Import cancelled'); setConfirmCancel(false); q.refetch(); invalidate('import_runs'); } catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(false); }
  };
  const resultsByRow = new Map((run.results ?? []).map((r) => [r.row, r]));
  return (
    <Page title={`${run.ref} · ${run.filename}`} crumbs={[{ title: run.ref }]}
      meta={<StatusBadge value={run.status} />}
      description={`Uploaded ${fmtDateTime(run.created_at)} by ${run.created_by_name ?? 'unknown'}${run.finished_at ? ` · finished ${fmtDateTime(run.finished_at)}` : ''}`}
      actions={<>
        {run.errors?.length > 0 && <Button variant="outline" onClick={() => downloadFile(`/imports/${run.id}/errors.csv`, `${run.ref}-errors.csv`).catch((e) => toast.error(errorMessage(e)))}><Download className="size-4" />Errors (CSV)</Button>}
        {editable && <Button variant="outline" onClick={() => { setConfirm(false); setConfirmCancel(true); }}><XCircle className="size-4" />Cancel import</Button>}
        {editable && <Button onClick={() => { setConfirmCancel(false); setConfirm(true); }} disabled={counts.create + counts.update === 0}><Upload className="size-4" />Commit {counts.create + counts.update} rows</Button>}
        {['completed', 'failed', 'cancelled'].includes(run.status) && canWrite && <Button variant="outline" asChild><Link to="/assets/discovery?import=1">New import</Link></Button>}
      </>}>
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Rows read" value={run.total_rows} />
        <Stat label="Valid" value={run.valid_rows} tone="text-success" />
        <Stat label="With errors" value={run.error_rows} tone="text-danger" />
        <Stat label="Match existing assets" value={run.duplicate_rows} tone="text-warning" />
        <Stat label="Created" value={run.created_rows} tone="text-success" />
        <Stat label="Updated" value={run.updated_rows} tone="text-info" />
      </div>
      <ConfirmStrip open={confirmCancel && editable} message="Cancel this import? Nothing has been written to the inventory." confirmLabel="Cancel import"
        busy={busy} onConfirm={cancel} onCancel={() => setConfirmCancel(false)} />
      <InlinePanel open={confirm && editable} title={`Commit import ${run.ref}?`} onCancel={() => setConfirm(false)} onSubmit={commit} busy={busy} submitLabel="Commit import"
        description="Each row is validated again, reconciled by identity fingerprint and recorded in the audit log.">
        <ul className="text-sm space-y-1">
          <li><strong className="tabular">{counts.create}</strong> new asset(s) will be created (marked as documented, not yet observed)</li>
          <li><strong className="tabular">{counts.update}</strong> existing asset(s) will be updated — empty cells never overwrite existing values</li>
          <li><strong className="tabular">{counts.skip}</strong> row(s) will be skipped</li>
        </ul>
      </InlinePanel>
      {run.status === 'ready' && (
        <div role="status" className="flex items-start gap-2.5 rounded-lg border border-info/25 bg-info-soft px-4 py-3 text-sm text-info">
          <Info className="size-4 mt-0.5 shrink-0" aria-hidden />
          <span>Validation preview — <strong>nothing has been saved yet.</strong> Rows with errors are skipped. For rows that match an existing asset (by fingerprint, serial or MAC — never IP alone), choose whether to update it, create a separate asset or skip the row.</span>
        </div>
      )}
      {run.status === 'importing' && (
        <Card className="p-5 flex flex-col gap-2" aria-live="polite">
          <div className="flex items-center justify-between text-sm"><span className="font-medium">Importing…</span><span className="tabular text-muted-foreground">{run.job?.progress ?? 0}%</span></div>
          <Progress value={run.job?.progress ?? 0} />
          <p className="text-xs text-muted-foreground">Each row is validated, reconciled and audited like a manual edit. Results appear here when the job completes.</p>
        </Card>
      )}
      {run.status === 'failed' && run.job?.error && <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger">{run.job.error}</div>}
      {run.headers.length > 0 && <MappingPanel run={run} canWrite={editable} onSaved={() => q.refetch()} />}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border">
          <div className="inline-flex max-w-full overflow-x-auto rounded-md border border-input" role="group" aria-label="Filter rows">
            {FILTERS.map((f, i) => (
              <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => { setFilter(f.key); setPage(1); }}
                className={cn('h-8 px-3 text-xs hover:bg-accent', i > 0 && 'border-s border-input', filter === f.key && 'bg-accent text-primary font-medium')}>{f.label}</button>
            ))}
          </div>
          {editable && run.duplicate_rows > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 sm:ms-auto text-xs">
              <span className="text-muted-foreground">All matches:</span>
              <Button size="sm" variant="outline" onClick={() => setAllMatches('update')}>Update existing</Button>
              <Button size="sm" variant="outline" onClick={() => setAllMatches('skip')}>Skip</Button>
            </div>
          )}
          {editable && <span className="text-xs text-muted-foreground tabular w-full sm:w-auto sm:ms-2">Plan: {counts.create} create · {counts.update} update · {counts.skip} skip</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-normal w-14">Row</th>
              <th scope="col" className="px-3 py-2 font-normal">Asset</th>
              <th scope="col" className="px-3 py-2 font-normal">Site · category</th>
              <th scope="col" className="px-3 py-2 font-normal">Identity</th>
              <th scope="col" className="px-3 py-2 font-normal min-w-72">Validation</th>
              <th scope="col" className="px-3 py-2 font-normal w-44">{run.results ? 'Outcome' : 'Decision'}</th>
            </tr></thead>
            <tbody>
              {pageRows.map((r) => {
                const d = decisionOf(r);
                const res = resultsByRow.get(r.row);
                return (
                  <tr key={r.row} className={cn('border-t border-border align-top', r.errors.length && 'bg-danger-soft/40')}>
                    <td className="px-3 py-2.5 tabular text-xs text-muted-foreground">{r.row}</td>
                    <td className="px-3 py-2.5"><div className="font-medium">{r.display.name || <span className="text-muted-foreground">—</span>}</div><div className="text-xs text-muted-foreground">{r.display.vendor || '—'}</div></td>
                    <td className="px-3 py-2.5 text-xs"><div>{r.display.site || '—'}</div><div className="text-muted-foreground">{r.display.category || '—'} · {r.display.criticality}</div></td>
                    <td className="px-3 py-2.5 text-xs font-mono"><div>{r.display.serial || <span className="text-muted-foreground font-sans">no serial</span>}</div><div className="text-muted-foreground">{r.display.ip || ''}</div></td>
                    <td className="px-3 py-2.5 text-xs">
                      <ul className="flex flex-col gap-1">
                        {r.errors.map((e, i) => <li key={`e${i}`} className="flex gap-1.5 text-danger"><XCircle className="size-3.5 shrink-0 mt-px" aria-hidden /><span><span className="sr-only">Error: </span>{e.message}</span></li>)}
                        {r.duplicate && <li className="flex gap-1.5 text-warning"><AlertTriangle className="size-3.5 shrink-0 mt-px" aria-hidden /><span>Matches <AssetLink id={r.duplicate.id} name={r.duplicate.name} refId={r.duplicate.ref} className="inline" /> by {r.duplicate.matchedBy.toLowerCase()}</span></li>}
                        {r.ipNote && <li className="flex gap-1.5 text-muted-foreground"><Info className="size-3.5 shrink-0 mt-px" aria-hidden /><span>{r.ipNote}</span></li>}
                        {r.warnings.map((w, i) => <li key={`w${i}`} className="flex gap-1.5 text-muted-foreground"><Info className="size-3.5 shrink-0 mt-px" aria-hidden /><span>{w}</span></li>)}
                        {!r.errors.length && !r.duplicate && !r.warnings.length && !r.ipNote && <li className="flex gap-1.5 text-success"><CheckCircle2 className="size-3.5 shrink-0 mt-px" aria-hidden />Valid — new asset</li>}
                      </ul>
                    </td>
                    <td className="px-3 py-2.5">
                      {res ? (
                        <div className="flex flex-col gap-1">
                          <StatusBadge value={res.outcome === 'created' || res.outcome === 'updated' ? 'success' : res.outcome === 'failed' ? 'failed' : 'unknown'} label={res.outcome[0].toUpperCase() + res.outcome.slice(1)} />
                          {res.assetId && <AssetLink id={res.assetId} name={res.ref} className="text-xs" />}
                          {res.error && <span className="text-xs text-danger">{res.error}</span>}
                        </div>
                      ) : r.errors.length ? <Pill tone="neutral" icon={false}>Skipped (errors)</Pill> : editable ? (
                        <EnumSelect id={`dec-${r.row}`} value={d} onChange={(v) => setDecisions({ ...decisions, [String(r.row)]: (v as any) ?? r.action })}
                          options={[
                            ...(r.duplicate ? [{ value: 'update', label: `Update ${r.duplicate.ref}` }] : []),
                            ...(!r.duplicate?.fingerprintMatch ? [{ value: 'create', label: r.duplicate ? 'Create separate asset' : 'Create asset' }] : []),
                            { value: 'skip', label: 'Skip row' },
                          ]} />
                      ) : <span className="text-xs text-muted-foreground">{d === 'skip' ? 'Skip' : d === 'update' ? `Update ${r.duplicate?.ref ?? ''}` : 'Create'}</span>}
                    </td>
                  </tr>
                );
              })}
              {!pageRows.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-muted-foreground">No rows in this view.</td></tr>}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-border text-xs">
            <span className="text-muted-foreground tabular">{(page - 1) * PAGE + 1}–{Math.min(page * PAGE, rows.length)} of {rows.length}</span>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <Button size="sm" variant="outline" disabled={page === pages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>
    </Page>
  );
}
