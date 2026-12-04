import { useQuery } from '@tanstack/react-query';
import { BellRing, Lock, Moon } from 'lucide-react';
import { toast } from 'sonner';
import { get } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ErrorState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { SettingRow, SettingsCard, SettingsSkeletonRows, ToggleRow } from '../admin/settings-kit';

interface Policy { events: { key: string; label: string; mandatory: boolean; routedToMyRole: boolean | null; orgChannels: string[] }[]; digest: string }
interface NotifPrefs { channels?: Record<string, { in_app?: boolean; email?: boolean }>; digest?: string; quietHours?: { enabled: boolean; start: string; end: string; criticalOverride: boolean } }

export default function NotificationPrefsPage() {
  const { prefs, savePrefs } = useAuth();
  const policy = useQuery({ queryKey: ['me', 'notification-policy'], queryFn: () => get<Policy>('/me/notification-policy') });
  const np: NotifPrefs = prefs.notifications ?? {};
  const save = (p: Partial<NotifPrefs>) => savePrefs({ notifications: { ...np, ...p } }).then(() => toast.success('Notification preferences saved', { id: 'np' }));
  const ch = (ev: string, c: 'in_app' | 'email', dflt: boolean) => np.channels?.[ev]?.[c] ?? dflt;
  const setCh = (ev: string, c: 'in_app' | 'email', v: boolean) => save({ channels: { ...(np.channels ?? {}), [ev]: { ...(np.channels?.[ev] ?? {}), [c]: v } } });
  const qh = np.quietHours ?? { enabled: false, start: '22:00', end: '06:00', criticalOverride: true };

  return (
    <Page title="Notification Preferences" description="Choose how you hear about events. Notifications your organisation marks as mandatory are always delivered.">
      <div className="grid gap-5 max-w-4xl">
        <SettingsCard title="Events & channels" icon={<BellRing />} description="Email delivery also requires your organisation to have SMTP configured.">
          {policy.isError ? <ErrorState error={policy.error} onRetry={() => policy.refetch()} /> : !policy.data ? <SettingsSkeletonRows rows={5} /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Notification channels per event</caption>
                <thead className="bg-muted/60 text-xs text-muted-foreground"><tr><th scope="col" className="text-left font-medium px-5 py-2">Event</th><th scope="col" className="font-medium px-3 py-2 w-24">In-app</th><th scope="col" className="font-medium px-3 py-2 w-24">Email</th></tr></thead>
                <tbody>
                  {policy.data.events.map((e) => {
                    const orgEmail = e.orgChannels.includes('email');
                    return (
                      <tr key={e.key} className="border-t border-border">
                        <th scope="row" className="text-left font-normal px-5 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">{e.label}
                            {e.mandatory && <Pill tone="neutral" icon={<Lock aria-hidden />} title="Required by your organisation">Mandatory</Pill>}
                            {e.routedToMyRole && <Pill tone="brand" icon={false} title="Your role is in the organisation's routing for this event">Your role</Pill>}
                          </div>
                        </th>
                        <td className="text-center"><Switch size="sm" aria-label={`${e.label}: in-app`} checked={e.mandatory || ch(e.key, 'in_app', true)} disabled={e.mandatory} onCheckedChange={(v) => setCh(e.key, 'in_app', v)} /></td>
                        <td className="text-center"><Switch size="sm" aria-label={`${e.label}: email`} checked={(e.mandatory && orgEmail) || ch(e.key, 'email', orgEmail)} disabled={e.mandatory && orgEmail} onCheckedChange={(v) => setCh(e.key, 'email', v)} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SettingsCard>
        <SettingsCard title="Digest & quiet hours" icon={<Moon />}>
          <SettingRow label="Email digest" htmlFor="np-digest" help={`Groups non-urgent notifications. Organisation default: ${policy.data?.digest ?? 'daily'}.`}>
            <Select value={np.digest ?? '__org'} onValueChange={(v) => save({ digest: v === '__org' ? undefined : v })}>
              <SelectTrigger id="np-digest"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="__org">Organisation default</SelectItem><SelectItem value="none">No digest — send individually</SelectItem><SelectItem value="daily">Daily</SelectItem><SelectItem value="weekly">Weekly</SelectItem></SelectContent>
            </Select>
          </SettingRow>
          <ToggleRow id="np-quiet" label="Quiet hours" checked={qh.enabled} onChange={(v) => save({ quietHours: { ...qh, enabled: v } })} help="Hold non-mandatory email during these hours (your timezone). In-app notifications still arrive." />
          {qh.enabled && (
            <>
              <SettingRow label="From – to">
                <div className="flex items-center gap-2">
                  <Input type="time" aria-label="Quiet hours start" value={qh.start} onChange={(e) => save({ quietHours: { ...qh, start: e.target.value } })} className="w-32" />
                  <span className="text-muted-foreground">to</span>
                  <Input type="time" aria-label="Quiet hours end" value={qh.end} onChange={(e) => save({ quietHours: { ...qh, end: e.target.value } })} className="w-32" />
                </div>
              </SettingRow>
              <ToggleRow id="np-quiet-critical" label="Always deliver critical alerts" checked={qh.criticalOverride} onChange={(v) => save({ quietHours: { ...qh, criticalOverride: v } })} />
            </>
          )}
        </SettingsCard>
        <Card className="p-4 text-xs text-muted-foreground flex items-start gap-2"><Lock className="size-3.5 mt-0.5" aria-hidden />Mandatory notifications are set by your administrators (Administration › Notifications) for safety, security and approval events.</Card>
      </div>
    </Page>
  );
}
