import { loadPrincipal, orgBranding } from '../auth/principal.js';
import { q } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { putObject } from '../lib/storage.js';
import { getResource, getResourceRow } from '../resources/engine.js';
import type { ReportDoc } from '../exports/doc.js';
import { renderPdf } from '../exports/pdf.js';
import { renderXlsx } from '../exports/xlsx.js';
import { JobCancelled, registerJob } from './queue.js';

/** Incident report (PDF / Excel) built from the same ReportDoc. Permissions and site scope are revalidated at run time. */
registerJob('incident_report', async ({ job, progress, isCancelled }) => {
  const p = job.payload as { incidentId: string; formats: ('pdf' | 'xlsx')[]; siteScope?: string[] | null };
  const auth = await loadPrincipal(job.org_id, job.user_id, p.siteScope);
  if (!auth || !auth.permissions.has('incidents:export') || !auth.permissions.has('incidents:read')) {
    const e: any = new Error('Permission to export incidents was revoked before the report ran'); e.permanent = true; throw e;
  }
  const def = getResource('incidents');
  const inc = await getResourceRow(def, auth, p.incidentId);
  const related = await def.related!(inc, { auth, db: { query: q } });
  await progress(30);
  const brand = await orgBranding(job.org_id);
  const h = (v: unknown) => (v == null || v === '' ? '—' : String(v).replace(/_/g, ' '));
  const milestones: any[] = inc.recovery_milestones ?? [];
  const contacts: any[] = inc.escalation_contacts ?? [];
  const doc: ReportDoc = {
    title: `Incident report ${inc.ref}`,
    subtitle: inc.title,
    period: `Detected ${new Date(inc.detected_at).toISOString().slice(0, 16).replace('T', ' ')} UTC${inc.closed_at ? ` · closed ${new Date(inc.closed_at).toISOString().slice(0, 10)}` : ''}`,
    orgName: brand.orgName, productName: brand.productName, primaryColor: brand.primaryColor,
    generatedAt: new Date(), timezone: brand.timezone, generatedBy: auth.name, isDemo: brand.isDemo, landscape: true,
    filters: [{ label: 'Incident', value: `${inc.ref} — ${inc.title}` }, { label: 'Site', value: inc.site_name ?? '—' }],
    kpis: [
      { label: 'Severity', value: h(inc.severity), tone: ['critical', 'high'].includes(inc.severity) ? 'bad' : 'warn' },
      { label: 'Status', value: h(inc.status), tone: inc.status === 'closed' ? 'good' : 'warn' },
      { label: 'Operational impact', value: h(inc.operational_impact), tone: inc.operational_impact === 'none' ? 'good' : inc.operational_impact === 'unknown' ? 'neutral' : 'bad' },
      { label: 'Safety impact', value: h(inc.safety_impact), tone: inc.safety_impact === 'none' ? 'good' : inc.safety_impact === 'unknown' ? 'neutral' : 'bad' },
      { label: 'Linked assets', value: related.assets.length },
      { label: 'Linked alerts', value: related.alerts.length },
    ],
    executiveSummary: [
      inc.summary || 'No summary recorded.',
      `Owner: ${inc.owner_name ?? 'unassigned'}. Playbook: ${inc.playbook_name ?? 'none applied'}.`,
      inc.impact_notes ? `Impact: ${inc.impact_notes}` : null,
      inc.lessons_learned ? `Lessons learned: ${inc.lessons_learned}` : 'Lessons learned not yet documented.',
      inc.closure_review ? `Closure review: ${inc.closure_review}` : null,
    ].filter(Boolean) as string[],
    tables: [
      { title: 'Evidence timeline', columns: [{ key: 'at', label: 'Time', type: 'datetime' }, { key: 'kind', label: 'Type', type: 'enum' }, { key: 'title', label: 'Entry' }, { key: 'detail', label: 'Detail' }, { key: 'actor_name', label: 'Recorded by' }], rows: related.timeline },
      { title: 'Response actions', columns: [{ key: 'ref', label: 'ID' }, { key: 'title', label: 'Action' }, { key: 'action_type', label: 'Type', type: 'enum' }, { key: 'affects_production', label: 'Affects production', type: 'bool' }, { key: 'status', label: 'Status', type: 'enum' }, { key: 'approval_ref', label: 'Approval' }, { key: 'executed_by_name', label: 'Executed by' }, { key: 'executed_at', label: 'Executed', type: 'datetime' }, { key: 'verification', label: 'Verification' }], rows: related.actions,
        note: 'Actions are executed manually by authorised personnel or connected platforms; OT Security Operations records authorisation, execution and verification.' },
      { title: 'Affected assets', columns: [{ key: 'ref', label: 'ID' }, { key: 'name', label: 'Asset' }, { key: 'criticality', label: 'Criticality', type: 'enum' }, { key: 'safety_relevant', label: 'Safety', type: 'bool' }, { key: 'site_name', label: 'Site' }, { key: 'zone_name', label: 'Zone' }], rows: related.assets },
      { title: 'Linked alerts', columns: [{ key: 'ref', label: 'ID' }, { key: 'title', label: 'Alert' }, { key: 'severity', label: 'Severity', type: 'enum' }, { key: 'status', label: 'Status', type: 'enum' }, { key: 'last_seen', label: 'Last seen', type: 'datetime' }], rows: related.alerts },
      { title: 'Tasks', columns: [{ key: 'ref', label: 'ID' }, { key: 'title', label: 'Task' }, { key: 'status', label: 'Status', type: 'enum' }, { key: 'owner_name', label: 'Owner' }, { key: 'due_date', label: 'Due', type: 'date' }], rows: related.tasks },
      { title: 'Recovery milestones', columns: [{ key: 'title', label: 'Milestone' }, { key: 'ownerName', label: 'Owner' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'status', label: 'Status', type: 'enum' }, { key: 'completedAt', label: 'Completed', type: 'datetime' }], rows: milestones },
      { title: 'Escalation contacts', columns: [{ key: 'name', label: 'Name' }, { key: 'role', label: 'Role' }, { key: 'organisation', label: 'Organisation' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'notifiedAt', label: 'Notified', type: 'datetime' }], rows: contacts },
      ...(related.vulnerabilities.length ? [{ title: 'Linked vulnerabilities', columns: [{ key: 'ref', label: 'ID' }, { key: 'title', label: 'Vulnerability' }, { key: 'cve', label: 'CVE' }, { key: 'severity', label: 'Severity', type: 'enum' as const }, { key: 'status', label: 'Status', type: 'enum' as const }], rows: related.vulnerabilities }] : []),
    ],
    dataNotes: [
      `Source: ${brand.productName} incident record ${inc.ref}, queried at generation time with the requester’s permissions and site scope.`,
      `Record last updated ${new Date(inc.updated_at).toISOString()}.`,
      'Unknown impact values mean the impact has not been assessed, not that there was no impact.',
    ],
    confidentiality: brand.confidentiality,
  };
  const outputs: any[] = [];
  for (const fmt of p.formats) {
    if (await isCancelled()) throw new JobCancelled();
    const buf = fmt === 'xlsx' ? await renderXlsx(doc) : await renderPdf(doc);
    const filename = `incident-${inc.ref}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.${fmt}`;
    const obj = await putObject(job.org_id, 'reports', filename, buf);
    const [file] = await q<any>(
      `INSERT INTO files (org_id, job_id, kind, object_key, filename, mime_type, size_bytes, resource, permission, created_by, expires_at)
       VALUES ($1,$2,'report',$3,$4,$5,$6,'incidents','incidents:export',$7, now() + interval '7 days') RETURNING id, filename, size_bytes`,
      [job.org_id, job.id, obj.key, filename, fmt === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', obj.size, auth.userId]);
    outputs.push({ ...file, format: fmt });
    await progress(30 + (65 * outputs.length) / p.formats.length);
  }
  await audit(auth, { action: 'incidents.report_generate', targetType: 'incidents', targetId: inc.id, targetLabel: inc.title, source: 'worker', changes: { formats: p.formats } });
  return { files: outputs, rows: related.timeline.length };
});
