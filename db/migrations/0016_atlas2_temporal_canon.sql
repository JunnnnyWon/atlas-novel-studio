BEGIN;

ALTER TABLE atlas2_canon_candidates
  ADD COLUMN IF NOT EXISTS valid_from_chapter_order INTEGER,
  ADD COLUMN IF NOT EXISTS valid_to_chapter_order INTEGER,
  ADD COLUMN IF NOT EXISTS revealed_at_chapter_order INTEGER,
  ADD COLUMN IF NOT EXISTS known_by_character_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS supersedes_canon_id TEXT;

CREATE INDEX IF NOT EXISTS atlas2_canon_candidates_cursor_idx
  ON atlas2_canon_candidates(project_id, created_at, id);

ALTER TABLE atlas_manuscript_chapters
  ADD COLUMN IF NOT EXISTS summary_text TEXT,
  ADD COLUMN IF NOT EXISTS summary_source_version INTEGER;

COMMIT;
