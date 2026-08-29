BEGIN;

ALTER TABLE atlas2_sources
  ADD COLUMN IF NOT EXISTS lineage_key TEXT,
  ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS superseded_by_source_id TEXT,
  ADD COLUMN IF NOT EXISTS manuscript_version INTEGER;

UPDATE atlas2_sources
SET lineage_key = CASE
  WHEN manuscript_chapter_id IS NOT NULL THEN 'chapter:' || manuscript_chapter_id
  ELSE 'upload:' || id
END
WHERE lineage_key IS NULL;

ALTER TABLE atlas2_sources
  ALTER COLUMN lineage_key SET NOT NULL;

UPDATE atlas2_sources
SET state = 'deleted_history'
WHERE kind = 'manuscript' AND manuscript_chapter_id IS NULL;

UPDATE atlas2_sources
SET state = 'superseded'
WHERE kind = 'manuscript' AND manuscript_chapter_id IS NOT NULL;

UPDATE atlas2_sources AS source
SET state = 'active', superseded_by_source_id = NULL, deactivated_at = NULL
FROM (
  SELECT DISTINCT ON (project_id, lineage_key) id
  FROM atlas2_sources
  WHERE state <> 'deleted_history' AND state <> 'archived'
  ORDER BY project_id, lineage_key, COALESCE(manuscript_version, 0) DESC, created_at DESC
) latest
WHERE source.id = latest.id;

UPDATE atlas2_sources AS older
SET superseded_by_source_id = latest.id,
    deactivated_at = COALESCE(older.deactivated_at, older.created_at)
FROM (
  SELECT DISTINCT ON (project_id, lineage_key) id, project_id, lineage_key
  FROM atlas2_sources
  WHERE state = 'active'
  ORDER BY project_id, lineage_key, COALESCE(manuscript_version, 0) DESC, created_at DESC
) latest
WHERE older.project_id = latest.project_id
  AND older.lineage_key = latest.lineage_key
  AND older.id <> latest.id
  AND older.state = 'superseded';

CREATE UNIQUE INDEX IF NOT EXISTS atlas2_sources_active_lineage_idx
  ON atlas2_sources (project_id, lineage_key)
  WHERE state = 'active';

ALTER TABLE atlas2_canon_candidates
  ADD COLUMN IF NOT EXISTS evidence_source_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS revalidation_reason TEXT;

ALTER TABLE atlas2_canon_candidates
  DROP CONSTRAINT IF EXISTS atlas2_canon_candidates_status_check;
ALTER TABLE atlas2_canon_candidates
  ADD CONSTRAINT atlas2_canon_candidates_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'needs_revalidation', 'retired', 'superseded'));

UPDATE atlas2_canon_candidates candidate
SET evidence_source_ids = COALESCE((
  SELECT jsonb_agg(DISTINCT span.source_id)
  FROM jsonb_array_elements_text(candidate.evidence) evidence(id)
  JOIN atlas2_source_spans span ON span.project_id = candidate.project_id AND span.id = evidence.id
), '[]'::jsonb)
WHERE evidence_source_ids = '[]'::jsonb;

UPDATE atlas2_canon_candidates candidate
SET status = 'needs_revalidation',
    revalidation_reason = COALESCE(revalidation_reason, 'source-superseded')
WHERE status = 'approved'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(candidate.evidence_source_ids) source_id(id)
    JOIN atlas2_sources source ON source.id = source_id.id
    WHERE source.state <> 'active'
  );

UPDATE atlas2_canon_candidates candidate
SET status = 'superseded'
WHERE status = 'pending'
  AND jsonb_array_length(candidate.evidence_source_ids) > 0
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(candidate.evidence_source_ids) source_id(id)
    JOIN atlas2_sources source ON source.id = source_id.id
    WHERE source.state = 'active'
  );

ALTER TABLE atlas_manuscript_chapters
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS active_analysis_source_id TEXT,
  ADD COLUMN IF NOT EXISTS analyzed_version INTEGER;

UPDATE atlas_manuscript_chapters chapter
SET active_analysis_source_id = source.id,
    analyzed_version = COALESCE(source.manuscript_version, chapter.version)
FROM atlas2_sources source
WHERE source.manuscript_chapter_id = chapter.id
  AND source.state = 'active';

COMMIT;
