CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS atlas_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  oidc_provider TEXT NOT NULL,
  provider_subject TEXT NOT NULL,
  email TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  display_name TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (oidc_provider, provider_subject)
);

CREATE UNIQUE INDEX IF NOT EXISTS atlas_users_verified_email_idx
  ON atlas_users (LOWER(email))
  WHERE email_verified = TRUE AND email IS NOT NULL;

CREATE TABLE IF NOT EXISTS atlas_projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  creation_mode TEXT NOT NULL CHECK (creation_mode IN ('idea', 'manuscript')),
  project_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID NOT NULL REFERENCES atlas_users(id),
  legacy_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS atlas2_project_memberships (
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES atlas_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'writer', 'owner')),
  created_by UUID REFERENCES atlas_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS atlas2_project_memberships_user_idx
  ON atlas2_project_memberships (user_id, project_id);

CREATE TABLE IF NOT EXISTS atlas_project_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'writer')),
  invited_by UUID NOT NULL REFERENCES atlas_users(id),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS atlas_project_invitations_active_idx
  ON atlas_project_invitations (project_id, LOWER(email))
  WHERE accepted_at IS NULL;

CREATE TABLE IF NOT EXISTS atlas_manuscript_chapters (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  chapter_order INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  last_analyzed_revision_id TEXT,
  UNIQUE (project_id, chapter_order)
);

CREATE TABLE IF NOT EXISTS atlas_manuscript_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES atlas_manuscript_chapters(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  version INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('analysis', 'before-ai-apply', 'after-ai-apply', 'manual')),
  created_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE atlas_manuscript_chapters
  DROP CONSTRAINT IF EXISTS atlas_manuscript_chapters_last_analyzed_revision_id_fkey;
ALTER TABLE atlas_manuscript_chapters
  ADD CONSTRAINT atlas_manuscript_chapters_last_analyzed_revision_id_fkey
  FOREIGN KEY (last_analyzed_revision_id)
  REFERENCES atlas_manuscript_revisions(id)
  ON DELETE SET NULL
  DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX IF NOT EXISTS atlas_manuscript_revisions_chapter_idx
  ON atlas_manuscript_revisions (chapter_id, created_at DESC);

ALTER TABLE atlas_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_projects FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas2_project_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_project_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas_project_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_project_invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas_manuscript_chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_manuscript_chapters FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas_manuscript_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_manuscript_revisions FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION atlas2_current_user_id()
RETURNS UUID LANGUAGE SQL STABLE
AS $$ SELECT NULLIF(current_setting('app.user_id', TRUE), '')::uuid $$;

CREATE OR REPLACE FUNCTION atlas2_project_role(selected_project_id TEXT)
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role FROM atlas2_project_memberships
  WHERE project_id = selected_project_id AND user_id = atlas2_current_user_id()
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION atlas2_project_role(TEXT) FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'atlas_app') THEN
    CREATE ROLE atlas_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO atlas_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  atlas_projects,
  atlas2_project_memberships,
  atlas_project_invitations,
  atlas_manuscript_chapters,
  atlas_manuscript_revisions
TO atlas_app;
GRANT SELECT, INSERT, UPDATE ON atlas_users TO atlas_app;
GRANT EXECUTE ON FUNCTION atlas2_current_user_id() TO atlas_app;
GRANT EXECUTE ON FUNCTION atlas2_project_role(TEXT) TO atlas_app;
GRANT atlas_app TO atlas;

DROP POLICY IF EXISTS atlas_projects_member_access ON atlas_projects;
CREATE POLICY atlas_projects_member_access ON atlas_projects
  USING (
    created_by = atlas2_current_user_id()
    OR atlas2_project_role(id) IS NOT NULL
  )
  WITH CHECK (
    created_by = atlas2_current_user_id()
    OR atlas2_project_role(id) IN ('writer', 'owner')
  );

DROP POLICY IF EXISTS atlas2_memberships_member_access ON atlas2_project_memberships;
CREATE POLICY atlas2_memberships_member_access ON atlas2_project_memberships
  USING (
    user_id = atlas2_current_user_id()
    OR atlas2_project_role(project_id) = 'owner'
  )
  WITH CHECK (
    user_id = atlas2_current_user_id()
    OR atlas2_project_role(project_id) = 'owner'
  );

DROP POLICY IF EXISTS atlas_invitations_member_access ON atlas_project_invitations;
CREATE POLICY atlas_invitations_member_access ON atlas_project_invitations
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) = 'owner');

DROP POLICY IF EXISTS atlas_chapters_member_access ON atlas_manuscript_chapters;
CREATE POLICY atlas_chapters_member_access ON atlas_manuscript_chapters
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

DROP POLICY IF EXISTS atlas_revisions_member_access ON atlas_manuscript_revisions;
CREATE POLICY atlas_revisions_member_access ON atlas_manuscript_revisions
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));
