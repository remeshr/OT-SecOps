import { useEffect, useState } from 'react';
import { FileCode, FileSpreadsheet, FileText, FileType } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage, post } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import type { Filters } from '@/lib/list-state';
import { cn } from '@/lib/utils';
import { useLive } from '@/providers/live-events';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InlinePanel } from '@/components/app/form-page';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

type ExportFormat = 'pdf' | 'xlsx' | 'docx' | 'html';

export interface ExportRequest {
  resource: string;
  title: string;
  filters: Filters;
  q?: string;
  sort?: string;
  total: number;
  selectedIds: string[];
  columns: { key: string; label: string }[];
  filterLabels: { label: string; value: string }[];
}

export function ExportDialog({ open, onOpenChange, req, initialFormat }: { open: boolean; onOpenChange: (o: boolean) => void; req: ExportRequest; initialFormat?: ExportFormat }) {
  const { trackJob } = useLive();
  const [scope, setScope] = useState<'filtered' | 'selected'>('filtered');
  const [formats, setFormats] = useState<ExportFormat[]>([initialFormat ?? 'xlsx']);
  const [title, setTitle] = useState(req.title);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setScope(req.selectedIds.length ? 'selected' : 'filtered');
    setFormats([initialFormat ?? 'xlsx']);
    setTitle(req.title);
  }, [open, req.selectedIds.length, req.title, initialFormat]);

  const toggle = (f: ExportFormat) => setFormats((x) => (x.includes(f) ? x.filter((y) => y !== f) : [...x, f]));
  const count = scope === 'selected' ? req.selectedIds.length : req.total;

  const submit = async () => {
    setBusy(true);
    try {
      const res = await post<{ job: { id: string; title: string } }>(`/r/${req.resource}/export`, {
        formats, scope, ids: scope === 'selected' ? req.selectedIds : undefined, filters: req.filters, q: req.q || undefined, sort: req.sort || undefined,
        columns: req.columns.map((c) => c.key), title, filterLabels: req.filterLabels,
      });
      trackJob(res.job);
      onOpenChange(false);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <InlinePanel open={open} onCancel={() => onOpenChange(false)} title="Export" description="Exports are generated in the background with your current permissions and the same filters as the table."
      onSubmit={submit} busy={busy} disabled={!formats.length || count === 0} submitLabel={`Export ${fmtNumber(count)} record${count === 1 ? '' : 's'}`} className="mx-3 sm:mx-4 my-3">
        <div className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium mb-1">Records</legend>
            <RadioGroup value={scope} onValueChange={(v) => setScope(v as any)} className="flex flex-col gap-2">
              <label className="flex items-start gap-2.5 rounded-lg border border-border p-3 cursor-pointer has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5">
                <RadioGroupItem value="filtered" className="mt-0.5" />
                <span><span className="text-sm font-medium">All filtered results</span><span className="block text-xs text-muted-foreground">{fmtNumber(req.total)} records across all pages{req.filterLabels.length ? ` matching ${req.filterLabels.length} filter(s)` : ''}</span></span>
              </label>
              <label className={cn('flex items-start gap-2.5 rounded-lg border border-border p-3 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5', req.selectedIds.length ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed')}>
                <RadioGroupItem value="selected" disabled={!req.selectedIds.length} className="mt-0.5" />
                <span><span className="text-sm font-medium">Selected rows only</span><span className="block text-xs text-muted-foreground">{req.selectedIds.length ? `${fmtNumber(req.selectedIds.length)} selected` : 'Select rows in the table to enable'}</span></span>
              </label>
            </RadioGroup>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium mb-1">Format</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {([['xlsx', 'Excel workbook', 'Summary, filters, typed data', FileSpreadsheet], ['pdf', 'PDF report', 'Print-ready, branded', FileText], ['docx', 'Word document', 'Editable, with charts', FileType], ['html', 'HTML page', 'Offline, sortable tables', FileCode]] as const).map(([f, l, d, Icon]) => (
                <label key={f} className={cn('flex items-start gap-2.5 rounded-lg border border-border p-3 cursor-pointer', formats.includes(f) && 'border-primary/50 bg-primary/5')}>
                  <Checkbox checked={formats.includes(f)} onCheckedChange={() => toggle(f)} className="mt-0.5" aria-label={l} />
                  <span><span className="text-sm font-medium inline-flex items-center gap-1.5"><Icon className="size-4 text-muted-foreground" />{l}</span><span className="block text-xs text-muted-foreground">{d}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="export-title">Report title</Label>
            <Input id="export-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
            <p className="text-xs text-muted-foreground">Columns: {req.columns.map((c) => c.label).join(', ')}</p>
          </div>
        </div>
    </InlinePanel>
  );
}
