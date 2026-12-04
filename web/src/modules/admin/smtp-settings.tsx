import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AtSign, FileText, Inbox, Mail, Pencil, RefreshCcw, Send, Server, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { errorMessage, post } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { Page } from '@/components/app/page';
import { ResourceTable } from '@/components/app/resource-table';
import { EmptyState } from '@/components/app/states';
import { Pill } from '@/components/app/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Callout, ChipsInput, LastUpdated, NumberInput, ReadOnlyNotice, SaveBar, SecretField, SettingRow, SettingsCard, SettingsSkeletonRows, TestResult, ToggleRow, useHashScroll, useSettingForm, type TestOutcome,
} from './settings-kit';

interface Smtp { enabled: boolean; host?: string; port: number; tls: 'starttls' | 'tls' | 'none'; username?: string; senderName?: string; senderEmail?: string; replyTo?: string; allowedRecipientDomains: string[]; maxRetries: number }
export type Templates = Record<string, { subject: string; body: string }>;

export const TEMPLATES: { key: string; label: string; vars: string[] }[] = [
  { key: 'invitation', label: 'User invitation', vars: ['orgName', 'productName', 'inviterName', 'roleName', 'link'] },
  { key: 'password_reset', label: 'Password reset', vars: ['productName', 'minutes', 'link', 'name'] },
  { key: 'report_delivery', label: 'Report delivery', vars: ['reportName', 'orgName', 'generatedAt', 'confidentiality'] },
  { key: 'approval_required', label: 'Approval required', vars: ['title', 'ref', 'requesterName', 'stageName', 'link'] },
  { key: 'critical_alert', label: 'Critical alert', vars: ['severity', 'title', 'siteName', 'summary', 'link'] },
];
const SAMPLE: Record<string, string> = {
  orgName: 'Meridian Process Industries', productName: 'OT Security Operations', inviterName: 'Alex Morgan', roleName: 'OT Security Analyst', link: 'https://ot.example.com/…',
  minutes: '30', name: 'Sam Patel', reportName: 'Weekly vulnerability exposure', generatedAt: '20 Oct 2026 07:00', confidentiality: 'CONFIDENTIAL', title: 'Firmware update PLC-04',
  ref: 'CHG-00012', requesterName: 'Jo Fisher', stageName: 'Operations & safety sign-off', severity: 'Critical', siteName: 'Ashby Water Treatment', summary: 'Unauthorised programming command to RX-PLC-01.',
};
export const renderTemplate = (t: string) => t.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, k) => SAMPLE[k] ?? m);

/** Overview of platform email templates; each one is edited on its own page (/admin/smtp/templates/:key). */
function TemplatesCard() {
  const form = useSettingForm<Templates>('email_templates');
  return (
    <SettingsCard id="smtp-templates" title="Email templates" icon={<FileText />} description="Subject and body for platform emails. Variables in {{double braces}} are filled in when the email is sent.">
      {!form.ready ? <SettingsSkeletonRows rows={3} /> : (
        <ul className="divide-y divide-border">
          {TEMPLATES.map((t) => {
            const cur = form.query.data?.value?.[t.key];
            const def = form.query.data?.defaults?.[t.key];
            const custom = !!cur && !!def && (cur.subject !== def.subject || cur.body !== def.body);
            return (
              <li key={t.key} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{t.label}</span>{custom ? <Pill tone="brand" icon={false}>Customised</Pill> : <Pill tone="neutral" icon={false}>Default</Pill>}</div>
                  <p className="text-xs text-muted-foreground truncate mt-0.5">{renderTemplate(cur?.subject ?? def?.subject ?? '') || '—'}</p>
                </div>
                <Button size="sm" variant="outline" asChild className="self-start sm:self-auto"><Link to={`/admin/smtp/templates/${t.key}`}><Pencil className="size-3.5" />{form.readOnly ? 'View' : 'Edit'}</Link></Button>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}

export default function SmtpSettingsPage() {
  const { isDemo } = useAuth();
  const form = useSettingForm<Smtp>('smtp');
  const d = form.draft;
  const ro = form.readOnly;
  const [test, setTest] = useState<TestOutcome | null>(null);
  const [to, setTo] = useState('');
  const [sendResult, setSendResult] = useState<TestOutcome | null>(null);
  useHashScroll(form.ready);
  const testConn = useMutation({ mutationFn: () => post<TestOutcome>('/admin/smtp/test', {}), onSuccess: (r) => setTest({ ...r, at: new Date().toISOString() }), onError: (e) => toast.error(errorMessage(e)) });
  const send = useMutation({
    mutationFn: () => post<{ status: string; error?: string }>('/admin/smtp/send-test', { to }),
    onSuccess: (r) => setSendResult({
      at: new Date().toISOString(), ok: r.status === 'sent', simulated: r.status === 'simulated',
      message: r.status === 'sent' ? `The SMTP server accepted the message for ${to}. Check the inbox (and spam folder).`
        : r.status === 'simulated' ? 'No email was sent: this is a demonstration organisation or SMTP is disabled. The attempt is recorded in the delivery log as simulated.'
          : r.status === 'suppressed' ? `Not sent: ${to} is outside the allowed recipient domains.` : `Delivery failed: ${r.error ?? 'unknown error'}`,
    }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const domainOk = (v: string) => (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(v) ? null : 'Use a domain such as example.com');

  return (
    <Page title="SMTP & Email" description="Outbound email for invitations, password resets, approvals, alerts and scheduled reports." meta={<LastUpdated form={form} />}>
      <ReadOnlyNotice show={ro} />
      {isDemo && <Callout tone="warn" title="Demonstration organisation">Emails are never sent from the demonstration organisation. Every message is recorded in the delivery log as “simulated”.</Callout>}
      {!form.ready ? <SettingsSkeletonRows rows={6} /> : (
        <div className="grid gap-5 max-w-5xl">
          <SettingsCard id="smtp-server" title="Mail server" icon={<Server />}>
            <ToggleRow id="smtp-enabled" label="Send email through this server" checked={d.enabled} onChange={(v) => form.set('enabled', v)} disabled={ro}
              help="When off, emails are not sent and are logged as simulated." />
            <SettingRow label="Host & port" error={form.errors.host ?? form.errors.port}>
              <div className="flex flex-wrap gap-2">
                <Input aria-label="SMTP host" className="flex-1 min-w-48" value={d.host ?? ''} placeholder="smtp.example.com" onChange={(e) => form.set('host', e.target.value.trim())} disabled={ro} />
                <NumberInput value={d.port} onChange={(v) => form.set('port', v)} min={1} max={65535} disabled={ro} />
              </div>
            </SettingRow>
            <SettingRow label="Encryption" htmlFor="smtp-tls" help="STARTTLS on port 587 is recommended. “None” sends credentials in clear text and should only be used on an isolated relay.">
              <Select value={d.tls} onValueChange={(v) => form.set('tls', v)} disabled={ro}>
                <SelectTrigger id="smtp-tls"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="starttls">STARTTLS (required)</SelectItem><SelectItem value="tls">Implicit TLS (port 465)</SelectItem><SelectItem value="none">None — not recommended</SelectItem></SelectContent>
              </Select>
              {d.tls === 'none' && <p className="text-xs text-warning">Unencrypted SMTP exposes message content and credentials on the network.</p>}
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="smtp-auth" title="Authentication" icon={<ShieldCheck />} description="Leave the username empty for an unauthenticated relay.">
            <SettingRow label="Username" htmlFor="smtp-user"><Input id="smtp-user" autoComplete="off" value={d.username ?? ''} onChange={(e) => form.set('username', e.target.value)} disabled={ro} /></SettingRow>
            <SettingRow label="Password"><SecretField name="smtp_password" label="SMTP password" info={form.query.data?.secrets?.smtp_password} readOnly={ro} onChanged={() => form.query.refetch()} /></SettingRow>
          </SettingsCard>

          <SettingsCard id="smtp-sender" title="Sender identity" icon={<AtSign />}>
            <SettingRow label="Sender name" htmlFor="smtp-sn"><Input id="smtp-sn" value={d.senderName ?? ''} onChange={(e) => form.set('senderName', e.target.value)} disabled={ro} /></SettingRow>
            <SettingRow label="Sender email" htmlFor="smtp-se" help="Must be permitted to send through the server (SPF/DKIM)." error={form.errors.senderEmail}>
              <Input id="smtp-se" type="email" value={d.senderEmail ?? ''} placeholder="ot-sentinel@example.com" onChange={(e) => form.set('senderEmail', e.target.value.trim())} disabled={ro} />
            </SettingRow>
            <SettingRow label="Reply-to (optional)" htmlFor="smtp-rt" error={form.errors.replyTo}>
              <Input id="smtp-rt" type="email" value={d.replyTo ?? ''} onChange={(e) => form.set('replyTo', e.target.value.trim())} disabled={ro} />
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="smtp-retry" title="Delivery policy" icon={<RefreshCcw />}>
            <SettingRow label="Retries on failure" help="Immediate re-attempts before a message is logged as failed.">
              <NumberInput value={d.maxRetries} onChange={(v) => form.set('maxRetries', v)} min={0} max={5} suffix="retries (0–5)" disabled={ro} />
            </SettingRow>
            <SettingRow id="smtp-domains" label="Allowed recipient domains" help="When set, email is only sent to these domains; others are logged as suppressed. Leave empty to allow any recipient." error={form.errors.allowedRecipientDomains}>
              <ChipsInput values={d.allowedRecipientDomains ?? []} onChange={(v) => form.set('allowedRecipientDomains', v)} placeholder="example.com" validate={domainOk} lower disabled={ro} />
            </SettingRow>
          </SettingsCard>

          <SettingsCard id="smtp-test" title="Test" icon={<Send />} description="Tests use the saved settings. Save your changes first.">
            <SettingRow label="Test connection" help="Connects and authenticates to the server without sending a message.">
              <div className="flex flex-col gap-2">
                <div><Button variant="outline" size="sm" onClick={() => testConn.mutate()} disabled={ro || testConn.isPending || form.dirty || !form.query.data?.value?.host}>{testConn.isPending ? 'Connecting…' : 'Test connection'}</Button></div>
                <TestResult result={test} />
              </div>
            </SettingRow>
            <SettingRow label="Send a test email">
              <div className="flex flex-col gap-2">
                <form className="flex flex-col sm:flex-row gap-2" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
                  <Input type="email" aria-label="Test recipient" placeholder="you@example.com" value={to} onChange={(e) => setTo(e.target.value)} disabled={ro} />
                  <Button type="submit" variant="outline" disabled={ro || send.isPending || form.dirty || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)}><Mail className="size-4" />{send.isPending ? 'Sending…' : 'Send'}</Button>
                </form>
                <TestResult result={sendResult} />
              </div>
            </SettingRow>
          </SettingsCard>

          <TemplatesCard />

          <SettingsCard id="smtp-log" title="Delivery log" icon={<Inbox />} description="Every email the platform attempted, with its honest outcome. Message bodies are not stored.">
            <div className="p-3">
              <ResourceTable resource="email_log" stateKey="admin-email-log" pageSize={10} selectable={false} defaultSort="-created_at"
                filters={[{ key: 'status' }, { key: 'template', kind: 'enum', facet: true }]}
                columns={[{ key: 'created_at', label: 'Time', kind: 'datetime', width: 170 }, { key: 'recipient', label: 'Recipient', width: 220 }, { key: 'subject', label: 'Subject', width: 280 },
                  { key: 'template', label: 'Template', width: 140 }, { key: 'status', label: 'Status', width: 120, render: (r: any) => <Pill tone={r.status === 'sent' ? 'good' : r.status === 'failed' ? 'bad' : r.status === 'simulated' || r.status === 'suppressed' ? 'warn' : 'neutral'}>{r.status}</Pill> },
                  { key: 'attempts', label: 'Attempts', kind: 'number', width: 90 }, { key: 'error', label: 'Error', width: 260 }]}
                emptyState={<EmptyState icon={<Inbox />} title="No emails yet" description="Invitations, resets and alerts appear here once sent." className="py-8" />} />
            </div>
          </SettingsCard>
        </div>
      )}
      <SaveBar form={form} />
    </Page>
  );
}
