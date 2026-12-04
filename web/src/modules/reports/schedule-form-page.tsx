import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { useRecord, useSaveRecord } from '@/hooks/use-resource';
import { FormPage, FormSection } from '@/components/app/form-page';
import { RefSelect } from '@/components/app/pickers';
import { ErrorState, ForbiddenState, PageSkeleton } from '@/components/app/states';
import { Page } from '@/components/app/page';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { FormatPicker } from './format-picker';
import { ReportFiltersForm } from './report-filters';
import type { CatalogType, ExportFormat, ReportFilters, ScheduleRow } from './types';
import { cleanFilters, useCatalog } from './use-reports';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const CUSTOM_TYPE = 'custom';
export const describeFrequency = (s: Pick<ScheduleRow, 'frequency' | 'day_of_week' | 'day_of_month' | 'time_of_day' | 'timezone'>) =>
  `${s.frequency === 'daily' ? 'Daily' : s.frequency === 'weekly' ? `Weekly on ${DAYS[s.day_of_week ?? 1]}` : `Monthly on day ${Math.min(s.day_of_month ?? 1, 28)}`} at ${s.time_of_day} (${s.timezone})`;

function timezones(current: string) {
  let list: string[] = [];
  try { list = (Intl as any).supportedValuesOf?.('timeZone') ?? []; } catch { /* older browsers */ }
  if (!list.includes(current)) list = [current, ...list];
  if (!list.includes('UTC')) list = ['UTC', ...list];
  return list;
}

interface Values {
  name: string; report_type?: string; template_id: string | null; filters: ReportFilters; frequency: 'daily' | 'weekly' | 'monthly';
  day_of_week: number; day_of_month: number; time_of_day: string; timezone: string; formats: ExportFormat[]; link_expiry_days: number;
}

const parse = <T,>(s: string | null, fb: T): T => { if (!s) return fb; try { return JSON.parse(s) as T; } catch { return fb; } };

/** Create / edit a scheduled report as a full page (replaces the former modal dialog). */
export default function ScheduleFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { org, user, can } = useAuth();
  const cat = useCatalog();
  const rec = useRecord<ScheduleRow>('report_schedules', id);
  const types = (cat.data ?? []).filter((t) => !t.hidden && t.canExport);
  const tz = org?.timezone ?? 'UTC';
  const [v, setV] = useState<Values | null>(null);
  const [recipientsText, setRecipientsText] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const save = useSaveRecord('report_schedules', { onSuccess: () => navigate('/reports/scheduled') });

  // Initialise once from the record (edit) or the URL (create from a report / builder / custom report).
  useEffect(() => {
    if (v || cat.isLoading || (id && !rec.data)) return;
    if (id && rec.data) {
      const r = rec.data.data;
      setV({ name: r.name, report_type: r.report_type, template_id: r.template_id, filters: r.filters ?? {}, frequency: r.frequency, day_of_week: r.day_of_week ?? 1, day_of_month: r.day_of_month ?? 1,
        time_of_day: r.time_of_day, timezone: r.timezone, formats: (r.formats ?? ['pdf']) as ExportFormat[], link_expiry_days: r.link_expiry_days ?? 7 });
      setRecipientsText((r.recipients ?? []).join(', '));
      return;
    }
    const type = params.get('type') ?? types[0]?.key;
    const typeName = type === CUSTOM_TYPE ? params.get('name') ?? 'Custom report' : types.find((t) => t.key === type)?.name ?? 'Report';
    setV({ name: `${params.get('name') ?? typeName} — weekly`, report_type: type, template_id: params.get('tpl'), filters: parse(params.get('f'), { period: '30d' }),
      frequency: 'weekly', day_of_week: 1, day_of_month: 1, time_of_day: '07:00', timezone: tz, formats: ['pdf'], link_expiry_days: 7 });
    setRecipientsText(user?.email ?? '');
  }, [id, rec.data, cat.isLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  const tzs = useMemo(() => timezones(v?.timezone ?? tz), [v?.timezone, tz]);
  if (!can('reports:write')) return <Page title="Scheduled report"><ForbiddenState message="Creating and changing schedules requires the Reports “Create & edit” permission." /></Page>;
  if (id && rec.isError) return <Page title="Scheduled report"><ErrorState error={rec.error} onRetry={() => rec.refetch()} /></Page>;
  if (!v) return <PageSkeleton />;

  const isCustom = v.report_type === CUSTOM_TYPE;
  const type: CatalogType | undefined = types.find((t) => t.key === v.report_type);
  const set = <K extends keyof Values>(k: K, val: Values[K]) => setV((x) => (x ? { ...x, [k]: val } : x));

  const submit = async () => {
    const recipients = recipientsText.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
    const errs: Record<string, string> = {};
    if (!v.name.trim()) errs.name = 'Name is required';
    if (!isCustom && !type) errs.report_type = 'Choose a report type you are allowed to generate';
    if (isCustom && !v.template_id) errs.template_id = 'Choose one of your saved custom reports';
    if (!v.formats.length) errs.formats = 'Choose at least one format';
    const bad = recipients.filter((r) => !EMAIL.test(r));
    if (bad.length) errs.recipients = `Not a valid email address: ${bad.join(', ')}`;
    if (!/^\d{2}:\d{2}$/.test(v.time_of_day)) errs.time_of_day = 'Use HH:MM';
    setErrors(errs); setFormError(null);
    if (Object.keys(errs).length) { setFormError('Please correct the highlighted fields.'); return; }
    const values = {
      name: v.name.trim(), report_type: v.report_type, template_id: v.template_id ?? null, filters: isCustom ? {} : cleanFilters(v.filters), frequency: v.frequency,
      day_of_week: v.frequency === 'weekly' ? v.day_of_week : null, day_of_month: v.frequency === 'monthly' ? v.day_of_month : null,
      time_of_day: v.time_of_day, timezone: v.timezone, formats: v.formats, recipients, link_expiry_days: v.link_expiry_days,
    };
    try { await save.mutateAsync({ id, values }); }
    catch (err) {
      if (err instanceof ApiError) {
        const fe = err.fieldErrors;
        if (Object.keys(fe).length) setErrors(fe);
        else if (/recipient/i.test(err.message)) setErrors({ recipients: err.message });
        setFormError(err.message);
      }
    }
  };
  const err = (k: string) => (errors[k] ? <p id={`sch-${k}-err`} className="text-xs text-danger">{errors[k]}</p> : null);

  return (
    <FormPage title={id ? 'Edit scheduled report' : 'Schedule a report'} backTo="/reports/scheduled" crumbs={[{ title: 'Scheduled Reports', path: '/reports/scheduled' }, { title: id ? 'Edit' : 'New' }]}
      description="Runs with the owner’s permissions at the time of each run. If access is lost the schedule is marked failing and the owner is notified. Recipients receive an expiring download link (small reports are also attached)."
      onSubmit={submit} busy={save.isPending} error={formError} submitLabel={id ? 'Save changes' : 'Create schedule'}
      aside={
        <FormSection title="Summary">
          <dl className="text-xs flex flex-col gap-2">
            <div><dt className="text-muted-foreground">Report</dt><dd className="font-medium">{isCustom ? 'Custom report' : type?.name ?? '—'}</dd></div>
            <div><dt className="text-muted-foreground">Runs</dt><dd className="font-medium">{describeFrequency(v)}</dd></div>
            <div><dt className="text-muted-foreground">Formats</dt><dd className="font-medium uppercase">{v.formats.join(' + ') || '—'}</dd></div>
            <div><dt className="text-muted-foreground">Link expiry</dt><dd className="font-medium">{v.link_expiry_days} day(s)</dd></div>
          </dl>
        </FormSection>
      }>
      <FormSection title="Report" description="A standard report with filters, or one of your saved custom reports.">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="sch-name">Name<span className="text-danger ms-0.5" aria-hidden>*</span></Label>
            <Input id="sch-name" value={v.name} onChange={(e) => set('name', e.target.value)} maxLength={120} aria-invalid={!!errors.name} aria-describedby={errors.name ? 'sch-name-err' : undefined} />
            {err('name')}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sch-type">Report type<span className="text-danger ms-0.5" aria-hidden>*</span></Label>
            <Select value={v.report_type ?? ''} onValueChange={(t) => setV((x) => (x ? { ...x, report_type: t, template_id: null, filters: { period: '30d' } } : x))} disabled={!!id}>
              <SelectTrigger id="sch-type"><SelectValue placeholder="Choose a report" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={CUSTOM_TYPE}>Custom report (saved)</SelectItem>
                {types.map((t) => <SelectItem key={t.key} value={t.key}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {err('report_type')}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sch-tpl">{isCustom ? <>Custom report<span className="text-danger ms-0.5" aria-hidden>*</span></> : 'Template (optional)'}</Label>
            <RefSelect key={v.report_type} id="sch-tpl" resource="report_templates" value={v.template_id ?? null} onChange={(tid) => set('template_id', tid)}
              filters={v.report_type ? { report_type: [v.report_type] } : undefined} placeholder={isCustom ? 'Choose a custom report' : 'Standard sections'} />
            {err('template_id')}
            <p className="text-[0.6875rem] text-muted-foreground">
              {isCustom ? <>The custom report supplies its data source, columns, filters and chart. <Link className="text-primary hover:underline" to="/reports/custom/new">Create one</Link>.</> : 'A template supplies sections and columns; filters below take precedence.'}
            </p>
          </div>
        </div>
      </FormSection>

      {!isCustom && type && type.filters.length > 0 && (
        <FormSection title="Filters" description="Your site scope always applies in addition to these filters.">
          <ReportFiltersForm type={type} value={v.filters} onChange={(f) => set('filters', f)} layout="grid" idPrefix="sch" />
        </FormSection>
      )}

      <FormSection title="When" description="Runs are calculated in the chosen timezone.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sch-freq">Frequency</Label>
            <Select value={v.frequency} onValueChange={(f) => set('frequency', f as Values['frequency'])}>
              <SelectTrigger id="sch-freq"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="daily">Daily</SelectItem><SelectItem value="weekly">Weekly</SelectItem><SelectItem value="monthly">Monthly</SelectItem></SelectContent>
            </Select>
          </div>
          {v.frequency === 'weekly' && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sch-dow">Day</Label>
              <Select value={String(v.day_of_week)} onValueChange={(d) => set('day_of_week', Number(d))}>
                <SelectTrigger id="sch-dow"><SelectValue /></SelectTrigger>
                <SelectContent>{[1, 2, 3, 4, 5, 6, 0].map((d) => <SelectItem key={d} value={String(d)}>{DAYS[d]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {v.frequency === 'monthly' && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sch-dom">Day of month</Label>
              <Input id="sch-dom" type="number" min={1} max={28} value={v.day_of_month} onChange={(e) => set('day_of_month', Math.max(1, Math.min(28, Number(e.target.value) || 1)))} />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sch-time">Time</Label>
            <Input id="sch-time" type="time" value={v.time_of_day} onChange={(e) => set('time_of_day', e.target.value)} aria-invalid={!!errors.time_of_day} />
            {err('time_of_day')}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sch-tz">Timezone</Label>
            <Select value={v.timezone} onValueChange={(z) => set('timezone', z)}>
              <SelectTrigger id="sch-tz"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-72">{tzs.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        {v.frequency === 'monthly' && <p className="mt-3 text-[0.6875rem] text-muted-foreground">Days 29–31 are not offered so the report runs every month.</p>}
      </FormSection>

      <FormSection title="Delivery">
        <div className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium mb-1.5">Formats</legend>
            <FormatPicker value={v.formats} onChange={(f) => set('formats', f)} />
            {err('formats')}
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sch-rec">Recipients</Label>
            <Textarea id="sch-rec" rows={2} value={recipientsText} onChange={(e) => setRecipientsText(e.target.value)} placeholder="name@company.com, other@company.com"
              aria-invalid={!!errors.recipients} aria-describedby={errors.recipients ? 'sch-recipients-err' : 'sch-rec-help'} />
            {errors.recipients ? err('recipients') : <p id="sch-rec-help" className="text-[0.6875rem] text-muted-foreground">Checked against the organisation’s allowed recipient domains when saved. Downloads require sign-in and are re-authorised.</p>}
          </div>
          <div className="flex flex-col gap-1.5 max-w-48">
            <Label htmlFor="sch-exp">Link expiry (days)</Label>
            <Input id="sch-exp" type="number" min={1} max={30} value={v.link_expiry_days} onChange={(e) => set('link_expiry_days', Math.max(1, Math.min(30, Number(e.target.value) || 7)))} />
          </div>
        </div>
      </FormSection>
    </FormPage>
  );
}
