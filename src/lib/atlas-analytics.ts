// First-party product analytics: behavioural events, daily activity, writing
// volume, consent, onboarding persona, attribution and feedback.
//
// Rules: never store manuscript or prompt text here (that is atlas_llm_traces'
// job, under its own retention). Event props are flat, short and typed; anything
// else is dropped. Recording never throws into the request path.

import {
  ATLAS_POLICY_VERSION,
  CONSENT_TYPES,
  LLM_TRACE_BASE_RETENTION_DAYS,
  LLM_TRACE_CONSENTED_RETENTION_DAYS,
  ONBOARDING_QUESTIONS,
  REQUIRED_CONSENTS,
  isConsentType,
  surveyOptionAllowed,
  type ConsentType,
} from "./atlas-policy";

export const ANALYTICS_ANON_COOKIE = "atlas_aid";
export const ANALYTICS_SESSION_COOKIE = "atlas_sid";
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const EVENT_NAME = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}$/;
const PROP_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const MAX_PROPS = 30;
const MAX_STRING = 120;
const MAX_ARRAY = 20;

type Primitive = string | number | boolean;
export type EventProps = Record<string, Primitive | Primitive[]>;

export type ProductEventInput = {
  name: string;
  source?: "server" | "client";
  userId?: string | null;
  anonymousId?: string | null;
  sessionId?: string | null;
  projectId?: string | null;
  chapterId?: string | null;
  path?: string | null;
  props?: unknown;
  context?: unknown;
  at?: string;
};

export type StoredProductEvent = {
  at: string;
  name: string;
  source: "server" | "client";
  userId: string | null;
  anonymousId: string | null;
  sessionId: string | null;
  projectId: string | null;
  chapterId: string | null;
  path: string | null;
  props: EventProps;
  context: EventProps;
};

// --- Database --------------------------------------------------------------

type Query = (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
let queryOverride: Query | undefined;
let cachedPool: import("pg").Pool | undefined;

export function setAnalyticsQueryForTests(query?: Query) {
  queryOverride = query;
}

function hasPostgres() {
  return Boolean(queryOverride) || Boolean(process.env.DATABASE_URL?.trim());
}

async function query(text: string, values: unknown[] = []) {
  if (queryOverride) return queryOverride(text, values);
  if (!cachedPool) {
    const { Pool } = await import("pg");
    cachedPool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  return cachedPool.query(text, values) as unknown as Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
}

function warn(scope: string, error: unknown) {
  console.error(`[atlas-analytics] ${scope}`, error instanceof Error ? error.message : error);
}

// In-memory fallback for local runs and tests without PostgreSQL.
const memory = {
  events: [] as StoredProductEvent[],
  consents: [] as Array<{ userId: string; type: ConsentType; granted: boolean; version: string; at: string; source: string }>,
  profiles: new Map<string, Record<string, unknown>>(),
  attribution: new Map<string, Record<string, unknown>>(),
  feedback: [] as Array<Record<string, unknown>>,
  daily: new Map<string, { eventCount: number; activeSeconds: number; charsAdded: number; charsRemoved: number; aiRuns: number }>(),
  writing: new Map<string, { charsAdded: number; charsRemoved: number; saveCount: number }>(),
};

export function resetAnalyticsForTests() {
  memory.events.length = 0;
  memory.consents.length = 0;
  memory.profiles.clear();
  memory.attribution.clear();
  memory.feedback.length = 0;
  memory.daily.clear();
  memory.writing.clear();
  lastTracePurge = 0;
}

export function listMemoryProductEvents() {
  return [...memory.events];
}

export function memoryDailyActivity() {
  return new Map(memory.daily);
}

export function seedMemoryActiveDaysForTests(userId: string, days: string[]) {
  for (const day of days) {
    memory.daily.set(`${userId}:${day}`, { eventCount: 1, activeSeconds: 0, charsAdded: 0, charsRemoved: 0, aiRuns: 0 });
  }
}

export function memoryWritingDaily() {
  return new Map(memory.writing);
}

// --- Sanitising ------------------------------------------------------------

function cleanString(value: string, max = MAX_STRING): string | null {
  const flat = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length > max ? flat.slice(0, max) : flat;
}

function cleanPrimitive(value: unknown): Primitive | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? Number(value.toFixed(6)) : null;
  if (typeof value === "string") return cleanString(value);
  return null;
}

/** Flat, typed, short props only. Invalid keys and values are dropped, never thrown. */
export function sanitizeProps(raw: unknown): EventProps {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: EventProps = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_PROPS) break;
    if (!PROP_KEY.test(key) || value == null) continue;
    if (Array.isArray(value)) {
      const items = value.slice(0, MAX_ARRAY).map(cleanPrimitive).filter((item): item is Primitive => item !== null);
      if (items.length) { out[key] = items; count += 1; }
      continue;
    }
    const cleaned = cleanPrimitive(value);
    if (cleaned !== null) { out[key] = cleaned; count += 1; }
  }
  return out;
}

export function isValidEventName(name: unknown): name is string {
  return typeof name === "string" && name.length <= 64 && EVENT_NAME.test(name);
}

export function cleanId(value: unknown): string | null {
  return typeof value === "string" && ID_PATTERN.test(value) ? value : null;
}

function cleanOptionalId(value: unknown, max = 80): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[\s<>'"\\]/.test(trimmed)) return null;
  return trimmed;
}

function cleanPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.split("?")[0].split("#")[0];
  return path.startsWith("/") ? path.slice(0, 200) : null;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function analyticsIdsFromRequest(request: Request) {
  return {
    anonymousId: cleanId(readCookie(request, ANALYTICS_ANON_COOKIE)),
    sessionId: cleanId(readCookie(request, ANALYTICS_SESSION_COOKIE)),
  };
}

/** Coarse device facts from the User-Agent; the raw string is never stored. */
export function parseUserAgent(ua: string | null | undefined) {
  const value = ua || "";
  const browser = /Edg\//.test(value) ? "edge"
    : /Whale\//.test(value) ? "whale"
      : /SamsungBrowser\//.test(value) ? "samsung"
        : /Firefox\//.test(value) ? "firefox"
          : /Chrome\//.test(value) ? "chrome"
            : /Safari\//.test(value) ? "safari"
              : value ? "other" : "unknown";
  const os = /iPhone|iPad|iPod/.test(value) ? "ios"
    : /Android/.test(value) ? "android"
      : /Mac OS X|Macintosh/.test(value) ? "macos"
        : /Windows/.test(value) ? "windows"
          : /CrOS/.test(value) ? "chromeos"
            : /Linux/.test(value) ? "linux"
              : value ? "other" : "unknown";
  const device = /iPad|Tablet/.test(value) ? "tablet"
    : /Mobi|iPhone|Android.*Mobile/.test(value) ? "mobile"
      : /bot|crawl|spider|headless/i.test(value) ? "bot"
        : value ? "desktop" : "unknown";
  return { browser, os, device };
}

export function requestContext(request: Request): EventProps {
  const ua = parseUserAgent(request.headers.get("user-agent"));
  const language = cleanString(request.headers.get("accept-language")?.split(",")[0] || "", 16);
  return sanitizeProps({ ...ua, ...(language ? { language } : {}) });
}

export function buildProductEvent(input: ProductEventInput): StoredProductEvent | null {
  if (!isValidEventName(input.name)) return null;
  return {
    at: input.at && !Number.isNaN(Date.parse(input.at)) ? new Date(input.at).toISOString() : new Date().toISOString(),
    name: input.name,
    source: input.source === "client" ? "client" : "server",
    userId: cleanOptionalId(input.userId, 128),
    anonymousId: cleanId(input.anonymousId),
    sessionId: cleanId(input.sessionId),
    projectId: cleanOptionalId(input.projectId),
    chapterId: cleanOptionalId(input.chapterId),
    path: cleanPath(input.path),
    props: sanitizeProps(input.props),
    context: sanitizeProps(input.context),
  };
}

// --- Daily activity --------------------------------------------------------

const SEOUL_DAY = `(NOW() AT TIME ZONE 'Asia/Seoul')::date`;

function seoulDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(date);
}

type DailyDelta = { events?: number; activeSeconds?: number; charsAdded?: number; charsRemoved?: number; aiRuns?: number };

export async function touchDailyActivity(userId: string | null | undefined, delta: DailyDelta = { events: 1 }) {
  const user = cleanOptionalId(userId, 128);
  if (!user) return;
  const values = {
    events: Math.max(0, Math.round(delta.events ?? 0)),
    activeSeconds: Math.max(0, Math.min(3600, Math.round(delta.activeSeconds ?? 0))),
    charsAdded: Math.max(0, Math.round(delta.charsAdded ?? 0)),
    charsRemoved: Math.max(0, Math.round(delta.charsRemoved ?? 0)),
    aiRuns: Math.max(0, Math.round(delta.aiRuns ?? 0)),
  };
  if (!hasPostgres()) {
    const key = `${user}:${seoulDay()}`;
    const row = memory.daily.get(key) ?? { eventCount: 0, activeSeconds: 0, charsAdded: 0, charsRemoved: 0, aiRuns: 0 };
    row.eventCount += values.events;
    row.activeSeconds += values.activeSeconds;
    row.charsAdded += values.charsAdded;
    row.charsRemoved += values.charsRemoved;
    row.aiRuns += values.aiRuns;
    memory.daily.set(key, row);
    return;
  }
  try {
    await query(
      `INSERT INTO atlas_user_daily_activity (user_id, day, event_count, active_seconds, chars_added, chars_removed, ai_runs)
       VALUES ($1, ${SEOUL_DAY}, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, day) DO UPDATE SET
         last_at = NOW(),
         event_count = atlas_user_daily_activity.event_count + EXCLUDED.event_count,
         active_seconds = atlas_user_daily_activity.active_seconds + EXCLUDED.active_seconds,
         chars_added = atlas_user_daily_activity.chars_added + EXCLUDED.chars_added,
         chars_removed = atlas_user_daily_activity.chars_removed + EXCLUDED.chars_removed,
         ai_runs = atlas_user_daily_activity.ai_runs + EXCLUDED.ai_runs`,
      [user, values.events, values.activeSeconds, values.charsAdded, values.charsRemoved, values.aiRuns],
    );
  } catch (error) {
    warn("daily activity", error);
  }
}

// --- Events ----------------------------------------------------------------

async function insertEvents(events: StoredProductEvent[]) {
  if (!events.length) return;
  if (!hasPostgres()) {
    memory.events.push(...events);
    if (memory.events.length > 5000) memory.events.splice(0, memory.events.length - 5000);
    return;
  }
  const values: unknown[] = [];
  const rows = events.map((event, index) => {
    const base = index * 11;
    values.push(event.at, event.name, event.source, event.userId, event.anonymousId, event.sessionId,
      event.projectId, event.chapterId, event.path, JSON.stringify(event.props), JSON.stringify(event.context));
    return `($${base + 1}::timestamptz, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}::jsonb, $${base + 11}::jsonb)`;
  });
  await query(
    `INSERT INTO atlas_product_events
       (at, name, source, user_id, anonymous_id, session_id, project_id, chapter_id, path, props, context)
     VALUES ${rows.join(", ")}`,
    values,
  );
}

export async function recordProductEvents(inputs: ProductEventInput[]): Promise<number> {
  const events = inputs.map(buildProductEvent).filter((event): event is StoredProductEvent => Boolean(event));
  try {
    await insertEvents(events);
  } catch (error) {
    warn("insert events", error);
    return 0;
  }
  const perUser = new Map<string, number>();
  for (const event of events) {
    if (event.userId) perUser.set(event.userId, (perUser.get(event.userId) ?? 0) + 1);
  }
  await Promise.all([...perUser].map(([userId, count]) => touchDailyActivity(userId, { events: count })));
  return events.length;
}

export async function recordProductEvent(input: ProductEventInput): Promise<StoredProductEvent | null> {
  const event = buildProductEvent(input);
  if (!event) return null;
  const written = await recordProductEvents([input]);
  return written ? event : null;
}

/**
 * Server-side event tied to an API request. Reads the analytics cookies and
 * coarse device context from the request. Fire-and-forget safe.
 */
export async function trackServerEvent(
  request: Request,
  name: string,
  input: { userId?: string | null; projectId?: string | null; chapterId?: string | null; props?: Record<string, unknown> } = {},
) {
  try {
    const ids = analyticsIdsFromRequest(request);
    let path: string | null = null;
    try { path = new URL(request.url).pathname; } catch { /* ignore */ }
    return await recordProductEvent({
      name,
      source: "server",
      userId: input.userId,
      projectId: input.projectId,
      chapterId: input.chapterId,
      props: input.props,
      context: requestContext(request),
      path,
      ...ids,
    });
  } catch (error) {
    warn("track server event", error);
    return null;
  }
}

// --- Writing volume --------------------------------------------------------

/** Characters inserted / deleted between two versions (common prefix/suffix diff). */
export function textDelta(before: string, after: string) {
  const left = before || "";
  const right = after || "";
  let prefix = 0;
  const max = Math.min(left.length, right.length);
  while (prefix < max && left.charCodeAt(prefix) === right.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (
    suffix < max - prefix
    && left.charCodeAt(left.length - 1 - suffix) === right.charCodeAt(right.length - 1 - suffix)
  ) suffix += 1;
  return { added: right.length - prefix - suffix, removed: left.length - prefix - suffix };
}

export async function recordWritingDelta(input: {
  userId?: string | null;
  projectId: string;
  chapterId: string;
  before: string;
  after: string;
}) {
  const user = cleanOptionalId(input.userId, 128);
  const project = cleanOptionalId(input.projectId);
  if (!user || !project) return;
  const { added, removed } = textDelta(input.before, input.after);
  if (!hasPostgres()) {
    const key = `${user}:${project}:${seoulDay()}`;
    const row = memory.writing.get(key) ?? { charsAdded: 0, charsRemoved: 0, saveCount: 0 };
    row.charsAdded += added;
    row.charsRemoved += removed;
    row.saveCount += 1;
    memory.writing.set(key, row);
    await touchDailyActivity(user, { charsAdded: added, charsRemoved: removed });
    return;
  }
  try {
    await query(
      `INSERT INTO atlas_writing_daily (user_id, project_id, day, chars_added, chars_removed, save_count, chapters_touched)
       VALUES ($1, $2, ${SEOUL_DAY}, $3, $4, 1, ARRAY[$5]::text[])
       ON CONFLICT (user_id, project_id, day) DO UPDATE SET
         last_at = NOW(),
         chars_added = atlas_writing_daily.chars_added + EXCLUDED.chars_added,
         chars_removed = atlas_writing_daily.chars_removed + EXCLUDED.chars_removed,
         save_count = atlas_writing_daily.save_count + 1,
         chapters_touched = CASE WHEN $5 = ANY(atlas_writing_daily.chapters_touched)
           THEN atlas_writing_daily.chapters_touched
           ELSE array_append(atlas_writing_daily.chapters_touched, $5) END`,
      [user, project, added, removed, input.chapterId.slice(0, 80)],
    );
  } catch (error) {
    warn("writing delta", error);
  }
  await touchDailyActivity(user, { charsAdded: added, charsRemoved: removed });
}

// --- Consent ---------------------------------------------------------------

export type ConsentState = {
  version: string;
  current: Partial<Record<ConsentType, { granted: boolean; version: string; at: string }>>;
  missingRequired: ConsentType[];
  needsConsent: boolean;
};

export async function getConsentState(userId: string): Promise<ConsentState> {
  const current: ConsentState["current"] = {};
  if (!hasPostgres()) {
    for (const row of memory.consents.filter((item) => item.userId === userId)) {
      current[row.type] = { granted: row.granted, version: row.version, at: row.at };
    }
  } else {
    try {
      const result = await query(
        `SELECT consent_type, granted, policy_version, at FROM atlas_user_consent_current WHERE user_id = $1`,
        [userId],
      );
      for (const row of result.rows) {
        if (!isConsentType(row.consent_type)) continue;
        current[row.consent_type] = {
          granted: Boolean(row.granted),
          version: String(row.policy_version),
          at: new Date(String(row.at)).toISOString(),
        };
      }
    } catch (error) {
      warn("consent state", error);
    }
  }
  const missingRequired = REQUIRED_CONSENTS.filter((type) => {
    const item = current[type];
    return !item || !item.granted || item.version !== ATLAS_POLICY_VERSION;
  });
  return { version: ATLAS_POLICY_VERSION, current, missingRequired, needsConsent: missingRequired.length > 0 };
}

export async function saveConsents(userId: string, decisions: Record<string, unknown>, source = "consent_gate") {
  const rows = CONSENT_TYPES
    .filter((type) => typeof decisions[type] === "boolean")
    .map((type) => ({ type, granted: decisions[type] as boolean }));
  for (const required of REQUIRED_CONSENTS) {
    const row = rows.find((item) => item.type === required);
    if (row && !row.granted) throw new Error("필수 항목에 동의해야 이용할 수 있습니다.");
  }
  const cleanSource = cleanString(source, 40) || "consent_gate";
  if (!hasPostgres()) {
    const at = new Date().toISOString();
    for (const row of rows) memory.consents.push({ userId, type: row.type, granted: row.granted, version: ATLAS_POLICY_VERSION, at, source: cleanSource });
  } else if (rows.length) {
    const values: unknown[] = [];
    const tuples = rows.map((row, index) => {
      values.push(userId, row.type, row.granted, ATLAS_POLICY_VERSION, cleanSource);
      const base = index * 5;
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`;
    });
    await query(
      `INSERT INTO atlas_user_consents (user_id, consent_type, granted, policy_version, source) VALUES ${tuples.join(", ")}`,
      values,
    );
  }
  return getConsentState(userId);
}

// --- Onboarding profile ----------------------------------------------------

export type WriterProfile = {
  writerStage: string | null;
  experience: string | null;
  weeklyHours: string | null;
  primaryGoal: string | null;
  heardFrom: string | null;
  genres: string[];
  platforms: string[];
  tools: string[];
  completedAt: string | null;
  skippedAt: string | null;
};

const EMPTY_PROFILE: WriterProfile = {
  writerStage: null, experience: null, weeklyHours: null, primaryGoal: null, heardFrom: null,
  genres: [], platforms: [], tools: [], completedAt: null, skippedAt: null,
};

function pickSingle(answers: Record<string, unknown>, id: string): string | null {
  const value = answers[id];
  return typeof value === "string" && surveyOptionAllowed(id, value) ? value : null;
}

function pickMany(answers: Record<string, unknown>, id: string): string[] {
  const value = answers[id];
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((item): item is string => typeof item === "string" && surveyOptionAllowed(id, item)))).slice(0, 12);
}

export function normalizeSurveyAnswers(answers: Record<string, unknown>) {
  return {
    writerStage: pickSingle(answers, "writer_stage"),
    experience: pickSingle(answers, "experience"),
    weeklyHours: pickSingle(answers, "weekly_hours"),
    primaryGoal: pickSingle(answers, "primary_goal"),
    heardFrom: pickSingle(answers, "heard_from"),
    genres: pickMany(answers, "genres"),
    platforms: pickMany(answers, "platforms"),
    tools: pickMany(answers, "tools"),
  };
}

export async function getWriterProfile(userId: string): Promise<WriterProfile> {
  if (!hasPostgres()) return (memory.profiles.get(userId) as WriterProfile | undefined) ?? EMPTY_PROFILE;
  try {
    const result = await query(
      `SELECT writer_stage, experience, weekly_hours, primary_goal, heard_from, genres, platforms, tools,
              onboarding_completed_at, onboarding_skipped_at
       FROM atlas_user_profiles WHERE user_id = $1`,
      [userId],
    );
    const row = result.rows[0];
    if (!row) return EMPTY_PROFILE;
    const iso = (value: unknown) => (value ? new Date(String(value)).toISOString() : null);
    return {
      writerStage: (row.writer_stage as string) ?? null,
      experience: (row.experience as string) ?? null,
      weeklyHours: (row.weekly_hours as string) ?? null,
      primaryGoal: (row.primary_goal as string) ?? null,
      heardFrom: (row.heard_from as string) ?? null,
      genres: (row.genres as string[]) ?? [],
      platforms: (row.platforms as string[]) ?? [],
      tools: (row.tools as string[]) ?? [],
      completedAt: iso(row.onboarding_completed_at),
      skippedAt: iso(row.onboarding_skipped_at),
    };
  } catch (error) {
    warn("profile read", error);
    return EMPTY_PROFILE;
  }
}

export async function saveWriterProfile(userId: string, answers: Record<string, unknown>, options: { skipped?: boolean } = {}) {
  const normalized = normalizeSurveyAnswers(answers);
  if (!hasPostgres()) {
    const now = new Date().toISOString();
    const previous = (memory.profiles.get(userId) as WriterProfile | undefined) ?? EMPTY_PROFILE;
    memory.profiles.set(userId, {
      ...previous,
      ...(options.skipped ? {} : normalized),
      completedAt: options.skipped ? previous.completedAt : now,
      skippedAt: options.skipped ? now : previous.skippedAt,
    });
    return getWriterProfile(userId);
  }
  if (options.skipped) {
    await query(
      `INSERT INTO atlas_user_profiles (user_id, onboarding_skipped_at) VALUES ($1, NOW())
       ON CONFLICT (user_id) DO UPDATE SET onboarding_skipped_at = NOW(), updated_at = NOW()`,
      [userId],
    );
  } else {
    await query(
      `INSERT INTO atlas_user_profiles
         (user_id, writer_stage, experience, weekly_hours, primary_goal, heard_from, genres, platforms, tools, onboarding_completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8::text[], $9::text[], NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         writer_stage = EXCLUDED.writer_stage, experience = EXCLUDED.experience,
         weekly_hours = EXCLUDED.weekly_hours, primary_goal = EXCLUDED.primary_goal,
         heard_from = EXCLUDED.heard_from, genres = EXCLUDED.genres, platforms = EXCLUDED.platforms,
         tools = EXCLUDED.tools,
         onboarding_completed_at = COALESCE(atlas_user_profiles.onboarding_completed_at, NOW()),
         updated_at = NOW()`,
      [userId, normalized.writerStage, normalized.experience, normalized.weeklyHours, normalized.primaryGoal,
        normalized.heardFrom, normalized.genres, normalized.platforms, normalized.tools],
    );
  }
  return getWriterProfile(userId);
}

export const ONBOARDING_QUESTION_IDS = ONBOARDING_QUESTIONS.map((question) => question.id);

// --- Attribution -----------------------------------------------------------

const TOUCH_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "referrer_host", "landing_path", "ref", "at"];

export function sanitizeTouch(raw: unknown): EventProps {
  if (!raw || typeof raw !== "object") return {};
  const picked: Record<string, unknown> = {};
  for (const key of TOUCH_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === "string") picked[key] = key === "landing_path" ? cleanPath(value) : value;
  }
  return sanitizeProps(picked);
}

export async function linkAttribution(userId: string, input: { anonymousId?: unknown; firstTouch?: unknown; lastTouch?: unknown; firstSeenAt?: unknown }) {
  const anonymousId = cleanId(input.anonymousId);
  const firstTouch = sanitizeTouch(input.firstTouch);
  const lastTouch = sanitizeTouch(input.lastTouch);
  const firstSeen = typeof input.firstSeenAt === "string" && !Number.isNaN(Date.parse(input.firstSeenAt))
    ? new Date(input.firstSeenAt).toISOString()
    : null;
  if (!hasPostgres()) {
    const previous = memory.attribution.get(userId);
    memory.attribution.set(userId, {
      anonymousId: previous?.anonymousId ?? anonymousId,
      firstTouch: previous?.firstTouch ?? firstTouch,
      lastTouch,
      firstSeenAt: previous?.firstSeenAt ?? firstSeen,
    });
    return memory.attribution.get(userId);
  }
  await query(
    `INSERT INTO atlas_user_attribution (user_id, anonymous_id, first_touch, last_touch, first_seen_at)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::timestamptz)
     ON CONFLICT (user_id) DO UPDATE SET
       anonymous_id = COALESCE(atlas_user_attribution.anonymous_id, EXCLUDED.anonymous_id),
       first_touch = CASE WHEN atlas_user_attribution.first_touch = '{}'::jsonb
         THEN EXCLUDED.first_touch ELSE atlas_user_attribution.first_touch END,
       last_touch = EXCLUDED.last_touch,
       first_seen_at = LEAST(atlas_user_attribution.first_seen_at, EXCLUDED.first_seen_at),
       linked_at = NOW()`,
    [userId, anonymousId, JSON.stringify(firstTouch), JSON.stringify(lastTouch), firstSeen],
  );
  // Pre-login events from this browser now belong to the account.
  if (anonymousId) {
    await query(
      `UPDATE atlas_product_events SET user_id = $1
       WHERE anonymous_id = $2 AND user_id IS NULL AND at > NOW() - INTERVAL '90 days'`,
      [userId, anonymousId],
    ).catch((error) => warn("link anonymous events", error));
  }
  return { anonymousId, firstTouch, lastTouch };
}

// --- Feedback --------------------------------------------------------------

export const FEEDBACK_KINDS = ["bug", "idea", "praise", "question", "other", "nps"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export async function saveFeedback(input: {
  userId?: string | null;
  anonymousId?: string | null;
  projectId?: unknown;
  kind: unknown;
  score?: unknown;
  message?: unknown;
  path?: unknown;
  contactOk?: unknown;
  context?: unknown;
}) {
  if (typeof input.kind !== "string" || !(FEEDBACK_KINDS as readonly string[]).includes(input.kind)) {
    throw new Error("의견 종류를 골라 주세요.");
  }
  const kind = input.kind as FeedbackKind;
  const score = typeof input.score === "number" && Number.isInteger(input.score) && input.score >= 0 && input.score <= 10
    ? input.score
    : null;
  const message = typeof input.message === "string" ? input.message.trim().slice(0, 4000) : "";
  if (kind === "nps" && score === null) throw new Error("점수를 골라 주세요.");
  if (kind !== "nps" && message.length < 2) throw new Error("내용을 두 글자 이상 적어 주세요.");
  const row = {
    userId: cleanOptionalId(input.userId, 128),
    anonymousId: cleanId(input.anonymousId),
    projectId: cleanOptionalId(input.projectId),
    kind,
    score,
    message: message || null,
    path: cleanPath(input.path),
    contactOk: input.contactOk === true,
    context: sanitizeProps(input.context),
  };
  if (!hasPostgres()) {
    memory.feedback.push({ ...row, at: new Date().toISOString() });
    return row;
  }
  await query(
    `INSERT INTO atlas_feedback (user_id, anonymous_id, project_id, kind, score, message, path, contact_ok, context)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
    [row.userId, row.anonymousId, row.projectId, row.kind, row.score, row.message, row.path, row.contactOk, JSON.stringify(row.context)],
  );
  return row;
}

/** Ask for an NPS score once a writer has used Atlas on 3+ days, at most every 90 days (30 after dismissing). */
export async function npsDue(userId: string): Promise<boolean> {
  if (!hasPostgres()) {
    const activeDays = [...memory.daily.keys()].filter((key) => key.startsWith(`${userId}:`)).length;
    const answered = memory.feedback.some((item) => item.userId === userId && item.kind === "nps");
    return activeDays >= 3 && !answered;
  }
  try {
    const result = await query(
      `SELECT
         (SELECT COUNT(*) FROM atlas_user_daily_activity WHERE user_id = $1) AS active_days,
         (SELECT COUNT(*) FROM atlas_feedback WHERE user_id = $1 AND kind = 'nps' AND at > NOW() - INTERVAL '90 days') AS recent_nps,
         (SELECT COUNT(*) FROM atlas_product_events WHERE user_id = $1 AND name = 'feedback.nps_dismissed' AND at > NOW() - INTERVAL '30 days') AS dismissed`,
      [userId],
    );
    const row = result.rows[0] ?? {};
    return Number(row.active_days) >= 3 && Number(row.recent_nps) === 0 && Number(row.dismissed) === 0;
  } catch (error) {
    warn("nps due", error);
    return false;
  }
}

// --- LLM trace retention ---------------------------------------------------

let lastTracePurge = 0;
const TRACE_PURGE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Prompt traces carry manuscript text. Everyone's are deleted after the base
 * window; with `ai_content` consent they are kept up to the consented window.
 */
export async function purgeExpiredLlmTraces(options: { force?: boolean } = {}) {
  if (!hasPostgres()) return { deleted: 0 };
  const now = Date.now();
  if (!options.force && now - lastTracePurge < TRACE_PURGE_INTERVAL_MS) return { deleted: 0, skipped: true };
  lastTracePurge = now;
  try {
    const result = await query(
      `DELETE FROM atlas_llm_traces t
       WHERE t.at < NOW() - make_interval(days => $2::int)
          OR (t.at < NOW() - make_interval(days => $1::int)
              AND NOT EXISTS (
                SELECT 1 FROM atlas_user_consent_current c
                WHERE c.user_id = t.actor_user_id AND c.consent_type = 'ai_content' AND c.granted
              ))`,
      [LLM_TRACE_BASE_RETENTION_DAYS, LLM_TRACE_CONSENTED_RETENTION_DAYS],
    );
    return { deleted: result.rowCount ?? 0 };
  } catch (error) {
    warn("trace purge", error);
    return { deleted: 0 };
  }
}
