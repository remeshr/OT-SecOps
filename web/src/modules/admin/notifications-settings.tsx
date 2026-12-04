import { useMemo } from 'react';
import { Bell, Clock, Lock } from 'lucide-react';
import { Page } from '@/components/app/page';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useRoles } from './roles';
import { LastUpdated, ReadOnlyNotice, SaveBar, SettingRow, SettingsCard, SettingsSkeletonRows, useHashScroll, useSettingForm } from './settings-kit';

interface NotifSettings { routing: Record<string, string[]>; channels: Record<string, ('in_app' | 'email')[]>; mandatory: string[]; digest: 'none' | 'daily' | 'weekly' }

export const NOTIFICATION_EVENTS: { key: string; label: string; group: string }[] = [
  { key: 'critical_alert', label: 'Critical alert raised', group: 'Security operations' }, { key: 'high_alert', label: 'High-severity alert raised', group: 'Security operations' },
  { key: 'incident_opened', label: 'Incident opened or escalated', group: 'Security operations' }, { key: 'vulnerability_kev', label: 'Known-exploited vulnerability affects an asset', group: 'Security operations' },
  { key: 'approval_required', label: 'Approval required', group: 'Workflow' }, { key: 'approval_decided', label: 'Approval decided', group: 'Workflow' },
  { key: 'task_assigned', label: 'Task assigned', group: 'Workflow' }, { key: 'task_overdue', label: 'Task overdue', group: 'Workflow' }, { key: 'access_review_due', label: 'Access review due', group: 'Workflow' },
  { key: 'backup_failure', label: 'Backup failed', group: 'Resilience' }, { key: 'restore_test_overdue', label: 'Restore test overdue', group: 'Resilience' },
  { key: 'collector_offline', label: 'Collector offline', group: 'Platform' }, { key: 'integration_error', label: 'Integration error', group: 'Platform' },
  { key: 'report_ready', label: 'Scheduled report delivered', group: 'Platform' }, { key: 'export_ready', label: 'Export ready', group: 'Platform' },
  { key: 'security_account', label: 'Account security (sign-in, MFA, password)', group: 'Platform' },
];

export default function NotificationsSettingsPage() {
  const form = useSettingForm<NotifSettings>('notifications');
  const roles = useRoles();
  const d = form.draft;
  const ro = form.readOnly;
  useHashScroll(form.ready);
  const groups = useMemo(() => [...new Set(NOTIFICATION_EVENTS.map((e) => e.group))], []);
  const routed = (ev: string) => d.routing?.[ev] ?? [];
  const channels = (ev: string) => d.channels?.[ev] ?? ['in_app'];
  const setRoute = (ev: string, role: string, on: boolean) => form.set('routing', { ...d.routing, [ev]: on ? [...new Set([...routed(ev), role])] : routed(ev).filter((r) => r !== role) });
  const setChannel = (ev: string, ch: 'in_app' | 'email', on: boolean) => {
    const next = on ? [...new Set([...channels(ev), ch])] : channels(ev).filter((c) => c !== ch);
    form.set('channels', { ...d.channels, [ev]: next.length ? next : ['in_app'] });
  };
  const roleList = roles.data ?? [];

  return (
    <Page title="Notifications" description="Which roles are told about each event, through which channels, and which notifications members cannot switch off." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {!form.ready ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5">
          <SettingsCard id="notif-routing" title="Event routing" icon={<Bell />} description="Members of the selected roles are notified, limited to their site scope. Events that target a specific person (e.g. a task assignee) always reach that person.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm border-separate border-spacing-0">
                <caption className="sr-only">Notification routing by event and role</caption>
                <thead className="bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="sticky left-0 z-20 bg-muted text-left font-medium px-3 sm:px-4 py-2 w-44 sm:w-72 border-r border-border">Event</th>
                    <th scope="col" className="font-medium px-2 py-2">In-app</th>
                    <th scope="col" className="font-medium px-2 py-2">Email</th>
                    <th scope="col" className="font-medium px-2 py-2" id="notif-mandatory">Mandatory</th>
                    {roleList.map((r) => <th key={r.key} scope="col" className="font-medium px-2 py-2 max-w-24"><span className="line-clamp-2">{r.name}</span></th>)}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <FragmentRows key={g} title={g} span={4 + roleList.length}>
                      {NOTIFICATION_EVENTS.filter((e) => e.group === g).map((e) => {
                        const mand = d.mandatory?.includes(e.key);
                        return (
                          <tr key={e.key} className="[&>td]:border-t [&>td]:border-border">
                            <th scope="row" className="sticky left-0 z-10 bg-card text-left font-normal px-3 sm:px-4 py-2 border-t border-r border-border">{e.label}</th>
                            <td className="text-center"><Checkbox aria-label={`${e.label}: in-app`} checked={channels(e.key).includes('in_app')} disabled={ro} onCheckedChange={(c) => setChannel(e.key, 'in_app', !!c)} /></td>
                            <td className="text-center"><Checkbox aria-label={`${e.label}: email`} checked={channels(e.key).includes('email')} disabled={ro} onCheckedChange={(c) => setChannel(e.key, 'email', !!c)} /></td>
                            <td className="text-center"><Switch aria-label={`${e.label}: mandatory`} checked={!!mand} disabled={ro} onCheckedChange={(c) => form.set('mandatory', c ? [...new Set([...(d.mandatory ?? []), e.key])] : (d.mandatory ?? []).filter((m) => m !== e.key))} size="sm" /></td>
                            {roleList.map((r) => (
                              <td key={r.key} className="text-center"><Checkbox aria-label={`${e.label}: ${r.name}`} checked={routed(e.key).includes(r.key)} disabled={ro} onCheckedChange={(c) => setRoute(e.key, r.key, !!c)} /></td>
                            ))}
                          </tr>
                        );
                      })}
                    </FragmentRows>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="flex items-center gap-1.5 px-5 py-3 border-t border-border text-xs text-muted-foreground"><Lock className="size-3" aria-hidden />Mandatory notifications are shown locked in each member’s Notification Preferences and cannot be turned off. Email delivery requires SMTP to be configured.</p>
          </SettingsCard>
          <SettingsCard id="notif-digest" title="Digest" icon={<Clock />} description="Non-urgent notifications can be grouped into a summary email. Members may choose their own frequency.">
            <SettingRow label="Default digest frequency" htmlFor="notif-digest-s">
              <Select value={d.digest} onValueChange={(v) => form.set('digest', v)} disabled={ro}>
                <SelectTrigger id="notif-digest-s"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">No digest</SelectItem><SelectItem value="daily">Daily</SelectItem><SelectItem value="weekly">Weekly</SelectItem></SelectContent>
              </Select>
            </SettingRow>
          </SettingsCard>
        </div>
      )}
      <SaveBar form={form} />
    </Page>
  );
}

function FragmentRows({ title, span, children }: { title: string; span: number; children: React.ReactNode }) {
  return (
    <>
      <tr className="bg-muted/30"><th scope="rowgroup" colSpan={span} className="border-t border-border text-left px-3 sm:px-4 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wide">{title}</th></tr>
      {children}
    </>
  );
}
