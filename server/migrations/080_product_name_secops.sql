-- Product renamed to "OT Security Operations" (OT SecOps). Organisation branding remains configurable;
-- only organisations still on a previous default name are updated.
UPDATE organizations SET branding = branding || '{"productName":"OT Security Operations"}'::jsonb
WHERE branding->>'productName' IS NULL OR branding->>'productName' IN ('OT Sentinel', 'OT Security Console');
