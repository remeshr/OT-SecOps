-- Real-time collector ingest: per-collector discovery settings and fast lookups for reconciliation.
ALTER TABLE collectors ADD COLUMN IF NOT EXISTS discovery_config jsonb NOT NULL DEFAULT
  '{"passiveListeners": true, "lightDiscovery": true, "sweepIntervalMinutes": 15, "serviceProbe": false, "probePorts": [], "excludedIps": [], "maxHostsPerSweep": 1024, "packetCapture": true}'::jsonb;
ALTER TABLE collectors ADD COLUMN IF NOT EXISTS last_ingest_at timestamptz;
ALTER TABLE collectors ADD COLUMN IF NOT EXISTS ingest_stats jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE collectors ADD COLUMN IF NOT EXISTS host_info jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS assets_mac_gin ON assets USING gin (mac_addresses);
CREATE INDEX IF NOT EXISTS flows_tuple ON network_flows (org_id, src_ip, dst_ip, protocol, port);
