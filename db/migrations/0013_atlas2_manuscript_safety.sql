BEGIN;

ALTER TABLE atlas_manuscript_revisions
  ADD COLUMN IF NOT EXISTS content_rich JSONB,
  ADD COLUMN IF NOT EXISTS title TEXT,
  ADD COLUMN IF NOT EXISTS checksum TEXT;

ALTER TABLE atlas_manuscript_revisions
  DROP CONSTRAINT IF EXISTS atlas_manuscript_revisions_reason_check;
ALTER TABLE atlas_manuscript_revisions
  ADD CONSTRAINT atlas_manuscript_revisions_reason_check
  CHECK (reason IN (
    'analysis',
    'before-ai-apply',
    'after-ai-apply',
    'manual',
    'autosave-checkpoint',
    'conflict-recovery'
  ));

CREATE TABLE IF NOT EXISTS atlas2_recovery_drafts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  device_id TEXT,
  base_version INTEGER NOT NULL,
  server_version INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  content_rich JSONB,
  checksum TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'merged', 'discarded', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS atlas2_recovery_drafts_open_idx
  ON atlas2_recovery_drafts (project_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS atlas2_assist_snapshots (
  suggestion_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  chapter_version INTEGER NOT NULL,
  selection_start INTEGER NOT NULL,
  selection_end INTEGER NOT NULL,
  selected_text TEXT NOT NULL,
  selected_text_hash TEXT NOT NULL,
  action TEXT NOT NULL,
  alternatives JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE atlas2_recovery_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_recovery_drafts FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas2_assist_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_assist_snapshots FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON atlas2_recovery_drafts, atlas2_assist_snapshots TO atlas_app;

DROP POLICY IF EXISTS atlas2_recovery_drafts_member_access ON atlas2_recovery_drafts;
CREATE POLICY atlas2_recovery_drafts_member_access ON atlas2_recovery_drafts
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

DROP POLICY IF EXISTS atlas2_assist_snapshots_member_access ON atlas2_assist_snapshots;
CREATE POLICY atlas2_assist_snapshots_member_access ON atlas2_assist_snapshots
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

COMMIT;
