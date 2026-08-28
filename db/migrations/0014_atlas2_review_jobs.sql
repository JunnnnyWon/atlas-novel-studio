BEGIN;

CREATE TABLE IF NOT EXISTS atlas2_review_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES atlas_projects(id) ON DELETE CASCADE,
  chapter_id TEXT,
  scope TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'partial', 'completed', 'failed', 'canceled')),
  progress INTEGER NOT NULL DEFAULT 0,
  coverage JSONB NOT NULL DEFAULT '{}'::jsonb,
  review JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS atlas2_review_jobs_project_idx
  ON atlas2_review_jobs (project_id, created_at DESC);

ALTER TABLE atlas2_review_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas2_review_jobs FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON atlas2_review_jobs TO atlas_app;

DROP POLICY IF EXISTS atlas2_review_jobs_member_access ON atlas2_review_jobs;
CREATE POLICY atlas2_review_jobs_member_access ON atlas2_review_jobs
  USING (atlas2_project_role(project_id) IS NOT NULL)
  WITH CHECK (atlas2_project_role(project_id) IN ('writer', 'owner'));

COMMIT;
