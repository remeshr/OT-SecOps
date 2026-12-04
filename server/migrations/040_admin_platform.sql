-- Administration, integrations & platform additions (webhook delivery state, collector token lifecycle).

ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS last_status text;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS last_status_code integer;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS failure_count integer NOT NULL DEFAULT 0;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE collectors ADD COLUMN IF NOT EXISTS token_issued_at timestamptz;
ALTER TABLE collectors ADD COLUMN IF NOT EXISTS last_heartbeat_ip text;
ALTER TABLE collectors ADD COLUMN IF NOT EXISTS heartbeat_stats jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS collectors_token ON collectors (enrollment_token_hash);
CREATE INDEX IF NOT EXISTS invitations_org ON invitations (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_org_at ON ai_usage (org_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_org_source ON audit_events (org_id, source, at DESC)
