import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, FileSpreadsheet, RefreshCw, Upload } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { api, downloadFile, errorMessage, post } from '@/lib/api';
import { useInvalidate } from '@/hooks/use-resource';
import { FormPage, FormSection } from '@/components/app/form-page';
import { SeverityBadge, StatusBadge } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Notice } from './kit';
import { ConfidenceBadge } from './shared';

interface Preview {
  id: string; ref: string; filename: string; total: number; valid: number; errors: number; duplicates: number; columns: string[];
  rows: { row: number; status: string; messages: string[]; identifier?: string; title: string; severity?: string; asset_input: string; asset_label?: string; confidence: string; detected_version?: string }[];
}

/**
 * Import findings from CSV/XLSX as a full page: upload → server-side validation preview → explicit commit.
 * `?job=<id>` attaches the import to an assessment job and returns there afterwards.
 */
export default function VulnImportPage() {
  const [params] = useSearchParams();
  const jobId = params.get('job') ?? undefined;
  const backTo = jobId ? `/vulnerabilities/assessments/${jobId}` : '/vulnerabilities';
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const invalidate = useInvalidate();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filter, setFilter] = useState<'all' | 'error' | 'valid'>('all');
  const upload = useMutation({
    mutationFn: (f: File) => { const fd = new FormData(); if (jobId) fd.append('job_id', jobId); fd.append('file', f); return api<Preview>('/vulns/import', { method: 'POST', body: fd }); },
    onSuccess: (p) => { setPreview(p); setFilter('all'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const commit = useMutation({
    mutationFn: () => post<{ created: number; merged: number; skipped: number }>(`/vulns/import/${preview!.id}/commit`),
    onSuccess: (r) => {
      toast.success(`Import complete: ${r.created} new finding(s), ${r.merged} merged into existing findings, ${r.skipped} row(s) skipped`);
      invalidate('vulnerabilities', 'vulnerability_assets', 'assessment_jobs');
      navigate(backTo);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rows = preview?.rows.filter((r) => filter === 'all' || (filter === 'error' ? r.status !== 'valid' : r.status === 'valid')) ?? [];
  return (
    <FormPage title="Import vulnerability findings" description="Upload a CSV or XLSX report. Nothing is saved until you review the validation preview and commit."
      crumbs={jobId ? [{ title: 'Assessment job', path: backTo }, { title: 'Import results' }] : [{ title: 'Import findings' }]} backTo={backTo}
      onSubmit={() => commit.mutate()} busy={commit.isPending} disabled={!preview?.valid}
      submitLabel={preview ? `Import ${preview.valid} valid row(s)` : 'Import'}>
      {!preview ? (
        <>
          <FormSection title="1. Choose a file" description="CSV or XLSX, one finding-asset pair per row.">
            <div className="rounded-xl border border-dashed border-border p-6 sm:p-8 flex flex-col items-center gap-3 text-center">
              <FileSpreadsheet className="size-8 text-muted-foreground" aria-hidden />
              <div className="text-sm max-w-2xl">Columns recognised: identifier/CVE, title, severity, CVSS, vendor, product, affected/fixed versions, <strong>asset</strong> (ID, name, hostname or IP), detected version, evidence, confidence, remediation.</div>
              <input ref={fileRef} type="file" accept=".csv,.xlsx" className="sr-only" aria-label="Choose a CSV or XLSX file" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
              <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                <Button type="button" onClick={() => fileRef.current?.click()} disabled={upload.isPending}><Upload className="size-4" />{upload.isPending ? 'Validating…' : 'Choose file'}</Button>
                <Button type="button" variant="outline" onClick={() => downloadFile('/vulns/import/template', 'vulnerability-import-template.csv').catch((e) => toast.error(errorMessage(e)))}><Download className="size-4" />Template</Button>
              </div>
            </div>
          </FormSection>
          <Notice tone="info" title="Imported findings start as “needs validation”">Only rows explicitly marked <em>confirmed</em> keep that confidence. Rows matching an open finding with the same identifier at the same site are merged (asset linked) instead of duplicated.</Notice>
        </>
      ) : (
        <FormSection title="2. Review the validation preview" description={<span className="break-all">{preview.filename} · {preview.ref}</span>}>
          <div className="flex flex-col gap-4 min-w-0">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[['Rows', preview.total, 'neutral'], ['Valid', preview.valid, 'good'], ['Errors', preview.errors, preview.errors ? 'bad' : 'neutral'], ['Duplicates', preview.duplicates, preview.duplicates ? 'warn' : 'neutral']].map(([l, n, t]) => (
                <div key={l as string} className="rounded-lg border border-border p-3"><div className="text-xs text-muted-foreground">{l}</div><div className={`text-xl font-semibold tabular ${t === 'bad' ? 'text-danger' : t === 'good' ? 'text-success' : t === 'warn' ? 'text-warning' : ''}`}>{n as number}</div></div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1" role="group" aria-label="Filter preview rows">
                {(['all', 'valid', 'error'] as const).map((f) => <Button type="button" key={f} size="sm" variant={filter === f ? 'secondary' : 'ghost'} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? 'All rows' : f === 'valid' ? 'Valid' : 'Errors & duplicates'}</Button>)}
              </div>
              <Button type="button" size="sm" variant="outline" className="sm:ms-auto" onClick={() => setPreview(null)}><RefreshCw className="size-3.5" />Choose another file</Button>
            </div>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[720px] text-sm">
                <thead><tr className="bg-muted/60 text-left text-xs text-muted-foreground"><th scope="col" className="px-3 py-2 font-normal">Row</th><th scope="col" className="px-3 py-2 font-normal">Status</th><th scope="col" className="px-3 py-2 font-normal">Finding</th><th scope="col" className="px-3 py-2 font-normal">Severity</th><th scope="col" className="px-3 py-2 font-normal">Asset</th><th scope="col" className="px-3 py-2 font-normal">Confidence</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.row} className="border-t border-border align-top">
                      <td className="px-3 py-2 tabular">{r.row}</td>
                      <td className="px-3 py-2"><StatusBadge value={r.status === 'valid' ? 'ready' : r.status === 'duplicate' ? 'skipped' : 'error'} label={r.status === 'valid' ? 'Valid' : r.status === 'duplicate' ? 'Duplicate' : 'Error'} tone={r.status === 'valid' ? 'good' : r.status === 'duplicate' ? 'warn' : 'bad'} />
                        {r.messages.length > 0 && <ul className="mt-1 text-xs text-danger list-disc ps-4">{r.messages.map((m) => <li key={m}>{m}</li>)}</ul>}</td>
                      <td className="px-3 py-2"><div className="font-medium">{r.title || '—'}</div><div className="text-xs text-muted-foreground font-mono">{r.identifier ?? ''}</div></td>
                      <td className="px-3 py-2">{r.severity ? <SeverityBadge value={r.severity} /> : '—'}</td>
                      <td className="px-3 py-2">{r.asset_label ?? <span className="text-danger">{r.asset_input || 'missing'}</span>}{r.detected_version && <div className="text-xs text-muted-foreground font-mono">{r.detected_version}</div>}</td>
                      <td className="px-3 py-2"><ConfidenceBadge value={r.confidence} /></td>
                    </tr>
                  ))}
                  {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">No rows in this view.</td></tr>}
                </tbody>
              </table>
            </div>
            {preview.rows.length < preview.total && <p className="text-xs text-muted-foreground">Showing the first {preview.rows.length} rows of {preview.total}. All valid rows are imported.</p>}
          </div>
        </FormSection>
      )}
    </FormPage>
  );
}
