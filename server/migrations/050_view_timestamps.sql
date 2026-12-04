-- Every list view must expose created_at/updated_at (the generic resource engine selects them).
DROP VIEW IF EXISTS v_files;
CREATE VIEW v_files AS
SELECT t.*, t.created_at AS updated_at, u.name AS created_by_name FROM files t LEFT JOIN users u ON u.id = t.created_by WHERE t.deleted_at IS NULL;

DROP VIEW IF EXISTS v_audit_events;
CREATE VIEW v_audit_events AS SELECT t.*, t.at AS created_at, t.at AS updated_at FROM audit_events t;
