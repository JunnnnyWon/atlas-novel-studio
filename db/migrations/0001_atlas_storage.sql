CREATE TABLE IF NOT EXISTS atlas_workspaces (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  patch JSONB NOT NULL DEFAULT '{"sources":[],"canonFacts":[]}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS atlas_audit_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  event JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS atlas_audit_events_workspace_created_idx
  ON atlas_audit_events (tenant_id, workspace_id, created_at, id);
