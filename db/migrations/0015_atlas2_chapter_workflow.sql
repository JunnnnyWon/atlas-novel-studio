BEGIN;

ALTER TABLE atlas_manuscript_chapters
  ADD COLUMN IF NOT EXISTS workflow_status TEXT NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS target_characters INTEGER,
  ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pov_character TEXT,
  ADD COLUMN IF NOT EXISTS chapter_goal TEXT,
  ADD COLUMN IF NOT EXISTS author_note TEXT,
  ADD COLUMN IF NOT EXISTS hook_note TEXT;

ALTER TABLE atlas_manuscript_chapters
  DROP CONSTRAINT IF EXISTS atlas_manuscript_chapters_workflow_status_check;
ALTER TABLE atlas_manuscript_chapters
  ADD CONSTRAINT atlas_manuscript_chapters_workflow_status_check
  CHECK (workflow_status IN ('idea', 'draft', 'revision', 'reviewed', 'published'));

ALTER TABLE atlas2_import_items
  ADD COLUMN IF NOT EXISTS keep_whole BOOLEAN NOT NULL DEFAULT FALSE;

COMMIT;
