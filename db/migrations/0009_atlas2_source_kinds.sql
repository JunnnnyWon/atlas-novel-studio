BEGIN;

ALTER TABLE atlas2_sources DROP CONSTRAINT IF EXISTS atlas2_sources_kind_check;
ALTER TABLE atlas2_sources ADD CONSTRAINT atlas2_sources_kind_check
  CHECK (kind IN ('paste', 'txt', 'md', 'docx', 'pdf', 'hwpx', 'note', 'manuscript'));

COMMIT;
