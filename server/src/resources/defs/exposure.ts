import { q } from '../../db/index.js';
import { badRequest } from '../../lib/errors.js';
import { registerResource } from '../engine.js';
import {
  arr, bool, CRITICALITY, date, dt, en, int, json, lbl, long, num, owner, ownerName, ref, SEV4, SEVERITY, site, siteName, text, W, WF, WR,
} from '../fields.js';
import type { ResourceDef } from '../types.js';

// ------------------------------- Network visibility ---------------------------------------

const conduits: ResourceDef = {
  name: 'conduits', label: 'Conduit', plural: 'Conduits', module: 'network', table: 'conduits', view: 'v_conduits', refPrefix: 'CND',
  titleField: 'name', siteColumn: 'site_id', defaultSort: 'name', create: true, update: true, remove: false, route: '/network/zones?conduit=:id',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    from_zone_id: ref('From zone', 'zones', 'from_zone_name', WR),
    from_zone_name: lbl('From zone'),
    to_zone_id: ref('To zone', 'zones', 'to_zone_name', WR),
    to_zone_name: lbl('To zone'),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    allowed_protocols: arr('Authorised protocols', 'text', { ...W, filter: true }),
    allowed_ports: arr('Authorised ports', 'integer', W),
    direction: en('Direction', ['inbound', 'outbound', 'bidirectional'], W),
    enforcement_point: text('Enforcement point', W),
    owner_id: owner(),
    owner_name: ownerName(),
    description: long('Description / evidence', W),
    status: en('Status', ['draft', 'approved', 'under_review', 'retired'], W),
    flow_count: int('Observed flows'),
  },
};

const FLOW_APPROVAL = ['approved', 'unreviewed', 'unapproved', 'escalated'] as const;
const flows: ResourceDef = {
  name: 'network_flows', label: 'Communication flow', plural: 'Communication Flows', module: 'network', table: 'network_flows',
  view: 'v_network_flows', refPrefix: 'FLW', titleField: 'ref', siteColumn: 'site_id', defaultSort: '-last_seen', update: true, create: true,
  route: '/network/flows/:id',
  fields: {
    ref: text('Flow', { search: true }),
    src_asset_id: ref('Source asset', 'assets', 'src_name', W),
    src_name: lbl('Source'),
    src_ip: text('Source IP', { ...WR, search: true, filter: true }),
    dst_asset_id: ref('Destination asset', 'assets', 'dst_name', W),
    dst_name: lbl('Destination'),
    dst_ip: text('Destination IP', { ...WR, search: true, filter: true }),
    src_zone_name: lbl('Source zone', { filter: true }),
    dst_zone_name: lbl('Destination zone', { filter: true }),
    protocol: text('Protocol', { ...WR, filter: true, search: true }),
    port: int('Port', { ...W, filter: true }),
    transport: en('Transport', ['tcp', 'udp', 'l2'], W),
    direction: en('Direction', ['unidirectional', 'bidirectional'], W),
    site_id: site(),
    site_name: siteName(),
    conduit_id: ref('Conduit', 'conduits', 'conduit_name', W),
    conduit_name: lbl('Conduit'),
    first_seen: dt('First seen', W),
    last_seen: dt('Last seen', W),
    bytes_total: num('Bytes'),
    packets_total: num('Packets'),
    sessions_24h: int('Sessions (24h)'),
    approval_status: en('Approval', FLOW_APPROVAL, W),
    in_baseline: bool('In baseline', W),
    unusual: bool('Unusual', W),
    unusual_reason: text('Unusual reason', W),
    origin: en('Origin', ['observed', 'documented'], W),
    max_criticality: en('Max criticality', CRITICALITY),
  },
  beforeWrite: (d, _ctx, existing) => {
    if (!existing && d.origin === undefined) d.origin = 'documented'; // manual entries are documented, not observed
    if (!existing) { d.first_seen ??= new Date().toISOString(); d.last_seen ??= d.first_seen; }
    return d;
  },
  related: async (row) => ({
    stats: await q(`SELECT day, bytes, sessions, baseline_bytes FROM flow_stats WHERE flow_id = $1 ORDER BY day`, [row.id]),
    deviations: await q(`SELECT id, ref, title, severity, status FROM segmentation_deviations WHERE flow_id = $1`, [row.id]),
  }),
};

const segPolicies: ResourceDef = {
  name: 'segmentation_policies', label: 'Segmentation policy', plural: 'Segmentation Policies', module: 'network',
  table: 'segmentation_policies', view: 'v_segmentation_policies', refPrefix: 'SEG', titleField: 'name', defaultSort: 'name',
  create: true, update: true, remove: false,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    from_zone_id: ref('From zone', 'zones', 'from_zone_name', W),
    from_zone_name: lbl('From zone'),
    to_zone_id: ref('To zone', 'zones', 'to_zone_name', W),
    to_zone_name: lbl('To zone'),
    protocol: text('Protocol', WF),
    port: int('Port', W),
    action: en('Action', ['allow', 'deny'], WR),
    rationale: long('Rationale', W),
    status: en('Status', ['draft', 'active', 'retired'], W),
  },
};

const deviations: ResourceDef = {
  name: 'segmentation_deviations', label: 'Segmentation deviation', plural: 'Segmentation Deviations', module: 'network',
  table: 'segmentation_deviations', view: 'v_segmentation_deviations', refPrefix: 'DEV', titleField: 'title', siteColumn: 'site_id',
  defaultSort: '-severity', update: true, route: '/network/segmentation/:id',
  fields: {
    ref: text('ID', { search: true }),
    title: text('Deviation', { search: true }),
    severity: en('Severity', SEV4, W),
    policy_id: ref('Policy', 'segmentation_policies', 'policy_name'),
    policy_name: lbl('Violated policy'),
    flow_id: ref('Flow', 'network_flows', 'ref'),
    src_name: lbl('Source'),
    dst_name: lbl('Destination'),
    protocol: text('Protocol', { filter: true }),
    port: int('Port'),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    proposed_action: long('Proposed corrective action', W),
    status: en('Status', ['open', 'in_progress', 'exception', 'resolved'], W),
    exception_reason: long('Exception reason', W),
    exception_expires: date('Exception expiry', W),
    owner_id: owner(),
    owner_name: ownerName(),
    detected_at: dt('Detected'),
  },
  beforeWrite: (d, _c, existing) => {
    const status = d.status ?? existing?.status;
    if (status === 'exception' && !(d.exception_reason ?? existing?.exception_reason)) throw badRequest('An exception requires a reason');
    if (status === 'exception' && !(d.exception_expires ?? existing?.exception_expires)) throw badRequest('An exception requires an expiry date');
    return d;
  },
};

// ------------------------------- Vulnerability management ----------------------------------

const advisories: ResourceDef = {
  name: 'vendor_advisories', label: 'Vendor advisory', plural: 'Vendor Advisories', module: 'vulns', table: 'vendor_advisories',
  view: 'v_vendor_advisories', refPrefix: 'ADV', titleField: 'title', defaultSort: '-published_at', update: true, create: true,
  route: '/patches/advisories/:id',
  fields: {
    ref: text('ID', { search: true }),
    advisory_id: text('Advisory', { ...WR, search: true }),
    vendor: text('Vendor', { ...WR, filter: true, search: true }),
    title: text('Title', { ...WR, search: true }),
    summary: long('Summary', W),
    severity: en('Severity', SEVERITY, WR),
    products: arr('Products', 'text', { ...W, search: true }),
    cves: arr('CVEs', 'text', { ...W, search: true, filter: true }),
    url: text('URL', W),
    source: text('Source', { ...WR, filter: true }),
    published_at: dt('Published', WR),
    matched_asset_count: int('Matched assets', { filter: true }),
    review_status: en('Review', ['new', 'reviewed', 'not_applicable', 'actioned'], W),
  },
  related: async (row) => ({
    vulnerabilities: await q(`SELECT id, ref, cve, title, severity, status, site_name, affected_asset_count, confidence FROM v_vulnerabilities WHERE advisory_id = $1 ORDER BY ref`, [row.id]),
    assets: await q(`SELECT DISTINCT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.zone_name, a.vendor, a.model, a.firmware, va.detected_version, va.status
                     FROM vulnerabilities v JOIN vulnerability_assets va ON va.vulnerability_id = v.id JOIN v_assets a ON a.id = va.asset_id WHERE v.advisory_id = $1 ORDER BY a.name`, [row.id]),
    patches: await q(`SELECT id, ref, title, update_type, target_version, compatibility_status, test_status, lifecycle FROM patches WHERE advisory_id = $1 ORDER BY ref`, [row.id]),
  }),
};

export const VULN_STATUS = ['open', 'triaged', 'in_remediation', 'mitigated', 'remediated', 'risk_accepted', 'false_positive'] as const;
const vulns: ResourceDef = {
  name: 'vulnerabilities', label: 'Vulnerability', plural: 'Vulnerabilities', module: 'vulns', table: 'vulnerabilities',
  view: 'v_vulnerabilities', refPrefix: 'VUL', titleField: 'title', siteColumn: 'site_id', defaultSort: '-priority_score',
  create: true, update: true, route: '/vulnerabilities/:id',
  description: 'Vulnerability findings with evidence, confidence and operational context.',
  fields: {
    ref: text('Finding ID', { search: true, filter: true }),
    cve: text('Identifier', { ...W, search: true, filter: true }),
    title: text('Title', { ...WR, search: true }),
    description: long('Description', W),
    severity: en('Severity', SEVERITY, WR),
    cvss_score: num('CVSS', { ...W, filter: true }),
    cvss_vector: text('CVSS vector', W),
    scoring_source: text('Scoring source', WF),
    advisory_id: ref('Advisory', 'vendor_advisories', 'advisory_code', W),
    advisory_code: lbl('Vendor advisory'),
    vendor: text('Vendor', { ...WF, search: true }),
    product: text('Product', { ...WF, search: true }),
    affected_versions: text('Affected versions', W),
    fixed_versions: text('Fixed versions', W),
    discovery_source: text('Discovery source', { ...WR, filter: true }),
    confidence: en('Confidence', ['confirmed', 'suspected', 'needs_validation'], WR),
    exploit_status: en('Exploit', ['known_exploited', 'poc_available', 'none_known', 'unknown'], W),
    exploit_source: text('Exploit source', W),
    network_exposure: en('Exposure', ['internet', 'enterprise', 'ot_only', 'isolated', 'unknown'], W),
    priority_score: int('Priority score', { filter: true }),
    priority: en('Priority', ['p1', 'p2', 'p3', 'p4']),
    priority_factors: json('Priority factors'),
    operational_impact: long('Operational impact', W),
    remediation: long('Remediation recommendation', W),
    compensating_controls: long('Compensating controls', W),
    patch_available: bool('Patch available', W),
    site_id: site(),
    site_name: siteName(),
    owner_id: owner(),
    owner_name: ownerName(),
    due_date: date('Due', W),
    status: en('Status', VULN_STATUS, W),
    reference_urls: arr('References', 'text', W),
    first_detected: dt('First detected', WR),
    last_verified: dt('Last verified', W),
    retest_status: en('Retest', ['not_required', 'pending', 'passed', 'failed'], W),
    retest_evidence: long('Retest evidence', W),
    affected_asset_count: int('Affected assets', { filter: true }),
    max_asset_criticality: int('Max asset criticality'),
    overdue: { label: 'Overdue', type: 'bool', filter: true, sort: true },
    age_days: int('Age (days)', { filter: true }),
  },
  beforeWrite: (d, _c, existing) => {
    const status = d.status ?? existing?.status;
    if (status === 'remediated' && existing?.status !== 'remediated' && !(d.retest_evidence ?? existing?.retest_evidence)) {
      throw badRequest('Closing a finding as remediated requires retest evidence');
    }
    return d;
  },
  related: async (row, ctx) => ({
    assets: await q(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.zone_name, a.firmware, va.status, va.evidence, va.detected_version
                     FROM vulnerability_assets va JOIN v_assets a ON a.id = va.asset_id WHERE va.vulnerability_id = $1`, [row.id]),
    patches: await q(`SELECT p.id, p.ref, p.title, p.update_type, p.compatibility_status, p.test_status, p.approval_status FROM patch_vulnerabilities pv JOIN patches p ON p.id = pv.patch_id WHERE pv.vulnerability_id = $1`, [row.id]),
    exceptions: await q(`SELECT id, ref, reason, status, expires_at, owner_name, approver_name, created_at FROM v_vuln_exceptions WHERE vulnerability_id = $1 ORDER BY created_at DESC`, [row.id]),
    tasks: await q(`SELECT id, ref, title, status, priority, due_date, owner_name FROM v_tasks WHERE org_id = $1 AND links @> $2::jsonb`,
      [ctx.auth.orgId, JSON.stringify([{ type: 'vulnerability', id: row.id }])]),
    risks: await q(`SELECT DISTINCT r.id, r.ref, r.title, r.rating, r.status FROM risk_assets ra JOIN v_risks r ON r.id = ra.risk_id
                    WHERE ra.asset_id IN (SELECT asset_id FROM vulnerability_assets WHERE vulnerability_id = $1) LIMIT 20`, [row.id]),
    advisory: row.advisory_id ? (await q(`SELECT * FROM vendor_advisories WHERE id = $1`, [row.advisory_id]))[0] ?? null : null,
  }),
};

const vulnAssets: ResourceDef = {
  name: 'vulnerability_assets', label: 'Affected asset', plural: 'Affected Assets', module: 'vulns', table: 'vulnerability_assets',
  view: 'v_vulnerability_assets', titleField: 'asset_name', siteColumn: 'site_id', defaultSort: '-severity', route: '/assets/:asset_id',
  fields: {
    asset_ref: text('Asset ID', { search: true }),
    asset_name: text('Asset', { search: true }),
    asset_id: ref('Asset', 'assets', 'asset_name'),
    vulnerability_id: ref('Vulnerability', 'vulnerabilities', 'vuln_ref'),
    vuln_ref: text('Finding', { search: true }),
    vuln_title: text('Vulnerability', { search: true }),
    cve: text('Identifier', { search: true, filter: true }),
    severity: en('Severity', SEVERITY),
    priority: en('Priority', ['p1', 'p2', 'p3', 'p4']),
    vuln_status: en('Finding status', VULN_STATUS),
    status: en('Asset status', ['affected', 'remediated', 'mitigated', 'not_affected']),
    criticality: en('Asset criticality', CRITICALITY),
    safety_relevant: bool('Safety relevant'),
    detected_version: text('Detected version'),
    evidence: long('Evidence'),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    zone_name: lbl('Zone', { filter: true }),
    first_detected: dt('First detected'),
  },
};

const assessmentPolicies: ResourceDef = {
  name: 'assessment_policies', label: 'Assessment policy', plural: 'Assessment Policies', module: 'vulns', table: 'assessment_policies',
  view: 'v_assessment_policies', refPrefix: 'APL', titleField: 'name', defaultSort: 'name', create: true, update: true,
  writePerm: 'vulns:approve',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    description: long('Description', W),
    allowed_methods: arr('Allowed methods', 'text', { ...W, filter: true }),
    permitted_targets: long('Permitted targets', W),
    excluded_categories: arr('Excluded categories', 'text', W),
    exclude_safety_systems: bool('Exclude safety systems', W),
    schedule: text('Schedule', W),
    approval_rule: en('Approval rule', ['none', 'single', 'dual', 'change_board'], W),
    requires_maintenance_window: bool('Requires maintenance window', W),
    status: en('Status', ['draft', 'active', 'retired'], W),
  },
};

const assessmentJobs: ResourceDef = {
  name: 'assessment_jobs', label: 'Assessment job', plural: 'Assessment Jobs', module: 'vulns', table: 'assessment_jobs',
  view: 'v_assessment_jobs', refPrefix: 'ASJ', titleField: 'name', siteColumn: 'site_id', defaultSort: '-created_at',
  create: true, update: true, materialFields: ['target_scope', 'exclusions', 'method', 'window_id'], route: '/vulnerabilities/assessments/:id',
  fields: {
    ref: text('Job', { search: true }),
    name: text('Name', { ...WR, search: true }),
    method: en('Method', ['connector', 'import', 'active'], WR),
    policy_id: ref('Policy', 'assessment_policies', 'policy_name', W),
    policy_name: lbl('Policy'),
    site_id: site(),
    site_name: siteName(),
    target_scope: long('Target scope', W),
    exclusions: long('Exclusions', W),
    window_id: ref('Maintenance window', 'maintenance_windows', 'window_title', W),
    window_title: lbl('Maintenance window'),
    approval_status: en('Approval', ['pending', 'approved', 'rejected', 'expired', 'invalidated', 'withdrawn']),
    status: en('Status', ['draft', 'awaiting_approval', 'approved', 'scheduled', 'running', 'completed', 'failed', 'cancelled']),
    requested_by_name: lbl('Requested by'),
    result_summary: json('Result summary'),
    started_at: dt('Started'),
    finished_at: dt('Finished'),
    approval_id: { label: 'Approval', type: 'uuid' },
  },
  beforeWrite: (d, ctx, existing) => {
    if (!existing) { d.requested_by = ctx.auth.userId; d.status = 'draft'; }
    if (existing && ['running', 'completed', 'failed', 'cancelled'].includes(existing.status)) throw badRequest(`A ${existing.status} assessment job can no longer be edited`);
    return d;
  },
  related: async (row) => ({
    approvals: await q(`SELECT id, ref, status, current_stage_name, created_at, decided_at FROM v_approvals WHERE subject_type = 'assessment_job' AND subject_id = $1 ORDER BY created_at DESC`, [row.id]),
    window: row.window_id ? (await q(`SELECT id, ref, title, kind, status, starts_at, ends_at, site_timezone FROM v_maintenance_windows WHERE id = $1`, [row.window_id]))[0] ?? null : null,
  }),
};

const exceptions: ResourceDef = {
  name: 'vuln_exceptions', label: 'Exception', plural: 'Vulnerability Exceptions', module: 'vulns', table: 'vuln_exceptions',
  view: 'v_vuln_exceptions', refPrefix: 'EXC', titleField: 'vuln_title', siteColumn: 'site_id', defaultSort: 'expires_at',
  create: true, update: true, materialFields: ['reason', 'compensating_controls', 'expires_at'],
  fields: {
    ref: text('Exception', { search: true }),
    vulnerability_id: ref('Vulnerability', 'vulnerabilities', 'vuln_ref', WR),
    vuln_ref: text('Finding', { search: true }),
    vuln_title: text('Vulnerability', { search: true }),
    severity: en('Severity', SEVERITY),
    site_id: ref('Site', 'sites', 'site_name'),
    reason: long('Reason', WR),
    compensating_controls: long('Compensating controls', WR),
    owner_id: owner('Owner', { required: true }),
    owner_name: ownerName(),
    approver_name: lbl('Approver'),
    status: en('Status', ['pending', 'approved', 'rejected', 'expired', 'revoked']),
    expires_at: date('Expires', WR),
    review_frequency_days: int('Review every (days)', W),
    next_review: date('Next review', W),
    approval_id: { label: 'Approval', type: 'uuid' },
  },
  beforeWrite: (d, _c, existing) => {
    const exp = d.expires_at ?? existing?.expires_at;
    if (exp && new Date(exp) <= new Date()) throw badRequest('Expiry must be in the future');
    if (exp && (new Date(exp).getTime() - Date.now()) > 366 * 86400_000) throw badRequest('Exceptions cannot exceed 12 months; schedule a review instead');
    if (!existing) d.status = 'pending';
    return d;
  },
};

// ------------------------------- Patch & update management ---------------------------------

const UPDATE_TYPES = ['os_patch', 'application_update', 'firmware', 'vendor_package'] as const;
const patches: ResourceDef = {
  name: 'patches', label: 'Update', plural: 'Patches & Updates', module: 'patches', table: 'patches', view: 'v_patches',
  refPrefix: 'PAT', titleField: 'title', siteColumn: 'site_id', defaultSort: '-severity', create: true, update: true,
  materialFields: ['target_version', 'checksum', 'package_source'], route: '/patches/:id',
  fields: {
    ref: text('ID', { search: true, filter: true }),
    patch_identifier: text('Patch identifier', { ...WR, search: true }),
    title: text('Title', { ...WR, search: true }),
    vendor: text('Vendor', { ...WR, filter: true, search: true }),
    update_type: en('Update type', UPDATE_TYPES, WR),
    products: arr('Applicable products', 'text', { ...W, search: true }),
    applicable_versions: text('Applicable versions', W),
    target_version: text('Target version', W),
    severity: en('Severity', SEVERITY, W),
    advisory_id: ref('Advisory', 'vendor_advisories', 'advisory_code', W),
    advisory_code: lbl('Advisory'),
    release_date: date('Released', W),
    package_source: text('Package source', W),
    integrity_status: en('Integrity', ['verified', 'failed', 'unverified'], W),
    checksum: text('Checksum (SHA-256)', W),
    prerequisites: long('Prerequisites', W),
    reboot_required: bool('Reboot required', W),
    downtime_minutes: int('Downtime (min)', W),
    vendor_guidance: long('Vendor guidance', W),
    vendor_qualified: en('Vendor qualified', ['qualified', 'not_qualified', 'unknown'], W),
    compatibility_status: en('Compatibility', ['untested', 'in_testing', 'compatible', 'compatible_with_conditions', 'incompatible'], W),
    test_status: en('Test status', ['not_started', 'in_progress', 'passed', 'failed'], W),
    deployment_method: en('Deployment method', ['automated', 'manual', 'vendor_assisted'], W),
    approval_status: en('Approval', ['not_requested', 'pending', 'approved', 'rejected']),
    lifecycle: en('Lifecycle', ['available', 'under_review', 'testing', 'approved', 'deploying', 'deployed', 'superseded', 'rejected'], W),
    owner_id: owner(),
    owner_name: ownerName(),
    site_id: ref('Site', 'sites', 'site_name'),
    affected_asset_count: int('Affected assets', { filter: true }),
    installed_count: int('Installed'),
    vuln_count: int('Related vulns'),
  },
  beforeWrite: (d, _c, existing) => {
    // An available update is never "safe" by default: approval requires compatibility evidence.
    const lifecycle = d.lifecycle ?? existing?.lifecycle;
    if (lifecycle === 'approved' && (d.compatibility_status ?? existing?.compatibility_status) !== 'compatible'
        && (d.compatibility_status ?? existing?.compatibility_status) !== 'compatible_with_conditions') {
      throw badRequest('An update cannot be approved for deployment without compatibility evidence');
    }
    return d;
  },
  related: async (row) => ({
    assets: await q(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.firmware, pa.status, pa.installed_version
                     FROM patch_assets pa JOIN v_assets a ON a.id = pa.asset_id WHERE pa.patch_id = $1`, [row.id]),
    vulnerabilities: await q(`SELECT v.id, v.ref, v.title, v.severity, v.cve, v.status FROM patch_vulnerabilities pv JOIN vulnerabilities v ON v.id = pv.vulnerability_id WHERE pv.patch_id = $1`, [row.id]),
    tests: await q(`SELECT * FROM v_patch_tests WHERE patch_id = $1 ORDER BY created_at DESC`, [row.id]),
    rollback: await q(`SELECT * FROM v_rollback_plans WHERE patch_id = $1`, [row.id]),
    deployments: await q(`SELECT id, ref, title, status, site_name, window_start, target_count, succeeded_count, failed_count FROM v_deployments WHERE patch_id = $1 ORDER BY created_at DESC`, [row.id]),
  }),
};

const patchTests: ResourceDef = {
  name: 'patch_tests', label: 'Compatibility test', plural: 'Compatibility & Testing', module: 'patches', table: 'patch_tests',
  view: 'v_patch_tests', refPrefix: 'TST', titleField: 'patch_title', defaultSort: '-created_at', create: true, update: true,
  fields: {
    ref: text('Test', { search: true }),
    patch_id: ref('Update', 'patches', 'patch_ref', WR),
    patch_ref: text('Update ID', { search: true }),
    patch_title: text('Update', { search: true }),
    vendor: text('Vendor', { filter: true }),
    environment: text('Environment', { ...WR, filter: true }),
    target_equivalence: long('Target equivalence', W),
    dependencies: long('Dependencies', W),
    test_plan: long('Test plan', W),
    outcome: en('Outcome', ['planned', 'in_progress', 'passed', 'passed_with_issues', 'failed'], W),
    findings: long('Findings / evidence', W),
    operational_acceptance: en('Operational acceptance', ['pending', 'accepted', 'rejected'], W),
    tested_by: ref('Tested by', 'users', 'tested_by_name', W),
    tested_by_name: lbl('Tested by'),
    tested_at: dt('Tested', W),
    signed_off_by_name: lbl('Signed off by'),
    signed_off_at: dt('Signed off'),
  },
};

const rollbackPlans: ResourceDef = {
  name: 'rollback_plans', label: 'Rollback plan', plural: 'Rollback Plans', module: 'patches', table: 'rollback_plans',
  view: 'v_rollback_plans', refPrefix: 'RBK', titleField: 'title', defaultSort: 'title', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    title: text('Title', { ...WR, search: true }),
    patch_id: ref('Update', 'patches', 'patch_ref', W),
    patch_ref: text('Update ID'),
    patch_title: text('Update', { search: true }),
    update_type: en('Update type', UPDATE_TYPES),
    rollback_supported: en('Rollback supported', ['yes', 'no', 'partial', 'unknown'], WR),
    prerequisites: long('Prerequisites', W),
    steps: long('Recovery steps', W),
    verification_criteria: long('Verification criteria', W),
    estimated_minutes: int('Est. minutes', W),
    engineer_id: ref('Responsible engineer', 'users', 'engineer_name', W),
    engineer_name: lbl('Responsible engineer'),
    last_validated: date('Last validated', W),
    status: en('Status', ['draft', 'validated', 'outdated'], W),
  },
  beforeWrite: async (d, ctx, existing) => {
    // update_type comes from the linked update (view column), so resolve it from the patch being linked.
    const patchId = d.patch_id !== undefined ? d.patch_id : existing?.patch_id;
    const t = patchId ? (await ctx.db.query<any>(`SELECT update_type FROM patches WHERE id = $1`, [patchId]))[0]?.update_type : null;
    if ((d.rollback_supported ?? existing?.rollback_supported) === 'yes' && t === 'firmware' && !(d.prerequisites ?? existing?.prerequisites)) {
      throw badRequest('Firmware rollback must document prerequisites (downgrades are not always supported by the vendor)');
    }
    return d;
  },
};

const windows: ResourceDef = {
  name: 'maintenance_windows', label: 'Maintenance window', plural: 'Maintenance Windows', module: 'patches', table: 'maintenance_windows',
  view: 'v_maintenance_windows', refPrefix: 'MW', titleField: 'title', siteColumn: 'site_id', defaultSort: 'starts_at',
  create: true, update: true, writePerm: 'tasks:write',
  fields: {
    ref: text('ID', { search: true }),
    title: text('Title', { ...WR, search: true }),
    site_id: site({ required: true }),
    site_name: siteName(),
    site_timezone: text('Site timezone'),
    kind: en('Type', ['maintenance', 'blackout', 'shutdown'], WR),
    starts_at: dt('Starts', WR),
    ends_at: dt('Ends', WR),
    production_constraints: long('Production constraints', W),
    status: en('Status', ['proposed', 'scheduled', 'in_progress', 'completed', 'cancelled'], W),
    owner_id: owner(),
    owner_name: ownerName(),
    approved_change_count: int('Approved changes'),
    deployment_count: int('Deployments'),
  },
  beforeWrite: async (d, ctx, existing) => {
    const s = d.starts_at ?? existing?.starts_at, e = d.ends_at ?? existing?.ends_at;
    if (s && e && new Date(e) <= new Date(s)) throw badRequest('End must be after start');
    return d;
  },
  related: async (row, ctx) => ({
    conflicts: await q(`SELECT id, ref, title, kind, starts_at, ends_at FROM maintenance_windows
      WHERE org_id = $1 AND site_id = $2 AND id <> $3 AND status <> 'cancelled' AND tstzrange(starts_at, ends_at) && tstzrange($4::timestamptz, $5::timestamptz)`,
      [ctx.auth.orgId, row.site_id, row.id, row.starts_at, row.ends_at]),
    changes: await q(`SELECT id, ref, title, status, approval_status FROM v_change_requests WHERE window_id = $1`, [row.id]),
    deployments: await q(`SELECT id, ref, title, status FROM deployments WHERE window_id = $1`, [row.id]),
  }),
};

const deployments: ResourceDef = {
  name: 'deployments', label: 'Deployment', plural: 'Deployments', module: 'patches', table: 'deployments', view: 'v_deployments',
  refPrefix: 'DEP', titleField: 'title', siteColumn: 'site_id', defaultSort: '-created_at', route: '/patches/deployments/:id',
  fields: {
    ref: text('Deployment', { search: true, filter: true }),
    title: text('Title', { search: true }),
    patch_id: ref('Update', 'patches', 'patch_ref'),
    patch_ref: text('Update ID'),
    patch_title: text('Update', { search: true }),
    update_type: en('Update type', UPDATE_TYPES),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    window_id: ref('Window', 'maintenance_windows', 'window_title'),
    window_title: lbl('Maintenance window'),
    window_start: dt('Window start'),
    change_ref: text('Change request'),
    method: en('Method', ['automated', 'manual', 'vendor_assisted']),
    status: en('Status', ['draft', 'pending_approval', 'approved', 'queued', 'running', 'paused', 'completed', 'failed', 'cancelled', 'rolled_back']),
    approval_status: en('Approval', ['pending', 'approved', 'rejected', 'expired', 'invalidated', 'withdrawn']),
    simulated: bool('Simulated'),
    target_count: int('Targets'),
    succeeded_count: int('Succeeded'),
    failed_count: int('Failed'),
    started_at: dt('Started'),
    finished_at: dt('Finished'),
    created_by_name: lbl('Created by'),
    plan: json('Change plan'),
    approval_id: { label: 'Approval', type: 'uuid' },
    rollback_plan_id: { label: 'Rollback plan', type: 'uuid' },
    change_request_id: { label: 'Change request', type: 'uuid' },
    job_id: { label: 'Job', type: 'uuid' },
  },
  related: async (row) => ({
    targets: await q(`SELECT t.id, t.asset_id, t.status, t.started_at, t.finished_at, t.log, t.postcheck, t.attempts, t.steps_confirmed, t.position,
        a.ref AS asset_ref, a.name AS asset_name, a.criticality, a.safety_relevant, a.firmware, a.os, a.zone_name, a.category_name, u.name AS confirmed_by_name,
        (SELECT string_agg(s.name, ', ') FROM asset_relationships r JOIN assets s ON s.id = r.source_asset_id
          WHERE r.target_asset_id = t.asset_id AND r.kind IN ('depends_on','supervises','controls')) AS dependents
      FROM deployment_targets t JOIN v_assets a ON a.id = t.asset_id LEFT JOIN users u ON u.id = t.confirmed_by
      WHERE t.deployment_id = $1 ORDER BY t.position, a.name`, [row.id]),
    patch: (await q(`SELECT id, ref, title, vendor, update_type, target_version, checksum, integrity_status, package_source, compatibility_status, test_status,
        reboot_required, downtime_minutes, prerequisites, vendor_guidance FROM patches WHERE id = $1`, [row.patch_id]))[0] ?? null,
    rollback: row.rollback_plan_id ? (await q(`SELECT * FROM v_rollback_plans WHERE id = $1`, [row.rollback_plan_id]))[0] ?? null : null,
    window: row.window_id ? (await q(`SELECT id, ref, title, kind, status, starts_at, ends_at, site_name, site_timezone, production_constraints FROM v_maintenance_windows WHERE id = $1`, [row.window_id]))[0] ?? null : null,
    approvals: await q(`SELECT id, ref, status, current_stage_name, created_at, decided_at, payload_hash FROM v_approvals WHERE subject_type = 'deployment' AND subject_id = $1 ORDER BY created_at DESC`, [row.id]),
    changeRequest: row.change_request_id ? (await q(`SELECT id, ref, title, status FROM change_requests WHERE id = $1`, [row.change_request_id]))[0] ?? null : null,
  }),
};

registerResource(conduits, flows, segPolicies, deviations, advisories, vulns, vulnAssets, assessmentPolicies, assessmentJobs, exceptions,
  patches, patchTests, rollbackPlans, windows, deployments);
