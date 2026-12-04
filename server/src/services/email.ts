import nodemailer from 'nodemailer';
import { one, q } from '../db/index.js';
import { getSecret } from '../lib/crypto.js';

export interface SmtpSettings {
  enabled?: boolean;
  host?: string;
  port?: number;
  tls?: 'starttls' | 'tls' | 'none';
  username?: string;
  senderName?: string;
  senderEmail?: string;
  allowedRecipientDomains?: string[];
  maxRetries?: number;
}

export async function smtpSettings(orgId: string): Promise<SmtpSettings> {
  return (await one<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'smtp'`, [orgId]))?.value ?? {};
}

async function transport(orgId: string, s: SmtpSettings) {
  const password = s.username ? await getSecret(orgId, 'smtp_password') : null;
  return nodemailer.createTransport({
    host: s.host, port: s.port ?? 587, secure: s.tls === 'tls', requireTLS: s.tls === 'starttls', ignoreTLS: s.tls === 'none',
    auth: s.username ? { user: s.username, pass: password ?? '' } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
}

export interface Mail { to: string; subject: string; text: string; html?: string; template?: string; attachments?: { filename: string; content: Buffer }[] }

/**
 * Send through the organisation's configured SMTP server. Demo organisations and unconfigured
 * SMTP never send; they record a "simulated" delivery so nothing is reported as sent when it wasn't.
 */
export async function sendEmail(orgId: string | null, mail: Mail): Promise<{ status: 'sent' | 'simulated' | 'failed' | 'suppressed'; error?: string }> {
  const org = orgId ? await one<any>(`SELECT is_demo FROM organizations WHERE id = $1`, [orgId]) : null;
  const s = orgId ? await smtpSettings(orgId) : {};
  const log = async (status: string, error?: string, attempts = 1) => {
    await q(`INSERT INTO email_log (org_id, recipient, subject, template, status, error, attempts, sent_at) VALUES ($1,$2,$3,$4,$5,$6,$7, CASE WHEN $5 = 'sent' THEN now() END)`,
      [orgId, mail.to, mail.subject, mail.template ?? null, status, error ?? null, attempts]);
  };
  if (s.allowedRecipientDomains?.length && !s.allowedRecipientDomains.some((d) => mail.to.toLowerCase().endsWith('@' + d.toLowerCase()))) {
    await log('suppressed', 'Recipient outside allowed domains');
    return { status: 'suppressed', error: 'Recipient outside allowed domains' };
  }
  if (!orgId || org?.is_demo || !s.enabled || !s.host) {
    await log('simulated', org?.is_demo ? 'Demo mode: email not sent' : 'SMTP not configured: email not sent');
    if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') console.log(`[email:simulated] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return { status: 'simulated' };
  }
  const retries = Math.max(0, Math.min(5, s.maxRetries ?? 2));
  let lastErr = '';
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      const t = await transport(orgId, s);
      await t.sendMail({ from: { name: s.senderName ?? 'OT Security Operations', address: s.senderEmail ?? 'no-reply@localhost' }, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, attachments: mail.attachments });
      await log('sent', undefined, attempt);
      return { status: 'sent' };
    } catch (e: any) {
      lastErr = String(e?.message ?? e).slice(0, 500);
    }
  }
  await log('failed', lastErr, retries + 1);
  return { status: 'failed', error: lastErr };
}

export async function testSmtp(orgId: string, s: SmtpSettings) {
  const t = await transport(orgId, s);
  await t.verify();
}
