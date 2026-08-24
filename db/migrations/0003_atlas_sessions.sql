CREATE TABLE IF NOT EXISTS atlas_session_revocations (
  session_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'revoked',
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (session_id)
);

CREATE INDEX IF NOT EXISTS atlas_session_revocations_revoked_at_idx
  ON atlas_session_revocations (revoked_at DESC);
