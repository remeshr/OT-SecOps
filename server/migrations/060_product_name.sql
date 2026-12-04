-- Product renamed to "OT Security Console" (organisation branding remains configurable).
UPDATE organizations SET branding = branding || '{"productName":"OT Security Console"}'::jsonb
WHERE branding->>'productName' IS NULL OR branding->>'productName' = 'OT Sentinel';
