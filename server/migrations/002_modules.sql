-- OT Sentinel module schema.

-- Network visibility ----------------------------------------------------------
CREATE TABLE conduits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  from_zone_id uuid NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  to_zone_id uuid NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  allowed_protocols text[] NOT NULL DEFAULT '{}',
  allowed_ports integer[] NOT NULL DEFAULT '{}',
  direction text NOT NULL DEFAULT 'bidirectional' CHECK (direction IN ('inbound','outbound','bidirectional')),
  owner_id uuid REFERENCES users(id),
  enforcement_point text,
  description text,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('draft','approved','under_review','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE network_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  src_asset_id uuid REFERENCES assets(id) ON DELETE CASCADE,
  dst_asset_id uuid REFERENCES assets(id) ON DELETE CASCADE,
  src_ip text NOT NULL,
  dst_ip text NOT NULL,
  protocol text NOT NULL,
  port integer,
  transport text NOT NULL DEFAULT 'tcp',
  direction text NOT NULL DEFAULT 'unidirectional' CHECK (direction IN ('unidirectional','bidirectional')),
  site_id uuid REFERENCES sites(id),
  conduit_id uuid REFERENCES conduits(id),
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  bytes_total bigint,
  packets_total bigint,
  sessions_24h integer,
  approval_status text NOT NULL DEFAULT 'unreviewed' CHECK (approval_status IN ('approved','unreviewed','unapproved','escalated')),
  in_baseline boolean NOT NULL DEFAULT false,
  unusual boolean NOT NULL DEFAULT false,
  unusual_reason text,
  origin text NOT NULL DEFAULT 'observed' CHECK (origin IN ('observed','documented')),
  collector_id uuid REFERENCES collectors(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX flows_org_site ON network_flows (org_id, site_id);
CREATE INDEX flows_src ON network_flows (org_id, src_asset_id);
CREATE INDEX flows_dst ON network_flows (org_id, dst_asset_id);

CREATE TABLE flow_stats (
  org_id uuid NOT NULL,
  flow_id uuid NOT NULL REFERENCES network_flows(id) ON DELETE CASCADE,
  day date NOT NULL,
  bytes bigint NOT NULL DEFAULT 0,
  sessions integer NOT NULL DEFAULT 0,
  baseline_bytes bigint,
  PRIMARY KEY (flow_id, day)
);

CREATE TABLE segmentation_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  from_zone_id uuid REFERENCES zones(id) ON DELETE CASCADE,
  to_zone_id uuid REFERENCES zones(id) ON DELETE CASCADE,
  protocol text,
  port integer,
  action text NOT NULL CHECK (action IN ('allow','deny')),
  rationale text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE segmentation_deviations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  flow_id uuid REFERENCES network_flows(id) ON DELETE CASCADE,
  policy_id uuid REFERENCES segmentation_policies(id) ON DELETE SET NULL,
  site_id uuid REFERENCES sites(id),
  title text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low')),
  proposed_action text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','exception','resolved')),
  exception_expires date,
  exception_reason text,
  owner_id uuid REFERENCES users(id),
  detected_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE network_layouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  site_id uuid REFERENCES sites(id),
  positions jsonb NOT NULL DEFAULT '{}'::jsonb,
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Vulnerability management ----------------------------------------------------
CREATE TABLE vendor_advisories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  advisory_id text NOT NULL,                       -- e.g. ICSA-26-xxx or vendor SA id
  vendor text NOT NULL,
  title text NOT NULL,
  summary text,
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low','info')),
  products text[] NOT NULL DEFAULT '{}',
  cves text[] NOT NULL DEFAULT '{}',
  url text,
  source text NOT NULL,
  published_at timestamptz NOT NULL,
  matched_asset_count integer NOT NULL DEFAULT 0,
  review_status text NOT NULL DEFAULT 'new' CHECK (review_status IN ('new','reviewed','not_applicable','actioned')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vulnerabilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,                                -- finding id VUL-00001
  cve text,
  title text NOT NULL,
  description text,
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low','info')),
  cvss_score numeric(3,1),
  cvss_vector text,
  scoring_source text,
  advisory_id uuid REFERENCES vendor_advisories(id),
  vendor text,
  product text,
  affected_versions text,
  fixed_versions text,
  discovery_source text NOT NULL,
  confidence text NOT NULL CHECK (confidence IN ('confirmed','suspected','needs_validation')),
  exploit_status text NOT NULL DEFAULT 'unknown' CHECK (exploit_status IN ('known_exploited','poc_available','none_known','unknown')),
  exploit_source text,
  network_exposure text NOT NULL DEFAULT 'unknown' CHECK (network_exposure IN ('internet','enterprise','ot_only','isolated','unknown')),
  priority_score integer,
  priority text CHECK (priority IN ('p1','p2','p3','p4')),
  priority_factors jsonb NOT NULL DEFAULT '{}'::jsonb,
  operational_impact text,
  remediation text,
  compensating_controls text,
  patch_available boolean NOT NULL DEFAULT false,
  site_id uuid REFERENCES sites(id),
  owner_id uuid REFERENCES users(id),
  due_date date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','triaged','in_remediation','mitigated','remediated','risk_accepted','false_positive')),
  reference_urls text[] NOT NULL DEFAULT '{}',
  first_detected timestamptz NOT NULL,
  last_verified timestamptz,
  retest_status text NOT NULL DEFAULT 'not_required' CHECK (retest_status IN ('not_required','pending','passed','failed')),
  retest_evidence text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);
CREATE INDEX vulns_org_sev ON vulnerabilities (org_id, severity, status);
CREATE INDEX vulns_org_site ON vulnerabilities (org_id, site_id);

CREATE TABLE vulnerability_assets (
  org_id uuid NOT NULL,
  vulnerability_id uuid NOT NULL REFERENCES vulnerabilities(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'affected' CHECK (status IN ('affected','remediated','mitigated','not_affected')),
  evidence text,
  detected_version text,
  first_detected timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vulnerability_id, asset_id)
);
CREATE INDEX va_asset ON vulnerability_assets (org_id, asset_id);

CREATE TABLE assessment_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  description text,
  allowed_methods text[] NOT NULL DEFAULT '{passive,connector,import}',
  permitted_targets text,
  excluded_categories text[] NOT NULL DEFAULT '{}',
  exclude_safety_systems boolean NOT NULL DEFAULT true,
  schedule text,
  approval_rule text NOT NULL DEFAULT 'single' CHECK (approval_rule IN ('none','single','dual','change_board')),
  requires_maintenance_window boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE assessment_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  method text NOT NULL CHECK (method IN ('connector','import','active')),
  policy_id uuid REFERENCES assessment_policies(id),
  site_id uuid REFERENCES sites(id),
  target_scope text,
  exclusions text,
  window_id uuid REFERENCES maintenance_windows(id),
  approval_id uuid REFERENCES approvals(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','awaiting_approval','approved','scheduled','running','completed','failed','cancelled')),
  requested_by uuid REFERENCES users(id),
  result_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vuln_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  vulnerability_id uuid NOT NULL REFERENCES vulnerabilities(id) ON DELETE CASCADE,
  reason text NOT NULL,
  compensating_controls text NOT NULL,
  owner_id uuid NOT NULL REFERENCES users(id),
  approver_id uuid REFERENCES users(id),
  approval_id uuid REFERENCES approvals(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','revoked')),
  expires_at date NOT NULL,
  review_frequency_days integer NOT NULL DEFAULT 90,
  next_review date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Patch & update management ---------------------------------------------------
CREATE TABLE patches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  patch_identifier text NOT NULL,                  -- vendor KB / package id
  title text NOT NULL,
  vendor text NOT NULL,
  update_type text NOT NULL CHECK (update_type IN ('os_patch','application_update','firmware','vendor_package')),
  products text[] NOT NULL DEFAULT '{}',
  applicable_versions text,
  target_version text,
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical','high','medium','low','info')),
  advisory_id uuid REFERENCES vendor_advisories(id),
  release_date date,
  package_source text,
  integrity_status text NOT NULL DEFAULT 'unverified' CHECK (integrity_status IN ('verified','failed','unverified')),
  checksum text,
  prerequisites text,
  reboot_required boolean,
  downtime_minutes integer,
  vendor_guidance text,
  vendor_qualified text NOT NULL DEFAULT 'unknown' CHECK (vendor_qualified IN ('qualified','not_qualified','unknown')),
  compatibility_status text NOT NULL DEFAULT 'untested' CHECK (compatibility_status IN ('untested','in_testing','compatible','compatible_with_conditions','incompatible')),
  test_status text NOT NULL DEFAULT 'not_started' CHECK (test_status IN ('not_started','in_progress','passed','failed')),
  deployment_method text NOT NULL DEFAULT 'manual' CHECK (deployment_method IN ('automated','manual','vendor_assisted')),
  approval_status text NOT NULL DEFAULT 'not_requested' CHECK (approval_status IN ('not_requested','pending','approved','rejected')),
  lifecycle text NOT NULL DEFAULT 'available' CHECK (lifecycle IN ('available','under_review','testing','approved','deploying','deployed','superseded','rejected')),
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);

CREATE TABLE patch_assets (
  org_id uuid NOT NULL,
  patch_id uuid NOT NULL REFERENCES patches(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  installed_version text,
  status text NOT NULL DEFAULT 'missing' CHECK (status IN ('missing','installed','not_applicable','failed','pending')),
  PRIMARY KEY (patch_id, asset_id)
);
CREATE INDEX patch_assets_asset ON patch_assets (org_id, asset_id);

CREATE TABLE patch_vulnerabilities (
  patch_id uuid NOT NULL REFERENCES patches(id) ON DELETE CASCADE,
  vulnerability_id uuid NOT NULL REFERENCES vulnerabilities(id) ON DELETE CASCADE,
  PRIMARY KEY (patch_id, vulnerability_id)
);

CREATE TABLE patch_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  patch_id uuid NOT NULL REFERENCES patches(id) ON DELETE CASCADE,
  environment text NOT NULL,                       -- lab, staging, vendor lab
  target_equivalence text,
  dependencies text,
  test_plan text,
  outcome text NOT NULL DEFAULT 'planned' CHECK (outcome IN ('planned','in_progress','passed','passed_with_issues','failed')),
  findings text,
  operational_acceptance text NOT NULL DEFAULT 'pending' CHECK (operational_acceptance IN ('pending','accepted','rejected')),
  tested_by uuid REFERENCES users(id),
  tested_at timestamptz,
  signed_off_by uuid REFERENCES users(id),
  signed_off_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rollback_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  patch_id uuid REFERENCES patches(id) ON DELETE CASCADE,
  title text NOT NULL,
  rollback_supported text NOT NULL CHECK (rollback_supported IN ('yes','no','partial','unknown')),
  prerequisites text,
  steps text,
  verification_criteria text,
  estimated_minutes integer,
  engineer_id uuid REFERENCES users(id),
  last_validated date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','validated','outdated')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE deployments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  patch_id uuid NOT NULL REFERENCES patches(id),
  change_request_id uuid REFERENCES change_requests(id),
  window_id uuid REFERENCES maintenance_windows(id),
  rollback_plan_id uuid REFERENCES rollback_plans(id),
  site_id uuid REFERENCES sites(id),
  method text NOT NULL CHECK (method IN ('automated','manual','vendor_assisted')),
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,         -- {prechecks[], steps[], successCriteria[], abortCriteria[], backupConfirmed, expectedDowntimeMinutes, dependencies}
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','queued','running','paused','completed','failed','cancelled','rolled_back')),
  idempotency_key text NOT NULL,
  approval_id uuid REFERENCES approvals(id),
  executed_by uuid REFERENCES users(id),
  simulated boolean NOT NULL DEFAULT false,
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, idempotency_key)
);

CREATE TABLE deployment_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  deployment_id uuid NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','prechecks','running','succeeded','failed','skipped','cancelled','manual_pending','manual_confirmed')),
  started_at timestamptz,
  finished_at timestamptz,
  log text NOT NULL DEFAULT '',
  postcheck text,
  attempts integer NOT NULL DEFAULT 0,
  UNIQUE (deployment_id, asset_id)
);

-- Configuration management ----------------------------------------------------
CREATE TABLE baselines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  category_id uuid REFERENCES asset_categories(id),
  version text NOT NULL DEFAULT '1.0',
  description text,
  rules jsonb NOT NULL DEFAULT '[]'::jsonb,         -- [{id,title,check,expected,severity}]
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE config_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  name text NOT NULL,
  config_type text NOT NULL CHECK (config_type IN ('plc_program','device_config','os_hardening','firewall_rules','switch_config','application_config','hmi_project')),
  collection_source text NOT NULL,
  current_version integer NOT NULL DEFAULT 1,
  last_collected_at timestamptz,
  baseline_id uuid REFERENCES baselines(id),
  drift_status text NOT NULL DEFAULT 'unknown' CHECK (drift_status IN ('compliant','drifted','unknown','exception')),
  compliance_score integer,
  backup_available boolean NOT NULL DEFAULT false,
  restore_procedure text,
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE config_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  config_item_id uuid NOT NULL REFERENCES config_items(id) ON DELETE CASCADE,
  version integer NOT NULL,
  collected_at timestamptz NOT NULL,
  source text NOT NULL,
  content text NOT NULL,                           -- credentials masked before storage
  sha256 text NOT NULL,
  change_summary text,
  UNIQUE (config_item_id, version)
);

CREATE TABLE config_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  config_item_id uuid NOT NULL REFERENCES config_items(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  from_version integer,
  to_version integer NOT NULL,
  summary text NOT NULL,
  detected_at timestamptz NOT NULL,
  authorised text NOT NULL DEFAULT 'unknown' CHECK (authorised IN ('authorised','unauthorised','unknown')),
  change_request_id uuid REFERENCES change_requests(id),
  owner_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'unreviewed' CHECK (status IN ('unreviewed','accepted','investigating','reverted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE baseline_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  baseline_id uuid NOT NULL REFERENCES baselines(id) ON DELETE CASCADE,
  config_item_id uuid REFERENCES config_items(id) ON DELETE CASCADE,
  rule_id text NOT NULL,
  reason text NOT NULL,
  approver_id uuid REFERENCES users(id),
  expires_at date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','expired','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE config_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  config_item_id uuid NOT NULL REFERENCES config_items(id) ON DELETE CASCADE,
  baseline_id uuid NOT NULL REFERENCES baselines(id) ON DELETE CASCADE,
  rule_id text NOT NULL,
  result text NOT NULL CHECK (result IN ('pass','fail','not_evaluated','exception')),
  evidence text,
  checked_at timestamptz NOT NULL DEFAULT now()
);

-- Threat monitoring -----------------------------------------------------------
CREATE TABLE detection_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  description text,
  category text NOT NULL CHECK (category IN ('suspicious_activity','protocol_anomaly','policy_violation','threat_intel','asset_change')),
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low','info')),
  data_sources text[] NOT NULL DEFAULT '{}',
  logic text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','testing','pending_approval','active','disabled','retired')),
  false_positive_rate numeric(5,2),
  last_tuned_at timestamptz,
  last_deployed_at timestamptz,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  summary text,
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','triage','investigating','containment','eradication','recovery','closed')),
  category text,
  owner_id uuid REFERENCES users(id),
  site_id uuid REFERENCES sites(id),
  site_ids uuid[] NOT NULL DEFAULT '{}',
  operational_impact text NOT NULL DEFAULT 'unknown' CHECK (operational_impact IN ('none','degraded','partial_outage','full_outage','unknown')),
  safety_impact text NOT NULL DEFAULT 'unknown' CHECK (safety_impact IN ('none','potential','actual','unknown')),
  impact_notes text,
  playbook_id uuid,
  escalation_contacts jsonb NOT NULL DEFAULT '[]'::jsonb,
  recovery_milestones jsonb NOT NULL DEFAULT '[]'::jsonb,
  lessons_learned text,
  closure_review text,
  detected_at timestamptz NOT NULL,
  contained_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);

CREATE TABLE alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  description text,
  category text NOT NULL CHECK (category IN ('suspicious_activity','protocol_anomaly','policy_violation','threat_intel','asset_change')),
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low','info')),
  confidence text NOT NULL CHECK (confidence IN ('high','medium','low')),
  source text NOT NULL,
  rule_id uuid REFERENCES detection_rules(id),
  site_id uuid REFERENCES sites(id),
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  occurrence_count integer NOT NULL DEFAULT 1,
  owner_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','acknowledged','investigating','escalated','suppressed','closed')),
  suppression_reason text,
  suppressed_until timestamptz,
  outcome text CHECK (outcome IN ('true_positive','benign','false_positive','duplicate','inconclusive')),
  outcome_notes text,
  incident_id uuid REFERENCES incidents(id),
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,     -- [{at, kind, detail}]
  baseline_deviation text,
  collection_limitations text,
  recommended_steps text[] NOT NULL DEFAULT '{}',
  related_alert_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);
CREATE INDEX alerts_org_status ON alerts (org_id, status, severity);

CREATE TABLE alert_assets (
  org_id uuid NOT NULL,
  alert_id uuid NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  PRIMARY KEY (alert_id, asset_id)
);

CREATE TABLE threat_feeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  provider text NOT NULL,
  feed_type text NOT NULL CHECK (feed_type IN ('indicators','advisories','vulnerabilities','mixed')),
  integration_id uuid REFERENCES integrations(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','stale','error','disabled','demo')),
  last_refreshed timestamptz,
  indicator_count integer NOT NULL DEFAULT 0,
  license_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE indicators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  feed_id uuid REFERENCES threat_feeds(id) ON DELETE CASCADE,
  ioc_type text NOT NULL CHECK (ioc_type IN ('ip','domain','hash','url','protocol_signature','cve')),
  value text NOT NULL,
  description text,
  confidence text NOT NULL DEFAULT 'medium' CHECK (confidence IN ('high','medium','low')),
  threat_actor text,
  first_seen timestamptz,
  last_seen timestamptz,
  matched_asset_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE playbooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  description text,
  incident_category text,
  version integer NOT NULL DEFAULT 1,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,        -- [{id,title,role,kind:'task'|'decision'|'approval',evidenceRequired,productionImpact}]
  roles text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE incident_links (
  org_id uuid NOT NULL,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  record_type text NOT NULL CHECK (record_type IN ('asset','alert','vulnerability','risk','task','evidence')),
  record_id uuid NOT NULL,
  PRIMARY KEY (incident_id, record_type, record_id)
);

CREATE TABLE incident_timeline (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('detection','observation','action','decision','communication','evidence','status_change','milestone')),
  title text NOT NULL,
  detail text,
  actor_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE response_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  title text NOT NULL,
  action_type text NOT NULL CHECK (action_type IN ('isolate','block','disable_account','restart','restore','monitor','notify','other')),
  affects_production boolean NOT NULL DEFAULT true,
  scope text,
  asset_ids uuid[] NOT NULL DEFAULT '{}',
  safety_review text NOT NULL DEFAULT 'pending' CHECK (safety_review IN ('pending','approved','rejected','not_required')),
  approval_id uuid REFERENCES approvals(id),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','pending_approval','approved','rejected','executed_manually','verified','cancelled')),
  executed_by uuid REFERENCES users(id),
  executed_at timestamptz,
  verification text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Access management (OT systems — distinct from application users) -----------
CREATE TABLE ot_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  username text NOT NULL,
  display_name text,
  account_type text NOT NULL CHECK (account_type IN ('local','domain','service','shared','vendor','default')),
  privilege text NOT NULL CHECK (privilege IN ('administrator','engineer','operator','viewer','service')),
  system text,                                     -- AD domain, HMI, PLC, historian
  site_id uuid REFERENCES sites(id),
  asset_ids uuid[] NOT NULL DEFAULT '{}',
  owner_id uuid REFERENCES users(id),
  mfa_status text NOT NULL DEFAULT 'unknown' CHECK (mfa_status IN ('enforced','enabled','not_supported','disabled','unknown')),
  last_used_at timestamptz,
  password_last_changed date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','dormant','disabled','pending_revocation','revoked')),
  last_recertified date,
  next_recertification date,
  recert_outcome text CHECK (recert_outcome IN ('retain','modify','revoke')),
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ot_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  system text NOT NULL,
  description text,
  privilege text NOT NULL CHECK (privilege IN ('administrator','engineer','operator','viewer','service')),
  permissions text[] NOT NULL DEFAULT '{}',
  member_count integer NOT NULL DEFAULT 0,
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vendor_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  vendor text NOT NULL,
  name text NOT NULL,
  email text,
  sponsor_id uuid REFERENCES users(id),
  approved_scope text,
  asset_ids uuid[] NOT NULL DEFAULT '{}',
  site_id uuid REFERENCES sites(id),
  mfa_status text NOT NULL DEFAULT 'unknown' CHECK (mfa_status IN ('enforced','enabled','not_supported','disabled','unknown')),
  access_method text,
  nda_on_file boolean NOT NULL DEFAULT false,
  access_expires date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','suspended','revoked','pending')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  request_type text NOT NULL CHECK (request_type IN ('privileged','vendor_remote','new_account','role_change','revocation')),
  requester_name text NOT NULL,
  requested_by uuid REFERENCES users(id),
  vendor_identity_id uuid REFERENCES vendor_identities(id),
  ot_account_id uuid REFERENCES ot_accounts(id),
  site_id uuid REFERENCES sites(id),
  asset_ids uuid[] NOT NULL DEFAULT '{}',
  justification text NOT NULL,
  privilege text,
  starts_at timestamptz,
  ends_at timestamptz,
  approval_id uuid REFERENCES approvals(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('draft','pending','approved','rejected','active','expired','revoked','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE access_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  identity_label text NOT NULL,
  identity_type text NOT NULL CHECK (identity_type IN ('employee','vendor','service')),
  vendor_identity_id uuid REFERENCES vendor_identities(id),
  access_request_id uuid REFERENCES access_requests(id),
  asset_id uuid REFERENCES assets(id),
  site_id uuid REFERENCES sites(id),
  protocol text,
  source_platform text NOT NULL,                   -- name of connected PAM / remote access platform
  integration_id uuid REFERENCES integrations(id),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  recording_url text,                              -- only when provided by connected platform
  outcome text NOT NULL DEFAULT 'normal' CHECK (outcome IN ('normal','terminated','flagged','unknown')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Risk management --------------------------------------------------------------
CREATE TABLE risks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  statement text NOT NULL,
  category text NOT NULL,
  site_id uuid REFERENCES sites(id),
  threat_scenario text,
  likelihood integer NOT NULL CHECK (likelihood BETWEEN 1 AND 5),
  impact integer NOT NULL CHECK (impact BETWEEN 1 AND 5),
  inherent_score integer GENERATED ALWAYS AS (likelihood * impact) STORED,
  residual_likelihood integer CHECK (residual_likelihood BETWEEN 1 AND 5),
  residual_impact integer CHECK (residual_impact BETWEEN 1 AND 5),
  residual_score integer GENERATED ALWAYS AS (residual_likelihood * residual_impact) STORED,
  existing_controls text,
  safety_impact integer CHECK (safety_impact BETWEEN 0 AND 5),
  production_impact integer CHECK (production_impact BETWEEN 0 AND 5),
  environmental_impact integer CHECK (environmental_impact BETWEEN 0 AND 5),
  business_impact integer CHECK (business_impact BETWEEN 0 AND 5),
  safety_review_status text NOT NULL DEFAULT 'not_required' CHECK (safety_review_status IN ('not_required','pending','completed')),
  safety_reviewer_id uuid REFERENCES users(id),
  safety_review_notes text,
  owner_id uuid REFERENCES users(id),
  review_date date,
  treatment text NOT NULL DEFAULT 'undecided' CHECK (treatment IN ('undecided','mitigate','accept','transfer','avoid')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('identified','open','treatment_in_progress','accepted','closed')),
  acceptance_approval_id uuid REFERENCES approvals(id),
  accepted_by uuid REFERENCES users(id),
  acceptance_expiry date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);
CREATE INDEX risks_org ON risks (org_id, status);

CREATE TABLE risk_assets (
  org_id uuid NOT NULL,
  risk_id uuid NOT NULL REFERENCES risks(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  PRIMARY KEY (risk_id, asset_id)
);

CREATE TABLE risk_history (
  org_id uuid NOT NULL,
  risk_id uuid NOT NULL REFERENCES risks(id) ON DELETE CASCADE,
  month date NOT NULL,
  inherent_score integer,
  residual_score integer,
  PRIMARY KEY (risk_id, month)
);

CREATE TABLE risk_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  scope text,
  site_id uuid REFERENCES sites(id),
  methodology text,
  assessor_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','in_review','completed')),
  started_at date,
  completed_at date,
  summary text,
  risks_identified integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Backup & recovery -----------------------------------------------------------
CREATE TABLE backup_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  scope text,
  category_ids uuid[] NOT NULL DEFAULT '{}',
  backup_type text NOT NULL CHECK (backup_type IN ('configuration','system_image','project_file','database','firmware')),
  frequency text NOT NULL,
  retention_days integer NOT NULL,
  storage_location text,
  encryption_required boolean NOT NULL DEFAULT true,
  offline_copy boolean NOT NULL DEFAULT false,
  restore_test_frequency_days integer,
  owner_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE backup_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  policy_id uuid REFERENCES backup_policies(id),
  backup_type text NOT NULL CHECK (backup_type IN ('configuration','system_image','project_file','database','firmware')),
  source text NOT NULL,
  integration_id uuid REFERENCES integrations(id),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  status text NOT NULL DEFAULT 'unknown' CHECK (status IN ('succeeded','failed','missing','stale','unknown')),
  failure_reason text,
  retention_days integer,
  storage_ref text,
  integrity_status text NOT NULL DEFAULT 'unknown' CHECK (integrity_status IN ('verified','failed','unknown')),
  encryption_status text NOT NULL DEFAULT 'unknown' CHECK (encryption_status IN ('encrypted','unencrypted','unknown')),
  size_bytes bigint,
  restore_verified_at timestamptz,
  restore_status text NOT NULL DEFAULT 'not_tested' CHECK (restore_status IN ('not_tested','verified','failed','overdue')),
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX backup_records_asset ON backup_records (org_id, asset_id);

CREATE TABLE restore_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  backup_record_id uuid REFERENCES backup_records(id) ON DELETE SET NULL,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  scheduled_for date NOT NULL,
  performed_at timestamptz,
  environment text,
  result text NOT NULL DEFAULT 'scheduled' CHECK (result IN ('scheduled','passed','passed_with_issues','failed','cancelled')),
  actual_restore_minutes integer,
  findings text,
  tester_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recovery_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  site_id uuid REFERENCES sites(id),
  scope text,
  rto_hours numeric(6,1),
  rpo_hours numeric(6,1),
  dependencies text,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  asset_ids uuid[] NOT NULL DEFAULT '{}',
  owner_id uuid REFERENCES users(id),
  last_exercised date,
  last_reviewed date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','needs_review','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Compliance & audit ----------------------------------------------------------
CREATE TABLE frameworks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  version text NOT NULL,
  description text,
  scope text,
  content_source text NOT NULL DEFAULT 'organisation' CHECK (content_source IN ('organisation','licensed','summary_only')),
  license_note text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE controls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  framework_id uuid NOT NULL REFERENCES frameworks(id) ON DELETE CASCADE,
  ref text NOT NULL,
  control_id text NOT NULL,
  title text NOT NULL,
  description text,
  domain text,
  owner_id uuid REFERENCES users(id),
  applicability text NOT NULL DEFAULT 'applicable' CHECK (applicability IN ('applicable','not_applicable','to_be_determined')),
  applicability_reason text,
  implementation_status text NOT NULL DEFAULT 'not_implemented' CHECK (implementation_status IN ('implemented','partially_implemented','planned','not_implemented')),
  assessment_status text NOT NULL DEFAULT 'not_assessed' CHECK (assessment_status IN ('not_assessed','effective','partially_effective','ineffective')),
  last_assessed date,
  next_review date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX controls_fw ON controls (org_id, framework_id);

CREATE TABLE policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  doc_type text NOT NULL DEFAULT 'policy' CHECK (doc_type IN ('policy','standard','procedure','guideline')),
  version text NOT NULL,
  summary text,
  content text,
  owner_id uuid REFERENCES users(id),
  approver_id uuid REFERENCES users(id),
  approved_at timestamptz,
  effective_date date,
  review_date date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','approved','retired')),
  versions jsonb NOT NULL DEFAULT '[]'::jsonb,
  control_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE control_evidence (
  control_id uuid NOT NULL REFERENCES controls(id) ON DELETE CASCADE,
  evidence_id uuid NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
  PRIMARY KEY (control_id, evidence_id)
);

CREATE TABLE audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  audit_type text NOT NULL CHECK (audit_type IN ('internal','external','self_assessment','regulatory')),
  framework_id uuid REFERENCES frameworks(id),
  site_id uuid REFERENCES sites(id),
  scope text,
  lead_auditor text,
  owner_id uuid REFERENCES users(id),
  scheduled_start date,
  scheduled_end date,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','fieldwork','reporting','completed','cancelled')),
  worksheet jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{controlId, result, notes, reviewer}]
  signed_off_by uuid REFERENCES users(id),
  signed_off_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  audit_id uuid REFERENCES audits(id) ON DELETE CASCADE,
  control_id uuid REFERENCES controls(id),
  title text NOT NULL,
  description text,
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low','observation')),
  site_id uuid REFERENCES sites(id),
  owner_id uuid REFERENCES users(id),
  corrective_action text,
  due_date date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','action_planned','in_progress','pending_verification','closed','risk_accepted')),
  closure_evidence text,
  reviewer_id uuid REFERENCES users(id),
  reviewer_signoff_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Reports ----------------------------------------------------------------------
CREATE TABLE report_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  report_type text NOT NULL,
  description text,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  sections text[] NOT NULL DEFAULT '{}',
  columns text[] NOT NULL DEFAULT '{}',
  is_system boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE report_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  name text NOT NULL,
  template_id uuid REFERENCES report_templates(id) ON DELETE CASCADE,
  report_type text NOT NULL,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  frequency text NOT NULL CHECK (frequency IN ('daily','weekly','monthly')),
  day_of_week integer,
  day_of_month integer,
  time_of_day text NOT NULL DEFAULT '07:00',
  timezone text NOT NULL DEFAULT 'UTC',
  formats text[] NOT NULL DEFAULT '{pdf}',
  recipients text[] NOT NULL DEFAULT '{}',
  link_expiry_days integer NOT NULL DEFAULT 7,
  owner_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','failing')),
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE licenses (
  org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  plan text NOT NULL,
  seats integer NOT NULL,
  asset_limit integer NOT NULL,
  site_limit integer NOT NULL,
  features text[] NOT NULL DEFAULT '{}',
  starts_at date NOT NULL,
  expires_at date NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
