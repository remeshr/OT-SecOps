import { useState } from 'react';
import { CalendarClock, Download, Eye, FileText, Lock, SlidersHorizontal, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { GenerateBar } from './format-picker';
import { MODULE_LABEL, previewPath, TYPE_ICON } from './meta';
import type { CatalogType } from './types';
import { useGenerate } from './use-reports';

export function ReportCard({ type, index = 0 }: { type: CatalogType; index?: number }) {
  const { can } = useAuth();
  const generate = useGenerate();
  const [gen, setGen] = useState(false);
  const Icon = TYPE_ICON[type.key] ?? FileText;
  const filterNames = type.filters.map((f) => f.label).join(', ');
  return (
    <article className="ots-reveal flex flex-col rounded-xl border border-border bg-card p-4 sm:p-5 shadow-[var(--shadow-card)] transition-[border-color,box-shadow] hover:border-primary/30 hover:shadow-[var(--shadow-pop)] min-w-0"
      style={{ ['--i' as any]: index }} aria-labelledby={`rc-${type.key}`}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:size-5"><Icon aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h3 id={`rc-${type.key}`} className="text-[0.9375rem] font-semibold text-mono leading-snug">{type.name}</h3>
          <p className="text-xs text-muted-foreground mt-0.5">{MODULE_LABEL[type.module] ?? type.module} · {type.audience}</p>
        </div>
      </div>
      <p className="text-[0.8125rem] text-muted-foreground mt-3 flex-1">{type.description}</p>
      <p className="text-[0.6875rem] text-muted-foreground mt-3"><span className="font-medium text-foreground">Filters:</span> {filterNames || 'None — current state for your scope'}</p>
      <div className="mt-4 pt-4 border-t border-border flex flex-wrap items-center gap-2">
        {!type.allowed ? (
          <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3.5" aria-hidden />Requires the “{type.permission}” permission</p>
        ) : (
          <>
            <Button size="sm" asChild><Link to={previewPath(type.key)}><Eye className="size-3.5" />Preview</Link></Button>
            {type.canExport ? (
              <Button size="sm" variant="outline" aria-expanded={gen} onClick={() => setGen((g) => !g)}>{gen ? <X className="size-3.5" /> : <Download className="size-3.5" />}{gen ? 'Close' : 'Generate'}</Button>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild><span tabIndex={0}><Button size="sm" variant="outline" disabled><Download className="size-3.5" />Generate</Button></span></TooltipTrigger>
                <TooltipContent>Generating files requires the Reports “Export” permission.</TooltipContent>
              </Tooltip>
            )}
            <div className="ms-auto flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" variant="ghost" mode="icon" asChild><Link to={`/reports/builder?type=${type.key}`} aria-label={`Customise ${type.name} in the report builder`}><SlidersHorizontal className="size-4" /></Link></Button>
                </TooltipTrigger>
                <TooltipContent>Customise in builder</TooltipContent>
              </Tooltip>
              {can('reports:write') && type.canExport && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="sm" variant="ghost" mode="icon" asChild><Link to={`/reports/scheduled/new?type=${type.key}`} aria-label={`Schedule ${type.name}`}><CalendarClock className="size-4" /></Link></Button>
                  </TooltipTrigger>
                  <TooltipContent>Schedule</TooltipContent>
                </Tooltip>
              )}
            </div>
          </>
        )}
      </div>
      {gen && type.canExport && (
        <div className="ots-fade mt-3 rounded-lg border border-primary/25 bg-primary/5 p-3" role="region" aria-label={`Generate ${type.name}`}>
          <p className="text-[0.6875rem] text-muted-foreground mb-2">Default filters · last 30 days. Choose one or more formats.</p>
          <GenerateBar size="sm" canExport onGenerate={async (f) => { await generate({ reportType: type.key, filters: {} }, f); setGen(false); }} />
        </div>
      )}
    </article>
  );
}
