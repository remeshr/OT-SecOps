-- Threat monitoring, incident response and OT access management additions (owned by the SecOps module).

-- Generic resource reads always select updated_at; these tables lacked it.
ALTER TABLE threat_feeds ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE indicators ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE access_sessions ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- Detection rules: deployment history and the latest historical replay estimate.
ALTER TABLE detection_rules ADD COLUMN deployments jsonb NOT NULL DEFAULT '[]'::jsonb;   -- [{version, deployedAt, approvalRef, approvedBy}]
ALTER TABLE detection_rules ADD COLUMN last_test jsonb;

-- Playbook version history (previous step definitions).
ALTER TABLE playbooks ADD COLUMN history jsonb NOT NULL DEFAULT '[]'::jsonb;           -- [{version, steps, changedAt, changedBy}]

-- Response actions: manual execution and independent verification records.
ALTER TABLE response_actions ADD COLUMN operational_impact text;
ALTER TABLE response_actions ADD COLUMN execution_notes text;
ALTER TABLE response_actions ADD COLUMN verified_by uuid REFERENCES users(id);
ALTER TABLE response_actions ADD COLUMN verified_at timestamptz;

-- Access requests & vendor identities: revocation record.
ALTER TABLE access_requests ADD COLUMN revoked_at timestamptz;
ALTER TABLE access_requests ADD COLUMN revoked_by uuid REFERENCES users(id);
ALTER TABLE access_requests ADD COLUMN revocation_reason text;
ALTER TABLE vendor_identities ADD COLUMN revoked_at timestamptz;
ALTER TABLE vendor_identities ADD COLUMN revocation_reason text;

-- Access recertification decisions (who reviewed which OT account, and the outcome).
CREATE TABLE access_recert_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign text NOT NULL,
  ot_account_id uuid NOT NULL REFERENCES ot_accounts(id) ON DELETE CASCADE,
  decision text NOT NULL CHECK (decision IN ('retain','modify','revoke')),
  comment text,
  reviewer_id uuid REFERENCES users(id),
  access_request_id uuid REFERENCES access_requests(id),
  decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recert_org_account ON access_recert_decisions (org_id, ot_account_id, decided_at DESC);

CREATE INDEX alert_assets_asset ON alert_assets (org_id, asset_id);
CREATE INDEX incident_links_record ON incident_links (org_id, record_type, record_id);
CREATE INDEX incident_timeline_incident ON incident_timeline (incident_id, at);

-- Views -------------------------------------------------------------------------------------------
DROP VIEW v_threat_feeds;
CREATE VIEW v_threat_feeds AS
SELECT t.*, i.name AS integration_name, i.status AS integration_status,
  (t.status IN ('stale','error') OR t.last_refreshed IS NULL OR t.last_refreshed < now() - interval '7 days') AS is_stale,
  (SELECT count(*) FROM indicators x WHERE x.feed_id = t.id AND cardinality(x.matched_asset_ids) > 0)::int AS matched_indicator_count
FROM threat_feeds t LEFT JOIN integrations i ON i.id = t.integration_id;

DROP VIEW v_indicators;
CREATE VIEW v_indicators AS
SELECT t.*, f.name AS feed_name, f.provider, f.status AS feed_status, f.last_refreshed AS feed_refreshed,
  cardinality(t.matched_asset_ids) AS matched_count
FROM indicators t LEFT JOIN threat_feeds f ON f.id = t.feed_id;

DROP VIEW v_detection_rules;
CREATE VIEW v_detection_rules AS
SELECT t.*, u.name AS owner_name,
  (SELECT count(*) FROM alerts a WHERE a.rule_id = t.id)::int AS alert_count,
  (SELECT count(*) FROM alerts a WHERE a.rule_id = t.id AND a.first_seen > now() - interval '30 days')::int AS alert_count_30d,
  ap.id AS approval_id, ap.status AS approval_status
FROM detection_rules t LEFT JOIN users u ON u.id = t.owner_id
LEFT JOIN LATERAL (SELECT x.id, x.status FROM approvals x WHERE x.org_id = t.org_id AND x.subject_type = 'detection_rule' AND x.subject_id = t.id
  ORDER BY x.created_at DESC LIMIT 1) ap ON true;

DROP VIEW v_playbooks;
CREATE VIEW v_playbooks AS
SELECT t.*, u.name AS owner_name, jsonb_array_length(t.steps) AS step_count,
  (SELECT count(*) FROM incidents i WHERE i.playbook_id = t.id)::int AS usage_count
FROM playbooks t LEFT JOIN users u ON u.id = t.owner_id;

DROP VIEW v_response_actions;
CREATE VIEW v_response_actions AS
SELECT t.*, i.ref AS incident_ref, i.title AS incident_title, i.site_id, i.severity, i.status AS incident_status, s.name AS site_name,
  u.name AS created_by_name, ex.name AS executed_by_name, vb.name AS verified_by_name,
  ap.status AS approval_status, ap.ref AS approval_ref, (ap.stages -> ap.current_stage ->> 'name') AS approval_stage,
  cardinality(t.asset_ids) AS asset_count,
  (SELECT string_agg(a.name, ', ') FROM assets a WHERE a.id = ANY(t.asset_ids)) AS asset_names
FROM response_actions t JOIN incidents i ON i.id = t.incident_id LEFT JOIN sites s ON s.id = i.site_id
LEFT JOIN users u ON u.id = t.created_by LEFT JOIN users ex ON ex.id = t.executed_by LEFT JOIN users vb ON vb.id = t.verified_by
LEFT JOIN approvals ap ON ap.id = t.approval_id;

DROP VIEW v_vendor_identities;
CREATE VIEW v_vendor_identities AS
SELECT t.*, s.name AS site_name, u.name AS sponsor_name, cardinality(t.asset_ids) AS asset_count,
  (t.access_expires < current_date) AS expired,
  (t.access_expires >= current_date AND t.access_expires < current_date + 14) AS expiring_soon,
  (SELECT count(*) FROM access_sessions x WHERE x.vendor_identity_id = t.id AND x.started_at > now() - interval '30 days')::int AS sessions_30d
FROM vendor_identities t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.sponsor_id;

DROP VIEW v_access_requests;
CREATE VIEW v_access_requests AS
SELECT t.*, s.name AS site_name, vi.vendor, vi.name AS vendor_name, rb.name AS requested_by_name, oa.username AS account_username,
  ap.status AS approval_status, ap.ref AS approval_ref, cardinality(t.asset_ids) AS asset_count,
  (t.status IN ('approved','active') AND t.starts_at <= now() AND t.ends_at > now()) AS active_now,
  (t.status IN ('approved','active') AND t.ends_at > now() AND t.ends_at < now() + interval '48 hours') AS expiring_soon
FROM access_requests t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN vendor_identities vi ON vi.id = t.vendor_identity_id
LEFT JOIN users rb ON rb.id = t.requested_by LEFT JOIN ot_accounts oa ON oa.id = t.ot_account_id
LEFT JOIN approvals ap ON ap.id = t.approval_id;

DROP VIEW v_access_sessions;
CREATE VIEW v_access_sessions AS
SELECT t.*, a.name AS asset_name, a.ref AS asset_ref, s.name AS site_name, vi.vendor, ar.ref AS access_request_ref,
  (t.recording_url IS NOT NULL) AS has_recording,
  CASE WHEN t.ended_at IS NULL THEN NULL ELSE extract(epoch FROM t.ended_at - t.started_at)::int / 60 END AS duration_minutes
FROM access_sessions t LEFT JOIN assets a ON a.id = t.asset_id LEFT JOIN sites s ON s.id = t.site_id
LEFT JOIN vendor_identities vi ON vi.id = t.vendor_identity_id LEFT JOIN access_requests ar ON ar.id = t.access_request_id;
