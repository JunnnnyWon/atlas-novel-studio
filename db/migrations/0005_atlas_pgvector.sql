CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS atlas_source_vectors (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  embedding vector(32) NOT NULL,
  embedding_model TEXT NOT NULL DEFAULT 'atlas-hash-embedding-v1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, workspace_id, source_id),
  FOREIGN KEY (tenant_id, workspace_id, source_id)
    REFERENCES atlas_source_index (tenant_id, workspace_id, source_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS atlas_source_vectors_embedding_hnsw_idx
  ON atlas_source_vectors USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS atlas_source_vectors_scope_idx
  ON atlas_source_vectors (tenant_id, workspace_id, updated_at DESC);
