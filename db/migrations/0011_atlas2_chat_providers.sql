BEGIN;

ALTER TABLE atlas2_canon_candidates DROP CONSTRAINT IF EXISTS atlas2_canon_candidates_confidence_source_check;
ALTER TABLE atlas2_canon_candidates ADD CONSTRAINT atlas2_canon_candidates_confidence_source_check
  CHECK (confidence_source IN ('deepseek', 'gemini', 'upstage', 'local'));

ALTER TABLE atlas2_canon_candidates DROP CONSTRAINT IF EXISTS atlas2_canon_candidates_origin_check;
ALTER TABLE atlas2_canon_candidates ADD CONSTRAINT atlas2_canon_candidates_origin_check
  CHECK (origin IN ('deepseek', 'gemini', 'upstage', 'local'));

COMMIT;
