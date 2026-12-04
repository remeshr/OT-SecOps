-- Read views used by list/detail APIs. They add human labels for joined records so that
-- filtering, sorting and export operate on exactly the same definition.

CREATE VIEW v_sites AS
SELECT t.*, p.name AS parent_name, u.name AS owner_name,
  (SELECT count(*) FROM assets a WHERE a.org_id = t.org_id AND (a.site_id = t.id OR a.plant_id = t.id OR a.area_id = t.id))::int AS asset_count
FROM sites t LEFT JOIN sites p ON p.id = t.parent_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_zones AS
SELECT t.*, s.name AS site_name, u.name AS owner_name,
  (SELECT count(*) FROM assets a WHERE a.zone_id = t.id)::int AS asset_count
FROM zones t JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_asset_categories AS
SELECT t.*, (SELECT count(*) FROM assets a WHERE a.category_id = t.id)::int AS asset_count
FROM asset_categories t;

CREATE VIEW v_assets AS
SELECT t.*,
  c.name AS category_name, c.key AS category_key,
  s.name AS site_name, pl.name AS plant_name, ar.name AS area_name, z.name AS zone_name,
  o.name AS owner_name, bo.name AS backup_owner_name,
  coalesce(vc.open_count, 0)::int AS vuln_count,
  coalesce(vc.critical_count, 0)::int AS critical_vuln_count,
  (t.ip_addresses[1]) AS primary_ip
FROM assets t
LEFT JOIN asset_categories c ON c.id = t.category_id
LEFT JOIN sites s ON s.id = t.site_id
LEFT JOIN sites pl ON pl.id = t.plant_id
LEFT JOIN sites ar ON ar.id = t.area_id
LEFT JOIN zones z ON z.id = t.zone_id
LEFT JOIN users o ON o.id = t.owner_id
LEFT JOIN users bo ON bo.id = t.backup_owner_id
LEFT JOIN LATERAL (
  SELECT count(*) FILTER (WHERE v.status NOT IN ('remediated','false_positive')) AS open_count,
         count(*) FILTER (WHERE v.status NOT IN ('remediated','false_positive') AND v.severity = 'critical') AS critical_count
  FROM vulnerability_assets va JOIN vulnerabilities v ON v.id = va.vulnerability_id
  WHERE va.asset_id = t.id AND va.status = 'affected'
) vc ON true;

CREATE VIEW v_asset_groups AS
SELECT t.*, u.name AS owner_name,
  (SELECT count(*) FROM asset_group_members m WHERE m.group_id = t.id)::int AS member_count
FROM asset_groups t LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_asset_owners AS
SELECT u.id, m.org_id, u.name, u.email, u.job_title, u.department,
  (SELECT count(*) FROM assets a WHERE a.org_id = m.org_id AND a.owner_id = u.id)::int AS primary_count,
  (SELECT count(*) FROM assets a WHERE a.org_id = m.org_id AND a.backup_owner_id = u.id)::int AS backup_count,
  (SELECT count(*) FROM assets a WHERE a.org_id = m.org_id AND a.owner_id = u.id AND a.criticality = 'critical')::int AS critical_count,
  u.created_at, u.updated_at
FROM memberships m JOIN users u ON u.id = m.user_id;

CREATE VIEW v_collectors AS
SELECT t.*, s.name AS site_name FROM collectors t LEFT JOIN sites s ON s.id = t.site_id;

CREATE VIEW v_discovery_jobs AS
SELECT t.*, c.name AS collector_name, s.name AS site_name, u.name AS requested_by_name
FROM discovery_jobs t LEFT JOIN collectors c ON c.id = t.collector_id LEFT JOIN sites s ON s.id = t.site_id
LEFT JOIN users u ON u.id = t.requested_by;

CREATE VIEW v_conduits AS
SELECT t.*, fz.name AS from_zone_name, tz.name AS to_zone_name, fz.site_id, s.name AS site_name, u.name AS owner_name,
  (SELECT count(*) FROM network_flows f WHERE f.conduit_id = t.id)::int AS flow_count
FROM conduits t JOIN zones fz ON fz.id = t.from_zone_id JOIN zones tz ON tz.id = t.to_zone_id
LEFT JOIN sites s ON s.id = fz.site_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_network_flows AS
SELECT t.*, sa.name AS src_name, da.name AS dst_name, sa.ref AS src_ref, da.ref AS dst_ref,
  sz.name AS src_zone_name, dz.name AS dst_zone_name, s.name AS site_name, c.name AS conduit_name,
  CASE WHEN 'critical' IN (sa.criticality, da.criticality) THEN 'critical' WHEN 'high' IN (sa.criticality, da.criticality) THEN 'high'
       WHEN 'medium' IN (sa.criticality, da.criticality) THEN 'medium' WHEN 'low' IN (sa.criticality, da.criticality) THEN 'low' ELSE 'unknown' END AS max_criticality
FROM network_flows t
LEFT JOIN assets sa ON sa.id = t.src_asset_id LEFT JOIN assets da ON da.id = t.dst_asset_id
LEFT JOIN zones sz ON sz.id = sa.zone_id LEFT JOIN zones dz ON dz.id = da.zone_id
LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN conduits c ON c.id = t.conduit_id;

CREATE VIEW v_segmentation_policies AS
SELECT t.*, fz.name AS from_zone_name, tz.name AS to_zone_name
FROM segmentation_policies t LEFT JOIN zones fz ON fz.id = t.from_zone_id LEFT JOIN zones tz ON tz.id = t.to_zone_id;

CREATE VIEW v_segmentation_deviations AS
SELECT t.*, p.name AS policy_name, s.name AS site_name, u.name AS owner_name,
  f.protocol, f.port, sa.name AS src_name, da.name AS dst_name, f.src_asset_id, f.dst_asset_id
FROM segmentation_deviations t LEFT JOIN segmentation_policies p ON p.id = t.policy_id
LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id
LEFT JOIN network_flows f ON f.id = t.flow_id
LEFT JOIN assets sa ON sa.id = f.src_asset_id LEFT JOIN assets da ON da.id = f.dst_asset_id;

CREATE VIEW v_vendor_advisories AS SELECT t.* FROM vendor_advisories t;

CREATE VIEW v_vulnerabilities AS
SELECT t.*, s.name AS site_name, u.name AS owner_name, va.advisory_id AS advisory_code,
  (SELECT count(*) FROM vulnerability_assets x WHERE x.vulnerability_id = t.id AND x.status = 'affected')::int AS affected_asset_count,
  (SELECT max(CASE a.criticality WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END)
     FROM vulnerability_assets x JOIN assets a ON a.id = x.asset_id WHERE x.vulnerability_id = t.id)::int AS max_asset_criticality,
  (t.due_date < current_date AND t.status NOT IN ('remediated','mitigated','risk_accepted','false_positive')) AS overdue,
  (current_date - t.first_detected::date)::int AS age_days
FROM vulnerabilities t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id
LEFT JOIN vendor_advisories va ON va.id = t.advisory_id;

CREATE VIEW v_vulnerability_assets AS
SELECT x.vulnerability_id || ':' || x.asset_id AS id, x.*, v.ref AS vuln_ref, v.title AS vuln_title, v.severity, v.cve, v.status AS vuln_status,
  v.priority, a.ref AS asset_ref, a.name AS asset_name, a.criticality, a.site_id, s.name AS site_name, z.name AS zone_name,
  a.safety_relevant, v.created_at, v.updated_at
FROM vulnerability_assets x JOIN vulnerabilities v ON v.id = x.vulnerability_id JOIN assets a ON a.id = x.asset_id
LEFT JOIN sites s ON s.id = a.site_id LEFT JOIN zones z ON z.id = a.zone_id;

CREATE VIEW v_assessment_policies AS SELECT t.* FROM assessment_policies t;

CREATE VIEW v_assessment_jobs AS
SELECT t.*, s.name AS site_name, p.name AS policy_name, u.name AS requested_by_name, w.title AS window_title, ap.status AS approval_status
FROM assessment_jobs t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN assessment_policies p ON p.id = t.policy_id
LEFT JOIN users u ON u.id = t.requested_by LEFT JOIN maintenance_windows w ON w.id = t.window_id
LEFT JOIN approvals ap ON ap.id = t.approval_id;

CREATE VIEW v_vuln_exceptions AS
SELECT t.*, v.ref AS vuln_ref, v.title AS vuln_title, v.severity, v.site_id, o.name AS owner_name, a.name AS approver_name
FROM vuln_exceptions t JOIN vulnerabilities v ON v.id = t.vulnerability_id
LEFT JOIN users o ON o.id = t.owner_id LEFT JOIN users a ON a.id = t.approver_id;

CREATE VIEW v_patches AS
SELECT t.*, u.name AS owner_name, adv.advisory_id AS advisory_code,
  (SELECT count(*) FROM patch_assets pa WHERE pa.patch_id = t.id AND pa.status IN ('missing','failed','pending'))::int AS affected_asset_count,
  (SELECT count(*) FROM patch_assets pa WHERE pa.patch_id = t.id AND pa.status = 'installed')::int AS installed_count,
  (SELECT count(*) FROM patch_vulnerabilities pv WHERE pv.patch_id = t.id)::int AS vuln_count,
  (SELECT a.site_id FROM patch_assets pa JOIN assets a ON a.id = pa.asset_id WHERE pa.patch_id = t.id LIMIT 1) AS site_id
FROM patches t LEFT JOIN users u ON u.id = t.owner_id LEFT JOIN vendor_advisories adv ON adv.id = t.advisory_id;

CREATE VIEW v_patch_tests AS
SELECT t.*, p.ref AS patch_ref, p.title AS patch_title, p.vendor, tb.name AS tested_by_name, so.name AS signed_off_by_name
FROM patch_tests t JOIN patches p ON p.id = t.patch_id LEFT JOIN users tb ON tb.id = t.tested_by LEFT JOIN users so ON so.id = t.signed_off_by;

CREATE VIEW v_rollback_plans AS
SELECT t.*, p.ref AS patch_ref, p.title AS patch_title, p.update_type, u.name AS engineer_name
FROM rollback_plans t LEFT JOIN patches p ON p.id = t.patch_id LEFT JOIN users u ON u.id = t.engineer_id;

CREATE VIEW v_maintenance_windows AS
SELECT t.*, s.name AS site_name, s.timezone AS site_timezone, u.name AS owner_name,
  (SELECT count(*) FROM change_requests c WHERE c.window_id = t.id AND c.status IN ('approved','scheduled','implementing','completed'))::int AS approved_change_count,
  (SELECT count(*) FROM deployments d WHERE d.window_id = t.id)::int AS deployment_count
FROM maintenance_windows t JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_deployments AS
SELECT t.*, p.ref AS patch_ref, p.title AS patch_title, p.update_type, s.name AS site_name, w.title AS window_title, w.starts_at AS window_start,
  cr.ref AS change_ref, ap.status AS approval_status, u.name AS created_by_name,
  (SELECT count(*) FROM deployment_targets dt WHERE dt.deployment_id = t.id)::int AS target_count,
  (SELECT count(*) FROM deployment_targets dt WHERE dt.deployment_id = t.id AND dt.status IN ('succeeded','manual_confirmed'))::int AS succeeded_count,
  (SELECT count(*) FROM deployment_targets dt WHERE dt.deployment_id = t.id AND dt.status = 'failed')::int AS failed_count
FROM deployments t JOIN patches p ON p.id = t.patch_id LEFT JOIN sites s ON s.id = t.site_id
LEFT JOIN maintenance_windows w ON w.id = t.window_id LEFT JOIN change_requests cr ON cr.id = t.change_request_id
LEFT JOIN approvals ap ON ap.id = t.approval_id LEFT JOIN users u ON u.id = t.created_by;

CREATE VIEW v_baselines AS
SELECT t.*, c.name AS category_name, u.name AS owner_name,
  (SELECT count(*) FROM config_items ci WHERE ci.baseline_id = t.id)::int AS item_count,
  jsonb_array_length(t.rules) AS rule_count
FROM baselines t LEFT JOIN asset_categories c ON c.id = t.category_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_config_items AS
SELECT t.*, a.ref AS asset_ref, a.name AS asset_name, a.site_id, s.name AS site_name, b.name AS baseline_name, u.name AS owner_name, a.criticality
FROM config_items t JOIN assets a ON a.id = t.asset_id LEFT JOIN sites s ON s.id = a.site_id
LEFT JOIN baselines b ON b.id = t.baseline_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_config_changes AS
SELECT t.*, a.ref AS asset_ref, a.name AS asset_name, a.site_id, s.name AS site_name, ci.name AS config_name, cr.ref AS change_ref, u.name AS owner_name
FROM config_changes t JOIN assets a ON a.id = t.asset_id LEFT JOIN sites s ON s.id = a.site_id
JOIN config_items ci ON ci.id = t.config_item_id LEFT JOIN change_requests cr ON cr.id = t.change_request_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_baseline_exceptions AS
SELECT t.*, b.name AS baseline_name, ci.name AS config_name, u.name AS approver_name
FROM baseline_exceptions t JOIN baselines b ON b.id = t.baseline_id LEFT JOIN config_items ci ON ci.id = t.config_item_id LEFT JOIN users u ON u.id = t.approver_id;

CREATE VIEW v_detection_rules AS
SELECT t.*, u.name AS owner_name,
  (SELECT count(*) FROM alerts a WHERE a.rule_id = t.id)::int AS alert_count
FROM detection_rules t LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_alerts AS
SELECT t.*, s.name AS site_name, u.name AS owner_name, r.name AS rule_name, i.ref AS incident_ref,
  (SELECT count(*) FROM alert_assets aa WHERE aa.alert_id = t.id)::int AS asset_count,
  (SELECT string_agg(a.name, ', ') FROM alert_assets aa JOIN assets a ON a.id = aa.asset_id WHERE aa.alert_id = t.id) AS asset_names
FROM alerts t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id
LEFT JOIN detection_rules r ON r.id = t.rule_id LEFT JOIN incidents i ON i.id = t.incident_id;

CREATE VIEW v_threat_feeds AS SELECT t.* FROM threat_feeds t;

CREATE VIEW v_indicators AS
SELECT t.*, f.name AS feed_name, f.provider, cardinality(t.matched_asset_ids) AS matched_count
FROM indicators t LEFT JOIN threat_feeds f ON f.id = t.feed_id;

CREATE VIEW v_incidents AS
SELECT t.*, s.name AS site_name, u.name AS owner_name, p.name AS playbook_name,
  (SELECT count(*) FROM incident_links l WHERE l.incident_id = t.id AND l.record_type = 'asset')::int AS asset_count,
  (SELECT count(*) FROM incident_links l WHERE l.incident_id = t.id AND l.record_type = 'alert')::int AS alert_count,
  (SELECT count(*) FROM response_actions ra WHERE ra.incident_id = t.id AND ra.status IN ('proposed','pending_approval'))::int AS pending_actions
FROM incidents t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id LEFT JOIN playbooks p ON p.id = t.playbook_id;

CREATE VIEW v_playbooks AS
SELECT t.*, u.name AS owner_name, jsonb_array_length(t.steps) AS step_count
FROM playbooks t LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_response_actions AS
SELECT t.*, i.ref AS incident_ref, i.title AS incident_title, i.site_id, i.severity, u.name AS created_by_name, ap.status AS approval_status
FROM response_actions t JOIN incidents i ON i.id = t.incident_id LEFT JOIN users u ON u.id = t.created_by LEFT JOIN approvals ap ON ap.id = t.approval_id;

CREATE VIEW v_ot_accounts AS
SELECT t.*, s.name AS site_name, u.name AS owner_name, cardinality(t.asset_ids) AS asset_count,
  (t.last_used_at IS NULL OR t.last_used_at < now() - interval '90 days') AS dormant_candidate,
  (t.next_recertification < current_date) AS recert_overdue
FROM ot_accounts t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_ot_roles AS SELECT t.*, u.name AS owner_name FROM ot_roles t LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_vendor_identities AS
SELECT t.*, s.name AS site_name, u.name AS sponsor_name, cardinality(t.asset_ids) AS asset_count,
  (t.access_expires < current_date) AS expired
FROM vendor_identities t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.sponsor_id;

CREATE VIEW v_access_requests AS
SELECT t.*, s.name AS site_name, vi.vendor, ap.status AS approval_status, cardinality(t.asset_ids) AS asset_count
FROM access_requests t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN vendor_identities vi ON vi.id = t.vendor_identity_id
LEFT JOIN approvals ap ON ap.id = t.approval_id;

CREATE VIEW v_access_sessions AS
SELECT t.*, a.name AS asset_name, a.ref AS asset_ref, s.name AS site_name,
  CASE WHEN t.ended_at IS NULL THEN NULL ELSE extract(epoch FROM t.ended_at - t.started_at)::int / 60 END AS duration_minutes
FROM access_sessions t LEFT JOIN assets a ON a.id = t.asset_id LEFT JOIN sites s ON s.id = t.site_id;

CREATE VIEW v_risks AS
SELECT t.*, s.name AS site_name, u.name AS owner_name, sr.name AS safety_reviewer_name,
  (SELECT count(*) FROM risk_assets ra WHERE ra.risk_id = t.id)::int AS asset_count,
  CASE WHEN coalesce(t.residual_score, t.inherent_score) >= 15 THEN 'critical' WHEN coalesce(t.residual_score, t.inherent_score) >= 10 THEN 'high'
       WHEN coalesce(t.residual_score, t.inherent_score) >= 5 THEN 'medium' ELSE 'low' END AS rating,
  (t.review_date < current_date) AS review_overdue
FROM risks t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id LEFT JOIN users sr ON sr.id = t.safety_reviewer_id;

CREATE VIEW v_risk_assessments AS
SELECT t.*, s.name AS site_name, u.name AS assessor_name FROM risk_assessments t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.assessor_id;

CREATE VIEW v_backup_policies AS
SELECT t.*, u.name AS owner_name, (SELECT count(*) FROM backup_records b WHERE b.policy_id = t.id)::int AS record_count
FROM backup_policies t LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_backup_records AS
SELECT t.*, a.ref AS asset_ref, a.name AS asset_name, a.site_id, a.criticality, c.key AS category_key, c.name AS category_name,
  s.name AS site_name, p.name AS policy_name, u.name AS owner_name,
  (current_date - t.last_success_at::date)::int AS days_since_success
FROM backup_records t JOIN assets a ON a.id = t.asset_id LEFT JOIN asset_categories c ON c.id = a.category_id
LEFT JOIN sites s ON s.id = a.site_id LEFT JOIN backup_policies p ON p.id = t.policy_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_restore_tests AS
SELECT t.*, a.ref AS asset_ref, a.name AS asset_name, a.site_id, s.name AS site_name, u.name AS tester_name, b.ref AS backup_ref
FROM restore_tests t JOIN assets a ON a.id = t.asset_id LEFT JOIN sites s ON s.id = a.site_id
LEFT JOIN users u ON u.id = t.tester_id LEFT JOIN backup_records b ON b.id = t.backup_record_id;

CREATE VIEW v_recovery_plans AS
SELECT t.*, s.name AS site_name, u.name AS owner_name, cardinality(t.asset_ids) AS asset_count
FROM recovery_plans t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_frameworks AS
SELECT t.*,
  (SELECT count(*) FROM controls c WHERE c.framework_id = t.id)::int AS control_count,
  (SELECT count(*) FROM controls c WHERE c.framework_id = t.id AND c.applicability = 'applicable')::int AS applicable_count,
  (SELECT count(*) FROM controls c WHERE c.framework_id = t.id AND c.applicability = 'applicable' AND c.assessment_status <> 'not_assessed')::int AS assessed_count,
  (SELECT count(*) FROM controls c WHERE c.framework_id = t.id AND c.applicability = 'applicable' AND c.implementation_status = 'implemented')::int AS implemented_count
FROM frameworks t;

CREATE VIEW v_controls AS
SELECT t.*, f.name AS framework_name, f.version AS framework_version, u.name AS owner_name,
  (SELECT count(*) FROM control_evidence ce JOIN evidence e ON e.id = ce.evidence_id WHERE ce.control_id = t.id AND e.status = 'current')::int AS evidence_count
FROM controls t JOIN frameworks f ON f.id = t.framework_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_policies AS
SELECT t.*, o.name AS owner_name, a.name AS approver_name, (t.review_date < current_date) AS review_overdue
FROM policies t LEFT JOIN users o ON o.id = t.owner_id LEFT JOIN users a ON a.id = t.approver_id;

CREATE VIEW v_evidence AS
SELECT t.*, u.name AS uploaded_by_name FROM evidence t LEFT JOIN users u ON u.id = t.uploaded_by;

CREATE VIEW v_audits AS
SELECT t.*, f.name AS framework_name, s.name AS site_name, u.name AS owner_name,
  (SELECT count(*) FROM audit_findings af WHERE af.audit_id = t.id)::int AS finding_count,
  (SELECT count(*) FROM audit_findings af WHERE af.audit_id = t.id AND af.status <> 'closed')::int AS open_finding_count
FROM audits t LEFT JOIN frameworks f ON f.id = t.framework_id LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id;

CREATE VIEW v_audit_findings AS
SELECT t.*, a.ref AS audit_ref, a.name AS audit_name, c.control_id AS control_code, c.title AS control_title,
  s.name AS site_name, u.name AS owner_name, r.name AS reviewer_name,
  (t.due_date < current_date AND t.status NOT IN ('closed','risk_accepted')) AS overdue
FROM audit_findings t LEFT JOIN audits a ON a.id = t.audit_id LEFT JOIN controls c ON c.id = t.control_id
LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.owner_id LEFT JOIN users r ON r.id = t.reviewer_id;

CREATE VIEW v_tasks AS
SELECT t.*, u.name AS owner_name, s.name AS site_name, cb.name AS created_by_name,
  (t.due_date < current_date AND t.status NOT IN ('done','cancelled')) AS overdue,
  jsonb_array_length(t.checklist) AS checklist_total,
  (SELECT count(*) FROM jsonb_array_elements(t.checklist) e WHERE (e->>'done')::boolean)::int AS checklist_done
FROM tasks t LEFT JOIN users u ON u.id = t.owner_id LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users cb ON cb.id = t.created_by;

CREATE VIEW v_change_requests AS
SELECT t.*, s.name AS site_name, u.name AS requested_by_name, w.title AS window_title, w.starts_at AS window_start,
  cardinality(t.asset_ids) AS asset_count,
  (SELECT ap.status FROM approvals ap WHERE ap.subject_type = 'change_request' AND ap.subject_id = t.id ORDER BY ap.created_at DESC LIMIT 1) AS approval_status
FROM change_requests t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN users u ON u.id = t.requested_by
LEFT JOIN maintenance_windows w ON w.id = t.window_id;

CREATE VIEW v_approvals AS
SELECT t.*, u.name AS requested_by_name, s.name AS site_name,
  (t.stages -> t.current_stage ->> 'name') AS current_stage_name,
  (t.stages -> t.current_stage ->> 'role') AS current_stage_role,
  jsonb_array_length(t.stages) AS stage_count
FROM approvals t LEFT JOIN users u ON u.id = t.requested_by LEFT JOIN sites s ON s.id = t.site_id;

CREATE VIEW v_audit_events AS SELECT t.* FROM audit_events t;

CREATE VIEW v_integrations AS
SELECT t.id, t.org_id, t.category, t.provider, t.name, t.description, t.capabilities, t.support_level, t.status, t.config, t.scope,
  t.data_mapping, t.sync_frequency_minutes, t.last_sync_at, t.last_success_at, t.credential_rotated_at, t.error_count,
  (t.secret_id IS NOT NULL) AS has_credentials, t.created_at, t.updated_at
FROM integrations t;

CREATE VIEW v_jobs AS
SELECT t.id, t.org_id, t.user_id, t.type, t.title, t.status, t.progress, t.result, t.error, t.attempts, t.cancel_requested,
  t.started_at, t.finished_at, t.created_at, t.created_at AS updated_at, u.name AS user_name, t.payload->>'resource' AS resource
FROM jobs t LEFT JOIN users u ON u.id = t.user_id;

CREATE VIEW v_files AS
SELECT t.*, u.name AS created_by_name FROM files t LEFT JOIN users u ON u.id = t.created_by WHERE t.deleted_at IS NULL;

CREATE VIEW v_import_runs AS SELECT t.*, u.name AS created_by_name FROM import_runs t LEFT JOIN users u ON u.id = t.created_by;

CREATE VIEW v_report_templates AS SELECT t.*, u.name AS created_by_name FROM report_templates t LEFT JOIN users u ON u.id = t.created_by;

CREATE VIEW v_report_schedules AS
SELECT t.*, u.name AS owner_name, rt.name AS template_name FROM report_schedules t LEFT JOIN users u ON u.id = t.owner_id
LEFT JOIN report_templates rt ON rt.id = t.template_id;

CREATE VIEW v_users AS
SELECT u.id, m.org_id, u.email, u.name, u.job_title, u.department, u.phone, u.status AS user_status, m.status, u.mfa_enabled,
  u.last_login_at, r.key AS role_key, r.name AS role_name, m.role_id, m.site_ids, m.last_reviewed_at, u.is_emergency,
  u.created_at, u.updated_at
FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id;

CREATE VIEW v_roles AS
SELECT r.*, (SELECT count(*) FROM memberships m WHERE m.role_id = r.id)::int AS member_count FROM roles r;

CREATE VIEW v_api_keys AS
SELECT t.id, t.org_id, t.name, t.prefix, t.scopes, t.service_account, t.expires_at, t.last_used_at, t.revoked_at, t.created_at,
  t.created_at AS updated_at, u.name AS created_by_name
FROM api_keys t LEFT JOIN users u ON u.id = t.created_by;

CREATE VIEW v_email_log AS SELECT t.*, t.created_at AS updated_at FROM email_log t;

CREATE VIEW v_notifications AS SELECT t.*, t.created_at AS updated_at FROM notifications t;
