-- OT asset management & network visibility: read views used by the generic list API must expose updated_at.
-- discovery_jobs and import_runs are append-style tables without an updated_at column.

CREATE OR REPLACE VIEW v_discovery_jobs AS
SELECT t.*, c.name AS collector_name, s.name AS site_name, u.name AS requested_by_name,
  coalesce(t.finished_at, t.started_at, t.created_at) AS updated_at
FROM discovery_jobs t LEFT JOIN collectors c ON c.id = t.collector_id LEFT JOIN sites s ON s.id = t.site_id
LEFT JOIN users u ON u.id = t.requested_by;

CREATE OR REPLACE VIEW v_import_runs AS
SELECT t.*, u.name AS created_by_name, coalesce(t.finished_at, t.created_at) AS updated_at
FROM import_runs t LEFT JOIN users u ON u.id = t.created_by;

CREATE INDEX IF NOT EXISTS network_layouts_org_user ON network_layouts (org_id, user_id);
CREATE INDEX IF NOT EXISTS asset_group_members_asset ON asset_group_members (asset_id);
