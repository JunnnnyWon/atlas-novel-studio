CREATE TABLE IF NOT EXISTS atlas_source_index (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'synopsis',
  text TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  search_text TEXT NOT NULL,
  search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', search_text)) STORED,
  score DOUBLE PRECISION NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT 'indexed source match',
  retrieval_methods TEXT[] NOT NULL DEFAULT ARRAY['exact'],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, workspace_id, source_id)
);

CREATE INDEX IF NOT EXISTS atlas_source_index_search_idx
  ON atlas_source_index USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS atlas_source_index_scope_idx
  ON atlas_source_index (tenant_id, workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS atlas_canon_edges (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  edge_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  predicate TEXT NOT NULL,
  object TEXT NOT NULL,
  source_id TEXT NOT NULL,
  label TEXT NOT NULL,
  text TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  score DOUBLE PRECISION NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT 'canon graph match',
  retrieval_methods TEXT[] NOT NULL DEFAULT ARRAY['graph'],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, workspace_id, edge_id)
);

CREATE INDEX IF NOT EXISTS atlas_canon_edges_subject_idx
  ON atlas_canon_edges (tenant_id, workspace_id, subject);

CREATE INDEX IF NOT EXISTS atlas_canon_edges_object_idx
  ON atlas_canon_edges (tenant_id, workspace_id, object);

CREATE INDEX IF NOT EXISTS atlas_canon_edges_source_idx
  ON atlas_canon_edges (tenant_id, workspace_id, source_id);
