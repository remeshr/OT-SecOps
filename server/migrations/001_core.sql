-- OT Sentinel core schema: tenancy, identity, sites, assets, workflow primitives, platform.
-- Every tenant-owned table carries org_id and is filtered by it in every query.

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  is_demo boolean NOT NULL DEFAULT false,
  branding jsonb NOT NULL DEFAULT '{}'::jsonb,       -- {productName, logoUrl, primaryColor, accentColor}
  timezone text NOT NULL DEFAULT 'UTC',
  locale text NOT NULL DEFAULT 'en-GB',
  date_format text NOT NULL DEFAULT 'dd MMM yyyy',
  contacts jsonb NOT NULL DEFAULT '[]'::jsonb,
  setup_completed boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE org_settings (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key text NOT NULL,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (org_id, key)
);

CREATE TABLE ref_counters (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  prefix text NOT NULL,
  n integer NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, prefix)
);

-- Encrypted secrets (AES-256-GCM, master key from environment). Never returned to the browser.
CREATE TABLE secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  ciphertext text NOT NULL,
  iv text NOT NULL,
  tag text NOT NULL,
  hint text,
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz,
  UNIQUE (org_id, name)
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  job_title text,
  department text,
  phone text,
  avatar_url text,
  password_hash text,
  mfa_secret_id uuid,
  mfa_enabled boolean NOT NULL DEFAULT false,
  recovery_codes jsonb NOT NULL DEFAULT '[]'::jsonb,   -- bcrypt hashes
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','locked')),
  timezone text,
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  failed_logins integer NOT NULL DEFAULT 0,
  last_login_at timestamptz,
  password_changed_at timestamptz,
  is_emergency boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,  -- null = system role
  key text NOT NULL,
  name text NOT NULL,
  description text,
  permissions text[] NOT NULL DEFAULT '{}',
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX roles_org_key ON roles (coalesce(org_id::text, 'system'), key);

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles(id),
  site_ids uuid[],                                   -- null = all sites
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended')),
  last_reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);

CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email text NOT NULL,
  role_id uuid NOT NULL REFERENCES roles(id),
  site_ids uuid[],
  token_hash text NOT NULL UNIQUE,
  invited_by uuid REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  mfa_verified boolean NOT NULL DEFAULT false,
  ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE password_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE login_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  email text,
  outcome text NOT NULL,
  ip text,
  user_agent text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_history_user ON login_history (user_id, at DESC);

-- Organisation → site → plant → production area hierarchy
CREATE TABLE sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES sites(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('site','plant','area')),
  code text NOT NULL,
  name text NOT NULL,
  location text,
  country text,
  latitude double precision,
  longitude double precision,
  timezone text NOT NULL DEFAULT 'UTC',
  owner_id uuid REFERENCES users(id),
  contacts jsonb NOT NULL DEFAULT '[]'::jsonb,
  description text,
  status text NOT NULL DEFAULT 'operational' CHECK (status IN ('operational','commissioning','maintenance','decommissioned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);
CREATE INDEX sites_org ON sites (org_id, kind);

CREATE TABLE zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  name text NOT NULL,
  purdue_level text NOT NULL,                      -- L0..L5, DMZ
  security_level_target integer CHECK (security_level_target BETWEEN 0 AND 4),
  description text,
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX zones_org ON zones (org_id, site_id);

CREATE TABLE asset_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  description text,
  icon text,
  default_criticality text,
  custom_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, key)
);

CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,                                -- stable human identifier, e.g. AST-00042
  fingerprint text,                                 -- reconciliation key (serial/vendor/model/mac); IP alone is never identity
  name text NOT NULL,
  hostname text,
  ip_addresses text[] NOT NULL DEFAULT '{}',
  mac_addresses text[] NOT NULL DEFAULT '{}',
  serial_number text,
  category_id uuid REFERENCES asset_categories(id),
  vendor text,
  model text,
  firmware text,
  os text,
  site_id uuid NOT NULL REFERENCES sites(id),
  plant_id uuid REFERENCES sites(id),
  area_id uuid REFERENCES sites(id),
  zone_id uuid REFERENCES zones(id),
  purdue_level text,
  owner_id uuid REFERENCES users(id),
  backup_owner_id uuid REFERENCES users(id),
  operational_role text,
  criticality text NOT NULL DEFAULT 'medium' CHECK (criticality IN ('critical','high','medium','low','unknown')),
  safety_relevant boolean NOT NULL DEFAULT false,
  protocols text[] NOT NULL DEFAULT '{}',
  first_seen timestamptz,
  last_seen timestamptz,
  discovery_source text,
  id_confidence integer CHECK (id_confidence BETWEEN 0 AND 100),
  management_status text NOT NULL DEFAULT 'managed' CHECK (management_status IN ('managed','unmanaged','unidentified')),
  lifecycle_status text NOT NULL DEFAULT 'active' CHECK (lifecycle_status IN ('planned','commissioning','active','end_of_support','end_of_life','retired')),
  support_status text NOT NULL DEFAULT 'supported' CHECK (support_status IN ('supported','extended','unsupported','unknown')),
  procurement_date date,
  commission_date date,
  support_expiry date,
  eol_date date,
  retirement_date date,
  replacement_plan text,
  patch_status text NOT NULL DEFAULT 'unknown' CHECK (patch_status IN ('current','behind','critical_missing','unknown','not_applicable')),
  backup_status text NOT NULL DEFAULT 'unknown' CHECK (backup_status IN ('current','stale','failed','none','unknown','not_applicable')),
  monitoring_coverage text NOT NULL DEFAULT 'unknown' CHECK (monitoring_coverage IN ('full','partial','none','unknown')),
  tags text[] NOT NULL DEFAULT '{}',
  custom jsonb NOT NULL DEFAULT '{}'::jsonb,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);
CREATE INDEX assets_org_site ON assets (org_id, site_id);
CREATE INDEX assets_org_cat ON assets (org_id, category_id);
CREATE INDEX assets_org_crit ON assets (org_id, criticality);
CREATE INDEX assets_fingerprint ON assets (org_id, fingerprint);

CREATE TABLE asset_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id uuid REFERENCES assets(id) ON DELETE CASCADE,
  source text NOT NULL,
  collector_id uuid,
  observed_at timestamptz NOT NULL DEFAULT now(),
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX asset_obs_asset ON asset_observations (org_id, asset_id, observed_at DESC);

CREATE TABLE asset_relationships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  target_asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('depends_on','controls','supervises','hosts','engineering_access','backs_up')),
  origin text NOT NULL DEFAULT 'documented' CHECK (origin IN ('observed','documented')),
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX asset_rel_src ON asset_relationships (org_id, source_asset_id);
CREATE INDEX asset_rel_tgt ON asset_relationships (org_id, target_asset_id);

CREATE TABLE asset_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('static','dynamic')),
  rule jsonb,                                        -- dynamic: same filter definition as list API
  description text,
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE asset_group_members (
  group_id uuid NOT NULL REFERENCES asset_groups(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, asset_id)
);

-- Collectors and discovery
CREATE TABLE collectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid REFERENCES sites(id),
  name text NOT NULL,
  version text,
  latest_version text,
  mode text NOT NULL DEFAULT 'passive' CHECK (mode IN ('passive','active_capable')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','online','degraded','offline','disabled')),
  is_demo boolean NOT NULL DEFAULT false,
  last_heartbeat timestamptz,
  protocols text[] NOT NULL DEFAULT '{}',
  scope text[] NOT NULL DEFAULT '{}',              -- CIDRs / span ports
  update_status text NOT NULL DEFAULT 'current' CHECK (update_status IN ('current','available','updating','failed')),
  enrollment_token_hash text,
  enrolled_at timestamptz,
  connectivity text NOT NULL DEFAULT 'outbound' CHECK (connectivity IN ('outbound','inbound','offline_import')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE discovery_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  collector_id uuid REFERENCES collectors(id),
  site_id uuid REFERENCES sites(id),
  kind text NOT NULL CHECK (kind IN ('passive','import','connector','active')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','cancelled','awaiting_approval')),
  started_at timestamptz,
  finished_at timestamptz,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  requested_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Generic workflow primitives ------------------------------------------------

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  description text,
  type text NOT NULL DEFAULT 'general' CHECK (type IN ('general','remediation','mitigation','change','review','corrective_action','evidence_request','restore_test','recertification','investigation')),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('critical','high','medium','low')),
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','blocked','in_review','done','cancelled')),
  owner_id uuid REFERENCES users(id),
  site_id uuid REFERENCES sites(id),
  due_date date,
  scheduled_for timestamptz,
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb,      -- [{id,text,done}]
  dependencies uuid[] NOT NULL DEFAULT '{}',
  links jsonb NOT NULL DEFAULT '[]'::jsonb,          -- [{type,id,label}]
  completion_evidence text,
  requires_retest boolean NOT NULL DEFAULT false,
  closure_approved_by uuid REFERENCES users(id),
  created_by uuid REFERENCES users(id),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);
CREATE INDEX tasks_org_status ON tasks (org_id, status, due_date);
CREATE INDEX tasks_owner ON tasks (org_id, owner_id);

CREATE TABLE maintenance_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  site_id uuid NOT NULL REFERENCES sites(id),
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'maintenance' CHECK (kind IN ('maintenance','blackout','shutdown')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  production_constraints text,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('proposed','scheduled','in_progress','completed','cancelled')),
  owner_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX mw_org_time ON maintenance_windows (org_id, starts_at);

CREATE TABLE change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'standard' CHECK (category IN ('standard','normal','emergency')),
  change_type text NOT NULL DEFAULT 'patch' CHECK (change_type IN ('patch','firmware','configuration','network','access','restore','other')),
  scope text,
  reason text,
  impact text,
  implementation_plan text,
  validation_plan text,
  recovery_plan text,
  window_id uuid REFERENCES maintenance_windows(id),
  site_id uuid REFERENCES sites(id),
  asset_ids uuid[] NOT NULL DEFAULT '{}',
  risk_level text NOT NULL DEFAULT 'medium' CHECK (risk_level IN ('critical','high','medium','low')),
  safety_review text NOT NULL DEFAULT 'required' CHECK (safety_review IN ('required','completed','not_required')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected','scheduled','implementing','completed','failed','cancelled')),
  requested_by uuid REFERENCES users(id),
  payload_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);

-- Multi-stage approvals; approval is bound to a payload hash: material changes invalidate it.
CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  subject_ref text,
  title text NOT NULL,
  summary text,
  site_id uuid REFERENCES sites(id),
  stages jsonb NOT NULL,                             -- [{key,name,role,approverId,status,decidedBy,decidedAt,comment,delegatedTo}]
  current_stage integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','invalidated','withdrawn')),
  requested_by uuid REFERENCES users(id),
  payload_hash text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);
CREATE INDEX approvals_subject ON approvals (org_id, subject_type, subject_id);
CREATE INDEX approvals_status ON approvals (org_id, status);

CREATE TABLE approval_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  approval_id uuid NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  stage integer,
  action text NOT NULL,                              -- requested, approved, rejected, delegated, invalidated, expired, withdrawn
  actor_id uuid,
  comment text,
  payload_hash text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  record_type text NOT NULL,
  record_id uuid NOT NULL,
  author_id uuid REFERENCES users(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz
);
CREATE INDEX comments_record ON comments (org_id, record_type, record_id, created_at);

-- Evidence & attachments stored in object storage (key only here)
CREATE TABLE evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'document' CHECK (kind IN ('document','screenshot','log','pcap_summary','config_export','test_record','report','attestation','other')),
  description text,
  record_type text,
  record_id uuid,
  object_key text,
  filename text,
  mime_type text,
  size_bytes bigint,
  sha256 text,
  restricted boolean NOT NULL DEFAULT false,
  valid_from date,
  valid_until date,
  review_date date,
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('requested','current','expiring','expired','rejected')),
  uploaded_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evidence_record ON evidence (org_id, record_type, record_id);

-- Immutable audit log
CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid,
  actor_id uuid,
  actor_label text,
  action text NOT NULL,
  target_type text,
  target_id uuid,
  target_label text,
  source text NOT NULL DEFAULT 'ui' CHECK (source IN ('ui','api','ai','system','worker','integration')),
  outcome text NOT NULL DEFAULT 'success' CHECK (outcome IN ('success','failure','denied')),
  ip text,
  changes jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_org_at ON audit_events (org_id, at DESC);
CREATE INDEX audit_target ON audit_events (org_id, target_type, target_id, at DESC);

CREATE FUNCTION audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('ot.allow_audit_purge', true) = 'on' AND TG_OP = 'DELETE' THEN
    RETURN OLD;  -- retention purge job only
  END IF;
  RAISE EXCEPTION 'audit_events is append-only';
END $$;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_immutable();
CREATE TRIGGER approval_events_no_update BEFORE UPDATE OR DELETE ON approval_events
  FOR EACH ROW EXECUTE FUNCTION audit_immutable();

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('critical','high','medium','low','info')),
  title text NOT NULL,
  body text,
  link text,
  mandatory boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications (org_id, user_id, read_at, created_at DESC);

CREATE TABLE saved_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource text NOT NULL,
  name text NOT NULL,
  state jsonb NOT NULL,                              -- {filters,q,sort,columns,pageSize,density}
  shared boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX saved_views_res ON saved_views (org_id, resource);

CREATE TABLE dashboards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  preset text,
  layout jsonb NOT NULL,                             -- [{widget, size}]
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Background jobs (queue) and generated files
CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  type text NOT NULL,                                -- export, report, import, scheduled_report, integration_sync, retention
  title text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','cancelled')),
  progress integer NOT NULL DEFAULT 0,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb,
  error text,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  cancel_requested boolean NOT NULL DEFAULT false,
  run_after timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_queue ON jobs (status, run_after);
CREATE INDEX jobs_org ON jobs (org_id, created_at DESC);

CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id uuid REFERENCES jobs(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('export','report','import','evidence','logo','snapshot')),
  object_key text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  resource text,
  permission text,                                   -- permission revalidated on download
  created_by uuid REFERENCES users(id),
  expires_at timestamptz,
  download_count integer NOT NULL DEFAULT 0,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_org ON files (org_id, kind, created_at DESC);

CREATE TABLE import_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  resource text NOT NULL,
  filename text NOT NULL,
  status text NOT NULL DEFAULT 'validating' CHECK (status IN ('validating','ready','importing','completed','failed','cancelled')),
  total_rows integer NOT NULL DEFAULT 0,
  valid_rows integer NOT NULL DEFAULT 0,
  error_rows integer NOT NULL DEFAULT 0,
  duplicate_rows integer NOT NULL DEFAULT 0,
  created_rows integer NOT NULL DEFAULT 0,
  updated_rows integer NOT NULL DEFAULT 0,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  preview jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

-- Integrations
CREATE TABLE integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('ot_sensor','siem','firewall','vendor','backup','itsm','webhook','threat_intel','identity','remote_access')),
  provider text NOT NULL,
  name text NOT NULL,
  description text,
  capabilities text[] NOT NULL DEFAULT '{}',        -- read_only, monitoring, ticketing, approved_actions
  support_level text NOT NULL DEFAULT 'supported' CHECK (support_level IN ('supported','demo','unsupported','beta')),
  status text NOT NULL DEFAULT 'not_configured' CHECK (status IN ('not_configured','connected','degraded','error','disabled')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,         -- non-secret configuration only
  secret_id uuid REFERENCES secrets(id),
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  data_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  sync_frequency_minutes integer,
  last_sync_at timestamptz,
  last_success_at timestamptz,
  credential_rotated_at timestamptz,
  error_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE integration_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  integration_id uuid NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('info','warning','error')),
  kind text NOT NULL,                                -- sync, test, error, config_change, credential_rotation
  message text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX integration_events_i ON integration_events (integration_id, at DESC);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL DEFAULT '{}',
  service_account boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  events text[] NOT NULL DEFAULT '{}',
  secret_id uuid REFERENCES secrets(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','failing')),
  last_delivery_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  recipient text NOT NULL,
  subject text NOT NULL,
  template text,
  status text NOT NULL CHECK (status IN ('queued','sent','failed','suppressed','simulated')),
  error text,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

-- AI assistant
CREATE TABLE ai_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New conversation',
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant','tool')),
  content text NOT NULL,
  blocks jsonb NOT NULL DEFAULT '[]'::jsonb,        -- structured: facts, suggestions, citations, limitations, actions, tool activity
  feedback text CHECK (feedback IN ('up','down')),
  tokens_in integer,
  tokens_out integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_messages_conv ON ai_messages (conversation_id, created_at);
CREATE TABLE ai_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES ai_conversations(id) ON DELETE SET NULL,
  user_id uuid REFERENCES users(id),
  kind text NOT NULL,                                -- create_task, draft_change_request, draft_report, assign_owner
  intent text NOT NULL,
  records jsonb NOT NULL DEFAULT '[]'::jsonb,
  reason text,
  expected_effect text,
  required_permission text NOT NULL,
  approval_required boolean NOT NULL DEFAULT true,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','executing','completed','failed','cancelled')),
  result jsonb,
  verification text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id),
  provider text NOT NULL,
  model text NOT NULL,
  tokens_in integer NOT NULL DEFAULT 0,
  tokens_out integer NOT NULL DEFAULT 0,
  cost_usd numeric(10,4) NOT NULL DEFAULT 0,
  tool_calls integer NOT NULL DEFAULT 0,
  at timestamptz NOT NULL DEFAULT now()
);
