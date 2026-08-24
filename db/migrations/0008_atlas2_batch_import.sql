BEGIN;

CREATE TABLE IF NOT EXISTS atlas2_sources (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('paste', 'txt', 'md', 'docx', 'note', 'manuscript')),
  text TEXT NOT NULL,
  manuscript_chapter_id TEXT REFERENCES atlas_manuscript_chapters(id) ON DELETE SET NULL,
  manuscript_revision_id TEXT REFERENCES atlas_manuscript_revisions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS atlas2_sources_project_idx
  ON atlas2_sources(project_id, created_at);

CREATE TABLE IF NOT EXISTS atlas2_source_spans (
  id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES atlas2_sources(id) ON DELETE CASCADE,
  span_index INTEGER NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  text TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY(project_id, id),
  UNIQUE(source_id, span_index)
);

CREATE INDEX IF NOT EXISTS atlas2_source_spans_source_idx
  ON atlas2_source_spans(source_id, span_index);

CREATE TABLE IF NOT EXISTS atlas2_canon_candidates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('character', 'setting', 'event', 'relationship', 'foreshadowing', 'knowledge')),
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  detail TEXT,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  confidence_source TEXT NOT NULL CHECK (confidence_source IN ('deepseek', 'local')),
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'superseded')),
  origin TEXT NOT NULL CHECK (origin IN ('deepseek', 'local')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS atlas2_canon_candidates_project_idx
  ON atlas2_canon_candidates(project_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS atlas2_import_batches (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  destination TEXT NOT NULL CHECK (destination IN ('manuscript', 'sources')),
  status TEXT NOT NULL CHECK (status IN ('receiving', 'queued', 'processing', 'ready', 'partial', 'failed', 'canceled')),
  total_files INTEGER NOT NULL CHECK (total_files BETWEEN 1 AND 50),
  total_bytes BIGINT NOT NULL CHECK (total_bytes BETWEEN 1 AND 209715200),
  total_characters BIGINT NOT NULL DEFAULT 0,
  completed_files INTEGER NOT NULL DEFAULT 0,
  failed_files INTEGER NOT NULL DEFAULT 0,
  created_by UUID NOT NULL REFERENCES atlas_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS atlas2_import_batches_project_idx
  ON atlas2_import_batches(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS atlas2_import_items (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES atlas2_import_batches(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  item_order INTEGER NOT NULL,
  filename TEXT NOT NULL,
  title TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 209715200),
  content_type TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  object_key TEXT,
  upload_status TEXT NOT NULL DEFAULT 'pending' CHECK (upload_status IN ('pending', 'uploading', 'uploaded', 'failed', 'skipped')),
  import_status TEXT NOT NULL DEFAULT 'pending' CHECK (import_status IN ('pending', 'queued', 'processing', 'completed', 'failed', 'skipped', 'canceled')),
  analysis_status TEXT NOT NULL DEFAULT 'not_requested' CHECK (analysis_status IN ('not_requested', 'queued', 'processing', 'completed', 'failed', 'canceled')),
  character_count INTEGER NOT NULL DEFAULT 0,
  target_id TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  analysis_retry_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  analysis_error TEXT,
  force_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
  lease_until TIMESTAMPTZ,
  leased_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(batch_id, item_order)
);

CREATE INDEX IF NOT EXISTS atlas2_import_items_work_idx
  ON atlas2_import_items(import_status, analysis_status, lease_until, created_at);
CREATE INDEX IF NOT EXISTS atlas2_import_items_duplicate_idx
  ON atlas2_import_items(project_id, sha256, import_status);
CREATE UNIQUE INDEX IF NOT EXISTS atlas2_import_items_completed_sha_idx
  ON atlas2_import_items(project_id, sha256)
  WHERE import_status = 'completed' AND force_duplicate = FALSE;

ALTER TABLE atlas2_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas2_source_spans ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_source_spans FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas2_canon_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_canon_candidates FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas2_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_import_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE atlas2_import_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_import_items FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  atlas2_sources,
  atlas2_source_spans,
  atlas2_canon_candidates,
  atlas2_import_batches,
  atlas2_import_items
TO atlas_app;

DROP POLICY IF EXISTS atlas2_sources_member_access ON atlas2_sources;
CREATE POLICY atlas2_sources_member_access ON atlas2_sources
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

DROP POLICY IF EXISTS atlas2_source_spans_member_access ON atlas2_source_spans;
CREATE POLICY atlas2_source_spans_member_access ON atlas2_source_spans
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

DROP POLICY IF EXISTS atlas2_candidates_member_access ON atlas2_canon_candidates;
CREATE POLICY atlas2_candidates_member_access ON atlas2_canon_candidates
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

DROP POLICY IF EXISTS atlas2_import_batches_member_access ON atlas2_import_batches;
CREATE POLICY atlas2_import_batches_member_access ON atlas2_import_batches
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

DROP POLICY IF EXISTS atlas2_import_items_member_access ON atlas2_import_items;
CREATE POLICY atlas2_import_items_member_access ON atlas2_import_items
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

-- Backfill normalized heavy state without changing the legacy JSON read path.
INSERT INTO atlas2_sources (id, project_id, label, kind, text, manuscript_chapter_id, manuscript_revision_id, created_at)
SELECT source->>'id', project.id, source->>'label', source->>'kind', COALESCE(source->>'text', ''),
       NULLIF(source->>'manuscriptChapterId', ''), NULLIF(source->>'manuscriptRevisionId', ''),
       to_timestamp(COALESCE((source->>'createdAt')::bigint, (extract(epoch FROM project.created_at) * 1000)::bigint) / 1000.0)
FROM atlas_projects project
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(project.project_state->'sources', '[]'::jsonb)) source
ON CONFLICT (id) DO NOTHING;

INSERT INTO atlas2_source_spans (id, project_id, source_id, span_index, start_offset, end_offset, text, hash)
SELECT span->>'id', project.id, source->>'id', (span->>'index')::integer,
       (span->>'start')::integer, (span->>'end')::integer, span->>'text', span->>'hash'
FROM atlas_projects project
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(project.project_state->'sources', '[]'::jsonb)) source
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(source->'spans', '[]'::jsonb)) span
ON CONFLICT (project_id, id) DO NOTHING;

INSERT INTO atlas2_canon_candidates
  (id, project_id, kind, title, statement, detail, tags, confidence, confidence_source, evidence, status, origin, created_at, updated_at)
SELECT candidate->>'id', project.id, candidate->>'kind', candidate->>'title', candidate->>'statement',
       NULLIF(candidate->>'detail', ''), COALESCE(candidate->'tags', '[]'::jsonb),
       COALESCE((candidate->>'confidence')::double precision, 0.5), candidate->>'confidenceSource',
       COALESCE(candidate->'evidence', '[]'::jsonb), candidate->>'status', candidate->>'origin',
       to_timestamp((candidate->>'createdAt')::bigint / 1000.0),
       to_timestamp((candidate->>'updatedAt')::bigint / 1000.0)
FROM atlas_projects project
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(project.project_state->'candidates', '[]'::jsonb)) candidate
ON CONFLICT (id) DO NOTHING;

UPDATE atlas_projects
SET project_state = jsonb_set(
  jsonb_set(
    jsonb_set(
      jsonb_set(project_state, '{sources}', '[]'::jsonb, TRUE),
      '{candidates}', '[]'::jsonb, TRUE
    ),
    '{manuscripts}', '[]'::jsonb, TRUE
  ),
  '{manuscriptRevisions}', '[]'::jsonb, TRUE
)
WHERE project_state ? 'sources'
   OR project_state ? 'candidates'
   OR project_state ? 'manuscripts'
   OR project_state ? 'manuscriptRevisions';

COMMIT;
