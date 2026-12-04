-- Access review flag on application users (Administration › Users & Roles › Access review).
CREATE OR REPLACE VIEW v_users AS
SELECT u.id, m.org_id, u.email, u.name, u.job_title, u.department, u.phone, u.status AS user_status, m.status, u.mfa_enabled,
  u.last_login_at, r.key AS role_key, r.name AS role_name, m.role_id, m.site_ids, m.last_reviewed_at, u.is_emergency,
  u.created_at, u.updated_at,
  (m.status = 'active' AND (m.last_reviewed_at IS NULL OR m.last_reviewed_at < now() - interval '90 days')) AS review_due
FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id
