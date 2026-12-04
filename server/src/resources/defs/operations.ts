import { q } from '../../db/index.js';
import { badRequest } from '../../lib/errors.js';
import { registerResource } from '../engine.js';
import {
  arr, bool, CRITICALITY, date, dt, en, int, json, lbl, long, MFA, num, owner, ownerName, PRIVILEGE, ref, SEV4, SEVERITY, site, siteName, text, W, WF, WR,
} from '../fields.js';
import type { ResourceDef } from '../types.js';

// ------------------------------- Configuration management ----------------------------------

const baselines: ResourceDef = {
  name: 'baselines', label: 'Secure baseline', plural: 'Secure Baselines', module: 'config', table: 'baselines', view: 'v_baselines',
  refPrefix: 'BSL', titleField: 'name', defaultSort: 'name', create: true, update: true, route: '/configuration/baselines/:id',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    category_id: ref('Asset category', 'asset_categories', 'category_name', W),
    category_name: lbl('Asset category'),
    version: text('Version', W),
    description: long('Description', W),
    rules: json('Rules', W),
    rule_count: int('Rules'),
    item_count: int('Assigned configs'),
    status: en('Status', ['draft', 'active', 'retired'], W),
    owner_id: owner(),
    owner_name: ownerName(),
  },
  beforeWrite: (d) => {
    // Rules editor: [{id, title, check, expected, severity}] with unique ids.
    if (d.rules !== undefined) {
      if (!Array.isArray(d.rules)) throw badRequest('Rules must be a list');
      if (d.rules.length > 200) throw badRequest('A baseline can hold at most 200 rules');
      const ids = new Set<string>();
      d.rules = d.rules.map((r: any, i: number) => {
        const id = String(r?.id ?? '').trim();
        const title = String(r?.title ?? '').trim();
        if (!id || !title) throw badRequest(`Rule ${i + 1}: an ID and a title are required`);
        if (!/^[A-Za-z0-9._-]{1,40}$/.test(id)) throw badRequest(`Rule ${i + 1}: ID may only contain letters, digits, dot, dash and underscore`);
        if (ids.has(id.toUpperCase())) throw badRequest(`Duplicate rule ID ${id}`);
        ids.add(id.toUpperCase());
        const severity = SEV4.includes(r?.severity) ? r.severity : 'medium';
        return { id, title: title.slice(0, 300), check: String(r?.check ?? '').trim().slice(0, 200), expected: String(r?.expected ?? '').trim().slice(0, 500), severity };
      });
    }
    return d;
  },
  related: async (row) => ({
    items: await q(`SELECT id, ref, name, asset_name, site_name, drift_status, compliance_score, last_collected_at FROM v_config_items WHERE baseline_id = $1 ORDER BY name`, [row.id]),
    exceptions: await q(`SELECT id, ref, rule_id, config_name, reason, status, expires_at, approver_name FROM v_baseline_exceptions WHERE baseline_id = $1 ORDER BY expires_at NULLS LAST`, [row.id]),
  }),
};

const CONFIG_TYPES = ['plc_program', 'device_config', 'os_hardening', 'firewall_rules', 'switch_config', 'application_config', 'hmi_project'] as const;
const configItems: ResourceDef = {
  name: 'config_items', label: 'Configuration', plural: 'Configuration Inventory', module: 'config', table: 'config_items',
  view: 'v_config_items', refPrefix: 'CFG', titleField: 'name', siteColumn: 'site_id', defaultSort: '-last_collected_at',
  create: true, update: true, route: '/configuration/:id',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    asset_id: ref('Asset', 'assets', 'asset_name', WR),
    asset_ref: text('Asset ID', { search: true }),
    asset_name: text('Asset', { search: true }),
    criticality: en('Asset criticality', CRITICALITY),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    config_type: en('Type', CONFIG_TYPES, WR),
    collection_source: text('Collection source', { ...WR, filter: true }),
    current_version: int('Version'),
    last_collected_at: dt('Last collected'),
    baseline_id: ref('Baseline', 'baselines', 'baseline_name', W),
    baseline_name: lbl('Baseline'),
    drift_status: en('Drift', ['compliant', 'drifted', 'unknown', 'exception'], W),
    compliance_score: int('Compliance %', { filter: true }),
    backup_available: bool('Backup available', W),
    restore_procedure: long('Restore procedure reference', W),
    owner_id: owner(),
    owner_name: ownerName(),
  },
  related: async (row) => ({
    versions: await q(`SELECT id, version, collected_at, source, sha256, change_summary FROM config_versions WHERE config_item_id = $1 ORDER BY version DESC`, [row.id]),
    checks: await q(`SELECT rule_id, result, evidence, checked_at FROM config_checks WHERE config_item_id = $1 ORDER BY rule_id`, [row.id]),
    changes: await q(`SELECT id, ref, summary, from_version, to_version, detected_at, authorised, status, change_ref FROM v_config_changes WHERE config_item_id = $1 ORDER BY detected_at DESC`, [row.id]),
    baseline: row.baseline_id ? (await q(`SELECT id, name, version, rules FROM baselines WHERE id = $1`, [row.baseline_id]))[0] : null,
  }),
};

const configChanges: ResourceDef = {
  name: 'config_changes', label: 'Configuration change', plural: 'Configuration Changes', module: 'config', table: 'config_changes',
  view: 'v_config_changes', refPrefix: 'CHG', titleField: 'summary', siteColumn: 'site_id', defaultSort: '-detected_at', update: true,
  fields: {
    ref: text('ID', { search: true }),
    summary: text('Change', { search: true }),
    config_item_id: ref('Configuration', 'config_items', 'config_name'),
    config_name: lbl('Configuration'),
    asset_id: ref('Asset', 'assets', 'asset_name'),
    asset_ref: text('Asset ID'),
    asset_name: text('Asset', { search: true }),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    from_version: int('From'),
    to_version: int('To'),
    detected_at: dt('Detected'),
    authorised: en('Authorisation', ['authorised', 'unauthorised', 'unknown'], W),
    change_request_id: ref('Change request', 'change_requests', 'change_ref', W),
    change_ref: lbl('Change request'),
    owner_id: owner(),
    owner_name: ownerName(),
    status: en('Review status', ['unreviewed', 'accepted', 'investigating', 'reverted'], W),
  },
};

const baselineExceptions: ResourceDef = {
  name: 'baseline_exceptions', label: 'Baseline exception', plural: 'Baseline Exceptions', module: 'config', table: 'baseline_exceptions',
  view: 'v_baseline_exceptions', refPrefix: 'BEX', titleField: 'rule_id', defaultSort: 'expires_at', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    baseline_id: ref('Baseline', 'baselines', 'baseline_name', WR),
    baseline_name: lbl('Baseline'),
    config_item_id: ref('Configuration', 'config_items', 'config_name', W),
    config_name: lbl('Configuration'),
    rule_id: text('Rule', { ...WR, search: true }),
    reason: long('Reason', WR),
    approver_name: lbl('Approver'),
    expires_at: date('Expires', WR),
    status: en('Status', ['pending', 'active', 'expired', 'revoked'], W),
  },
  beforeWrite: (d, ctx, existing) => {
    // Only holders of config:approve can activate an exception; activation records them as approver.
    const status = d.status ?? existing?.status ?? 'pending';
    if (!existing && d.status === undefined) d.status = 'pending';
    if (status === 'active' && existing?.status !== 'active') {
      if (!ctx.auth.permissions.has('config:approve')) throw badRequest('Activating a baseline exception requires config:approve');
      d.status = 'active';
      d.approver_id = ctx.auth.userId;
    }
    const exp = d.expires_at ?? existing?.expires_at;
    if (!existing && exp && new Date(exp) <= new Date()) throw badRequest('Expiry must be in the future');
    return d;
  },
};

// ------------------------------- Threat monitoring --------------------------------------------

const ALERT_CAT = ['suspicious_activity', 'protocol_anomaly', 'policy_violation', 'threat_intel', 'asset_change'] as const;
const rules: ResourceDef = {
  name: 'detection_rules', label: 'Detection rule', plural: 'Detection Rules', module: 'threats', table: 'detection_rules',
  view: 'v_detection_rules', refPrefix: 'RUL', titleField: 'name', defaultSort: 'name', create: true, update: true,
  materialFields: ['logic'], route: '/threats/rules/:id',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    description: long('Description', W),
    category: en('Category', ALERT_CAT, WR),
    severity: en('Severity', SEVERITY, WR),
    data_sources: arr('Required data sources', 'text', { ...W, filter: true }),
    logic: long('Detection logic', WR),
    version: int('Version'),
    status: en('Status', ['draft', 'testing', 'pending_approval', 'active', 'disabled', 'retired'], W),
    false_positive_rate: num('FP rate %'),
    last_tuned_at: dt('Last tuned'),
    last_deployed_at: dt('Last deployed'),
    history: json('Version history'),
    deployments: json('Deployment history'),
    last_test: json('Last historical replay'),
    alert_count: int('Alerts'),
    alert_count_30d: int('Alerts (30 days)'),
    approval_id: { label: 'Approval', type: 'uuid', noExport: true },
    approval_status: en('Approval', ['pending', 'approved', 'rejected', 'expired', 'invalidated', 'withdrawn']),
    owner_id: owner(),
    owner_name: ownerName(),
  },
  beforeWrite: (d, ctx, existing) => {
    if (d.data_sources !== undefined && Array.isArray(d.data_sources) && !d.data_sources.length && (existing || d.category)) {
      throw badRequest('List at least one required data source so coverage gaps are visible');
    }
    if (existing && d.logic !== undefined && d.logic !== existing.logic) {
      d.version = (existing.version ?? 1) + 1;
      d.history = [...(existing.history ?? []), { version: existing.version, logic: existing.logic, changedAt: new Date().toISOString(), changedBy: ctx.auth.name }];
      d.last_tuned_at = new Date().toISOString();
      if (existing.status === 'active') d.status = 'pending_approval';
    }
    if (d.status === 'active' && existing?.status !== 'active') throw badRequest('Rules are activated through the approval workflow (Submit for approval)');
    return d;
  },
};

export const ALERT_STATUS = ['new', 'acknowledged', 'investigating', 'escalated', 'suppressed', 'closed'] as const;
const alerts: ResourceDef = {
  name: 'alerts', label: 'Alert', plural: 'Alerts', module: 'threats', table: 'alerts', view: 'v_alerts', refPrefix: 'ALR',
  titleField: 'title', siteColumn: 'site_id', defaultSort: '-severity', update: true, route: '/threats/alerts/:id',
  fields: {
    ref: text('Alert', { search: true, filter: true }),
    title: text('Title', { search: true }),
    description: long('Description'),
    category: en('Category', ALERT_CAT),
    severity: en('Severity', SEVERITY, W),
    confidence: en('Confidence', ['high', 'medium', 'low']),
    source: text('Source', { filter: true }),
    rule_id: ref('Rule', 'detection_rules', 'rule_name'),
    rule_name: lbl('Detection rule'),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    asset_names: lbl('Affected assets'),
    asset_count: int('Assets'),
    first_seen: dt('First seen'),
    last_seen: dt('Last seen'),
    occurrence_count: int('Occurrences'),
    owner_id: owner(),
    owner_name: ownerName(),
    status: en('Status', ALERT_STATUS, W),
    suppression_reason: long('Suppression reason', W),
    suppressed_until: dt('Suppressed until', W),
    outcome: en('Outcome', ['true_positive', 'benign', 'false_positive', 'duplicate', 'inconclusive'], W),
    outcome_notes: long('Outcome notes', W),
    incident_id: ref('Incident', 'incidents', 'incident_ref'),
    incident_ref: lbl('Incident'),
    evidence: json('Evidence'),
    baseline_deviation: long('Baseline deviation'),
    collection_limitations: long('Collection limitations'),
    recommended_steps: arr('Recommended steps'),
    related_alert_ids: arr('Related alerts', 'uuid', { ref: 'alerts', write: true }),
  },
  beforeWrite: (d, ctx, existing) => {
    const status = d.status ?? existing?.status;
    if (status === 'suppressed' && (!(d.suppression_reason ?? existing?.suppression_reason) || !(d.suppressed_until ?? existing?.suppressed_until))) {
      throw badRequest('Suppression requires a reason and an expiry');
    }
    if (status === 'closed' && !(d.outcome ?? existing?.outcome)) throw badRequest('Closing an alert requires a documented outcome');
    if (status === 'acknowledged' && !existing?.owner_id && !d.owner_id) d.owner_id = ctx.auth.userId;
    if (d.suppressed_until && new Date(d.suppressed_until).getTime() - Date.now() > 30 * 86400_000) throw badRequest('Suppression cannot exceed 30 days');
    return d;
  },
  related: async (row) => ({
    assets: await q(`SELECT a.id, a.ref, a.name, a.criticality, a.safety_relevant, a.site_name, a.zone_name, a.category_name, a.primary_ip, a.purdue_level, a.vendor, a.model
                     FROM alert_assets aa JOIN v_assets a ON a.id = aa.asset_id WHERE aa.alert_id = $1`, [row.id]),
    related: row.related_alert_ids?.length ? await q(`SELECT id, ref, title, severity, status, last_seen FROM alerts WHERE org_id = $2 AND id = ANY($1::uuid[])`, [row.related_alert_ids, row.org_id]) : [],
    rule: row.rule_id ? (await q(`SELECT id, ref, name, logic, version, data_sources, status, category, last_deployed_at FROM detection_rules WHERE id = $1`, [row.rule_id]))[0] : null,
    incident: row.incident_id ? (await q(`SELECT id, ref, title, status, severity FROM incidents WHERE id = $1`, [row.incident_id]))[0] : null,
  }),
};

const feeds: ResourceDef = {
  name: 'threat_feeds', label: 'Threat feed', plural: 'Threat Intelligence Feeds', module: 'threats', table: 'threat_feeds',
  view: 'v_threat_feeds', refPrefix: 'TIF', titleField: 'name', defaultSort: 'name', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    provider: text('Provider', { ...WR, filter: true }),
    feed_type: en('Type', ['indicators', 'advisories', 'vulnerabilities', 'mixed'], WR),
    status: en('Status', ['active', 'stale', 'error', 'disabled', 'demo'], W),
    last_refreshed: dt('Last refreshed'),
    indicator_count: int('Indicators'),
    matched_indicator_count: int('Indicators matching assets'),
    is_stale: bool('Stale (> 7 days)'),
    integration_name: lbl('Connected integration'),
    integration_status: text('Integration status'),
    license_note: long('Licence / attribution', W),
  },
};

const indicators: ResourceDef = {
  name: 'indicators', label: 'Indicator', plural: 'Indicators', module: 'threats', table: 'indicators', view: 'v_indicators',
  titleField: 'value', defaultSort: '-matched_count', create: true, update: true,
  fields: {
    ioc_type: en('Type', ['ip', 'domain', 'hash', 'url', 'protocol_signature', 'cve'], WR),
    value: text('Value', { ...WR, search: true }),
    description: long('Description', { ...W, search: true }),
    confidence: en('Confidence', ['high', 'medium', 'low'], W),
    threat_actor: text('Threat actor', { ...WF, search: true }),
    feed_id: ref('Feed', 'threat_feeds', 'feed_name', W),
    feed_name: lbl('Feed'),
    provider: text('Source', { filter: true }),
    feed_status: text('Feed status', { filter: true }),
    feed_refreshed: dt('Feed refreshed'),
    first_seen: dt('First seen', W),
    last_seen: dt('Last seen', W),
    matched_asset_ids: arr('Matching assets', 'uuid', { ref: 'assets', noExport: true }),
    matched_count: int('Matched assets', { filter: true }),
  },
  related: async (row, ctx) => ({
    // Matching assets are limited to the viewer's site scope.
    assets: row.matched_asset_ids?.length
      ? await q(`SELECT id, ref, name, criticality, safety_relevant, site_name, zone_name, primary_ip, vendor, model FROM v_assets
                 WHERE org_id = $2 AND id = ANY($1::uuid[]) AND ($3::uuid[] IS NULL OR site_id = ANY($3::uuid[]))`, [row.matched_asset_ids, row.org_id, ctx.auth.siteScope])
      : [],
  }),
};

// ------------------------------- Incident management -------------------------------------------

export const INCIDENT_STATUS = ['open', 'triage', 'investigating', 'containment', 'eradication', 'recovery', 'closed'] as const;
const incidents: ResourceDef = {
  name: 'incidents', label: 'Incident', plural: 'Incidents', module: 'incidents', table: 'incidents', view: 'v_incidents',
  refPrefix: 'INC', titleField: 'title', siteColumn: 'site_id', defaultSort: '-detected_at', create: true, update: true,
  route: '/incidents/:id',
  fields: {
    ref: text('Incident', { search: true, filter: true }),
    title: text('Title', { ...WR, search: true }),
    summary: long('Summary', W),
    severity: en('Severity', SEV4, WR),
    // Status changes go through POST /incidents/:id/transition (guard rails + timeline), never a plain edit.
    status: en('Status', INCIDENT_STATUS),
    category: text('Category', WF),
    owner_id: owner('Incident owner'),
    owner_name: ownerName('Incident owner'),
    site_id: site(),
    site_name: siteName(),
    site_ids: arr('Affected sites', 'uuid', { ref: 'sites', write: true }),
    operational_impact: en('Operational impact', ['none', 'degraded', 'partial_outage', 'full_outage', 'unknown'], W),
    safety_impact: en('Safety impact', ['none', 'potential', 'actual', 'unknown'], W),
    impact_notes: long('Impact notes', W),
    playbook_id: ref('Playbook', 'playbooks', 'playbook_name', W),
    playbook_name: lbl('Playbook'),
    escalation_contacts: json('Escalation contacts', W),
    recovery_milestones: json('Recovery milestones', W),
    lessons_learned: long('Lessons learned', W),
    closure_review: long('Closure review', W),
    detected_at: dt('Detected', WR),
    contained_at: dt('Contained', W),
    closed_at: dt('Closed'),
    asset_count: int('Assets'),
    alert_count: int('Alerts'),
    pending_actions: int('Pending actions'),
  },
  beforeWrite: (d, _c, existing) => {
    if ((d.status ?? existing?.status) === 'closed' && existing?.status !== 'closed') {
      if (!(d.lessons_learned ?? existing?.lessons_learned) || !(d.closure_review ?? existing?.closure_review)) {
        throw badRequest('Closing an incident requires lessons learned and a closure review');
      }
      d.closed_at = new Date().toISOString();
    }
    return d;
  },
  related: async (row) => {
    const links = await q<any>(`SELECT record_type, record_id FROM incident_links WHERE incident_id = $1`, [row.id]);
    const ids = (t: string) => links.filter((l) => l.record_type === t).map((l) => l.record_id);
    return {
      timeline: await q(`SELECT t.*, u.name AS actor_name FROM incident_timeline t LEFT JOIN users u ON u.id = t.actor_id WHERE incident_id = $1 ORDER BY at`, [row.id]),
      assets: await q(`SELECT id, ref, name, criticality, safety_relevant, site_name, zone_name, category_name, primary_ip FROM v_assets WHERE id = ANY($1::uuid[])`, [ids('asset')]),
      alerts: await q(`SELECT id, ref, title, severity, status, last_seen FROM alerts WHERE id = ANY($1::uuid[]) OR incident_id = $2`, [ids('alert'), row.id]),
      vulnerabilities: await q(`SELECT id, ref, title, severity, status, cve FROM vulnerabilities WHERE id = ANY($1::uuid[])`, [ids('vulnerability')]),
      risks: await q(`SELECT id, ref, title, rating, status FROM v_risks WHERE id = ANY($1::uuid[])`, [ids('risk')]),
      tasks: await q(`SELECT id, ref, title, status, priority, due_date, owner_name FROM v_tasks WHERE org_id = $1 AND links @> $2::jsonb`, [row.org_id, JSON.stringify([{ type: 'incident', id: row.id }])]),
      actions: await q(`SELECT * FROM v_response_actions WHERE incident_id = $1 ORDER BY created_at`, [row.id]),
      playbook: row.playbook_id ? (await q(`SELECT id, name, steps, roles, version FROM playbooks WHERE id = $1`, [row.playbook_id]))[0] : null,
    };
  },
};

const playbooks: ResourceDef = {
  name: 'playbooks', label: 'Playbook', plural: 'Response Playbooks', module: 'incidents', table: 'playbooks', view: 'v_playbooks',
  refPrefix: 'PB', titleField: 'name', defaultSort: 'name', create: true, update: true, route: '/incidents/playbooks/:id',
  fields: {
    ref: text('ID', { search: true }),
    name: text('Name', { ...WR, search: true }),
    description: long('Description', W),
    incident_category: text('Incident category', WF),
    version: int('Version'),
    steps: json('Steps', W),
    step_count: int('Steps'),
    roles: arr('Roles', 'text', W),
    status: en('Status', ['draft', 'active', 'retired'], W),
    owner_id: owner(),
    owner_name: ownerName(),
    history: json('Version history'),
    usage_count: int('Incidents using'),
  },
  beforeWrite: (d, ctx, existing) => {
    if (d.steps !== undefined) {
      if (!Array.isArray(d.steps)) throw badRequest('Steps must be a list');
      if (d.steps.length > 60) throw badRequest('A playbook can have at most 60 steps');
      const KINDS = ['task', 'decision', 'approval'];
      d.steps = d.steps.map((s: any, i: number) => {
        const title = String(s?.title ?? '').trim();
        if (!title) throw badRequest(`Step ${i + 1} needs a title`);
        if (title.length > 300) throw badRequest(`Step ${i + 1} title is too long`);
        const kind = KINDS.includes(s?.kind) ? s.kind : 'task';
        return {
          id: String(s?.id ?? `s${i + 1}`).slice(0, 40), title, role: String(s?.role ?? '').trim().slice(0, 80) || null, kind,
          approvalRequired: kind === 'approval' || !!s?.approvalRequired, evidenceRequired: !!s?.evidenceRequired,
          productionImpact: !!s?.productionImpact, guidance: s?.guidance ? String(s.guidance).slice(0, 2000) : null,
        };
      });
      d.roles = [...new Set(d.steps.map((s: any) => s.role).filter(Boolean))];
      if (existing && JSON.stringify(existing.steps ?? []) !== JSON.stringify(d.steps)) {
        d.version = (existing.version ?? 1) + 1;
        d.history = [...(existing.history ?? []), { version: existing.version ?? 1, steps: existing.steps ?? [], changedAt: new Date().toISOString(), changedBy: ctx.auth.name }].slice(-25);
      }
    }
    return d;
  },
};

const responseActions: ResourceDef = {
  name: 'response_actions', label: 'Response action', plural: 'Response Approvals', module: 'incidents', table: 'response_actions',
  view: 'v_response_actions', refPrefix: 'RSP', titleField: 'title', siteColumn: 'site_id', defaultSort: '-created_at',
  create: true, update: true, materialFields: ['scope', 'asset_ids', 'action_type'],
  fields: {
    ref: text('ID', { search: true }),
    incident_id: ref('Incident', 'incidents', 'incident_ref', WR),
    incident_ref: text('Incident'),
    incident_title: text('Incident title', { search: true }),
    severity: en('Incident severity', SEV4),
    site_id: ref('Site', 'sites', 'site_name'),
    title: text('Action', { ...WR, search: true }),
    action_type: en('Type', ['isolate', 'block', 'disable_account', 'restart', 'restore', 'monitor', 'notify', 'other'], WR),
    affects_production: bool('Affects production', W),
    scope: long('Scope', W),
    asset_ids: arr('Assets', 'uuid', { ref: 'assets', write: true }),
    safety_review: en('Safety review', ['pending', 'approved', 'rejected', 'not_required']),
    approval_status: en('Approval', ['pending', 'approved', 'rejected', 'expired', 'invalidated', 'withdrawn']),
    status: en('Status', ['proposed', 'pending_approval', 'approved', 'rejected', 'executed_manually', 'verified', 'cancelled']),
    operational_impact: long('Operational impact', W),
    incident_status: text('Incident status'),
    site_name: siteName(),
    asset_count: int('Assets'),
    asset_names: lbl('Affected assets'),
    approval_id: { label: 'Approval', type: 'uuid', noExport: true },
    approval_ref: text('Approval ref'),
    approval_stage: text('Current approval stage'),
    executed_at: dt('Executed'),
    executed_by_name: lbl('Executed by'),
    execution_notes: long('Execution record'),
    verification: long('Verification'),
    verified_at: dt('Verified'),
    verified_by_name: lbl('Verified by'),
    created_by_name: lbl('Proposed by'),
  },
  beforeWrite: async (d, ctx, existing) => {
    if (existing && ['pending_approval', 'executed_manually', 'verified', 'cancelled'].includes(existing.status)) {
      throw badRequest(existing.status === 'pending_approval'
        ? 'This action is awaiting approval. Withdraw the approval request before changing it.'
        : 'Executed, verified or cancelled actions are part of the incident record and cannot be edited');
    }
    if (!existing) {
      const inc = (await ctx.db.query<any>(`SELECT status, site_id FROM incidents WHERE org_id = $1 AND id = $2`, [ctx.auth.orgId, d.incident_id]))[0];
      if (!inc) throw badRequest('Incident not found');
      if (ctx.auth.allowedSites && inc.site_id && !ctx.auth.allowedSites.includes(inc.site_id)) throw badRequest('This incident belongs to a site outside your access scope');
      if (inc.status === 'closed') throw badRequest('Response actions cannot be proposed on a closed incident');
      d.created_by = ctx.auth.userId;
      d.status = 'proposed';
      d.safety_review = d.affects_production === false ? 'not_required' : 'pending';
    }
    return d;
  },
};

// ------------------------------- Access management ----------------------------------------------

const otAccounts: ResourceDef = {
  name: 'ot_accounts', label: 'OT account', plural: 'OT Accounts', module: 'access', table: 'ot_accounts', view: 'v_ot_accounts',
  refPrefix: 'ACC', titleField: 'username', siteColumn: 'site_id', defaultSort: 'username', create: true, update: true,
  route: '/access/accounts/:id',
  fields: {
    ref: text('ID', { search: true }),
    username: text('Account', { ...WR, search: true }),
    display_name: text('Display name', { ...W, search: true }),
    account_type: en('Type', ['local', 'domain', 'service', 'shared', 'vendor', 'default'], WR),
    privilege: en('Privilege', PRIVILEGE, WR),
    system: text('System', { ...WF, search: true }),
    site_id: site(),
    site_name: siteName(),
    asset_ids: arr('Linked assets', 'uuid', { ref: 'assets', write: true }),
    asset_count: int('Linked assets'),
    owner_id: owner(),
    owner_name: ownerName(),
    mfa_status: en('MFA', MFA, W),
    last_used_at: dt('Last used', W),
    password_last_changed: date('Password changed', W),
    status: en('Status', ['active', 'dormant', 'disabled', 'pending_revocation', 'revoked'], W),
    dormant_candidate: bool('Dormant (90d+)'),
    last_recertified: date('Last recertified', W),
    next_recertification: date('Next recertification', W),
    recert_outcome: en('Recertification outcome', ['retain', 'modify', 'revoke'], W),
    recert_overdue: bool('Recert overdue'),
    source: text('Source', WF),
  },
  related: async (row, ctx) => ({
    assets: row.asset_ids?.length
      ? await q(`SELECT id, ref, name, criticality, safety_relevant, site_name, zone_name, category_name FROM v_assets
                 WHERE org_id = $2 AND id = ANY($1::uuid[]) AND ($3::uuid[] IS NULL OR site_id = ANY($3::uuid[]))`, [row.asset_ids, row.org_id, ctx.auth.siteScope])
      : [],
    recertifications: await q(`SELECT d.id, d.campaign, d.decision, d.comment, d.decided_at, u.name AS reviewer_name, r.ref AS request_ref
      FROM access_recert_decisions d LEFT JOIN users u ON u.id = d.reviewer_id LEFT JOIN access_requests r ON r.id = d.access_request_id
      WHERE d.org_id = $1 AND d.ot_account_id = $2 ORDER BY d.decided_at DESC`, [row.org_id, row.id]),
    requests: await q(`SELECT id, ref, request_type, status, starts_at, ends_at, created_at FROM access_requests WHERE org_id = $1 AND ot_account_id = $2 ORDER BY created_at DESC LIMIT 25`, [row.org_id, row.id]),
  }),
};

const otRoles: ResourceDef = {
  name: 'ot_roles', label: 'OT role', plural: 'OT Roles & Permissions', module: 'access', table: 'ot_roles', view: 'v_ot_roles',
  refPrefix: 'ORL', titleField: 'name', defaultSort: 'name', create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    name: text('Role', { ...WR, search: true }),
    system: text('System', { ...WR, filter: true }),
    description: long('Description', W),
    privilege: en('Privilege', PRIVILEGE, WR),
    permissions: arr('Permissions', 'text', W),
    member_count: int('Members', W),
    owner_id: owner(),
    owner_name: ownerName(),
  },
};

const vendorIdentities: ResourceDef = {
  name: 'vendor_identities', label: 'Vendor identity', plural: 'Vendor Remote Access', module: 'access', table: 'vendor_identities',
  view: 'v_vendor_identities', refPrefix: 'VND', titleField: 'name', siteColumn: 'site_id', defaultSort: 'access_expires',
  create: true, update: true,
  fields: {
    ref: text('ID', { search: true }),
    vendor: text('Vendor', { ...WR, filter: true, search: true }),
    name: text('Name', { ...WR, search: true }),
    email: text('Email', W),
    sponsor_id: ref('Sponsor', 'users', 'sponsor_name', WR),
    sponsor_name: lbl('Sponsor'),
    approved_scope: long('Approved scope', W),
    asset_ids: arr('Assets in scope', 'uuid', { ref: 'assets', write: true }),
    asset_count: int('Assets in scope'),
    site_id: site(),
    site_name: siteName(),
    mfa_status: en('MFA', MFA, W),
    access_method: text('Access method', W),
    nda_on_file: bool('NDA on file', W),
    access_expires: date('Access expires', WR),
    expired: bool('Expired'),
    expiring_soon: bool('Expiring within 14 days'),
    sessions_30d: int('Sessions (30 days)'),
    // Revocation goes through POST /access/vendors/:id/revoke so the reason is recorded.
    status: en('Status', ['active', 'expired', 'suspended', 'revoked', 'pending'], W),
    revoked_at: dt('Revoked'),
    revocation_reason: long('Revocation reason'),
  },
  beforeWrite: (d, _ctx, existing) => {
    if (d.status === 'revoked' && existing?.status !== 'revoked') throw badRequest('Use “Revoke access” so the reason is recorded');
    if (existing?.status === 'revoked' && d.status && d.status !== 'revoked') throw badRequest('Revoked vendor access cannot be re-activated. Create a new access request instead.');
    if (d.access_expires && new Date(d.access_expires).getTime() - Date.now() > 366 * 86400_000) throw badRequest('Vendor access must be re-approved at least yearly (expiry within 12 months)');
    return d;
  },
  related: async (row, ctx) => ({
    assets: row.asset_ids?.length
      ? await q(`SELECT id, ref, name, criticality, safety_relevant, site_name, zone_name FROM v_assets
                 WHERE org_id = $2 AND id = ANY($1::uuid[]) AND ($3::uuid[] IS NULL OR site_id = ANY($3::uuid[]))`, [row.asset_ids, row.org_id, ctx.auth.siteScope])
      : [],
    requests: await q(`SELECT id, ref, request_type, status, starts_at, ends_at, created_at FROM access_requests WHERE org_id = $1 AND vendor_identity_id = $2 ORDER BY created_at DESC LIMIT 25`, [row.org_id, row.id]),
    sessions: await q(`SELECT id, ref, protocol, source_platform, started_at, ended_at, outcome, (recording_url IS NOT NULL) AS has_recording FROM access_sessions
      WHERE org_id = $1 AND vendor_identity_id = $2 ORDER BY started_at DESC LIMIT 25`, [row.org_id, row.id]),
  }),
};

const accessRequests: ResourceDef = {
  name: 'access_requests', label: 'Access request', plural: 'Access Requests', module: 'access', table: 'access_requests',
  view: 'v_access_requests', refPrefix: 'ARQ', titleField: 'requester_name', siteColumn: 'site_id', defaultSort: '-created_at',
  create: true, update: true, materialFields: ['asset_ids', 'privilege', 'starts_at', 'ends_at'],
  fields: {
    ref: text('Request', { search: true }),
    request_type: en('Type', ['privileged', 'vendor_remote', 'new_account', 'role_change', 'revocation'], WR),
    requester_name: text('Requester', { ...WR, search: true }),
    vendor_identity_id: ref('Vendor identity', 'vendor_identities', 'vendor', W),
    vendor: text('Vendor', { filter: true }),
    vendor_name: lbl('Vendor identity'),
    ot_account_id: ref('OT account', 'ot_accounts', 'account_username', W),
    account_username: lbl('OT account'),
    requested_by: { label: 'Submitted by (id)', type: 'uuid', noExport: true },
    requested_by_name: lbl('Submitted by'),
    site_id: site(),
    site_name: siteName(),
    asset_ids: arr('Assets', 'uuid', { ref: 'assets', write: true }),
    asset_count: int('Assets'),
    justification: long('Justification', WR),
    privilege: en('Privilege', PRIVILEGE, W),
    starts_at: dt('Starts', W),
    ends_at: dt('Ends', W),
    approval_id: { label: 'Approval', type: 'uuid', noExport: true },
    approval_ref: text('Approval ref'),
    approval_status: en('Approval', ['pending', 'approved', 'rejected', 'expired', 'invalidated', 'withdrawn']),
    status: en('Status', ['draft', 'pending', 'approved', 'rejected', 'active', 'expired', 'revoked', 'cancelled']),
    active_now: bool('Active now'),
    expiring_soon: bool('Expiring within 48h'),
    revoked_at: dt('Revoked'),
    revocation_reason: long('Revocation reason'),
  },
  beforeWrite: (d, ctx, existing) => {
    if (existing && !['draft', 'pending', 'rejected'].includes(existing.status)) {
      throw badRequest(`A ${existing.status} request cannot be edited. Revoke it or submit a new request.`);
    }
    const s = d.starts_at ?? existing?.starts_at, e = d.ends_at ?? existing?.ends_at;
    const type = d.request_type ?? existing?.request_type;
    if ((type === 'privileged' || type === 'vendor_remote') && (!s || !e)) throw badRequest('Privileged and vendor access must be time-limited (start and end required)');
    if (s && e && new Date(e) <= new Date(s)) throw badRequest('End must be after start');
    if (s && e && new Date(e).getTime() - new Date(s).getTime() > 30 * 86400_000) throw badRequest('Time-limited access cannot exceed 30 days');
    if (!existing) { d.requested_by = ctx.auth.userId; d.status = 'draft'; }
    return d;
  },
};

const accessSessions: ResourceDef = {
  name: 'access_sessions', label: 'Session', plural: 'Session Logs', module: 'access', table: 'access_sessions', view: 'v_access_sessions',
  refPrefix: 'SES', titleField: 'identity_label', siteColumn: 'site_id', defaultSort: '-started_at',
  fields: {
    ref: text('Session', { search: true }),
    identity_label: text('Identity', { search: true }),
    identity_type: en('Identity type', ['employee', 'vendor', 'service']),
    asset_id: ref('Asset', 'assets', 'asset_name'),
    asset_name: lbl('Asset'),
    site_id: ref('Site', 'sites', 'site_name'),
    site_name: siteName(),
    protocol: text('Protocol', { filter: true }),
    source_platform: text('Source platform', { filter: true }),
    started_at: dt('Started'),
    ended_at: dt('Ended'),
    duration_minutes: int('Duration (min)'),
    // Only populated when a connected session-recording / PAM platform provides it. OT Security Operations never brokers or records sessions.
    recording_url: text('Recording'),
    has_recording: bool('Recording available'),
    vendor: text('Vendor', { filter: true }),
    access_request_ref: text('Access request'),
    outcome: en('Outcome', ['normal', 'terminated', 'flagged', 'unknown']),
  },
};

registerResource(baselines, configItems, configChanges, baselineExceptions, rules, alerts, feeds, indicators, incidents, playbooks,
  responseActions, otAccounts, otRoles, vendorIdentities, accessRequests, accessSessions);
