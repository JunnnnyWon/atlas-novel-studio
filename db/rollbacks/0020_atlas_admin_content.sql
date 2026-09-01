BEGIN;

REVOKE SELECT ON
  atlas_manuscript_chapters,
  atlas_manuscript_revisions,
  atlas2_sources,
  atlas2_source_spans,
  atlas2_canon_candidates,
  atlas2_manuscript_notes
FROM atlas_ops;

DROP TABLE IF EXISTS atlas_llm_traces;

ALTER TABLE atlas_ops_events DROP CONSTRAINT IF EXISTS atlas_ops_events_type_check;
ALTER TABLE atlas_ops_events ADD CONSTRAINT atlas_ops_events_type_check CHECK (type IN (
  'auth.login',
  'auth.signup',
  'project.created',
  'project.archived',
  'llm.run',
  'agent.run',
  'cost_cap.warning',
  'admin.breakglass'
));

COMMIT;
