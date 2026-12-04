-- Vulnerability, patch and configuration management additions.

-- vendor_advisories lacked updated_at; the generic resource engine selects and maintains it.
ALTER TABLE vendor_advisories ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE OR REPLACE VIEW v_vendor_advisories AS SELECT t.* FROM vendor_advisories t;

-- Guided manual deployment: per-target step confirmations recorded by the engineer.
ALTER TABLE deployment_targets ADD COLUMN IF NOT EXISTS steps_confirmed jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE deployment_targets ADD COLUMN IF NOT EXISTS confirmed_by uuid REFERENCES users(id);
ALTER TABLE deployment_targets ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0;
-- Background job currently stepping through a (demo-simulated) automated deployment.
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS job_id uuid;

-- Configuration restore requests. The platform never writes configuration to devices in this release:
-- an approved request becomes a guided manual task linked to a change request.
CREATE TABLE config_restore_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL,
  config_item_id uuid NOT NULL REFERENCES config_items(id) ON DELETE CASCADE,
  version integer NOT NULL,
  version_sha256 text NOT NULL,
  reason text NOT NULL,
  change_request_id uuid REFERENCES change_requests(id),
  approval_id uuid REFERENCES approvals(id),
  task_id uuid REFERENCES tasks(id),
  window_id uuid REFERENCES maintenance_windows(id),
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved_manual','completed','rejected','withdrawn','invalidated')),
  requested_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref)
);
CREATE INDEX config_restore_item ON config_restore_requests (org_id, config_item_id, created_at DESC);

-- Recreate v_deployments so it exposes the new job_id column (SELECT t.* is expanded when a view is created).
DROP VIEW IF EXISTS v_deployments;
CREATE VIEW v_deployments AS
SELECT t.*, p.ref AS patch_ref, p.title AS patch_title, p.update_type, s.name AS site_name, w.title AS window_title, w.starts_at AS window_start,
  cr.ref AS change_ref, ap.status AS approval_status, u.name AS created_by_name,
  (SELECT count(*) FROM deployment_targets dt WHERE dt.deployment_id = t.id)::int AS target_count,
  (SELECT count(*) FROM deployment_targets dt WHERE dt.deployment_id = t.id AND dt.status IN ('succeeded','manual_confirmed'))::int AS succeeded_count,
  (SELECT count(*) FROM deployment_targets dt WHERE dt.deployment_id = t.id AND dt.status = 'failed')::int AS failed_count
FROM deployments t JOIN patches p ON p.id = t.patch_id LEFT JOIN sites s ON s.id = t.site_id
LEFT JOIN maintenance_windows w ON w.id = t.window_id LEFT JOIN change_requests cr ON cr.id = t.change_request_id
LEFT JOIN approvals ap ON ap.id = t.approval_id LEFT JOIN users u ON u.id = t.created_by;
