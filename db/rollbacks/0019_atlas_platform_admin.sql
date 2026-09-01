BEGIN;

REVOKE SELECT ON
  atlas_users,
  atlas_projects,
  atlas2_project_memberships,
  atlas_usage_events,
  atlas_audit_events,
  atlas2_audit_events,
  atlas_workspaces
FROM atlas_ops;

DROP TABLE IF EXISTS atlas_ops_events;

ALTER TABLE atlas_usage_events DROP COLUMN IF EXISTS user_id;

REVOKE atlas_ops FROM atlas;
DROP ROLE IF EXISTS atlas_ops;

COMMIT;
