-- TipTap JSON for manuscript formatting; plain text stays in content for analyze/export.
ALTER TABLE atlas_manuscript_chapters
  ADD COLUMN IF NOT EXISTS content_rich JSONB;
