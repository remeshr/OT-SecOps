import { CalendarOff, Radar, ShieldBan, Timer } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useResourceList } from '@/hooks/use-resource';
import { Page } from '@/components/app/page';
import { Pill } from '@/components/app/status';
import { Checkbox } from '@/components/ui/checkbox';
import { Callout, ChipsInput, LastUpdated, NumberInput, ReadOnlyNotice, SaveBar, SettingRow, SettingsCard, SettingsSkeletonRows, ToggleRow, useHashScroll, useSettingForm } from './settings-kit';

interface Discovery { defaultMode: 'passive'; activeAssessmentRequiresApproval: true; excludedCategories: string[]; excludedRanges: string[]; respectBlackouts: boolean; staleAfterHours: number }

const cidrOk = (v: string) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d|[12]\d|3[0-2])$/.exec(v);
  return m && m.slice(1, 5).every((o) => Number(o) <= 255) ? null : 'Use IPv4 CIDR notation, e.g. 10.20.0.0/16';
};

export default function DiscoverySettingsPage() {
  const form = useSettingForm<Discovery>('discovery');
  const cats = useResourceList<{ id: string; key: string; name: string }>('asset_categories', { pageSize: 200, sort: 'name' });
  const d = form.draft;
  const ro = form.readOnly;
  useHashScroll(form.ready);
  // Settings store category keys (e.g. 'sis'), matching the organisation's asset categories.
  const catKeys = (cats.data?.data ?? []).map((c) => ({ id: c.id, key: c.key, label: c.name }));

  return (
    <Page title="Discovery & Assessment" description="Guard rails for how OT Security Operations learns about your networks. Passive observation is always the default; anything that sends traffic to devices needs approval." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {!form.ready ? <SettingsSkeletonRows rows={5} /> : (
        <div className="grid gap-5 max-w-5xl">
          <SettingsCard id="disc-mode" title="Discovery mode" icon={<Radar />} description="These safeguards are fixed by platform policy to protect production processes.">
            <SettingRow label="Default discovery mode" locked="Fixed by platform safety policy">
              <div className="flex items-center gap-2"><Pill tone="good">Passive only</Pill><span className="text-xs text-muted-foreground">Collectors observe mirrored traffic; no packets are sent to OT devices.</span></div>
            </SettingRow>
            <SettingRow id="disc-approval" label="Approval for active assessment" locked="Always required">
              <div className="flex flex-col gap-1.5 text-sm">
                <span>Active checks follow the “Active assessment” approval workflow (security and plant operations).</span>
                <Link to="/admin/workflows" className="text-xs text-primary hover:underline">Edit the approval stages</Link>
              </div>
            </SettingRow>
            <ToggleRow id="disc-blackouts" label="Respect blackout and maintenance windows" checked={d.respectBlackouts} onChange={(v) => form.set('respectBlackouts', v)} disabled={ro}
              help="Approved active assessments cannot start during a blackout or shutdown window for the site." />
          </SettingsCard>
          <SettingsCard id="disc-categories" title="Exclusions" icon={<ShieldBan />} description="Never actively assessed, even with approval. Passive observation still applies.">
            <SettingRow label="Excluded asset categories" help="Safety instrumented systems are excluded by default." wide>
              {cats.isLoading ? <div className="h-16 rounded bg-accent ots-skeleton" /> : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {catKeys.map((c) => {
                    const key = c.key;
                    return (
                      <label key={c.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm cursor-pointer">
                        <Checkbox checked={d.excludedCategories?.includes(key)} disabled={ro}
                          onCheckedChange={(on) => form.set('excludedCategories', on ? [...new Set([...(d.excludedCategories ?? []), key])] : (d.excludedCategories ?? []).filter((x) => x !== key))} />
                        <span className="truncate">{c.label}</span>
                      </label>
                    );
                  })}
                  {(d.excludedCategories ?? []).filter((k) => !catKeys.some((c) => (c.key) === k)).map((k) => <Pill key={k} tone="neutral" icon={false}>{k}</Pill>)}
                </div>
              )}
            </SettingRow>
            <SettingRow id="disc-ranges" label="Excluded network ranges" help="Ranges that active assessments must never touch, e.g. safety networks or fragile serial gateways." error={form.errors.excludedRanges}>
              <ChipsInput values={d.excludedRanges ?? []} onChange={(v) => form.set('excludedRanges', v)} placeholder="10.40.0.0/24" validate={cidrOk} disabled={ro} />
            </SettingRow>
          </SettingsCard>
          <SettingsCard id="disc-stale" title="Freshness" icon={<Timer />}>
            <SettingRow label="Stale asset threshold" help="Assets not observed for longer than this are flagged as stale. Missing data is shown as unknown, never as healthy." error={form.errors.staleAfterHours}>
              <NumberInput value={d.staleAfterHours} onChange={(v) => form.set('staleAfterHours', v)} min={1} max={720} suffix="hours" disabled={ro} />
            </SettingRow>
          </SettingsCard>
          <Callout tone="neutral" icon={<CalendarOff />}>Maintenance and blackout windows are managed per site in Patch & Update Management › Maintenance Windows.</Callout>
        </div>
      )}
      <SaveBar form={form} />
    </Page>
  );
}
