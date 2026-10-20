// Growth and product metrics for the operator console and IR material.
// All counts exclude internal accounts (QA, beta operator, platform admins,
// ATLAS2_INTERNAL_ACTORS) unless `includeInternal` is set.

import { maskEmail } from "./atlas-admin-privacy";
import { adminQuery, setAdminQueryForTests } from "./atlas-admin-store";
import { parsePlatformAdmins } from "./atlas-admin-auth";

export { setAdminQueryForTests };

type Row = Record<string, unknown>;

function num(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function str(value: unknown) {
  return value == null ? null : String(value);
}

function iso(value: unknown) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function day(value: unknown) {
  if (!value) return null;
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  return String(value).slice(0, 10);
}

function ratio(part: number, whole: number) {
  return whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : 0;
}

async function q(section: string, text: string, values: unknown[]): Promise<Row[]> {
  try {
    return (await adminQuery(text, values)).rows;
  } catch (error) {
    console.error(`[atlas-admin-growth] ${section} failed:`, error instanceof Error ? error.message : error);
    return [];
  }
}

export function clampDays(value: unknown, fallback = 30) {
  const parsed = Math.trunc(Number(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, 365);
}

const FIXED_INTERNAL = ["atlas-beta-operator", "atlas-local-user"];

/** External ids (provider_subject) of accounts excluded from growth metrics. */
export async function internalSubjects(includeInternal = false): Promise<string[]> {
  if (includeInternal) return [];
  const admins = parsePlatformAdmins();
  const actors = (process.env.ATLAS2_INTERNAL_ACTORS || "").split(",").map((item) => item.trim()).filter(Boolean);
  const rows = await q("internal", `SELECT provider_subject FROM atlas_users
     WHERE provider_subject LIKE 'atlas-qa-%'
        OR LOWER(COALESCE(email, '')) = ANY($1::text[])
        OR LOWER(provider_subject) = ANY($1::text[])
        OR id::text = ANY($1::text[])`, [admins]);
  return Array.from(new Set([...FIXED_INTERNAL, ...actors, ...rows.map((row) => String(row.provider_subject))]));
}

/** `col` is not an internal account. NULL counts as external (anonymous visitors). */
const ext = (col: string) => `(${col} IS NULL OR NOT ${col} = ANY($1::text[]))`;
const TODAY = `(NOW() AT TIME ZONE 'Asia/Seoul')::date`;
const SINCE = `NOW() - make_interval(days => $2::int)`;
const SINCE_DAY = `(${TODAY} - ($2::int - 1))`;

/** Every user-day with any activity, including pre-analytics login/AI history. */
const ACTIVITY_CTE = `activity AS (
  SELECT user_id, day FROM atlas_user_daily_activity
  UNION
  SELECT actor_user_id AS user_id, (at AT TIME ZONE 'Asia/Seoul')::date AS day
  FROM atlas_ops_events
  WHERE actor_user_id IS NOT NULL AND type IN ('auth.login', 'auth.signup', 'llm.run', 'project.created')
)`;

export type GrowthReport = Awaited<ReturnType<typeof readAdminGrowth>>;

export async function readAdminGrowth(input: { days?: number; includeInternal?: boolean; revealEmails?: boolean } = {}) {
  const days = clampDays(input.days);
  const internal = await internalSubjects(input.includeInternal);
  const p = [internal, days];

  const [
    summaryRows, npsRows, dailyRows, cohortRows, retentionRows, funnelRows, featureRows, pageRows, clickRows,
    sourceRows, firstTouchRows, personaRows, profileRows, deviceRows, writingRows, aiRows, feedbackRows,
    errorRows, failedRows, consentRows, vitalRows,
  ] = await Promise.all([
    q("summary", `WITH ${ACTIVITY_CTE}
      SELECT
        (SELECT COUNT(*) FROM atlas_users WHERE ${ext("provider_subject")}) AS total_users,
        (SELECT COUNT(*) FROM atlas_users WHERE ${ext("provider_subject")} AND created_at >= ${SINCE}) AS new_users,
        (SELECT COUNT(DISTINCT user_id) FROM activity WHERE ${ext("user_id")} AND day = ${TODAY}) AS dau,
        (SELECT COUNT(DISTINCT user_id) FROM activity WHERE ${ext("user_id")} AND day > ${TODAY} - 7) AS wau,
        (SELECT COUNT(DISTINCT user_id) FROM activity WHERE ${ext("user_id")} AND day > ${TODAY} - 30) AS mau,
        (SELECT COUNT(DISTINCT user_id) FROM activity WHERE ${ext("user_id")} AND day >= ${SINCE_DAY}) AS active_in_window,
        (SELECT COUNT(*) FROM atlas_projects pr JOIN atlas_users u ON u.id = pr.created_by
           WHERE ${ext("u.provider_subject")} AND pr.created_at >= ${SINCE}) AS new_projects,
        (SELECT COUNT(*) FROM atlas_projects pr JOIN atlas_users u ON u.id = pr.created_by
           WHERE ${ext("u.provider_subject")} AND pr.archived_at IS NULL) AS live_projects,
        (SELECT COALESCE(SUM(chars_added), 0) FROM atlas_writing_daily WHERE ${ext("user_id")} AND day >= ${SINCE_DAY}) AS chars_added,
        (SELECT COALESCE(SUM(chars_removed), 0) FROM atlas_writing_daily WHERE ${ext("user_id")} AND day >= ${SINCE_DAY}) AS chars_removed,
        (SELECT COUNT(DISTINCT user_id) FROM atlas_writing_daily WHERE ${ext("user_id")} AND day >= ${SINCE_DAY} AND chars_added > 0) AS writers,
        (SELECT COUNT(*) FROM atlas_ops_events WHERE type = 'llm.run' AND ${ext("actor_user_id")} AND at >= ${SINCE}
           AND COALESCE(meta->>'provider', '') <> 'local') AS ai_runs,
        (SELECT COALESCE(SUM(active_seconds), 0) FROM atlas_user_daily_activity WHERE ${ext("user_id")} AND day >= ${SINCE_DAY}) AS active_seconds,
        (SELECT COUNT(DISTINCT session_id) FROM atlas_product_events
           WHERE name = 'session.started' AND at >= ${SINCE} AND ${ext("user_id")}) AS sessions,
        (SELECT COUNT(DISTINCT anonymous_id) FROM atlas_product_events
           WHERE anonymous_id IS NOT NULL AND at >= ${SINCE} AND ${ext("user_id")}) AS visitors,
        (SELECT COUNT(*) FROM atlas_product_events WHERE name = 'page.view' AND at >= ${SINCE} AND ${ext("user_id")}) AS page_views,
        (SELECT COUNT(*) FROM atlas_feedback WHERE kind <> 'nps' AND at >= ${SINCE} AND ${ext("user_id")}) AS feedback,
        (SELECT COUNT(*) FROM atlas_product_events WHERE at >= ${SINCE} AND ${ext("user_id")}) AS events`, p),
    q("nps", `SELECT COUNT(*) AS n,
        COUNT(*) FILTER (WHERE score >= 9) AS promoters,
        COUNT(*) FILTER (WHERE score <= 6) AS detractors,
        AVG(score) AS avg
      FROM atlas_feedback WHERE kind = 'nps' AND at >= ${SINCE} AND ${ext("user_id")}`, p),
    q("daily", `WITH ${ACTIVITY_CTE},
      days AS (SELECT generate_series(${SINCE_DAY}, ${TODAY}, interval '1 day')::date AS day),
      bounds AS (SELECT day, (day::timestamp AT TIME ZONE 'Asia/Seoul') AS start_at,
                        ((day + 1)::timestamp AT TIME ZONE 'Asia/Seoul') AS end_at FROM days)
      SELECT b.day,
        (SELECT COUNT(*) FROM atlas_users u WHERE ${ext("u.provider_subject")} AND u.created_at >= b.start_at AND u.created_at < b.end_at) AS signups,
        (SELECT COUNT(DISTINCT a.user_id) FROM activity a WHERE ${ext("a.user_id")} AND a.day = b.day) AS active_users,
        (SELECT COALESCE(SUM(w.chars_added), 0) FROM atlas_writing_daily w WHERE ${ext("w.user_id")} AND w.day = b.day) AS chars_added,
        (SELECT COUNT(*) FROM atlas_ops_events o WHERE o.type = 'llm.run' AND ${ext("o.actor_user_id")}
           AND COALESCE(o.meta->>'provider', '') <> 'local' AND o.at >= b.start_at AND o.at < b.end_at) AS ai_runs,
        (SELECT COUNT(*) FROM atlas_projects pr JOIN atlas_users u ON u.id = pr.created_by
           WHERE ${ext("u.provider_subject")} AND pr.created_at >= b.start_at AND pr.created_at < b.end_at) AS projects,
        (SELECT COUNT(DISTINCT e.session_id) FROM atlas_product_events e WHERE e.name = 'session.started'
           AND ${ext("e.user_id")} AND e.at >= b.start_at AND e.at < b.end_at) AS sessions,
        (SELECT COUNT(DISTINCT e.anonymous_id) FROM atlas_product_events e WHERE e.anonymous_id IS NOT NULL
           AND ${ext("e.user_id")} AND e.at >= b.start_at AND e.at < b.end_at) AS visitors,
        (SELECT COUNT(*) FROM atlas_product_events e WHERE e.name = 'page.view'
           AND ${ext("e.user_id")} AND e.at >= b.start_at AND e.at < b.end_at) AS page_views
      FROM bounds b ORDER BY b.day`, p),
    q("cohorts", `WITH ${ACTIVITY_CTE},
      cohort AS (
        SELECT provider_subject AS user_id,
               date_trunc('week', created_at AT TIME ZONE 'Asia/Seoul')::date AS week
        FROM atlas_users WHERE ${ext("provider_subject")} AND created_at >= NOW() - interval '12 weeks'),
      act AS (SELECT DISTINCT user_id, date_trunc('week', day::timestamp)::date AS week FROM activity)
      SELECT c.week, (a.week - c.week) / 7 AS week_offset, COUNT(DISTINCT c.user_id) AS users
      FROM cohort c JOIN act a ON a.user_id = c.user_id AND a.week >= c.week
      GROUP BY 1, 2
      UNION ALL
      SELECT week, -1, COUNT(*) FROM cohort GROUP BY 1
      ORDER BY 1, 2`, [internal]),
    q("retention", `WITH ${ACTIVITY_CTE},
      users AS (SELECT provider_subject AS user_id, (created_at AT TIME ZONE 'Asia/Seoul')::date AS signup_day
                FROM atlas_users WHERE ${ext("provider_subject")})
      SELECT
        COUNT(*) FILTER (WHERE signup_day <= ${TODAY} - 1) AS d1_base,
        COUNT(*) FILTER (WHERE signup_day <= ${TODAY} - 1 AND EXISTS (SELECT 1 FROM activity a WHERE a.user_id = u.user_id AND a.day = u.signup_day + 1)) AS d1,
        COUNT(*) FILTER (WHERE signup_day <= ${TODAY} - 7) AS d7_base,
        COUNT(*) FILTER (WHERE signup_day <= ${TODAY} - 7 AND EXISTS (SELECT 1 FROM activity a WHERE a.user_id = u.user_id AND a.day BETWEEN u.signup_day + 7 AND u.signup_day + 13)) AS d7,
        COUNT(*) FILTER (WHERE signup_day <= ${TODAY} - 30) AS d30_base,
        COUNT(*) FILTER (WHERE signup_day <= ${TODAY} - 30 AND EXISTS (SELECT 1 FROM activity a WHERE a.user_id = u.user_id AND a.day BETWEEN u.signup_day + 28 AND u.signup_day + 34)) AS d30,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM activity a WHERE a.user_id = u.user_id AND a.day > u.signup_day)) AS returned,
        COUNT(*) AS total
      FROM users u`, [internal]),
    q("funnel", `WITH ${ACTIVITY_CTE},
      cohort AS (SELECT id, provider_subject AS user_id FROM atlas_users WHERE ${ext("provider_subject")} AND created_at >= ${SINCE})
      SELECT
        COUNT(*) AS signed_up,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM atlas_user_consent_current c WHERE c.user_id = k.user_id AND c.consent_type = 'privacy' AND c.granted)) AS consented,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM atlas_user_profiles pf WHERE pf.user_id = k.user_id AND pf.onboarding_completed_at IS NOT NULL)) AS onboarded,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM atlas_projects pr WHERE pr.created_by = k.id)) AS created_project,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM atlas_writing_daily w WHERE w.user_id = k.user_id AND w.chars_added > 0)
          OR EXISTS (SELECT 1 FROM atlas_product_events e WHERE e.user_id = k.user_id AND e.name = 'project.created'
                     AND e.props->>'mode' IN ('manuscript', 'batch', 'backup'))) AS has_manuscript,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM atlas_ops_events o WHERE o.actor_user_id = k.user_id AND o.type = 'llm.run'
                     AND COALESCE(o.meta->>'provider', '') <> 'local')) AS used_ai,
        COUNT(*) FILTER (WHERE (SELECT COUNT(DISTINCT a.day) FROM activity a WHERE a.user_id = k.user_id) >= 2) AS returned,
        COUNT(*) FILTER (WHERE (SELECT COUNT(DISTINCT a.day) FROM activity a WHERE a.user_id = k.user_id) >= 3) AS active_3_days,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM atlas_product_events e WHERE e.user_id = k.user_id AND e.name = 'export.created')) AS exported
      FROM cohort k`, p),
    q("features", `SELECT name,
        COUNT(*) AS events,
        COUNT(DISTINCT COALESCE(user_id, anonymous_id)) AS actors,
        COUNT(DISTINCT project_id) AS projects
      FROM atlas_product_events
      WHERE source = 'server' AND at >= ${SINCE} AND ${ext("user_id")}
      GROUP BY name ORDER BY events DESC LIMIT 80`, p),
    q("pages", `SELECT path,
        COUNT(*) FILTER (WHERE name = 'page.view') AS views,
        COUNT(DISTINCT anonymous_id) FILTER (WHERE name = 'page.view') AS visitors,
        AVG(NULLIF(props->>'visibleSeconds', '')::numeric) FILTER (WHERE name = 'page.engaged') AS avg_visible_seconds
      FROM atlas_product_events
      WHERE name IN ('page.view', 'page.engaged') AND at >= ${SINCE} AND ${ext("user_id")}
      GROUP BY path ORDER BY views DESC NULLS LAST LIMIT 30`, p),
    q("clicks", `SELECT COALESCE(props->>'testId', props->>'label') AS control, props->>'area' AS area, path,
        COUNT(*) AS clicks, COUNT(DISTINCT COALESCE(user_id, anonymous_id)) AS actors
      FROM atlas_product_events
      WHERE name = 'ui.click' AND at >= ${SINCE} AND ${ext("user_id")}
      GROUP BY 1, 2, 3 ORDER BY clicks DESC LIMIT 40`, p),
    q("sources", `WITH s AS (
        SELECT anonymous_id,
          COALESCE(NULLIF(props->>'utm_source', ''), NULLIF(props->>'referrerHost', ''), NULLIF(props->>'referrer_host', ''), 'direct') AS source,
          NULLIF(props->>'utm_campaign', '') AS campaign
        FROM atlas_product_events WHERE name = 'session.started' AND at >= ${SINCE} AND ${ext("user_id")})
      SELECT source, campaign, COUNT(*) AS sessions, COUNT(DISTINCT s.anonymous_id) AS visitors,
        COUNT(DISTINCT s.anonymous_id) FILTER (WHERE EXISTS (
          SELECT 1 FROM atlas_user_attribution a WHERE a.anonymous_id = s.anonymous_id)
          OR EXISTS (SELECT 1 FROM atlas_product_events e WHERE e.anonymous_id = s.anonymous_id AND e.user_id IS NOT NULL)) AS signed_in_visitors
      FROM s GROUP BY 1, 2 ORDER BY sessions DESC LIMIT 30`, p),
    q("first_touch", `SELECT
        COALESCE(NULLIF(a.first_touch->>'utm_source', ''), NULLIF(a.first_touch->>'referrer_host', ''), 'direct') AS source,
        NULLIF(a.first_touch->>'utm_campaign', '') AS campaign,
        COUNT(*) AS users
      FROM atlas_user_attribution a JOIN atlas_users u ON u.provider_subject = a.user_id
      WHERE ${ext("a.user_id")} AND u.created_at >= ${SINCE}
      GROUP BY 1, 2 ORDER BY users DESC LIMIT 30`, p),
    q("persona", `WITH pf AS (SELECT * FROM atlas_user_profiles WHERE ${ext("user_id")} AND onboarding_completed_at IS NOT NULL)
      SELECT 'writer_stage' AS question, writer_stage AS answer, COUNT(*) AS users FROM pf WHERE writer_stage IS NOT NULL GROUP BY 2
      UNION ALL SELECT 'experience', experience, COUNT(*) FROM pf WHERE experience IS NOT NULL GROUP BY 2
      UNION ALL SELECT 'weekly_hours', weekly_hours, COUNT(*) FROM pf WHERE weekly_hours IS NOT NULL GROUP BY 2
      UNION ALL SELECT 'primary_goal', primary_goal, COUNT(*) FROM pf WHERE primary_goal IS NOT NULL GROUP BY 2
      UNION ALL SELECT 'heard_from', heard_from, COUNT(*) FROM pf WHERE heard_from IS NOT NULL GROUP BY 2
      UNION ALL SELECT 'genres', g, COUNT(*) FROM pf, unnest(genres) AS g GROUP BY 2
      UNION ALL SELECT 'platforms', g, COUNT(*) FROM pf, unnest(platforms) AS g GROUP BY 2
      UNION ALL SELECT 'tools', g, COUNT(*) FROM pf, unnest(tools) AS g GROUP BY 2
      ORDER BY 1, 3 DESC`, [internal]),
    q("profiles", `SELECT
        COUNT(*) FILTER (WHERE onboarding_completed_at IS NOT NULL) AS completed,
        COUNT(*) FILTER (WHERE onboarding_completed_at IS NULL AND onboarding_skipped_at IS NOT NULL) AS skipped
      FROM atlas_user_profiles WHERE ${ext("user_id")}`, [internal]),
    q("devices", `WITH e AS (
        SELECT COALESCE(user_id, anonymous_id) AS actor, context FROM atlas_product_events
        WHERE at >= ${SINCE} AND ${ext("user_id")} AND context ? 'device')
      SELECT 'device' AS dimension, context->>'device' AS value, COUNT(DISTINCT actor) AS actors FROM e GROUP BY 2
      UNION ALL SELECT 'os', context->>'os', COUNT(DISTINCT actor) FROM e GROUP BY 2
      UNION ALL SELECT 'browser', context->>'browser', COUNT(DISTINCT actor) FROM e GROUP BY 2
      ORDER BY 1, 3 DESC`, p),
    q("writing", `SELECT user_id, SUM(chars_added) AS added, SUM(chars_removed) AS removed,
        COUNT(DISTINCT day) AS days, COUNT(DISTINCT project_id) AS projects
      FROM atlas_writing_daily WHERE ${ext("user_id")} AND day >= ${SINCE_DAY}
      GROUP BY user_id`, p),
    q("ai", `SELECT COALESCE(meta->>'task', 'unknown') AS task, COUNT(*) AS runs,
        COUNT(DISTINCT actor_user_id) AS users,
        COUNT(*) FILTER (WHERE (meta->>'usedFallback')::boolean) AS fallbacks,
        COALESCE(SUM((meta->>'estimatedCostUsd')::numeric), 0) AS cost_usd,
        AVG((meta->>'latencyMs')::numeric) AS avg_latency_ms
      FROM atlas_ops_events
      WHERE type = 'llm.run' AND at >= ${SINCE} AND ${ext("actor_user_id")}
      GROUP BY 1 ORDER BY runs DESC`, p),
    q("feedback", `SELECT f.id, f.at, f.kind, f.score, f.message, f.path, f.contact_ok, f.status, f.project_id,
        u.email, u.display_name
      FROM atlas_feedback f LEFT JOIN atlas_users u ON u.provider_subject = f.user_id
      WHERE f.at >= ${SINCE} AND ${ext("f.user_id")}
      ORDER BY f.at DESC LIMIT 100`, p),
    q("errors", `SELECT props->>'message' AS message, props->>'file' AS file, path,
        COUNT(*) AS events, COUNT(DISTINCT COALESCE(user_id, anonymous_id)) AS actors, MAX(at) AS last_at
      FROM atlas_product_events
      WHERE name IN ('client.error', 'client.unhandled_rejection') AND at >= ${SINCE} AND ${ext("user_id")}
      GROUP BY 1, 2, 3 ORDER BY events DESC LIMIT 20`, p),
    q("failures", `SELECT name, props->>'status' AS status, COUNT(*) AS events, COUNT(DISTINCT user_id) AS users, MAX(at) AS last_at
      FROM atlas_product_events
      WHERE name LIKE '%.failed' AND at >= ${SINCE} AND ${ext("user_id")}
      GROUP BY 1, 2 ORDER BY events DESC LIMIT 20`, p),
    q("consents", `SELECT consent_type, COUNT(*) FILTER (WHERE granted) AS granted, COUNT(*) AS total
      FROM atlas_user_consent_current WHERE ${ext("user_id")} GROUP BY 1 ORDER BY 1`, [internal]),
    q("vitals", `SELECT props->>'metric' AS metric, COUNT(*) AS samples,
        percentile_cont(0.75) WITHIN GROUP (ORDER BY NULLIF(props->>'value', '')::numeric) AS p75,
        COUNT(*) FILTER (WHERE props->>'rating' = 'good') AS good
      FROM atlas_product_events
      WHERE name = 'perf.web_vital' AND at >= ${SINCE} AND ${ext("user_id")}
      GROUP BY 1 ORDER BY 1`, p),
  ]);

  const s = summaryRows[0] ?? {};
  const mau = num(s.mau);
  const nps = npsRows[0] ?? {};
  const npsCount = num(nps.n);

  const cohortMap = new Map<string, { week: string; size: number; weeks: number[] }>();
  for (const row of cohortRows) {
    const week = day(row.week) ?? "";
    const entry = cohortMap.get(week) ?? { week, size: 0, weeks: [] };
    const offset = num(row.week_offset);
    if (offset === -1) entry.size = num(row.users);
    else entry.weeks[offset] = num(row.users);
    cohortMap.set(week, entry);
  }
  const cohorts = [...cohortMap.values()]
    .sort((left, right) => left.week.localeCompare(right.week))
    .map((entry) => {
      const maxWeeks = Math.max(0, Math.floor((Date.now() - new Date(`${entry.week}T00:00:00+09:00`).getTime()) / (7 * 86_400_000)));
      const weeks = Array.from({ length: Math.min(maxWeeks + 1, 12) }, (_, index) => entry.weeks[index] ?? 0);
      return { week: entry.week, size: entry.size, retained: weeks, retainedPct: weeks.map((value) => ratio(value, entry.size)) };
    });

  const r = retentionRows[0] ?? {};
  const f = funnelRows[0] ?? {};
  const signedUp = num(f.signed_up);
  const funnelSteps = [
    ["signed_up", "가입"],
    ["consented", "약관 동의"],
    ["onboarded", "설문 완료"],
    ["created_project", "작품 생성"],
    ["has_manuscript", "원고 작성·가져오기"],
    ["used_ai", "AI 기능 사용"],
    ["returned", "2일 이상 방문"],
    ["active_3_days", "3일 이상 방문"],
    ["exported", "내보내기"],
  ] as const;

  const writers = writingRows.map((row) => ({ added: num(row.added), removed: num(row.removed), days: num(row.days) }));
  const addedSorted = writers.map((row) => row.added).sort((left, right) => left - right);
  const median = addedSorted.length ? addedSorted[Math.floor(addedSorted.length / 2)] : 0;
  const buckets = [
    ["1천 자 미만", 0, 1_000],
    ["1천~5천", 1_000, 5_000],
    ["5천~2만", 5_000, 20_000],
    ["2만~5만", 20_000, 50_000],
    ["5만 이상", 50_000, Number.POSITIVE_INFINITY],
  ] as const;

  const activeBase = Math.max(num(s.active_in_window), 1);
  const groupBy = (rows: Row[], key: string) => {
    const out: Record<string, Array<{ value: string; count: number }>> = {};
    for (const row of rows) {
      const group = String(row[key]);
      (out[group] ??= []).push({ value: String(row.answer ?? row.value ?? "unknown"), count: num(row.users ?? row.actors) });
    }
    return out;
  };

  return {
    generatedAt: new Date().toISOString(),
    days,
    internalExcluded: internal.length,
    summary: {
      totalUsers: num(s.total_users),
      newUsers: num(s.new_users),
      dau: num(s.dau),
      wau: num(s.wau),
      mau,
      stickinessPct: ratio(num(s.dau), mau),
      activeInWindow: num(s.active_in_window),
      newProjects: num(s.new_projects),
      liveProjects: num(s.live_projects),
      charsAdded: num(s.chars_added),
      charsRemoved: num(s.chars_removed),
      writers: num(s.writers),
      aiRuns: num(s.ai_runs),
      activeHours: Number((num(s.active_seconds) / 3600).toFixed(1)),
      sessions: num(s.sessions),
      visitors: num(s.visitors),
      pageViews: num(s.page_views),
      feedback: num(s.feedback),
      events: num(s.events),
      nps: {
        responses: npsCount,
        score: npsCount ? Math.round(((num(nps.promoters) - num(nps.detractors)) / npsCount) * 100) : null,
        average: npsCount ? Number(num(nps.avg).toFixed(1)) : null,
        promoters: num(nps.promoters),
        detractors: num(nps.detractors),
      },
    },
    daily: dailyRows.map((row) => ({
      day: day(row.day),
      signups: num(row.signups),
      activeUsers: num(row.active_users),
      charsAdded: num(row.chars_added),
      aiRuns: num(row.ai_runs),
      projects: num(row.projects),
      sessions: num(row.sessions),
      visitors: num(row.visitors),
      pageViews: num(row.page_views),
    })),
    retention: {
      d1: { users: num(r.d1), base: num(r.d1_base), pct: ratio(num(r.d1), num(r.d1_base)) },
      d7: { users: num(r.d7), base: num(r.d7_base), pct: ratio(num(r.d7), num(r.d7_base)) },
      d30: { users: num(r.d30), base: num(r.d30_base), pct: ratio(num(r.d30), num(r.d30_base)) },
      returned: { users: num(r.returned), base: num(r.total), pct: ratio(num(r.returned), num(r.total)) },
    },
    cohorts,
    funnel: funnelSteps.map(([id, label]) => ({ id, label, users: num(f[id]), pct: ratio(num(f[id]), signedUp) })),
    features: featureRows.map((row) => ({
      name: String(row.name),
      events: num(row.events),
      actors: num(row.actors),
      projects: num(row.projects),
      adoptionPct: ratio(num(row.actors), activeBase),
    })),
    pages: pageRows.map((row) => ({
      path: str(row.path) ?? "—",
      views: num(row.views),
      visitors: num(row.visitors),
      avgVisibleSeconds: row.avg_visible_seconds == null ? null : Math.round(num(row.avg_visible_seconds)),
    })),
    clicks: clickRows.map((row) => ({
      control: str(row.control) ?? "—",
      area: str(row.area),
      path: str(row.path),
      clicks: num(row.clicks),
      actors: num(row.actors),
    })),
    acquisition: {
      sessions: sourceRows.map((row) => ({
        source: String(row.source),
        campaign: str(row.campaign),
        sessions: num(row.sessions),
        visitors: num(row.visitors),
        signedInVisitors: num(row.signed_in_visitors),
        conversionPct: ratio(num(row.signed_in_visitors), num(row.visitors)),
      })),
      firstTouchSignups: firstTouchRows.map((row) => ({ source: String(row.source), campaign: str(row.campaign), users: num(row.users) })),
    },
    persona: {
      completed: num(profileRows[0]?.completed),
      skipped: num(profileRows[0]?.skipped),
      answers: groupBy(personaRows, "question"),
    },
    devices: groupBy(deviceRows, "dimension"),
    writing: {
      writers: writers.length,
      totalAdded: writers.reduce((sum, row) => sum + row.added, 0),
      totalRemoved: writers.reduce((sum, row) => sum + row.removed, 0),
      averagePerWriter: writers.length ? Math.round(writers.reduce((sum, row) => sum + row.added, 0) / writers.length) : 0,
      medianPerWriter: median,
      averageWritingDays: writers.length ? Number((writers.reduce((sum, row) => sum + row.days, 0) / writers.length).toFixed(1)) : 0,
      buckets: buckets.map(([label, min, max]) => ({ label, writers: writers.filter((row) => row.added >= min && row.added < max).length })),
    },
    ai: aiRows.map((row) => ({
      task: String(row.task),
      runs: num(row.runs),
      users: num(row.users),
      fallbacks: num(row.fallbacks),
      costUsd: Number(num(row.cost_usd).toFixed(4)),
      avgLatencyMs: row.avg_latency_ms == null ? null : Math.round(num(row.avg_latency_ms)),
    })),
    feedback: feedbackRows.map((row) => ({
      id: String(row.id),
      at: iso(row.at),
      kind: String(row.kind),
      score: row.score == null ? null : num(row.score),
      message: str(row.message),
      path: str(row.path),
      contactOk: Boolean(row.contact_ok),
      status: String(row.status),
      projectId: str(row.project_id),
      author: str(row.display_name) || maskEmail(str(row.email), input.revealEmails) || "익명",
      email: row.contact_ok || input.revealEmails ? str(row.email) : maskEmail(str(row.email)),
    })),
    errors: errorRows.map((row) => ({
      message: str(row.message) ?? "—",
      file: str(row.file),
      path: str(row.path),
      events: num(row.events),
      actors: num(row.actors),
      lastAt: iso(row.last_at),
    })),
    failures: failedRows.map((row) => ({
      name: String(row.name),
      status: str(row.status),
      events: num(row.events),
      users: num(row.users),
      lastAt: iso(row.last_at),
    })),
    consents: consentRows.map((row) => ({
      type: String(row.consent_type),
      granted: num(row.granted),
      total: num(row.total),
      pct: ratio(num(row.granted), num(row.total)),
    })),
    vitals: vitalRows.map((row) => ({
      metric: String(row.metric),
      samples: num(row.samples),
      p75: row.p75 == null ? null : Number(num(row.p75).toFixed(row.metric === "CLS" ? 3 : 0)),
      goodPct: ratio(num(row.good), num(row.samples)),
    })),
  };
}

// --- CSV export ------------------------------------------------------------

export const GROWTH_EXPORT_DATASETS = ["users", "daily", "events", "writing", "feedback", "cohorts"] as const;
export type GrowthExportDataset = (typeof GROWTH_EXPORT_DATASETS)[number];

export function isGrowthExportDataset(value: unknown): value is GrowthExportDataset {
  return typeof value === "string" && (GROWTH_EXPORT_DATASETS as readonly string[]).includes(value);
}

function csvCell(value: unknown) {
  if (value == null) return "";
  let text = value instanceof Date ? value.toISOString()
    : typeof value === "object" ? JSON.stringify(value)
      : String(value);
  // Spreadsheet formula injection guard.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
}

export function toCsv(columns: string[], rows: Array<Record<string, unknown>>) {
  const lines = [columns.join(",")];
  for (const row of rows) lines.push(columns.map((column) => csvCell(row[column])).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

const MAX_EXPORT_ROWS = 100_000;

export async function exportGrowthDataset(dataset: GrowthExportDataset, input: { days?: number; includeInternal?: boolean; revealEmails?: boolean } = {}) {
  const days = clampDays(input.days, 90);
  const internal = await internalSubjects(input.includeInternal);
  const p = [internal, days];

  if (dataset === "daily" || dataset === "cohorts") {
    const report = await readAdminGrowth({ days, includeInternal: input.includeInternal });
    if (dataset === "daily") {
      const columns = ["day", "signups", "activeUsers", "sessions", "visitors", "pageViews", "projects", "charsAdded", "aiRuns"];
      return { columns, rows: report.daily as Array<Record<string, unknown>> };
    }
    const maxWeeks = Math.max(0, ...report.cohorts.map((cohort) => cohort.retained.length));
    const columns = ["week", "size", ...Array.from({ length: maxWeeks }, (_, index) => `week${index}_pct`)];
    const rows = report.cohorts.map((cohort) => ({
      week: cohort.week,
      size: cohort.size,
      ...Object.fromEntries(cohort.retainedPct.map((value, index) => [`week${index}_pct`, value])),
    }));
    return { columns, rows };
  }

  if (dataset === "users") {
    const rows = await q("export users", `WITH ${ACTIVITY_CTE}
      SELECT u.id::text AS user_id, u.provider_subject AS external_id, u.email, u.display_name,
        u.created_at AS signed_up_at, u.last_login_at,
        (SELECT COUNT(DISTINCT a.day) FROM activity a WHERE a.user_id = u.provider_subject) AS active_days,
        (SELECT MAX(a.day) FROM activity a WHERE a.user_id = u.provider_subject) AS last_active_day,
        (SELECT COUNT(*) FROM atlas_projects pr WHERE pr.created_by = u.id) AS projects,
        (SELECT COALESCE(SUM(w.chars_added), 0) FROM atlas_writing_daily w WHERE w.user_id = u.provider_subject) AS chars_added,
        (SELECT COALESCE(SUM(w.chars_removed), 0) FROM atlas_writing_daily w WHERE w.user_id = u.provider_subject) AS chars_removed,
        (SELECT COALESCE(SUM(d.active_seconds), 0) FROM atlas_user_daily_activity d WHERE d.user_id = u.provider_subject) AS active_seconds,
        (SELECT COUNT(*) FROM atlas_ops_events o WHERE o.actor_user_id = u.provider_subject AND o.type = 'llm.run') AS ai_runs,
        (SELECT COUNT(*) FROM atlas_product_events e WHERE e.user_id = u.provider_subject) AS events,
        pf.writer_stage, pf.experience, pf.weekly_hours, pf.primary_goal, pf.heard_from,
        array_to_string(pf.genres, '|') AS genres, array_to_string(pf.platforms, '|') AS platforms,
        array_to_string(pf.tools, '|') AS tools, pf.onboarding_completed_at,
        attr.first_touch->>'utm_source' AS first_utm_source, attr.first_touch->>'utm_medium' AS first_utm_medium,
        attr.first_touch->>'utm_campaign' AS first_utm_campaign, attr.first_touch->>'referrer_host' AS first_referrer,
        attr.first_touch->>'landing_path' AS first_landing_path, attr.first_seen_at,
        (SELECT c.granted FROM atlas_user_consent_current c WHERE c.user_id = u.provider_subject AND c.consent_type = 'ai_content') AS consent_ai_content,
        (SELECT c.granted FROM atlas_user_consent_current c WHERE c.user_id = u.provider_subject AND c.consent_type = 'research_contact') AS consent_research_contact,
        (SELECT c.granted FROM atlas_user_consent_current c WHERE c.user_id = u.provider_subject AND c.consent_type = 'marketing') AS consent_marketing,
        (SELECT f.score FROM atlas_feedback f WHERE f.user_id = u.provider_subject AND f.kind = 'nps' ORDER BY f.at DESC LIMIT 1) AS last_nps,
        (SELECT COUNT(*) FROM atlas_feedback f WHERE f.user_id = u.provider_subject AND f.kind <> 'nps') AS feedback_count
      FROM atlas_users u
      LEFT JOIN atlas_user_profiles pf ON pf.user_id = u.provider_subject
      LEFT JOIN atlas_user_attribution attr ON attr.user_id = u.provider_subject
      WHERE ${ext("u.provider_subject")}
      ORDER BY u.created_at`, [internal]);
    const masked = rows.map((row) => {
      // Contact details only for people who agreed to be contacted, unless explicitly revealed.
      const contactable = row.consent_research_contact === true || row.consent_marketing === true;
      return { ...row, email: input.revealEmails || contactable ? row.email : maskEmail(str(row.email)) };
    });
    return { columns: Object.keys(masked[0] ?? { user_id: "" }), rows: masked };
  }

  if (dataset === "events") {
    const rows = await q("export events", `SELECT id, at, name, source, user_id, anonymous_id, session_id, project_id, chapter_id, path, props, context
      FROM atlas_product_events WHERE at >= ${SINCE} AND ${ext("user_id")}
      ORDER BY at LIMIT ${MAX_EXPORT_ROWS}`, p);
    return { columns: ["id", "at", "name", "source", "user_id", "anonymous_id", "session_id", "project_id", "chapter_id", "path", "props", "context"], rows };
  }

  if (dataset === "writing") {
    const rows = await q("export writing", `SELECT day, user_id, project_id, chars_added, chars_removed, save_count,
        array_length(chapters_touched, 1) AS chapters_touched, first_at, last_at
      FROM atlas_writing_daily WHERE ${ext("user_id")} AND day >= ${SINCE_DAY}
      ORDER BY day, user_id LIMIT ${MAX_EXPORT_ROWS}`, p);
    return { columns: ["day", "user_id", "project_id", "chars_added", "chars_removed", "save_count", "chapters_touched", "first_at", "last_at"], rows };
  }

  const rows = await q("export feedback", `SELECT f.id, f.at, f.kind, f.score, f.message, f.path, f.project_id, f.contact_ok, f.status,
      f.user_id, u.email, u.display_name, f.context
    FROM atlas_feedback f LEFT JOIN atlas_users u ON u.provider_subject = f.user_id
    WHERE f.at >= ${SINCE} AND ${ext("f.user_id")}
    ORDER BY f.at DESC LIMIT ${MAX_EXPORT_ROWS}`, p);
  return {
    columns: ["id", "at", "kind", "score", "message", "path", "project_id", "contact_ok", "status", "user_id", "email", "display_name", "context"],
    rows: rows.map((row) => ({ ...row, email: input.revealEmails || row.contact_ok ? row.email : maskEmail(str(row.email)) })),
  };
}

export async function updateFeedbackStatus(id: string, status: string) {
  if (!/^\d+$/.test(id) || !["new", "triaged", "done"].includes(status)) throw new Error("invalid feedback update");
  const result = await adminQuery(`UPDATE atlas_feedback SET status = $2 WHERE id = $1::bigint RETURNING id, status`, [id, status]);
  return result.rows[0] ?? null;
}
