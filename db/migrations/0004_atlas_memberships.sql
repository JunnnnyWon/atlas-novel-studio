CREATE TABLE IF NOT EXISTS atlas_project_memberships (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'writer', 'owner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS atlas_project_memberships_user_idx
  ON atlas_project_memberships (user_id);

CREATE INDEX IF NOT EXISTS atlas_project_memberships_email_idx
  ON atlas_project_memberships (email)
  WHERE email IS NOT NULL;
