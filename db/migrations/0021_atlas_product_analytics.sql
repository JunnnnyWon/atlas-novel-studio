-- Product analytics, consent, onboarding, attribution and feedback.
-- Re-run on every deploy: every statement is idempotent.
-- User columns hold the external identity (atlas_users.provider_subject),
-- matching atlas_ops_events.actor_user_id.
BEGIN;

CREATE TABLE IF NOT EXISTS atlas_product_events (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  name TEXT NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}$'),
  source TEXT NOT NULL CHECK (source IN ('server', 'client')),
  user_id TEXT,
  anonymous_id TEXT,
  session_id TEXT,
  project_id TEXT,
  chapter_id TEXT,
  path TEXT,
  props JSONB NOT NULL DEFAULT '{}'::jsonb,
  context JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS atlas_product_events_at_idx ON atlas_product_events (at DESC);
CREATE INDEX IF NOT EXISTS atlas_product_events_name_idx ON atlas_product_events (name, at DESC);
CREATE INDEX IF NOT EXISTS atlas_product_events_user_idx ON atlas_product_events (user_id, at DESC);
CREATE INDEX IF NOT EXISTS atlas_product_events_anon_idx ON atlas_product_events (anonymous_id, at DESC);
CREATE INDEX IF NOT EXISTS atlas_product_events_session_idx ON atlas_product_events (session_id);

-- One row per user per local (Asia/Seoul) day: the basis for DAU/WAU/MAU and cohorts.
CREATE TABLE IF NOT EXISTS atlas_user_daily_activity (
  user_id TEXT NOT NULL,
  day DATE NOT NULL,
  first_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  event_count INTEGER NOT NULL DEFAULT 0,
  active_seconds INTEGER NOT NULL DEFAULT 0,
  chars_added INTEGER NOT NULL DEFAULT 0,
  chars_removed INTEGER NOT NULL DEFAULT 0,
  ai_runs INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS atlas_user_daily_activity_day_idx ON atlas_user_daily_activity (day);

-- Writing volume per user, project and day (character deltas only, never text).
CREATE TABLE IF NOT EXISTS atlas_writing_daily (
  user_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  day DATE NOT NULL,
  chars_added INTEGER NOT NULL DEFAULT 0,
  chars_removed INTEGER NOT NULL DEFAULT 0,
  save_count INTEGER NOT NULL DEFAULT 0,
  chapters_touched TEXT[] NOT NULL DEFAULT '{}',
  first_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, project_id, day)
);
CREATE INDEX IF NOT EXISTS atlas_writing_daily_day_idx ON atlas_writing_daily (day);

-- Append-only consent history. The latest row per (user, type) is the current state.
CREATE TABLE IF NOT EXISTS atlas_user_consents (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id TEXT NOT NULL,
  consent_type TEXT NOT NULL CHECK (consent_type IN (
    'terms', 'privacy', 'ai_content', 'research_contact', 'marketing'
  )),
  granted BOOLEAN NOT NULL,
  policy_version TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'consent_gate'
);
CREATE INDEX IF NOT EXISTS atlas_user_consents_user_idx ON atlas_user_consents (user_id, consent_type, at DESC);

CREATE OR REPLACE VIEW atlas_user_consent_current AS
  SELECT DISTINCT ON (user_id, consent_type)
    user_id, consent_type, granted, policy_version, at
  FROM atlas_user_consents
  ORDER BY user_id, consent_type, at DESC, id DESC;

-- Writer persona from the onboarding survey.
CREATE TABLE IF NOT EXISTS atlas_user_profiles (
  user_id TEXT PRIMARY KEY,
  writer_stage TEXT,
  experience TEXT,
  weekly_hours TEXT,
  primary_goal TEXT,
  heard_from TEXT,
  genres TEXT[] NOT NULL DEFAULT '{}',
  platforms TEXT[] NOT NULL DEFAULT '{}',
  tools TEXT[] NOT NULL DEFAULT '{}',
  onboarding_completed_at TIMESTAMPTZ,
  onboarding_skipped_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- First/last marketing touch (UTM, referrer, landing page) linked to the account.
CREATE TABLE IF NOT EXISTS atlas_user_attribution (
  user_id TEXT PRIMARY KEY,
  anonymous_id TEXT,
  first_touch JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_touch JSONB NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at TIMESTAMPTZ,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS atlas_feedback (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id TEXT,
  anonymous_id TEXT,
  project_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('bug', 'idea', 'praise', 'question', 'other', 'nps')),
  score SMALLINT CHECK (score IS NULL OR (score BETWEEN 0 AND 10)),
  message TEXT CHECK (message IS NULL OR length(message) <= 4000),
  path TEXT,
  contact_ok BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'triaged', 'done')),
  context JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS atlas_feedback_at_idx ON atlas_feedback (at DESC);
CREATE INDEX IF NOT EXISTS atlas_feedback_user_idx ON atlas_feedback (user_id, kind, at DESC);

CREATE INDEX IF NOT EXISTS atlas_llm_traces_actor_idx ON atlas_llm_traces (actor_user_id, at DESC);

-- Manuscript-bearing prompt traces must not outlive the project or the account.
CREATE OR REPLACE FUNCTION atlas_delete_project_traces() RETURNS trigger AS $$
BEGIN
  DELETE FROM atlas_llm_traces WHERE project_id = OLD.id;
  RETURN OLD;
END
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS atlas_projects_delete_traces ON atlas_projects;
CREATE TRIGGER atlas_projects_delete_traces
  AFTER DELETE ON atlas_projects
  FOR EACH ROW EXECUTE FUNCTION atlas_delete_project_traces();

CREATE OR REPLACE FUNCTION atlas_delete_user_traces() RETURNS trigger AS $$
BEGIN
  DELETE FROM atlas_llm_traces WHERE actor_user_id = OLD.provider_subject;
  RETURN OLD;
END
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS atlas_users_delete_traces ON atlas_users;
CREATE TRIGGER atlas_users_delete_traces
  AFTER DELETE ON atlas_users
  FOR EACH ROW EXECUTE FUNCTION atlas_delete_user_traces();

REVOKE ALL ON
  atlas_product_events, atlas_user_daily_activity, atlas_writing_daily, atlas_user_consents,
  atlas_user_profiles, atlas_user_attribution, atlas_feedback
FROM PUBLIC;
GRANT SELECT ON
  atlas_product_events, atlas_user_daily_activity, atlas_writing_daily, atlas_user_consents,
  atlas_user_consent_current, atlas_user_profiles, atlas_user_attribution, atlas_feedback
TO atlas_ops;
GRANT UPDATE (status) ON atlas_feedback TO atlas_ops;

COMMIT;
