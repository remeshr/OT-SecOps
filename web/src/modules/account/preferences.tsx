import { Check, Monitor, Moon, Palette, Sun, Table2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useAuth, type Preferences } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { SiteSelectInline } from '@/components/app/pickers';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SettingRow, SettingsCard } from '../admin/settings-kit';
import { DASHBOARD_PRESETS, TimezoneSelect } from '../admin/organisation';

const THEMES: { v: NonNullable<Preferences['theme']>; label: string; icon: React.ReactNode }[] = [
  { v: 'light', label: 'Light', icon: <Sun className="size-4" /> }, { v: 'dark', label: 'Dark', icon: <Moon className="size-4" /> }, { v: 'system', label: 'Follow device', icon: <Monitor className="size-4" /> },
];

export default function PreferencesPage() {
  const { prefs, savePrefs, org, sites, user } = useAuth();
  const save = (p: Partial<Preferences>) => { savePrefs(p).then(() => toast.success('Preference saved', { id: 'pref-saved' })); };
  return (
    <Page title="Preferences" description="Personal display settings. They follow you on every device and are saved as soon as you change them.">
      <div className="grid gap-5 max-w-4xl">
        <SettingsCard title="Appearance" icon={<Palette />}>
          <SettingRow label="Theme" help="Dark mode is designed for control-room use.">
            <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2">
              {THEMES.map((t) => {
                const active = (prefs.theme ?? 'system') === t.v;
                return (
                  <button key={t.v} type="button" role="radio" aria-checked={active} onClick={() => save({ theme: t.v })}
                    className={cn('flex flex-col items-center gap-1.5 rounded-lg border p-3 text-sm transition-colors', active ? 'border-primary bg-primary/5 text-primary' : 'border-border hover:bg-accent')}>
                    {t.icon}{t.label}{active && <Check className="size-3.5" aria-hidden />}
                  </button>
                );
              })}
            </div>
          </SettingRow>
          <SettingRow label="Reduced motion" htmlFor="pr-motion" help="Turns off entrance animations and chart transitions.">
            <Select value={prefs.reducedMotion ?? 'system'} onValueChange={(v) => save({ reducedMotion: v as Preferences['reducedMotion'] })}>
              <SelectTrigger id="pr-motion"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="system">Follow device setting</SelectItem><SelectItem value="on">Always reduce motion</SelectItem><SelectItem value="off">Full animation</SelectItem></SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label="Language" htmlFor="pr-lang" help="Only English is available in this release.">
            <Select value="en" disabled><SelectTrigger id="pr-lang"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="en">English</SelectItem></SelectContent></Select>
          </SettingRow>
        </SettingsCard>
        <SettingsCard title="Dates & time" icon={<Monitor />}>
          <SettingRow label="Timezone" htmlFor="pr-tz" help={`Dates are shown in this zone. Default: your profile timezone or the organisation’s (${org?.timezone ?? 'UTC'}).`}>
            <TimezoneSelect id="pr-tz" value={prefs.timezone ?? null} onChange={(v) => save({ timezone: (v ?? null) as any })} allowEmpty={`Default (${user?.timezone ?? org?.timezone ?? 'UTC'})`} />
          </SettingRow>
          <SettingRow label="Date format" htmlFor="pr-df">
            <Select value={prefs.dateFormat ?? '__org'} onValueChange={(v) => save({ dateFormat: (v === '__org' ? null : v) as any })}>
              <SelectTrigger id="pr-df"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="__org">Organisation default ({org?.date_format})</SelectItem><SelectItem value="dd MMM yyyy">20 Oct 2026</SelectItem><SelectItem value="MM/dd/yyyy">10/20/2026</SelectItem><SelectItem value="yyyy-MM-dd">2026-10-20</SelectItem></SelectContent>
            </Select>
          </SettingRow>
        </SettingsCard>
        <SettingsCard title="Workspace" icon={<Table2 />}>
          <SettingRow label="Table density" htmlFor="pr-density">
            <Select value={prefs.density ?? 'comfortable'} onValueChange={(v) => save({ density: v as Preferences['density'] })}>
              <SelectTrigger id="pr-density"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="comfortable">Comfortable</SelectItem><SelectItem value="compact">Compact</SelectItem></SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label="Default dashboard" htmlFor="pr-dash">
            <Select value={prefs.defaultDashboard ?? 'operations'} onValueChange={(v) => save({ defaultDashboard: v })}>
              <SelectTrigger id="pr-dash"><SelectValue /></SelectTrigger>
              <SelectContent>{DASHBOARD_PRESETS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label="Default site" help="Applied when you sign in. You can switch site scope at any time from the header.">
            <SiteSelectInline className="w-full" value={prefs.defaultSite ?? null} onChange={(v) => save({ defaultSite: (v ?? null) as any })} sites={sites} />
          </SettingRow>
        </SettingsCard>
      </div>
    </Page>
  );
}
