BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'atlas_ops') THEN
    CREATE ROLE atlas_ops NOLOGIN NOSUPERUSER BYPASSRLS;
  END IF;
END
$$;

GRANT atlas_ops TO atlas;
GRANT USAGE ON SCHEMA public TO atlas_ops;

ALTER TABLE atlas_usage_events
  ADD COLUMN IF NOT EXISTS user_id TEXT;

CREATE TABLE IF NOT EXISTS atlas_ops_events (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  type TEXT NOT NULL CHECK (type IN (
    'auth.login',
    'auth.signup',
    'project.created',
    'project.archived',
    'llm.run',
    'agent.run',
    'cost_cap.warning',
    'admin.breakglass'
  )),
  actor_user_id TEXT,
  tenant_id TEXT,
  project_id TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS atlas_ops_events_at_idx
  ON atlas_ops_events (at DESC, id DESC);
CREATE INDEX IF NOT EXISTS atlas_ops_events_project_idx
  ON atlas_ops_events (project_id, at DESC);
CREATE INDEX IF NOT EXISTS atlas_ops_events_actor_idx
  ON atlas_ops_events (actor_user_id, at DESC);
CREATE INDEX IF NOT EXISTS atlas_ops_events_type_idx
  ON atlas_ops_events (type, at DESC);

REVOKE ALL ON atlas_ops_events FROM PUBLIC;
GRANT SELECT, INSERT ON atlas_ops_events TO atlas_ops;
GRANT USAGE, SELECT ON SEQUENCE atlas_ops_events_id_seq TO atlas_ops;

GRANT SELECT ON
  atlas_users,
  atlas_projects,
  atlas2_project_memberships,
  atlas_usage_events,
  atlas_audit_events,
  atlas2_audit_events,
  atlas_workspaces
TO atlas_ops;

COMMIT;
