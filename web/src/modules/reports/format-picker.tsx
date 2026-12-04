import { useState } from 'react';
import { Check, Download, FileCode, FileSpreadsheet, FileText, FileType, Loader2, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ExportFormat } from './types';

export const FORMATS: { key: ExportFormat; label: string; desc: string; icon: LucideIcon; mime: string }[] = [
  { key: 'pdf', label: 'PDF', desc: 'Print-ready, branded', icon: FileText, mime: 'application/pdf' },
  { key: 'xlsx', label: 'Excel', desc: 'Every row, typed cells', icon: FileSpreadsheet, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  { key: 'docx', label: 'Word', desc: 'Editable document', icon: FileType, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { key: 'html', label: 'HTML', desc: 'Offline, interactive tables', icon: FileCode, mime: 'text/html; charset=utf-8' },
];

/** Format label/icon from a stored MIME type (files rows). */
export function formatOfMime(mime: string) {
  const m = mime.toLowerCase();
  return FORMATS.find((f) => m.startsWith(f.mime.split(';')[0])) ?? { key: 'pdf' as ExportFormat, label: mime, desc: '', icon: FileText, mime };
}

/** Multi-select chips for output formats. */
export function FormatPicker({ value, onChange, className, compact }: { value: ExportFormat[]; onChange: (v: ExportFormat[]) => void; className?: string; compact?: boolean }) {
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)} role="group" aria-label="Output formats">
      {FORMATS.map((f) => {
        const on = value.includes(f.key);
        const Icon = f.icon;
        return (
          <button key={f.key} type="button" aria-pressed={on} title={f.desc}
            onClick={() => onChange(on ? value.filter((x) => x !== f.key) : FORMATS.map((x) => x.key).filter((k) => k === f.key || value.includes(k)))}
            className={cn('inline-flex items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              compact ? 'h-7' : 'h-8',
              on ? 'border-primary/50 bg-primary/10 text-primary' : 'border-input bg-background text-muted-foreground hover:bg-accent hover:text-foreground')}>
            {on ? <Check className="size-3.5" aria-hidden /> : <Icon className="size-3.5" aria-hidden />}{f.label}
          </button>
        );
      })}
    </div>
  );
}

/** Inline "choose formats → generate" control (no pop-ups). */
export function GenerateBar({ onGenerate, canExport, size = 'md', initial = ['pdf'], label = 'Generate', className, deniedReason = 'Generating files requires the Reports “Export” permission.' }: {
  onGenerate: (formats: ExportFormat[]) => Promise<unknown>; canExport: boolean; size?: 'sm' | 'md'; initial?: ExportFormat[]; label?: string; className?: string; deniedReason?: string;
}) {
  const [formats, setFormats] = useState<ExportFormat[]>(initial);
  const [busy, setBusy] = useState(false);
  if (!canExport) {
    return (
      <Tooltip>
        <TooltipTrigger asChild><span tabIndex={0} className={className}><Button disabled size={size}><Download className="size-4" />{label}</Button></span></TooltipTrigger>
        <TooltipContent>{deniedReason}</TooltipContent>
      </Tooltip>
    );
  }
  const run = async () => { setBusy(true); try { await onGenerate(formats); } finally { setBusy(false); } };
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <FormatPicker value={formats} onChange={setFormats} compact={size === 'sm'} />
      <Button size={size} onClick={run} disabled={busy || !formats.length}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}{label}{formats.length > 1 ? ` ${formats.length} files` : ''}
      </Button>
    </div>
  );
}
