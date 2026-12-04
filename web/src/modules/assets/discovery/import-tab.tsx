import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, History, UploadCloud } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api, downloadFile, errorMessage, get } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { Panel } from '@/components/app/record-detail';
import { ForbiddenState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ImportsTable } from '../imports/imports-list';

const STEPS = ['Upload file', 'Review validation & mapping', 'Decide duplicates', 'Commit'];

export function FileDrop({ onFile, busy, accept = '.xlsx,.csv', label }: { onFile: (f: File) => void; busy?: boolean; accept?: string; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}
      className={cn('flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
        over ? 'border-primary bg-primary/5' : 'border-border bg-muted/30')}>
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary"><UploadCloud className="size-6" aria-hidden /></span>
      <div>
        <p className="text-sm font-medium text-foreground">{busy ? 'Reading and validating…' : label}</p>
        <p className="text-xs text-muted-foreground mt-1">Excel (.xlsx) or CSV (UTF-8, comma or semicolon separated) · up to 10 MB / 5,000 rows</p>
      </div>
      <input ref={ref} type="file" accept={accept} className="sr-only" aria-label="Choose file to import" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
      <Button onClick={() => ref.current?.click()} disabled={busy}><FileSpreadsheet className="size-4" />{busy ? 'Validating…' : 'Choose file'}</Button>
    </div>
  );
}

export function ImportTab() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const fields = useQuery({ queryKey: ['import-fields'], queryFn: () => get<{ key: string; label: string; required?: boolean; help?: string; aliases: string[] }[]>('/imports/fields'), staleTime: Infinity });
  const upload = async (f: File) => {
    if (!/\.(xlsx|csv|txt)$/i.test(f.name)) { toast.error('Only .xlsx and .csv files can be imported'); return; }
    if (f.size > 10 * 1024 * 1024) { toast.error('The file is larger than 10 MB'); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const res = await api<{ id: string; ref: string; total_rows: number; error_rows: number; duplicate_rows: number }>('/imports/assets', { method: 'POST', body: fd });
      toast.success(`${res.ref}: ${res.total_rows} rows read`, { description: `${res.error_rows} with errors · ${res.duplicate_rows} matching existing assets. Nothing has been saved yet.` });
      navigate(`/imports/${res.id}`);
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  if (!can('assets:write')) return <Card><ForbiddenState message="Importing assets requires Asset Management write access. You can still view the import history." /></Card>;
  return (
    <div className="flex flex-col gap-5">
      <ol className="flex flex-wrap gap-2" aria-label="Import steps">
        {STEPS.map((s, i) => (
          <li key={s} className={cn('flex items-center gap-2 rounded-full border px-3 py-1 text-xs', i === 0 ? 'border-primary/40 bg-primary/5 text-primary' : 'border-border text-muted-foreground')}>
            <span className={cn('flex size-5 items-center justify-center rounded-full text-[0.6875rem] font-semibold', i === 0 ? 'bg-primary text-primary-foreground' : 'bg-accent')}>{i + 1}</span>{s}
          </li>
        ))}
      </ol>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-5"><FileDrop onFile={upload} busy={busy} label="Drop an asset register here" /></Card>
        <Panel title="How the import works" actions={<Button size="sm" variant="outline" onClick={() => downloadFile('/imports/template', 'asset-import-template.csv').catch((e) => toast.error(errorMessage(e)))}><Download className="size-3.5" />Template</Button>}>
          <ul className="text-sm text-muted-foreground space-y-2 list-disc ps-4">
            <li>Nothing is written until you review the preview and commit.</li>
            <li>Columns are mapped automatically from their headers; you can change the mapping.</li>
            <li>Existing assets are matched by identity fingerprint (vendor + model + serial), serial number or MAC address — <strong className="text-foreground">never by IP address alone</strong>.</li>
            <li>For each match you choose to update the existing asset, create a new one, or skip. Updates never blank existing values.</li>
            <li>Imported assets are marked as documented until a collector observes them.</li>
          </ul>
          {fields.data && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer text-primary">Supported columns ({fields.data.length})</summary>
              <ul className="mt-2 grid grid-cols-1 gap-1">
                {fields.data.map((f) => <li key={f.key}><span className="text-foreground">{f.label}</span>{f.required && <span className="text-danger"> *</span>}{f.help ? <span className="text-muted-foreground"> — {f.help}</span> : null}</li>)}
              </ul>
            </details>
          )}
        </Panel>
      </div>
      <div className="flex items-end justify-between gap-3">
        <div><h2 className="text-base font-semibold text-mono">Recent imports</h2><p className="text-xs text-muted-foreground">Validation results and outcomes are kept for every import.</p></div>
        <Button variant="outline" size="sm" asChild><Link to="/imports"><History className="size-3.5" />Import history</Link></Button>
      </div>
      <ImportsTable compact />
    </div>
  );
}
