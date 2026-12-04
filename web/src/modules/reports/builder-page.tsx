import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CalendarClock, Check, Copy, FileText, Lock, Save } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, patch, post } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';
import { useInvalidate, useResourceList } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Stepper, StepperContent, StepperIndicator, StepperItem, StepperNav, StepperPanel, StepperSeparator, StepperTitle, StepperTrigger } from '@/components/ui/stepper';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { TYPE_ICON } from './meta';
import { GenerateButtons } from './preview-page';
import { ReportDocument } from './report-document';
import { ReportFiltersForm } from './report-filters';
import type { CatalogType, ReportFilters, ReportRequest, TemplateRow } from './types';
import { cleanFilters, useCatalog, usePreview } from './use-reports';

const STEPS = ['Report type', 'Filters', 'Sections & columns', 'Preview', 'Output'];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export default function BuilderPage() {
  const { can } = useAuth();
  const cat = useCatalog();
  const invalidate = useInvalidate();
  const [params] = useSearchParams();
  const types = (cat.data ?? []).filter((t) => !t.hidden);
  const [step, setStep] = useState(1);
  const [typeKey, setTypeKey] = useState<string | null>(params.get('type'));
  const type: CatalogType | undefined = types.find((t) => t.key === typeKey && t.allowed);
  const [template, setTemplate] = useState<TemplateRow | null>(null);
  const [filters, setFilters] = useState<ReportFilters>(() => { try { return JSON.parse(params.get('f') ?? '{"period":"30d"}'); } catch { return { period: '30d' }; } });
  const [sections, setSections] = useState<string[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [saving, setSaving] = useState(false);

  const templates = useResourceList<TemplateRow>('report_templates', { filters: typeKey ? { report_type: [typeKey] } : {}, sort: 'name', pageSize: 100 }, { enabled: !!typeKey });

  // Reset sections/columns to defaults (or the template) whenever the type or template changes.
  useEffect(() => {
    if (!type) return;
    setSections(template?.sections?.length ? template.sections.filter((s) => type.sections.some((x) => x.key === s)) : type.sections.map((s) => s.key));
    setColumns(template?.columns?.length ? template.columns.filter((c) => type.columns.some((x) => x.key === c)) : type.defaultColumns);
    setTitle(template?.name ?? type.name);
    setTplName(template && !template.is_system ? template.name : `${template?.name ?? type.name} (custom)`);
    setTplDesc(template?.description ?? '');
  }, [type?.key, template?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Preselect the template passed in the URL.
  useEffect(() => {
    const tpl = params.get('tpl');
    if (tpl && templates.data && !template) { const t = templates.data.data.find((x) => x.id === tpl); if (t) { setTemplate(t); setFilters({ period: '30d', ...(t.filters ?? {}) }); } }
  }, [templates.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const mainKey = type ? type.sections.find((s) => s.key.startsWith('table:'))?.key : undefined;
  const req = useMemo<ReportRequest | null>(() => (type ? { reportType: type.key, filters: cleanFilters(filters), sections, columns, title: title.trim() || type.name } : null), [type, filters, sections, columns, title]);
  const preview = usePreview(req, step === 4);
  const baseline = template ? { s: template.sections?.length ? template.sections : type?.sections.map((s) => s.key), c: template.columns?.length ? template.columns : type?.defaultColumns } : { s: type?.sections.map((s) => s.key), c: type?.defaultColumns };
  const layoutChanged = !same(sections, baseline.s) || !same(columns, baseline.c);
  const ownTemplate = !!template && !template.is_system;

  const pickType = (k: string) => { if (k !== typeKey) { setTypeKey(k); setTemplate(null); setFilters({ period: '30d' }); } };
  const pickTemplate = (t: TemplateRow | null) => { setTemplate(t); setFilters({ period: '30d', ...(t?.filters ?? {}) }); };
  const moveCol = (i: number, dir: -1 | 1) => { const j = i + dir; if (j < 0 || j >= columns.length) return; const n = [...columns]; [n[i], n[j]] = [n[j], n[i]]; setColumns(n); };

  const saveTemplate = async (mode: 'update' | 'new') => {
    if (!type) return;
    if (!tplName.trim()) { toast.error('Give the template a name'); return; }
    setSaving(true);
    const values = { name: tplName.trim(), report_type: type.key, description: tplDesc || null, filters: cleanFilters(filters), sections, columns };
    try {
      const res = mode === 'update' && template ? await patch<{ data: TemplateRow }>(`/r/report_templates/${template.id}`, values) : await post<{ data: TemplateRow }>('/r/report_templates', values);
      toast.success(mode === 'update' ? 'Template updated' : 'Template saved');
      invalidate('report_templates');
      setTemplate(res.data);
    } catch (e) { toast.error(errorMessage(e)); }
    finally { setSaving(false); }
  };

  if (cat.isLoading) return <PageSkeleton />;
  if (cat.isError) return <Page title="Standard Report Builder"><ErrorState error={cat.error} onRetry={() => cat.refetch()} /></Page>;

  const canNext = step === 1 ? !!type : step === 3 ? sections.length > 0 && (!mainKey || !sections.includes(mainKey) || columns.length > 0) : true;
  return (
    <Page title="Standard Report Builder" description="Tailor a standard report in five steps. The preview and the generated PDF, Excel, Word and HTML files use exactly the same filters, sections and dataset."
      actions={<Button variant="outline" asChild><Link to="/reports/custom/new">Build from any data source</Link></Button>}>
      <Card>
        <CardContent className="p-0">
          <Stepper value={step} onValueChange={(s) => { if (s === 1 || type) setStep(s); }} indicators={{ completed: <Check className="size-3.5" /> }} className="flex flex-col">
            <StepperNav className="px-3 sm:px-5 py-4 border-b border-border gap-1 overflow-x-auto">
              {STEPS.map((s, i) => (
                <StepperItem key={s} step={i + 1} disabled={i > 0 && !type} className="relative">
                  <StepperTrigger className="flex items-center gap-2 rounded-md px-1.5 py-1 shrink-0">
                    <StepperIndicator>{i + 1}</StepperIndicator>
                    <StepperTitle className="text-[0.8125rem] whitespace-nowrap group-data-[state=inactive]/step:text-muted-foreground">{s}</StepperTitle>
                  </StepperTrigger>
                  {i < STEPS.length - 1 && <StepperSeparator className="mx-2 min-w-6 group-data-[state=completed]/step:bg-primary" />}
                </StepperItem>
              ))}
            </StepperNav>
            <StepperPanel className="p-3 sm:p-5 min-h-[420px]">
              {/* 1. Type / template */}
              <StepperContent value={1}>
                <div className="flex flex-col gap-6">
                  <fieldset>
                    <legend className="text-sm font-medium mb-3">Choose a report type</legend>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="Report type">
                      {types.map((t) => {
                        const Icon = TYPE_ICON[t.key] ?? FileText;
                        const on = t.key === typeKey;
                        return (
                          <button key={t.key} type="button" role="radio" aria-checked={on} disabled={!t.allowed} onClick={() => pickType(t.key)}
                            className={cn('flex items-start gap-3 rounded-lg border p-3 text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed', on ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border hover:border-primary/40')}>
                            <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-md [&_svg]:size-4', on ? 'bg-primary text-primary-foreground' : 'bg-accent text-muted-foreground')}><Icon aria-hidden /></span>
                            <span className="min-w-0">
                              <span className="block text-[0.8125rem] font-medium text-mono">{t.name}</span>
                              <span className="block text-[0.6875rem] text-muted-foreground line-clamp-2">{t.allowed ? t.description : `Requires the “${t.permission}” permission`}</span>
                            </span>
                            {!t.allowed && <Lock className="size-3.5 text-muted-foreground ms-auto shrink-0" aria-hidden />}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                  {type && (
                    <fieldset>
                      <legend className="text-sm font-medium mb-1">Start from</legend>
                      <p className="text-xs text-muted-foreground mb-3">Templates store filters, sections and columns. System templates are read-only — save a copy to change them.</p>
                      {templates.isLoading ? <Skeleton className="h-16 ots-skeleton" /> : (
                        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="Template">
                          <button type="button" role="radio" aria-checked={!template} onClick={() => pickTemplate(null)}
                            className={cn('rounded-lg border p-3 text-left', !template ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40')}>
                            <span className="block text-[0.8125rem] font-medium">Standard layout</span>
                            <span className="block text-[0.6875rem] text-muted-foreground">All sections, default columns</span>
                          </button>
                          {(templates.data?.data ?? []).map((t) => (
                            <button key={t.id} type="button" role="radio" aria-checked={template?.id === t.id} onClick={() => pickTemplate(t)}
                              className={cn('rounded-lg border p-3 text-left', template?.id === t.id ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40')}>
                              <span className="flex items-center gap-2"><span className="text-[0.8125rem] font-medium truncate">{t.name}</span>{t.is_system && <Pill tone="neutral" icon={<Lock aria-hidden />}>System</Pill>}</span>
                              <span className="block text-[0.6875rem] text-muted-foreground truncate">{t.description || (t.created_by_name ? `By ${t.created_by_name}` : t.ref)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </fieldset>
                  )}
                </div>
              </StepperContent>

              {/* 2. Filters */}
              <StepperContent value={2}>
                {type && (type.filters.length ? (
                  <div className="max-w-3xl">
                    <ReportFiltersForm type={type} value={filters} onChange={setFilters} layout="grid" idPrefix="bld" />
                    <p className="text-xs text-muted-foreground mt-4">Your site scope always applies in addition to these filters.</p>
                  </div>
                ) : <p className="text-sm text-muted-foreground">This report has no filters; it reflects the current state for your scope.</p>)}
              </StepperContent>

              {/* 3. Sections & columns */}
              <StepperContent value={3}>
                {type && (
                  <div className="grid gap-8 lg:grid-cols-2">
                    <fieldset className="flex flex-col gap-2">
                      <legend className="text-sm font-medium mb-2">Sections</legend>
                      {type.sections.map((s) => (
                        <label key={s.key} className="flex items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-[0.8125rem] cursor-pointer has-[[data-state=checked]]:border-primary/40 has-[[data-state=checked]]:bg-primary/5">
                          <Checkbox checked={sections.includes(s.key)} onCheckedChange={(c) => setSections(c ? type.sections.map((x) => x.key).filter((k) => k === s.key || sections.includes(k)) : sections.filter((k) => k !== s.key))} />
                          {s.label}{s.key === mainKey && <span className="text-[0.6875rem] text-muted-foreground ms-auto">main table</span>}
                        </label>
                      ))}
                      <p className="text-[0.6875rem] text-muted-foreground">Scope, filters and data-source notes are always included.</p>
                      {!sections.length && <p className="text-xs text-danger">Select at least one section.</p>}
                    </fieldset>
                    <fieldset className={cn('flex flex-col gap-2', mainKey && !sections.includes(mainKey) && 'opacity-50 pointer-events-none')} aria-disabled={!!mainKey && !sections.includes(mainKey)}>
                      <legend className="text-sm font-medium mb-2">Main table columns ({columns.length} selected)</legend>
                      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border max-h-[26rem] overflow-y-auto">
                        {[...columns, ...type.columns.map((c) => c.key).filter((k) => !columns.includes(k))].map((k) => {
                          const c = type.columns.find((x) => x.key === k)!;
                          const i = columns.indexOf(k);
                          return (
                            <li key={k} className="flex items-center gap-2 px-3 py-1.5 text-[0.8125rem]">
                              <Checkbox id={`col-${k}`} checked={i >= 0} onCheckedChange={(v) => setColumns(v ? [...columns, k] : columns.filter((x) => x !== k))} />
                              <label htmlFor={`col-${k}`} className="flex-1 truncate">{c.label}</label>
                              {i >= 0 && <>
                                <Button variant="ghost" mode="icon" size="sm" disabled={i === 0} onClick={() => moveCol(i, -1)} aria-label={`Move ${c.label} up`}><ArrowUp className="size-3.5" /></Button>
                                <Button variant="ghost" mode="icon" size="sm" disabled={i === columns.length - 1} onClick={() => moveCol(i, 1)} aria-label={`Move ${c.label} down`}><ArrowDown className="size-3.5" /></Button>
                              </>}
                            </li>
                          );
                        })}
                      </ul>
                      <div className="flex gap-2">
                        <Button variant="ghost" size="sm" onClick={() => setColumns(type.defaultColumns)}>Reset to default</Button>
                        <Button variant="ghost" size="sm" onClick={() => setColumns(type.columns.map((c) => c.key))}>Select all</Button>
                      </div>
                      <p className="text-[0.6875rem] text-muted-foreground">More than six columns renders the PDF in landscape. Excel always contains the selected columns for every row.</p>
                    </fieldset>
                  </div>
                )}
              </StepperContent>

              {/* 4. Preview */}
              <StepperContent value={4}>
                {preview.isError && !preview.data ? <ErrorState error={preview.error} onRetry={() => preview.refetch()} />
                  : !preview.data ? <Skeleton className="h-[460px] w-full rounded-xl ots-skeleton" aria-label="Building preview" />
                  : (
                    <div className={cn('flex flex-col gap-2 transition-opacity', preview.isFetching && 'opacity-60')}>
                      <p className="text-xs text-muted-foreground">{preview.data.rowCount.toLocaleString()} records in the dataset · tables are shortened in the preview.</p>
                      <ReportDocument doc={preview.data.doc} />
                    </div>
                  )}
              </StepperContent>

              {/* 5. Output */}
              <StepperContent value={5}>
                {type && req && (
                  <div className="grid gap-6 lg:grid-cols-3">
                    <section className="rounded-lg border border-border p-4 flex flex-col gap-3" aria-labelledby="out-gen">
                      <h3 id="out-gen" className="text-sm font-semibold">Generate now</h3>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="out-title">Report title</Label>
                        <Input id="out-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
                      </div>
                      <div className="flex flex-wrap gap-2"><GenerateButtons req={req} canExport={type.canExport} size="sm" /></div>
                      <p className="text-[0.6875rem] text-muted-foreground">Runs in the background with your permissions at generation time. You’ll be notified when files are ready; links expire after 7 days.</p>
                    </section>
                    <section className="rounded-lg border border-border p-4 flex flex-col gap-3" aria-labelledby="out-tpl">
                      <h3 id="out-tpl" className="text-sm font-semibold">Save as template</h3>
                      {!can('reports:write') ? <p className="text-xs text-muted-foreground">Saving templates requires the Reports “Create & edit” permission.</p> : (
                        <>
                          <div className="flex flex-col gap-1.5"><Label htmlFor="tpl-name">Template name</Label><Input id="tpl-name" value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={120} /></div>
                          <div className="flex flex-col gap-1.5"><Label htmlFor="tpl-desc">Description</Label><Textarea id="tpl-desc" rows={2} value={tplDesc} onChange={(e) => setTplDesc(e.target.value)} /></div>
                          <div className="flex flex-wrap gap-2">
                            {ownTemplate && <Button size="sm" onClick={() => saveTemplate('update')} disabled={saving}><Save className="size-3.5" />Update “{template!.name}”</Button>}
                            <Button size="sm" variant={ownTemplate ? 'outline' : 'primary'} onClick={() => saveTemplate('new')} disabled={saving}>
                              {template?.is_system ? <><Copy className="size-3.5" />Save a copy</> : <><Save className="size-3.5" />Save as new template</>}
                            </Button>
                          </div>
                          {template?.is_system && <p className="text-[0.6875rem] text-muted-foreground">“{template.name}” is a system template and cannot be changed.</p>}
                        </>
                      )}
                    </section>
                    <section className="rounded-lg border border-border p-4 flex flex-col gap-3" aria-labelledby="out-sch">
                      <h3 id="out-sch" className="text-sm font-semibold">Schedule</h3>
                      <p className="text-xs text-muted-foreground">Email this report on a recurring schedule. Schedules use the filters below and a template for sections and columns.</p>
                      {!can('reports:write') || !type.canExport ? <p className="text-xs text-muted-foreground">Scheduling requires the Reports “Create & edit” and “Export” permissions.</p>
                        : layoutChanged ? (
                          <Tooltip>
                            <TooltipTrigger asChild><span tabIndex={0} className="self-start"><Button size="sm" variant="outline" disabled><CalendarClock className="size-3.5" />Schedule…</Button></span></TooltipTrigger>
                            <TooltipContent>Save your sections and columns as a template first, so every scheduled run uses them.</TooltipContent>
                          </Tooltip>
                        ) : <Button size="sm" variant="outline" className="self-start" asChild><Link to={`/reports/scheduled/new?type=${type.key}${template ? `&tpl=${template.id}` : ''}&name=${encodeURIComponent(title || type.name)}&f=${encodeURIComponent(JSON.stringify(cleanFilters(filters)))}`}><CalendarClock className="size-3.5" />Schedule…</Link></Button>}
                      {layoutChanged && can('reports:write') && <p className="text-[0.6875rem] text-warning">Sections or columns differ from the {template ? 'selected template' : 'standard layout'} — save a template first.</p>}
                    </section>
                  </div>
                )}
              </StepperContent>
            </StepperPanel>
            <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
              <Button variant="outline" onClick={() => setStep((s) => Math.max(1, s - 1))} disabled={step === 1}><ArrowLeft className="size-4" />Back</Button>
              <span className="text-xs text-muted-foreground" aria-live="polite">Step {step} of {STEPS.length}: {STEPS[step - 1]}</span>
              {step < STEPS.length ? <Button onClick={() => setStep((s) => s + 1)} disabled={!canNext}>Next<ArrowRight className="size-4" /></Button> : <span className="w-20" />}
            </div>
          </Stepper>
        </CardContent>
      </Card>
    </Page>
  );
}
