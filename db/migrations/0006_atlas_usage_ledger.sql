CREATE TABLE IF NOT EXISTS atlas_usage_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  task TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  used_fallback BOOLEAN NOT NULL DEFAULT false,
  estimated_cost_usd NUMERIC(12, 8) NOT NULL DEFAULT 0,
  latency_ms INTEGER,
  failed_attempt_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS atlas_usage_events_workspace_at_idx
  ON atlas_usage_events (tenant_id, workspace_id, at DESC, id DESC);
