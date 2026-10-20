import { NextResponse } from "next/server";
import { atlasAuthMode, authenticateAtlasSessionRequest } from "@/lib/atlas-auth";
import { guardAtlas2MutationOrigin } from "@/lib/atlas2/access";
import {
  analyticsIdsFromRequest,
  cleanId,
  isValidEventName,
  recordProductEvents,
  requestContext,
  sanitizeProps,
  touchDailyActivity,
  type ProductEventInput,
} from "@/lib/atlas-analytics";

/** Client events may only use these namespaces; server-owned names cannot be spoofed. */
export const CLIENT_EVENT_PREFIXES = [
  "page", "session", "ui", "client", "perf", "editor", "onboarding", "consent", "feedback",
  "landing", "nav", "studio", "inbox", "bible", "import", "export", "ask", "assist", "settings", "auth_ui",
];

const MAX_BODY_BYTES = 64 * 1024;
const MAX_EVENTS = 50;
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 120;
const buckets = new Map<string, { start: number; count: number }>();

export function resetEventRateLimitForTests() {
  buckets.clear();
}

function rateLimited(key: string) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.start > WINDOW_MS) {
    buckets.set(key, { start: now, count: 1 });
    if (buckets.size > 20_000) {
      for (const [entry, value] of buckets) if (now - value.start > WINDOW_MS) buckets.delete(entry);
    }
    return false;
  }
  bucket.count += 1;
  return bucket.count > MAX_REQUESTS_PER_WINDOW;
}

function clientEventAllowed(name: string) {
  return isValidEventName(name) && CLIENT_EVENT_PREFIXES.includes(name.split(".")[0]);
}

async function sessionUserId(request: Request): Promise<string | null> {
  if (atlasAuthMode() !== "session") return null;
  const auth = await authenticateAtlasSessionRequest(request);
  return auth.ok && auth.userId ? auth.userId : null;
}

/**
 * Public, unauthenticated first-party event intake (pre-login landing visits
 * are part of the funnel). Guarded by same-origin check, body size, event
 * count, name allow-list, prop sanitising and a per-browser rate limit. The
 * user id is taken only from a verified session cookie, never from the body.
 */
export async function handleClientEvents(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BODY_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });

  let body: { anonymousId?: unknown; sessionId?: unknown; events?: unknown; context?: unknown; activeSeconds?: unknown };
  try {
    body = JSON.parse(text || "{}");
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const cookieIds = analyticsIdsFromRequest(request);
  const anonymousId = cleanId(body.anonymousId) ?? cookieIds.anonymousId;
  const sessionId = cleanId(body.sessionId) ?? cookieIds.sessionId;
  const limitKey = anonymousId || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(limitKey)) return NextResponse.json({ error: "rate limited" }, { status: 429 });

  const userId = await sessionUserId(request);
  const serverContext = requestContext(request);
  const sharedContext = sanitizeProps(body.context);
  const rawEvents = Array.isArray(body.events) ? body.events.slice(0, MAX_EVENTS) : [];
  const events: ProductEventInput[] = [];
  let rejected = 0;
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== "object") { rejected += 1; continue; }
    const item = raw as Record<string, unknown>;
    if (typeof item.name !== "string" || !clientEventAllowed(item.name)) { rejected += 1; continue; }
    const at = typeof item.at === "string" && Math.abs(Date.parse(item.at) - Date.now()) < 24 * 3_600_000 ? item.at : undefined;
    events.push({
      name: item.name,
      source: "client",
      userId,
      anonymousId,
      sessionId,
      projectId: typeof item.projectId === "string" ? item.projectId : null,
      chapterId: typeof item.chapterId === "string" ? item.chapterId : null,
      path: typeof item.path === "string" ? item.path : null,
      props: item.props,
      context: { ...sharedContext, ...serverContext },
      at,
    });
  }

  const accepted = events.length ? await recordProductEvents(events) : 0;
  const activeSeconds = typeof body.activeSeconds === "number" && Number.isFinite(body.activeSeconds)
    ? Math.max(0, Math.min(120, Math.round(body.activeSeconds)))
    : 0;
  if (userId && activeSeconds > 0) await touchDailyActivity(userId, { activeSeconds });

  return NextResponse.json({ ok: true, accepted, rejected });
}
