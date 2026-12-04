import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ImageUp, Palette, Plus, SlidersHorizontal, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { del, errorMessage, get, patch, put } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ErrorState, PageSkeleton } from '@/components/app/states';
import { DemoBadge } from '@/components/app/status';
import { ImageInput, type ImageInputFiles } from '@/components/image-input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DraftBar, ReadOnlyNotice, SettingRow, SettingsCard, useHashScroll, useSettingForm } from './settings-kit';

interface Contact { role: string; name: string; email?: string; phone?: string }
interface OrgDoc {
  id: string; name: string; slug: string; is_demo: boolean; timezone: string; locale: string; date_format: string; contacts: Contact[];
  branding: { productName?: string; primaryColor?: string; accentColor?: string; logoUrl?: string }; updated_at: string;
}

export const TIMEZONES: string[] = (() => {
  try { return (Intl as any).supportedValuesOf('timeZone') as string[]; } catch { return ['UTC', 'Europe/London', 'Europe/Berlin', 'Africa/Johannesburg', 'Africa/Lusaka', 'America/New_York', 'America/Chicago', 'Asia/Singapore', 'Australia/Sydney']; }
})();
const LOCALES = [['en-GB', 'English (United Kingdom)'], ['en-US', 'English (United States)'], ['en-AU', 'English (Australia)'], ['en-ZA', 'English (South Africa)'], ['en-IE', 'English (Ireland)'], ['en-CA', 'English (Canada)']];
const DATE_FORMATS = [['dd MMM yyyy', '20 Oct 2026'], ['MM/dd/yyyy', '10/20/2026'], ['yyyy-MM-dd', '2026-10-20 (ISO 8601)']];

export function TimezoneSelect({ id, value, onChange, disabled, allowEmpty }: { id?: string; value: string | null | undefined; onChange: (v: string | null) => void; disabled?: boolean; allowEmpty?: string }) {
  const [filter, setFilter] = useState('');
  const list = useMemo(() => TIMEZONES.filter((t) => t.toLowerCase().includes(filter.toLowerCase())).slice(0, 400), [filter]);
  return (
    <Select value={value ?? '__none'} onValueChange={(v) => onChange(v === '__none' ? null : v)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full"><SelectValue placeholder="Select timezone" /></SelectTrigger>
      <SelectContent>
        <div className="p-1.5"><Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter timezones…" aria-label="Filter timezones" onKeyDown={(e) => e.stopPropagation()} /></div>
        {allowEmpty && <SelectItem value="__none">{allowEmpty}</SelectItem>}
        {value && !list.includes(value) && <SelectItem value={value}>{value}</SelectItem>}
        {list.map((t) => <SelectItem key={t} value={t}>{t.replace(/_/g, ' ')}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

const hexOk = (v?: string) => !!v && /^#[0-9a-fA-F]{6}$/.test(v);

function ColourField({ id, label, value, onChange, disabled }: { id: string; label: string; value?: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <input type="color" aria-label={`${label} picker`} value={hexOk(value) ? value : '#1e4e8c'} onChange={(e) => onChange(e.target.value.toUpperCase())} disabled={disabled}
        className="h-8.5 w-10 cursor-pointer rounded-md border border-input bg-background p-1 disabled:cursor-not-allowed" />
      <Input id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className="w-32 font-mono uppercase" maxLength={7} disabled={disabled} aria-invalid={value ? !hexOk(value) : undefined} />
    </div>
  );
}

export default function OrganisationPage() {
  const qc = useQueryClient();
  const { can, refresh } = useAuth();
  const readOnly = !can('admin:admin');
  const orgQ = useQuery({ queryKey: ['admin', 'organisation'], queryFn: () => get<OrgDoc>('/admin/organisation') });
  const prefs = useSettingForm('default_preferences');
  const [draft, setDraft] = useState<OrgDoc | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { if (orgQ.data && !draft) setDraft(structuredClone(orgQ.data)); }, [orgQ.data, draft]);
  useHashScroll(!!draft);

  const pick = (o: OrgDoc) => ({ name: o.name, timezone: o.timezone, locale: o.locale, date_format: o.date_format, contacts: o.contacts ?? [],
    branding: { productName: o.branding?.productName ?? 'OT Security Operations', primaryColor: o.branding?.primaryColor ?? '', accentColor: o.branding?.accentColor ?? '' } });
  const dirty = !!draft && !!orgQ.data && JSON.stringify(pick(draft)) !== JSON.stringify(pick(orgQ.data));
  const save = useMutation({
    mutationFn: () => {
      const body = pick(draft!);
      const e: Record<string, string> = {};
      if (body.name.trim().length < 2) e.name = 'Enter the organisation name';
      if (body.branding.primaryColor && !hexOk(body.branding.primaryColor)) e.primaryColor = 'Use a hex colour such as #1E4E8C';
      if (body.branding.accentColor && !hexOk(body.branding.accentColor)) e.accentColor = 'Use a hex colour such as #0F766E';
      body.contacts.forEach((c, i) => { if (!c.role.trim() || !c.name.trim()) e[`contact${i}`] = 'Role and name are required'; });
      setErrors(e);
      if (Object.keys(e).length) throw new Error('Please correct the highlighted fields');
      return patch<OrgDoc>('/admin/organisation', { ...body, branding: Object.fromEntries(Object.entries(body.branding).filter(([, v]) => v)) });
    },
    onSuccess: async () => { toast.success('Organisation settings saved'); setDraft(null); await qc.invalidateQueries({ queryKey: ['admin'] }); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const logo = useMutation({
    mutationFn: (dataUrl: string | null) => (dataUrl ? put('/admin/organisation/logo', { dataUrl }) : del('/admin/organisation/logo')),
    onSuccess: (_r, v) => { toast.success(v ? 'Logo updated' : 'Logo removed'); qc.invalidateQueries({ queryKey: ['admin', 'organisation'] }); refresh(); setDraft(null); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (orgQ.isLoading || !draft) return orgQ.isError ? <Page title="Organisation Settings"><Card><ErrorState error={orgQ.error} onRetry={() => orgQ.refetch()} /></Card></Page> : <PageSkeleton />;
  const set = (p: Partial<OrgDoc>) => setDraft({ ...draft, ...p });
  const setBrand = (p: Partial<OrgDoc['branding']>) => setDraft({ ...draft, branding: { ...draft.branding, ...p } });
  const onLogo = (files: ImageInputFiles) => {
    const f = files[0];
    if (!f?.dataURL) return;
    if (f.file && f.file.size > 300 * 1024) { toast.error(`The logo is ${Math.round(f.file.size / 1024)} KB. The maximum is 300 KB.`); return; }
    if (!/^data:image\/(png|jpeg|svg\+xml);base64,/.test(f.dataURL)) { toast.error('Use a PNG, JPEG or SVG file'); return; }
    logo.mutate(f.dataURL);
  };
  const p = prefs.draft as any;

  return (
    <Page title="Organisation Settings" description="How your organisation is identified across the workspace, emails and reports."
      meta={draft.is_demo ? <DemoBadge label="Demonstration organisation" /> : null}>
      <ReadOnlyNotice show={readOnly} />
      <div className="grid gap-5 max-w-5xl">
        <SettingsCard title="Organisation profile" icon={<Building2 />} description="Shown in the header, emails and report title blocks." footer={`Last updated ${fmtDateTime(orgQ.data?.updated_at)}`}>
          <SettingRow id="org-name" label="Organisation name" htmlFor="org-name-i" error={errors.name}>
            <Input id="org-name-i" value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={120} disabled={readOnly} />
          </SettingRow>
          <SettingRow id="org-timezone" label="Timezone" help="Default for dates, schedules and maintenance windows. Users may override it in their preferences." htmlFor="org-tz">
            <TimezoneSelect id="org-tz" value={draft.timezone} onChange={(v) => v && set({ timezone: v })} disabled={readOnly} />
          </SettingRow>
          <SettingRow id="org-locale" label="Locale & date format" help="Number and date presentation. The interface is available in English only in this release.">
            <div className="grid gap-2 sm:grid-cols-2">
              <Select value={draft.locale} onValueChange={(v) => set({ locale: v })} disabled={readOnly}>
                <SelectTrigger aria-label="Locale"><SelectValue /></SelectTrigger>
                <SelectContent>{LOCALES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={draft.date_format} onValueChange={(v) => set({ date_format: v })} disabled={readOnly}>
                <SelectTrigger aria-label="Date format"><SelectValue /></SelectTrigger>
                <SelectContent>{DATE_FORMATS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </SettingRow>
        </SettingsCard>

        <SettingsCard title="Branding" icon={<Palette />} description="Configurable product name, logo and interface colours. Colours apply to every member at their next page load.">
          <SettingRow id="org-logo" label="Logo" help="PNG, JPEG or SVG up to 300 KB. SVG files containing scripts, event handlers or external references are rejected.">
            <ImageInput value={[]} onChange={onLogo} acceptType={['png', 'jpg', 'jpeg', 'svg']}>
              {({ onImageUpload, dragProps, isDragging }) => (
                <div className="flex flex-wrap items-center gap-4">
                  <div {...dragProps} className={`flex h-20 w-40 items-center justify-center rounded-lg border border-dashed ${isDragging ? 'border-primary bg-primary/5' : 'border-border bg-muted'}`}>
                    {draft.branding.logoUrl ? <img src={draft.branding.logoUrl} alt="Current organisation logo" className="max-h-14 max-w-32 object-contain" /> : <span className="text-xs text-muted-foreground">No logo</span>}
                  </div>
                  {!readOnly && (
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={onImageUpload} disabled={logo.isPending}><ImageUp className="size-3.5" />{draft.branding.logoUrl ? 'Replace' : 'Upload'}</Button>
                      {draft.branding.logoUrl && <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={() => logo.mutate(null)} disabled={logo.isPending}><Trash2 className="size-3.5" />Remove</Button>}
                    </div>
                  )}
                </div>
              )}
            </ImageInput>
          </SettingRow>
          <SettingRow id="org-branding" label="Product name & colours" help="The product name replaces “OT Security Operations” in titles, emails and the authenticator app label." error={errors.primaryColor ?? errors.accentColor}>
            <div className="flex flex-col gap-3">
              <Input aria-label="Product name" value={draft.branding.productName ?? ''} onChange={(e) => setBrand({ productName: e.target.value })} maxLength={60} disabled={readOnly} />
              <div className="flex flex-wrap gap-4">
                <div className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">Primary colour</span><ColourField id="brand-primary" label="Primary colour" value={draft.branding.primaryColor} onChange={(v) => setBrand({ primaryColor: v })} disabled={readOnly} /></div>
                <div className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">Accent colour</span><ColourField id="brand-accent" label="Accent colour" value={draft.branding.accentColor} onChange={(v) => setBrand({ accentColor: v })} disabled={readOnly} /></div>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-border p-3" aria-label="Preview">
                <span className="size-6 rounded-md" style={{ background: hexOk(draft.branding.primaryColor) ? draft.branding.primaryColor : 'var(--brand)' }} aria-hidden />
                <span className="size-6 rounded-md" style={{ background: hexOk(draft.branding.accentColor) ? draft.branding.accentColor : 'var(--brand-accent)' }} aria-hidden />
                <span className="text-sm font-semibold" style={{ color: hexOk(draft.branding.primaryColor) ? draft.branding.primaryColor : undefined }}>{draft.branding.productName || 'OT Security Operations'}</span>
                <span className="text-xs text-muted-foreground ms-auto">Preview</span>
              </div>
            </div>
          </SettingRow>
        </SettingsCard>

        <SettingsCard id="org-contacts" title="Business contacts" icon={<Users />} description="Escalation contacts shown to members in Help & Support and used in incident communications."
          actions={!readOnly && <Button size="sm" variant="outline" onClick={() => set({ contacts: [...(draft.contacts ?? []), { role: '', name: '', email: '', phone: '' }] })} disabled={(draft.contacts?.length ?? 0) >= 20}><Plus className="size-3.5" />Add contact</Button>}>
          {(draft.contacts ?? []).length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">No contacts recorded. Add the security officer, plant operations lead and an out-of-hours escalation contact.</p>
          ) : (
            <ul className="divide-y divide-border">
              {draft.contacts.map((c, i) => {
                const up = (x: Partial<Contact>) => set({ contacts: draft.contacts.map((y, j) => (j === i ? { ...y, ...x } : y)) });
                return (
                  <li key={i} className="grid gap-2 px-5 py-3 sm:grid-cols-[1fr_1fr_1.2fr_1fr_auto] sm:items-start">
                    <Input aria-label={`Contact ${i + 1} role`} placeholder="Role, e.g. CISO" value={c.role} onChange={(e) => up({ role: e.target.value })} disabled={readOnly} />
                    <Input aria-label={`Contact ${i + 1} name`} placeholder="Name" value={c.name} onChange={(e) => up({ name: e.target.value })} disabled={readOnly} />
                    <Input aria-label={`Contact ${i + 1} email`} placeholder="Email" type="email" value={c.email ?? ''} onChange={(e) => up({ email: e.target.value })} disabled={readOnly} />
                    <Input aria-label={`Contact ${i + 1} phone`} placeholder="Phone" value={c.phone ?? ''} onChange={(e) => up({ phone: e.target.value })} disabled={readOnly} />
                    {!readOnly && <Button variant="ghost" mode="icon" size="sm" aria-label={`Remove contact ${i + 1}`} onClick={() => set({ contacts: draft.contacts.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></Button>}
                    {errors[`contact${i}`] && <p className="text-xs text-danger sm:col-span-5">{errors[`contact${i}`]}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </SettingsCard>

        <SettingsCard id="org-defaults" title="Default user preferences" icon={<SlidersHorizontal />} description="Applied to members who have not chosen their own. Members can change these in Preferences."
          actions={prefs.dirty && <Button size="sm" onClick={prefs.save} disabled={prefs.saving || prefs.readOnly}>{prefs.saving ? 'Saving…' : 'Save defaults'}</Button>}>
          {prefs.ready && (
            <>
              <SettingRow label="Theme" htmlFor="dp-theme">
                <Select value={p.theme} onValueChange={(v) => prefs.set('theme', v)} disabled={prefs.readOnly}>
                  <SelectTrigger id="dp-theme"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="system">Follow device</SelectItem><SelectItem value="light">Light</SelectItem><SelectItem value="dark">Dark</SelectItem></SelectContent>
                </Select>
              </SettingRow>
              <SettingRow label="Table density" htmlFor="dp-density">
                <Select value={p.density} onValueChange={(v) => prefs.set('density', v)} disabled={prefs.readOnly}>
                  <SelectTrigger id="dp-density"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="comfortable">Comfortable</SelectItem><SelectItem value="compact">Compact</SelectItem></SelectContent>
                </Select>
              </SettingRow>
              <SettingRow label="Reduced motion" htmlFor="dp-motion">
                <Select value={p.reducedMotion} onValueChange={(v) => prefs.set('reducedMotion', v)} disabled={prefs.readOnly}>
                  <SelectTrigger id="dp-motion"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="system">Follow device</SelectItem><SelectItem value="on">Always reduce</SelectItem><SelectItem value="off">Full animation</SelectItem></SelectContent>
                </Select>
              </SettingRow>
              <SettingRow label="Default dashboard" htmlFor="dp-dash">
                <Select value={p.defaultDashboard} onValueChange={(v) => prefs.set('defaultDashboard', v)} disabled={prefs.readOnly}>
                  <SelectTrigger id="dp-dash"><SelectValue /></SelectTrigger>
                  <SelectContent>{DASHBOARD_PRESETS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </SettingRow>
            </>
          )}
        </SettingsCard>
      </div>
      <DraftBar dirty={dirty} saving={save.isPending} readOnly={readOnly} onSave={() => save.mutate()} onReset={() => { setDraft(structuredClone(orgQ.data!)); setErrors({}); }} lastSaved={orgQ.data?.updated_at} />
    </Page>
  );
}

export const DASHBOARD_PRESETS: [string, string][] = [['operations', 'Operations'], ['executive', 'Executive'], ['vulnerability', 'Vulnerability management'], ['compliance', 'Compliance'], ['site', 'Site / plant']];
