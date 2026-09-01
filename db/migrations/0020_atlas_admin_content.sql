BEGIN;

ALTER TABLE atlas_ops_events DROP CONSTRAINT IF EXISTS atlas_ops_events_type_check;
ALTER TABLE atlas_ops_events ADD CONSTRAINT atlas_ops_events_type_check CHECK (type IN (
  'auth.login',
  'auth.signup',
  'project.created',
  'project.archived',
  'llm.run',
  'agent.run',
  'cost_cap.warning',
  'admin.breakglass',
  'admin.project_view',
  'admin.llm_view'
));

GRANT SELECT ON
  atlas_manuscript_chapters,
  atlas_manuscript_revisions,
  atlas2_sources,
  atlas2_source_spans,
  atlas2_canon_candidates,
  atlas2_manuscript_notes
TO atlas_ops;

CREATE TABLE IF NOT EXISTS atlas_llm_traces (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  project_id TEXT,
  actor_user_id TEXT,
  task TEXT,
  provider TEXT,
  model TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'fallback', 'error')),
  used_fallback BOOLEAN NOT NULL DEFAULT FALSE,
  messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  completion TEXT,
  truncated BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS atlas_llm_traces_project_idx
  ON atlas_llm_traces (project_id, at DESC);
CREATE INDEX IF NOT EXISTS atlas_llm_traces_at_idx
  ON atlas_llm_traces (at DESC, id DESC);

REVOKE ALL ON atlas_llm_traces FROM PUBLIC;
GRANT SELECT ON atlas_llm_traces TO atlas_ops;
GRANT USAGE, SELECT ON SEQUENCE atlas_llm_traces_id_seq TO atlas_ops;

COMMIT;
