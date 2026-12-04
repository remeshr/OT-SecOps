import { q } from '../../db/index.js';
import { badRequest } from '../../lib/errors.js';
import { registerResource } from '../engine.js';
import {
  arr, bool, BACKUP_TYPE, CRITICALITY, date, dt, en, int, json, lbl, long, num, owner, ownerName, ref, SEV4, site, siteName, text, W, WF, WR,
} from '../fields.js';
import type { ResourceDef } from '../types.js';

// ------------------------------- Risk ---------------------------------------------------------

const RISK_CATEGORIES = ['Cyber-physical', 'Remote access', 'Supply chain', 'Legacy systems', 'Insider', 'Segmentation', 'Ransomware', 'Data integrity', 'Availability', 'Third party'];
const risks: ResourceDef = {
  name: 'risks', label: 'Risk', plural: 'Risk Register', module: 'risks', table: 'risks', view: 'v_risks', refPrefix: 'RSK',
  titleField: 'title', siteColumn: 'site_id', defaultSort: '-inherent_score', create: true, update: true, route: '/risks/:id',
  materialFields: ['residual_likelihood', 'residual_impact', 'treatment'],
  fields: {
    ref: text('Risk ID', { search: true, filter: true }),
    title: text('Title', { ...WR, search: true }),
    statement: long('Risk statement', { ...WR, search: true }),
    category: en('Category', RISK_CATEGORIES, { ...WR, filter: true }),
    site_id: site(),
    site_name: siteName(),
    threat_scenario: long('Threat scenario', W),
    likelihood: int('Likelihood (1-5)', { ...WR, filter: true }),
    impact: int('Impact (1-5)', { ...WR, filter: true }),
    inherent_score: int('Inherent score', { filter: true }),
    residual_likelihood: int('Residual likelihood', WF),
    residual_impact: int('Residual impact', WF),
    residual_score: int('Residual score', { filter: true }),
    rating: en('Rating', ['critical', 'high', 'medium', 'low']),
    existing_controls: long('Existing controls', W),
    safety_impact: int('Safety impact (0-5)', WF),
    production_impact: int('Production impact (0-5)', W),
    environmental_impact: int('Environmental impact (0-5)', W),
    business_impact: int('Business impact (0-5)', W),
    safety_review_status: en('Safety review', ['not_required', 'pending', 'completed'], W),
    safety_reviewer_name: lbl('Safety reviewer'),
    safety_review_notes: long('Safety review notes'),
    owner_id: owner('Risk owner'),
    owner_name: ownerName('Risk owner'),
    review_date: date('Review date', W),
    review_overdue: bool('Review overdue'),
    treatment: en('Treatment', ['undecided', 'mitigate', 'accept', 'transfer', 'avoid'], W),
    status: en('Status', ['identified', 'open', 'treatment_in_progress', 'accepted', 'closed'], W),
    acceptance_expiry: date('Acceptance expiry'),
    asset_count: int('Assets'),
  },
  beforeWrite: (d, _c, existing) => {
    for (const k of ['likelihood', 'impact', 'residual_likelihood', 'residual_impact']) {
      if (d[k] != null && (d[k] < 1 || d[k] > 5)) throw badRequest('Scores must be between 1 and 5');
    }
    // Safety-relevant impact requires qualified human review; AI or analysts cannot mark it completed here.
    if ((d.safety_impact ?? existing?.safety_impact ?? 0) >= 3 && (existing?.safety_review_status ?? 'not_required') === 'not_required') {
      d.safety_review_status = 'pending';
    }
    if (d.safety_review_status === 'completed' && existing?.safety_review_status !== 'completed') {
      throw badRequest('Safety review is completed through the qualified safety review action');
    }
    if (d.status === 'accepted' && existing?.status !== 'accepted') throw badRequest('Risk acceptance requires the approval workflow');
    return d;
  },
  afterWrite: async (row, ctx) => {
    // Monthly score snapshot for trend charts (one row per risk per month; the latest value of the month wins).
    await ctx.db.query(`INSERT INTO risk_history (org_id, risk_id, month, inherent_score, residual_score)
      VALUES ($1, $2, date_trunc('month', now())::date, $3, $4)
      ON CONFLICT (risk_id, month) DO UPDATE SET inherent_score = EXCLUDED.inherent_score, residual_score = EXCLUDED.residual_score`,
    [ctx.auth.orgId, row.id, row.inherent_score, row.residual_score]);
  },
  related: async (row, ctx) => ({
    assets: await q(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.category_name FROM risk_assets ra JOIN v_assets a ON a.id = ra.asset_id WHERE ra.risk_id = $1`, [row.id]),
    history: await q(`SELECT month, inherent_score, residual_score FROM risk_history WHERE risk_id = $1 ORDER BY month`, [row.id]),
    tasks: await q(`SELECT id, ref, title, type, status, priority, due_date, owner_name, overdue, checklist_total, checklist_done FROM v_tasks WHERE org_id = $1 AND links @> $2::jsonb ORDER BY due_date NULLS LAST`,
      [ctx.auth.orgId, JSON.stringify([{ type: 'risk', id: row.id }])]),
    approvals: await q(`SELECT ap.id, ap.ref, ap.title, ap.status, ap.created_at, ap.decided_at, ap.payload, ap.current_stage_name, ap.requested_by_name
      FROM v_approvals ap WHERE ap.org_id = $2 AND ap.subject_type = 'risk_acceptance' AND ap.subject_id = $1 ORDER BY ap.created_at DESC`, [row.id, ctx.auth.orgId]),
    acceptance: (await q(`SELECT r.acceptance_approval_id, r.accepted_by, u.name AS accepted_by_name, r.safety_reviewer_id, r.owner_id
      FROM risks r LEFT JOIN users u ON u.id = r.accepted_by WHERE r.id = $1`, [row.id]))[0] ?? null,
    vulnerabilities: await q(`SELECT DISTINCT v.id, v.ref, v.title, v.severity, v.status FROM risk_assets ra JOIN vulnerability_assets va ON va.asset_id = ra.asset_id
      JOIN vulnerabilities v ON v.id = va.vulnerability_id WHERE ra.risk_id = $1 AND v.status NOT IN ('remediated','false_positive') LIMIT 20`, [row.id]),
  }),
};

const riskAssessments: ResourceDef = {
  name: 'risk_assessments', label: 'Risk assessment', plural: 'Risk Assessments', module: 'risks', table: 'risk_assessments',
  view: 'v_risk_assessments', refPrefix: 'RAS', titleField: 'name', siteColumn: 'site_id', defaultSort: '-started_at', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    scope: long('Scope', W),
    site_id: site(),
    site_name: siteName(),
    methodology: text('Methodology', W),
    assessor_id: ref('Assessor', 'users', 'assessor_name', W),
    assessor_name: lbl('Assessor'),
    status: en('Status', ['planned', 'in_progress', 'in_review', 'completed'], W),
    started_at: date('Started', W),
    completed_at: date('Completed', W),
    summary: long('Summary', W),
    risks_identified: int('Risks identified', W),
  },
};

// ------------------------------- Backup & recovery -------------------------------------------

const backupPolicies: ResourceDef = {
  name: 'backup_policies', label: 'Backup policy', plural: 'Backup Policies', module: 'backups', table: 'backup_policies',
  view: 'v_backup_policies', refPrefix: 'BKP', titleField: 'name', defaultSort: 'name', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    scope: long('Scope', W),
    category_ids: arr('Asset categories', 'uuid', { ref: 'asset_categories', write: true }),
    backup_type: en('Backup type', BACKUP_TYPE, WR),
    frequency: text('Frequency', WR),
    retention_days: int('Retention (days)', WR),
    storage_location: text('Storage location reference', W),
    encryption_required: bool('Encryption required', W),
    offline_copy: bool('Offline copy', W),
    restore_test_frequency_days: int('Restore test every (days)', W),
    owner_id: owner(),
    owner_name: ownerName(),
    status: en('Status', ['draft', 'active', 'retired'], W),
    record_count: int('Covered assets'),
  },
};

const backupRecords: ResourceDef = {
  name: 'backup_records', label: 'Backup', plural: 'Backup Status', module: 'backups', table: 'backup_records', view: 'v_backup_records',
  refPrefix: 'BAK', titleField: 'asset_name', siteColumn: 'site_id', defaultSort: 'last_success_at', create: true, update: true,
  route: '/backups/status/:id',
  fields: {
    ref: text('ID', { search: true }),
    asset_id: ref('Asset', 'assets', 'asset_name', WR),
    asset_ref: text('Asset ID', { search: true }),
    asset_name: text('Asset', { search: true }),
    category_key: text('Category key', { filter: true, noExport: true }),
    category_name: lbl('Category'),
    criticality: en('Criticality', CRITICALITY),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    policy_id: ref('Policy', 'backup_policies', 'policy_name', W),
    policy_name: lbl('Policy'),
    backup_type: en('Backup type', BACKUP_TYPE, WR),
    source: text('Source', { ...WR, filter: true }),
    last_attempt_at: dt('Last attempt', W),
    last_success_at: dt('Last successful backup', W),
    days_since_success: int('Days since success', { filter: true }),
    status: en('Backup status', ['succeeded', 'failed', 'missing', 'stale', 'unknown'], W),
    failure_reason: long('Failure reason', W),
    retention_days: int('Retention (days)', W),
    storage_ref: text('Storage reference', W),
    integrity_status: en('Integrity', ['verified', 'failed', 'unknown'], W),
    encryption_status: en('Encryption', ['encrypted', 'unencrypted', 'unknown'], W),
    size_bytes: num('Size (bytes)'),
    restore_status: en('Restore verified', ['not_tested', 'verified', 'failed', 'overdue'], W),
    restore_verified_at: dt('Restore verified at'),
    owner_id: owner(),
    owner_name: ownerName(),
  },
  beforeWrite: (d, _c, existing) => {
    if (d.restore_status === 'verified' && existing?.restore_status !== 'verified') {
      throw badRequest('“Restore verified” is set by recording a passed restore test, not by editing the backup');
    }
    return d;
  },
  related: async (row) => ({
    tests: await q(`SELECT id, ref, scheduled_for, performed_at, result, actual_restore_minutes, findings, tester_name FROM v_restore_tests WHERE backup_record_id = $1 OR asset_id = $2 ORDER BY scheduled_for DESC`, [row.id, row.asset_id]),
  }),
};

const restoreTests: ResourceDef = {
  name: 'restore_tests', label: 'Restore test', plural: 'Restore Testing', module: 'backups', table: 'restore_tests', view: 'v_restore_tests',
  refPrefix: 'RST', titleField: 'asset_name', siteColumn: 'site_id', defaultSort: '-scheduled_for', create: true, update: true,
  fields: {
    ref: text('Test', { search: true }),
    asset_id: ref('Asset', 'assets', 'asset_name', WR),
    asset_ref: text('Asset ID'),
    asset_name: text('Asset', { search: true }),
    backup_record_id: ref('Backup', 'backup_records', 'backup_ref', W),
    backup_ref: lbl('Backup'),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    scheduled_for: date('Scheduled', WR),
    performed_at: dt('Performed', W),
    environment: text('Environment', W),
    result: en('Result', ['scheduled', 'passed', 'passed_with_issues', 'failed', 'cancelled'], W),
    actual_restore_minutes: int('Restore time (min)', W),
    findings: long('Findings / evidence', W),
    tester_id: ref('Tester', 'users', 'tester_name', W),
    tester_name: lbl('Tester'),
  },
  beforeWrite: (d, _c, existing) => {
    const result = d.result ?? existing?.result;
    if (['passed', 'passed_with_issues', 'failed'].includes(result) && !(d.performed_at ?? existing?.performed_at)) d.performed_at = new Date().toISOString();
    if (['passed', 'passed_with_issues', 'failed'].includes(result) && !(d.findings ?? existing?.findings)) throw badRequest('Record findings / evidence for a completed restore test');
    return d;
  },
  afterWrite: async (row, ctx) => {
    // Restore verification is derived only from a completed test.
    if (row.backup_record_id && ['passed', 'passed_with_issues'].includes(row.result)) {
      await ctx.db.query(`UPDATE backup_records SET restore_status = 'verified', restore_verified_at = $2 WHERE id = $1 AND org_id = $3`, [row.backup_record_id, row.performed_at, ctx.auth.orgId]);
    } else if (row.backup_record_id && row.result === 'failed') {
      await ctx.db.query(`UPDATE backup_records SET restore_status = 'failed' WHERE id = $1 AND org_id = $2`, [row.backup_record_id, ctx.auth.orgId]);
    }
  },
};

const recoveryPlans: ResourceDef = {
  name: 'recovery_plans', label: 'Recovery plan', plural: 'Recovery Plans', module: 'backups', table: 'recovery_plans', view: 'v_recovery_plans',
  refPrefix: 'RCV', titleField: 'name', siteColumn: 'site_id', defaultSort: 'name', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    site_id: site(),
    site_name: siteName(),
    scope: long('Scope', W),
    rto_hours: num('RTO (h)', W),
    rpo_hours: num('RPO (h)', W),
    dependencies: long('Recovery dependencies', W),
    steps: json('Steps', W),
    asset_ids: arr('Assets', 'uuid', { ref: 'assets', write: true }),
    asset_count: int('Assets'),
    owner_id: owner('Responsible'),
    owner_name: ownerName('Responsible'),
    last_exercised: date('Last exercised', W),
    last_reviewed: date('Last reviewed', W),
    status: en('Status', ['draft', 'approved', 'needs_review', 'retired'], W),
  },
  beforeWrite: (d) => {
    if (d.steps !== undefined && d.steps !== null) {
      if (!Array.isArray(d.steps) || d.steps.length > 200) throw badRequest('Steps must be a list of at most 200 items');
      d.steps = d.steps.map((s: any, i: number) => {
        const title = String(s?.title ?? '').trim();
        if (!title) throw badRequest(`Step ${i + 1} needs a title`);
        const minutes = s?.duration_minutes == null || s.duration_minutes === '' ? null : Number(s.duration_minutes);
        if (minutes !== null && (!Number.isFinite(minutes) || minutes < 0)) throw badRequest(`Step ${i + 1} has an invalid duration`);
        return { order: i + 1, title: title.slice(0, 300), owner: s?.owner ? String(s.owner).slice(0, 120) : null, duration_minutes: minutes, notes: s?.notes ? String(s.notes).slice(0, 2000) : null };
      });
    }
    for (const k of ['rto_hours', 'rpo_hours']) if (d[k] != null && d[k] < 0) throw badRequest('Recovery objectives cannot be negative');
    return d;
  },
};

// ------------------------------- Compliance -------------------------------------------------

const frameworks: ResourceDef = {
  name: 'frameworks', label: 'Framework', plural: 'Frameworks', module: 'compliance', table: 'frameworks', view: 'v_frameworks',
  refPrefix: 'FWK', titleField: 'name', defaultSort: 'name', create: true, update: true, route: '/compliance/frameworks/:id',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    version: text('Version', WR),
    description: long('Description', W),
    scope: long('Scope', W),
    content_source: en('Content source', ['organisation', 'licensed', 'summary_only'], W),
    license_note: long('Licence note', W),
    status: en('Status', ['draft', 'active', 'retired'], W),
    control_count: int('Controls'),
    applicable_count: int('Applicable'),
    assessed_count: int('Assessed'),
    implemented_count: int('Implemented'),
  },
};

const controls: ResourceDef = {
  name: 'controls', label: 'Control', plural: 'Controls', module: 'compliance', table: 'controls', view: 'v_controls', refPrefix: 'CTL',
  titleField: 'title', defaultSort: 'control_id', create: true, update: true, route: '/compliance/controls/:id',
  fields: {
    ref: text('ID', { search: true }),
    framework_id: ref('Framework', 'frameworks', 'framework_name', WR),
    framework_name: lbl('Framework'),
    control_id: text('Control', { ...WR, search: true }),
    title: text('Title', { ...WR, search: true }),
    description: long('Description', W),
    domain: text('Domain', WF),
    owner_id: owner('Control owner'),
    owner_name: ownerName('Control owner'),
    applicability: en('Applicability', ['applicable', 'not_applicable', 'to_be_determined'], W),
    applicability_reason: long('Applicability rationale', W),
    implementation_status: en('Implementation', ['implemented', 'partially_implemented', 'planned', 'not_implemented'], W),
    assessment_status: en('Assessment', ['not_assessed', 'effective', 'partially_effective', 'ineffective'], W),
    last_assessed: date('Last assessed', W),
    next_review: date('Next review', W),
    evidence_count: int('Current evidence', { filter: true }),
  },
  beforeWrite: (d, _c, existing) => {
    if ((d.applicability ?? existing?.applicability) === 'not_applicable' && !(d.applicability_reason ?? existing?.applicability_reason)) {
      throw badRequest('Marking a control not applicable requires a rationale');
    }
    if (d.assessment_status && d.assessment_status !== 'not_assessed' && !d.last_assessed) d.last_assessed = new Date().toISOString().slice(0, 10);
    return d;
  },
  related: async (row) => ({
    evidence: await q(`SELECT e.id, e.ref, e.title, e.kind, e.status, e.valid_until, e.review_date FROM control_evidence ce JOIN evidence e ON e.id = ce.evidence_id WHERE ce.control_id = $1`, [row.id]),
    findings: await q(`SELECT id, ref, title, severity, status FROM audit_findings WHERE control_id = $1`, [row.id]),
    policies: await q(`SELECT id, ref, title, version, status FROM policies WHERE $1 = ANY(control_ids)`, [row.id]),
  }),
};

const policies: ResourceDef = {
  name: 'policies', label: 'Policy', plural: 'Policies & Procedures', module: 'compliance', table: 'policies', view: 'v_policies',
  refPrefix: 'POL', titleField: 'title', defaultSort: 'title', create: true, update: true, materialFields: ['content', 'version'],
  route: '/compliance/policies/:id',
  fields: {
    ref: text('ID', { search: true }),
    title: text('Title', { ...WR, search: true }),
    doc_type: en('Type', ['policy', 'standard', 'procedure', 'guideline'], WR),
    version: text('Version', WR),
    summary: long('Summary', W),
    content: long('Content', W),
    owner_id: owner(),
    owner_name: ownerName(),
    approver_name: lbl('Approver'),
    approved_at: dt('Approved'),
    effective_date: date('Effective', W),
    review_date: date('Review date', W),
    review_overdue: bool('Review overdue'),
    status: en('Status', ['draft', 'in_review', 'approved', 'retired'], W),
    versions: json('Version history'),
    control_ids: arr('Mapped controls', 'uuid', { ref: 'controls', write: true }),
  },
  beforeWrite: (d, ctx, existing) => {
    if (d.status === 'approved' && existing?.status !== 'approved') throw badRequest('Policies are approved through the approval workflow');
    if (existing && (d.content !== undefined && d.content !== existing.content) && existing.status === 'approved') {
      d.status = 'draft';
      d.versions = [...(existing.versions ?? []), { version: existing.version, approvedAt: existing.approved_at, archivedAt: new Date().toISOString(), by: ctx.auth.name }];
    }
    return d;
  },
};

const evidence: ResourceDef = {
  name: 'evidence', label: 'Evidence', plural: 'Evidence', module: 'compliance', table: 'evidence', view: 'v_evidence', refPrefix: 'EVD',
  titleField: 'title', defaultSort: '-created_at', create: true, update: true, writePerm: 'compliance:write',
  fields: {
    ref: text('ID', { search: true }),
    title: text('Title', { ...WR, search: true }),
    kind: en('Type', ['document', 'screenshot', 'log', 'pcap_summary', 'config_export', 'test_record', 'report', 'attestation', 'other'], W),
    description: long('Description', W),
    record_type: text('Linked record type', { filter: true }),
    record_id: { label: 'Linked record', type: 'uuid', filter: true },
    filename: text('File'),
    mime_type: text('MIME type'),
    size_bytes: num('Size'),
    sha256: text('SHA-256'),
    restricted: bool('Restricted', W),
    valid_from: date('Valid from', W),
    valid_until: date('Valid until', W),
    review_date: date('Review date', W),
    status: en('Status', ['requested', 'current', 'expiring', 'expired', 'rejected'], W),
    uploaded_by_name: lbl('Uploaded by'),
  },
};

const audits: ResourceDef = {
  name: 'audits', label: 'Audit', plural: 'Audit Assessments', module: 'compliance', table: 'audits', view: 'v_audits', refPrefix: 'AUD',
  titleField: 'name', siteColumn: 'site_id', defaultSort: '-scheduled_start', create: true, update: true, route: '/compliance/audits/:id',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    audit_type: en('Type', ['internal', 'external', 'self_assessment', 'regulatory'], WR),
    framework_id: ref('Framework', 'frameworks', 'framework_name', W),
    framework_name: lbl('Framework'),
    site_id: site(),
    site_name: siteName(),
    scope: long('Scope', W),
    lead_auditor: text('Lead auditor', W),
    owner_id: owner(),
    owner_name: ownerName(),
    scheduled_start: date('Start', W),
    scheduled_end: date('End', W),
    status: en('Status', ['planned', 'fieldwork', 'reporting', 'completed', 'cancelled'], W),
    worksheet: json('Worksheet', W),
    finding_count: int('Findings'),
    open_finding_count: int('Open findings'),
    signed_off_at: dt('Signed off'),
  },
};

const findings: ResourceDef = {
  name: 'audit_findings', label: 'Finding', plural: 'Findings & Corrective Actions', module: 'compliance', table: 'audit_findings',
  view: 'v_audit_findings', refPrefix: 'FND', titleField: 'title', siteColumn: 'site_id', defaultSort: 'due_date', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    audit_id: ref('Audit', 'audits', 'audit_name', W),
    audit_ref: text('Audit ID'),
    audit_name: lbl('Audit'),
    control_id: ref('Control', 'controls', 'control_code', W),
    control_code: lbl('Control'),
    title: text('Finding', { ...WR, search: true }),
    description: long('Description', W),
    severity: en('Severity', ['critical', 'high', 'medium', 'low', 'observation'], WR),
    site_id: site(),
    site_name: siteName(),
    owner_id: owner(),
    owner_name: ownerName(),
    corrective_action: long('Corrective action', W),
    due_date: date('Due', W),
    overdue: bool('Overdue'),
    status: en('Status', ['open', 'action_planned', 'in_progress', 'pending_verification', 'closed', 'risk_accepted'], W),
    closure_evidence: long('Closure evidence', W),
    reviewer_name: lbl('Reviewer'),
    reviewer_signoff_at: dt('Reviewer sign-off'),
  },
  beforeWrite: (d, _c, existing) => {
    if (d.status === 'closed' && existing?.status !== 'closed') throw badRequest('Findings are closed through reviewer sign-off');
    if (d.status === 'pending_verification' && !(d.closure_evidence ?? existing?.closure_evidence)) throw badRequest('Provide closure evidence before requesting verification');
    return d;
  },
};

// ------------------------------- Tasks, changes & approvals -----------------------------------

export const TASK_STATUS = ['todo', 'in_progress', 'blocked', 'in_review', 'done', 'cancelled'] as const;
const tasks: ResourceDef = {
  name: 'tasks', label: 'Task', plural: 'Tasks', module: 'tasks', table: 'tasks', view: 'v_tasks', refPrefix: 'TSK', titleField: 'title',
  siteColumn: 'site_id', defaultSort: 'due_date', create: true, update: true, route: '/tasks/:id',
  fields: {
    ref: text('Task', { search: true, filter: true }),
    title: text('Title', { ...WR, search: true }),
    description: long('Description', W),
    type: en('Type', ['general', 'remediation', 'mitigation', 'change', 'review', 'corrective_action', 'evidence_request', 'restore_test', 'recertification', 'investigation'], W),
    priority: en('Priority', SEV4, W),
    status: en('Status', TASK_STATUS, W),
    owner_id: owner(),
    owner_name: ownerName(),
    site_id: site(),
    site_name: siteName(),
    due_date: date('Due', W),
    scheduled_for: dt('Scheduled', W),
    overdue: bool('Overdue'),
    checklist: json('Checklist', W),
    checklist_total: int('Checklist items'),
    checklist_done: int('Checklist done'),
    dependencies: arr('Depends on', 'uuid', { ref: 'tasks', write: true }),
    links: json('Linked records', W),
    completion_evidence: long('Completion evidence', W),
    requires_retest: bool('Requires retest', W),
    created_by_name: lbl('Created by'),
    completed_at: dt('Completed'),
  },
  beforeWrite: async (d, ctx, existing) => {
    if (!existing) d.created_by = ctx.auth.userId;
    const status = d.status ?? existing?.status;
    if (status === 'done' && existing?.status !== 'done' && (d.type ?? existing?.type) === 'remediation' && !existing?.closure_approved_by) {
      throw badRequest('Remediation tasks are closed through independent closure approval (Remediation Tracking › Approve closure). Move to In review instead.');
    }
    if (status === 'done' && existing?.status !== 'done') {
      if (!(d.completion_evidence ?? existing?.completion_evidence)) throw badRequest('Completing a task requires completion evidence');
      const deps: string[] = d.dependencies ?? existing?.dependencies ?? [];
      if (deps.length) {
        const open = await ctx.db.query(`SELECT ref FROM tasks WHERE id = ANY($1::uuid[]) AND status NOT IN ('done','cancelled')`, [deps]);
        if (open.length) throw badRequest(`Blocked by unfinished dependencies: ${open.map((r: any) => r.ref).join(', ')}`);
      }
      const checklist = d.checklist ?? existing?.checklist ?? [];
      if (checklist.some((c: any) => !c.done)) throw badRequest('Complete all checklist items first');
      d.completed_at = new Date().toISOString();
    }
    if (existing && d.dependencies?.includes(existing.id)) throw badRequest('A task cannot depend on itself');
    if (d.checklist !== undefined && d.checklist !== null) {
      if (!Array.isArray(d.checklist) || d.checklist.length > 100) throw badRequest('Checklist must be a list of at most 100 items');
      d.checklist = d.checklist.map((c: any, i: number) => {
        const text = String(c?.text ?? '').trim();
        if (!text) throw badRequest(`Checklist item ${i + 1} is empty`);
        return { id: String(c?.id ?? `c${i + 1}`).slice(0, 40), text: text.slice(0, 300), done: !!c?.done };
      });
    }
    if (d.links !== undefined && d.links !== null) {
      const LINK_TYPES = ['asset', 'vulnerability', 'risk', 'incident', 'patch', 'change_request', 'audit_finding', 'control', 'backup', 'restore_test', 'alert', 'deployment', 'policy', 'audit', 'network_flow', 'segmentation_deviation'];
      if (!Array.isArray(d.links) || d.links.length > 50) throw badRequest('Linked records must be a list of at most 50 items');
      d.links = d.links.map((l: any) => {
        if (!LINK_TYPES.includes(l?.type) || !/^[0-9a-f-]{36}$/i.test(String(l?.id ?? ''))) throw badRequest('Invalid linked record');
        return { type: l.type, id: String(l.id), label: l.label ? String(l.label).slice(0, 200) : null };
      });
    }
    return d;
  },
};

const changeRequests: ResourceDef = {
  name: 'change_requests', label: 'Change request', plural: 'Change Requests', module: 'tasks', table: 'change_requests',
  view: 'v_change_requests', refPrefix: 'CR', titleField: 'title', siteColumn: 'site_id', defaultSort: '-created_at', create: true, update: true,
  materialFields: ['scope', 'implementation_plan', 'recovery_plan', 'window_id', 'asset_ids', 'validation_plan'], route: '/tasks/changes/:id',
  fields: {
    ref: text('Change', { search: true, filter: true }),
    title: text('Title', { ...WR, search: true }),
    category: en('Category', ['standard', 'normal', 'emergency'], W),
    change_type: en('Change type', ['patch', 'firmware', 'configuration', 'network', 'access', 'restore', 'other'], W),
    scope: long('Scope', W),
    reason: long('Reason', W),
    impact: long('Impact', W),
    implementation_plan: long('Implementation plan', W),
    validation_plan: long('Validation', W),
    recovery_plan: long('Recovery plan', W),
    window_id: ref('Maintenance window', 'maintenance_windows', 'window_title', W),
    window_title: lbl('Maintenance window'),
    window_start: dt('Window start'),
    site_id: site(),
    site_name: siteName(),
    asset_ids: arr('Assets', 'uuid', { ref: 'assets', write: true }),
    asset_count: int('Assets'),
    risk_level: en('Risk', SEV4, W),
    safety_review: en('Safety review', ['required', 'completed', 'not_required'], W),
    status: en('Status', ['draft', 'submitted', 'approved', 'rejected', 'scheduled', 'implementing', 'completed', 'failed', 'cancelled']),
    approval_status: en('Approval', ['pending', 'approved', 'rejected', 'expired', 'invalidated', 'withdrawn']),
    requested_by_name: lbl('Requested by'),
  },
  beforeWrite: (d, ctx, existing) => {
    if (!existing) { d.requested_by = ctx.auth.userId; d.status = 'draft'; }
    return d;
  },
  afterWrite: async (row, ctx, existing) => {
    // A material change to a submitted/approved change returns it to draft (approval was invalidated by the engine).
    if (existing && ['submitted', 'approved', 'scheduled'].includes(existing.status) &&
        changeRequests.materialFields!.some((k) => JSON.stringify(existing[k]) !== JSON.stringify(row[k]))) {
      await ctx.db.query(`UPDATE change_requests SET status = 'draft' WHERE id = $1`, [row.id]);
    }
  },
  related: async (row) => ({
    assets: await q(`SELECT id, ref, name, criticality, safety_relevant, site_name, zone_name FROM v_assets WHERE id = ANY($1::uuid[])`, [row.asset_ids ?? []]),
    approvals: await q(`SELECT id, ref, status, current_stage_name, created_at FROM v_approvals WHERE subject_type = 'change_request' AND subject_id = $1 ORDER BY created_at DESC`, [row.id]),
    window: row.window_id ? (await q(`SELECT * FROM v_maintenance_windows WHERE id = $1`, [row.window_id]))[0] : null,
    dependencies: await q(`SELECT r.kind, sa.name AS source_name, ta.name AS target_name, ta.criticality AS target_criticality, ta.safety_relevant AS target_safety
      FROM asset_relationships r JOIN assets sa ON sa.id = r.source_asset_id JOIN assets ta ON ta.id = r.target_asset_id
      WHERE r.source_asset_id = ANY($1::uuid[]) OR r.target_asset_id = ANY($1::uuid[])`, [row.asset_ids ?? []]),
  }),
};

const approvals: ResourceDef = {
  name: 'approvals', label: 'Approval', plural: 'Approvals', module: 'tasks', table: 'approvals', view: 'v_approvals', titleField: 'title',
  siteColumn: 'site_id', defaultSort: '-created_at', route: '/tasks/approvals/:id',
  fields: {
    ref: text('Approval', { search: true, filter: true }),
    title: text('Title', { search: true }),
    summary: long('Summary'),
    subject_type: en('Type', ['change_request', 'deployment', 'assessment_job', 'vuln_exception', 'risk_acceptance', 'access_request', 'response_action', 'config_restore', 'detection_rule', 'ai_action', 'policy', 'audit_closure']),
    subject_ref: text('Subject', { search: true }),
    subject_id: { label: 'Subject ID', type: 'uuid' },
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    status: en('Status', ['pending', 'approved', 'rejected', 'expired', 'invalidated', 'withdrawn']),
    current_stage: int('Stage'),
    current_stage_name: lbl('Current stage'),
    stage_count: int('Stages'),
    requested_by: ref('Requested by', 'users', 'requested_by_name'),
    requested_by_name: lbl('Requested by'),
    expires_at: dt('Expires'),
    decided_at: dt('Decided'),
    stages: json('Stages'),
  },
};

// ------------------------------- Reports, platform & admin -------------------------------------

const reportTemplates: ResourceDef = {
  name: 'report_templates', label: 'Report template', plural: 'Report Templates', module: 'reports', table: 'report_templates',
  view: 'v_report_templates', refPrefix: 'RPT', titleField: 'name', defaultSort: 'name', create: true, update: true, remove: true,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    report_type: text('Report type', { ...WR, filter: true }),
    description: long('Description', W),
    filters: json('Filters', W),
    sections: arr('Sections', 'text', W),
    columns: arr('Columns', 'text', W),
    is_system: bool('System template'),
    created_by_name: lbl('Created by'),
  },
  beforeWrite: (d, ctx, existing) => {
    if (existing?.is_system) throw badRequest('System templates are read-only; save a copy instead');
    if (!existing) d.created_by = ctx.auth.userId;
    return d;
  },
};

const reportSchedules: ResourceDef = {
  name: 'report_schedules', label: 'Scheduled report', plural: 'Scheduled Reports', module: 'reports', table: 'report_schedules',
  view: 'v_report_schedules', refPrefix: 'SCH', titleField: 'name', defaultSort: 'next_run_at', create: true, update: true, remove: true,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    template_id: ref('Template', 'report_templates', 'template_name', W),
    template_name: lbl('Template'),
    report_type: text('Report type', { ...WR, filter: true }),
    filters: json('Filters', W),
    frequency: en('Frequency', ['daily', 'weekly', 'monthly'], WR),
    day_of_week: int('Day of week', W),
    day_of_month: int('Day of month', W),
    time_of_day: text('Time', WR),
    timezone: text('Timezone', WR),
    formats: arr('Formats', 'text', WR),
    recipients: arr('Recipients', 'text', WR),
    link_expiry_days: int('Link expiry (days)', W),
    owner_name: ownerName(),
    status: en('Status', ['active', 'paused', 'failing'], W),
    next_run_at: dt('Next run'),
    last_run_at: dt('Last run'),
    last_status: text('Last status'),
  },
  beforeWrite: async (d, ctx, existing) => {
    if (!existing) d.owner_id = ctx.auth.userId;
    if (d.formats && d.formats.some((f: string) => !['pdf', 'xlsx', 'docx', 'html'].includes(f))) throw badRequest('Formats must be one or more of pdf, xlsx, docx, html');
    if (d.recipients) {
      const policy = (await ctx.db.query<any>(`SELECT value FROM org_settings WHERE org_id = $1 AND key = 'smtp'`, [ctx.auth.orgId]))[0]?.value;
      const domains: string[] = policy?.allowedRecipientDomains ?? [];
      for (const r of d.recipients) {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r)) throw badRequest(`Invalid recipient: ${r}`);
        if (domains.length && !domains.some((dm) => r.toLowerCase().endsWith('@' + dm.toLowerCase()))) throw badRequest(`Recipient ${r} is outside the allowed domains (${domains.join(', ')})`);
      }
    }
    const { nextRunAt } = await import('../../services/schedule.js');
    const merged = { ...existing, ...d };
    d.next_run_at = nextRunAt(merged.frequency, merged.time_of_day, merged.timezone, merged.day_of_week, merged.day_of_month).toISOString();
    return d;
  },
};

const jobs: ResourceDef = {
  name: 'jobs', label: 'Background job', plural: 'Background Jobs', module: 'reports', table: 'jobs', view: 'v_jobs', titleField: 'title',
  defaultSort: '-created_at', route: '/jobs',
  fields: {
    title: text('Job', { search: true }),
    type: en('Type', ['export', 'report', 'import', 'scheduled_report', 'integration_sync', 'retention', 'email']),
    status: en('Status', ['queued', 'running', 'completed', 'failed', 'cancelled']),
    progress: int('Progress %'),
    resource: text('Resource', { filter: true }),
    user_id: ref('User', 'users', 'user_name'),
    user_name: lbl('Requested by'),
    error: long('Error'),
    result: json('Result'),
    attempts: int('Attempts'),
    started_at: dt('Started'),
    finished_at: dt('Finished'),
  },
};

const files: ResourceDef = {
  name: 'files', label: 'Export', plural: 'Export History', module: 'reports', table: 'files', view: 'v_files', titleField: 'filename',
  defaultSort: '-created_at',
  fields: {
    filename: text('File', { search: true }),
    kind: en('Kind', ['export', 'report', 'import', 'evidence', 'logo', 'snapshot']),
    mime_type: text('Format', { filter: true }),
    size_bytes: num('Size'),
    resource: text('Source', { filter: true }),
    created_by: ref('Created by', 'users', 'created_by_name'),
    created_by_name: lbl('Created by'),
    expires_at: dt('Link expires'),
    download_count: int('Downloads'),
  },
};

const imports: ResourceDef = {
  name: 'import_runs', label: 'Import', plural: 'Import History', module: 'assets', table: 'import_runs', view: 'v_import_runs',
  refPrefix: 'IMP', titleField: 'filename', defaultSort: '-created_at', route: '/imports/:id',
  fields: {
    ref: text('Import', { search: true }),
    resource: text('Target', { filter: true }),
    filename: text('File', { search: true }),
    status: en('Status', ['validating', 'ready', 'importing', 'completed', 'failed', 'cancelled']),
    total_rows: int('Rows'),
    valid_rows: int('Valid'),
    error_rows: int('Errors', { filter: true }),
    duplicate_rows: int('Duplicates'),
    created_rows: int('Created'),
    updated_rows: int('Updated'),
    created_by_name: lbl('Imported by'),
    finished_at: dt('Finished'),
  },
};

const integrations: ResourceDef = {
  name: 'integrations', label: 'Integration', plural: 'Integrations', module: 'integrations', table: 'integrations', view: 'v_integrations',
  titleField: 'name', defaultSort: 'name', update: false, route: '/integrations/:id', // configure via /integrations/:id endpoints (URL, credential and test checks)
  fields: {
    name: text('Name', { ...W, search: true }),
    category: en('Category', ['ot_sensor', 'siem', 'firewall', 'vendor', 'backup', 'itsm', 'webhook', 'threat_intel', 'identity', 'remote_access']),
    provider: text('Provider', { filter: true, search: true }),
    description: long('Description'),
    capabilities: arr('Capabilities', 'text', { filter: true }),
    support_level: en('Support', ['supported', 'demo', 'unsupported', 'beta']),
    status: en('Status', ['not_configured', 'connected', 'degraded', 'error', 'disabled']),
    config: json('Configuration'),
    scope: json('Scope'),
    data_mapping: json('Data mapping'),
    sync_frequency_minutes: int('Sync every (min)'),
    last_sync_at: dt('Last sync'),
    last_success_at: dt('Last successful sync'),
    credential_rotated_at: dt('Credential rotated'),
    has_credentials: bool('Credentials stored'),
    error_count: int('Errors'),
  },
};

const auditEvents: ResourceDef = {
  name: 'audit_events', label: 'Audit event', plural: 'Audit Logs', module: 'audit', table: 'audit_events', view: 'v_audit_events',
  titleField: 'action', defaultSort: '-at',
  fields: {
    at: dt('Timestamp'),
    actor_id: ref('Actor', 'users', 'actor_label'),
    actor_label: text('Actor', { search: true, filter: true }),
    action: text('Action', { search: true, filter: true }),
    target_type: text('Target type', { filter: true }),
    target_id: { label: 'Target ID', type: 'uuid', filter: true },
    target_label: text('Target', { search: true }),
    source: en('Source', ['ui', 'api', 'ai', 'system', 'worker', 'integration']),
    outcome: en('Outcome', ['success', 'failure', 'denied']),
    ip: text('IP address', { filter: true }),
    changes: json('Changes (masked)'),
  },
};

const users: ResourceDef = {
  name: 'users', label: 'User', plural: 'Application Users', module: 'admin', table: 'users', view: 'v_users', titleField: 'name',
  defaultSort: 'name', route: '/admin/users/:id',
  fields: {
    name: text('Name', { search: true }),
    email: text('Email', { search: true }),
    job_title: text('Job title', { filter: true }),
    department: text('Department', { filter: true }),
    role_id: ref('Role', 'roles', 'role_name'),
    role_key: text('Role key', { filter: true }),
    role_name: lbl('Role'),
    site_ids: arr('Site scope', 'uuid', { ref: 'sites' }),
    status: en('Membership', ['invited', 'active', 'suspended']),
    user_status: en('Account', ['invited', 'active', 'suspended', 'locked']),
    mfa_enabled: bool('MFA'),
    is_emergency: bool('Emergency access'),
    last_login_at: dt('Last login'),
    last_reviewed_at: dt('Last access review'),
    review_due: bool('Access review due'),
  },
};

const roles: ResourceDef = {
  name: 'roles', label: 'Role', plural: 'Roles', module: 'admin', table: 'roles', view: 'v_roles', titleField: 'name', defaultSort: 'name',
  fields: {
    key: text('Key', { search: true }),
    name: text('Name', { search: true }),
    description: long('Description'),
    permissions: arr('Permissions'),
    is_system: bool('System role'),
    member_count: int('Members'),
  },
};

const apiKeys: ResourceDef = {
  name: 'api_keys', label: 'API key', plural: 'API Keys & Service Accounts', module: 'admin', table: 'api_keys', view: 'v_api_keys',
  titleField: 'name', defaultSort: '-created_at',
  fields: {
    name: text('Name', { search: true }),
    prefix: text('Key prefix'),
    scopes: arr('Scopes', 'text', { filter: true }),
    service_account: bool('Service account'),
    expires_at: dt('Expires'),
    last_used_at: dt('Last used'),
    revoked_at: dt('Revoked'),
    created_by_name: lbl('Created by'),
  },
};

const emailLog: ResourceDef = {
  name: 'email_log', label: 'Email', plural: 'Email Delivery Log', module: 'admin', table: 'email_log', view: 'v_email_log',
  titleField: 'subject', defaultSort: '-created_at',
  fields: {
    recipient: text('Recipient', { search: true }),
    subject: text('Subject', { search: true }),
    template: text('Template', { filter: true }),
    status: en('Status', ['queued', 'sent', 'failed', 'suppressed', 'simulated']),
    error: long('Error'),
    attempts: int('Attempts'),
    sent_at: dt('Sent'),
  },
};

registerResource(risks, riskAssessments, backupPolicies, backupRecords, restoreTests, recoveryPlans, frameworks, controls, policies, evidence,
  audits, findings, tasks, changeRequests, approvals, reportTemplates, reportSchedules, jobs, files, imports, integrations, auditEvents,
  users, roles, apiKeys, emailLog);
