BEGIN;

CREATE TABLE IF NOT EXISTS atlas2_manuscript_notes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  paragraph_index INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'suggestion')),
  body TEXT NOT NULL,
  selected_text TEXT NOT NULL,
  selected_text_hash TEXT NOT NULL,
  chapter_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'accepted', 'dismissed')),
  author_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS atlas2_manuscript_notes_chapter_idx
  ON atlas2_manuscript_notes (project_id, chapter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS atlas2_audit_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'canon.approve',
    'canon.reject',
    'canon.retire',
    'assist.apply',
    'note.accept'
  )),
  candidate_id TEXT,
  chapter_id TEXT,
  range_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS atlas2_audit_events_project_idx
  ON atlas2_audit_events (project_id, created_at DESC);

ALTER TABLE atlas2_manuscript_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_manuscript_notes FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas2_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_audit_events FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON atlas2_manuscript_notes, atlas2_audit_events TO atlas_app;

DROP POLICY IF EXISTS atlas2_manuscript_notes_member_access ON atlas2_manuscript_notes;
CREATE POLICY atlas2_manuscript_notes_member_access ON atlas2_manuscript_notes
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IS NOT NULL);

DROP POLICY IF EXISTS atlas2_audit_events_member_access ON atlas2_audit_events;
CREATE POLICY atlas2_audit_events_member_access ON atlas2_audit_events
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

COMMIT;
