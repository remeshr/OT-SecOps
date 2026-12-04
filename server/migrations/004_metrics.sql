-- Daily KPI snapshots. Trends are only drawn from recorded snapshots; days without a snapshot are gaps, never interpolated.
CREATE TABLE metric_snapshots (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day date NOT NULL,
  site_id uuid REFERENCES sites(id) ON DELETE CASCADE,
  metric text NOT NULL,
  value numeric NOT NULL,
  detail jsonb,
  source text NOT NULL DEFAULT 'snapshot' CHECK (source IN ('snapshot','demo_backfill'))
);
CREATE UNIQUE INDEX metric_snapshots_uq ON metric_snapshots (org_id, day, coalesce(site_id::text, 'all'), metric);
CREATE INDEX metric_snapshots_q ON metric_snapshots (org_id, metric, day);
