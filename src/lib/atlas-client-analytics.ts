// Browser-side first-party analytics. Batches events to /api/events.
//
// Collected: page views and time on page, sessions (30 min idle), first/last
// marketing touch (UTM, referrer, landing page), clicks on controls (label,
// test id, area — never editor text), paste sizes in the editor, web vitals,
// client errors and active (visible + interacting) time.

const ANON_COOKIE = "atlas_aid";
const SESSION_COOKIE = "atlas_sid";
const SESSION_IDLE_MS = 30 * 60 * 1000;
const FLUSH_INTERVAL_MS = 10_000;
const HEARTBEAT_MS = 30_000;
const ACTIVE_WINDOW_MS = 60_000;
const MAX_QUEUE = 40;
const STORAGE = {
  sessionSeen: "atlas-analytics-session-seen",
  sessionCount: "atlas-analytics-session-count",
  firstTouch: "atlas-analytics-first-touch",
  lastTouch: "atlas-analytics-last-touch",
  firstSeen: "atlas-analytics-first-seen",
  attributionLinked: "atlas-analytics-attribution-linked",
};
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;
const CLICK_TARGETS = "button, a[href], [role=button], [role=menuitem], [role=tab], [role=option], summary, label[for], [data-track]";
const PRIVATE_SCOPE = "[data-track-ignore], [contenteditable=true], .ProseMirror, .manuscript-editor";

type Props = Record<string, unknown>;
type QueuedEvent = { name: string; at: string; path: string; props?: Props; projectId?: string; chapterId?: string };

let started = false;
let queue: QueuedEvent[] = [];
let activeSeconds = 0;
let lastInteraction = 0;
let flushTimer: number | undefined;
let heartbeatTimer: number | undefined;
let anonymousId = "";
let sessionId = "";
let currentPage: { path: string; template: string; since: number; visibleMs: number; visibleSince: number | null } | null = null;

function isBrowser() {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function randomId(prefix: string) {
  const raw = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${raw}`.slice(0, 48);
}

function readCookie(name: string) {
  const match = document.cookie.split("; ").find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : "";
}

function writeCookie(name: string, value: string, maxAgeSeconds: number) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

function storageGet(key: string) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function storageSet(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* private mode */ }
}

/** Replace ids in app paths so pages aggregate: /w/proj_x/chapter_y → /w/:projectId/:chapterId. */
export function pathTemplate(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "w") {
    return ["", "w", parts[1] ? ":projectId" : null, parts[2] ? ":chapterId" : null].filter((part) => part !== null).join("/") || "/";
  }
  return pathname || "/";
}

function pathIds(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  return parts[0] === "w" ? { projectId: parts[1], chapterId: parts[2] } : {};
}

function referrerHost() {
  try {
    if (!document.referrer) return "";
    const host = new URL(document.referrer).host;
    return host === window.location.host ? "" : host;
  } catch {
    return "";
  }
}

function captureTouch() {
  const params = new URLSearchParams(window.location.search);
  const touch: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const value = params.get(key);
    if (value) touch[key] = value.slice(0, 120);
  }
  const ref = params.get("ref");
  if (ref) touch.ref = ref.slice(0, 120);
  const host = referrerHost();
  if (host) touch.referrer_host = host;
  if (!Object.keys(touch).length) return null;
  touch.landing_path = window.location.pathname;
  touch.at = new Date().toISOString();
  if (!storageGet(STORAGE.firstTouch)) storageSet(STORAGE.firstTouch, JSON.stringify(touch));
  storageSet(STORAGE.lastTouch, JSON.stringify(touch));
  return touch;
}

function ensureIds() {
  anonymousId = readCookie(ANON_COOKIE);
  let newVisitor = false;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(anonymousId)) {
    anonymousId = randomId("aid");
    newVisitor = true;
  }
  writeCookie(ANON_COOKIE, anonymousId, 400 * 24 * 3600);
  if (!storageGet(STORAGE.firstSeen)) storageSet(STORAGE.firstSeen, new Date().toISOString());

  const seen = Number(storageGet(STORAGE.sessionSeen) || 0);
  sessionId = readCookie(SESSION_COOKIE);
  const expired = !sessionId || !seen || Date.now() - seen > SESSION_IDLE_MS;
  if (expired) {
    sessionId = randomId("sid");
    const count = Number(storageGet(STORAGE.sessionCount) || 0) + 1;
    storageSet(STORAGE.sessionCount, String(count));
    const touch = captureTouch();
    enqueue("session.started", {
      newVisitor,
      sessionNumber: count,
      entryPath: pathTemplate(window.location.pathname),
      referrerHost: referrerHost() || undefined,
      ...(touch ?? {}),
    });
  } else {
    captureTouch();
  }
  touchSession();
}

function touchSession() {
  storageSet(STORAGE.sessionSeen, String(Date.now()));
  writeCookie(SESSION_COOKIE, sessionId, SESSION_IDLE_MS / 1000);
}

function context(): Props {
  return {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    screenWidth: window.screen?.width,
    dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
    theme: document.documentElement.dataset.theme,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: navigator.language,
    touch: "ontouchstart" in window || navigator.maxTouchPoints > 0,
    standalone: window.matchMedia?.("(display-mode: standalone)").matches || undefined,
  };
}

function enqueue(name: string, props?: Props, ids: { projectId?: string; chapterId?: string } = {}) {
  const pathname = window.location.pathname;
  queue.push({
    name,
    at: new Date().toISOString(),
    path: pathTemplate(pathname),
    props,
    ...pathIds(pathname),
    ...Object.fromEntries(Object.entries(ids).filter(([, value]) => value)),
  });
  if (queue.length >= MAX_QUEUE) flush();
}

function payload(events: QueuedEvent[]) {
  const seconds = Math.min(120, activeSeconds);
  activeSeconds -= seconds;
  return JSON.stringify({ anonymousId, sessionId, context: context(), events, activeSeconds: seconds });
}

export function flush(options: { beacon?: boolean } = {}) {
  if (!started || (!queue.length && activeSeconds <= 0)) return;
  const events = queue.splice(0, MAX_QUEUE);
  const body = payload(events);
  if (options.beacon && navigator.sendBeacon) {
    navigator.sendBeacon("/api/events", new Blob([body], { type: "application/json" }));
    return;
  }
  void fetch("/api/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    keepalive: body.length < 60_000,
    body,
  }).catch(() => {
    // Analytics never interrupts the writer; drop the batch.
  });
}

function closePage() {
  if (!currentPage) return;
  if (currentPage.visibleSince !== null) currentPage.visibleMs += Date.now() - currentPage.visibleSince;
  enqueue("page.engaged", {
    template: currentPage.template,
    visibleSeconds: Math.round(currentPage.visibleMs / 1000),
    totalSeconds: Math.round((Date.now() - currentPage.since) / 1000),
  });
  currentPage = null;
}

export function trackPageView(pathname: string) {
  if (!started) return;
  closePage();
  touchSession();
  const template = pathTemplate(pathname);
  currentPage = { path: pathname, template, since: Date.now(), visibleMs: 0, visibleSince: document.visibilityState === "visible" ? Date.now() : null };
  enqueue("page.view", { template, referrerHost: referrerHost() || undefined, query: window.location.search ? true : undefined });
}

export function track(name: string, props?: Props, ids?: { projectId?: string; chapterId?: string }) {
  if (!isBrowser() || !started) return;
  touchSession();
  enqueue(name, props, ids);
}

function controlLabel(element: Element) {
  const explicit = element.getAttribute("data-track") || element.getAttribute("aria-label") || element.getAttribute("title");
  const text = explicit || (element.textContent || "").replace(/\s+/g, " ").trim();
  return text.slice(0, 40) || undefined;
}

function controlArea(element: Element) {
  const area = element.closest("[data-track-area]")?.getAttribute("data-track-area");
  if (area) return area;
  if (element.closest("[role=dialog], [role=alertdialog]")) return "dialog";
  if (element.closest("[role=menu]")) return "menu";
  const landmark = element.closest("header, nav, aside, main, footer, section[aria-label]");
  if (!landmark) return undefined;
  return landmark.getAttribute("aria-label") || landmark.tagName.toLowerCase();
}

function onClick(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target.closest(CLICK_TARGETS) : null;
  if (!target || target.closest(PRIVATE_SCOPE)) return;
  const href = target instanceof HTMLAnchorElement ? target.getAttribute("href") || "" : "";
  let link: string | undefined;
  if (href) {
    try {
      const url = new URL(href, window.location.href);
      link = url.origin === window.location.origin ? pathTemplate(url.pathname) : `external:${url.host}`;
    } catch {
      link = undefined;
    }
  }
  track("ui.click", {
    label: controlLabel(target),
    testId: target.getAttribute("data-testid") || undefined,
    tag: target.tagName.toLowerCase(),
    role: target.getAttribute("role") || undefined,
    area: controlArea(target),
    link,
    pressed: target.getAttribute("aria-pressed") || undefined,
  });
}

function onPaste(event: ClipboardEvent) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest(".ProseMirror, .manuscript-editor, textarea")) return;
  const text = event.clipboardData?.getData("text/plain") || "";
  track("editor.paste", {
    chars: text.length,
    lines: text ? text.split("\n").length : 0,
    surface: target.closest(".ProseMirror, .manuscript-editor") ? "manuscript" : "textarea",
    html: Boolean(event.clipboardData?.types.includes("text/html")),
  });
}

function onError(event: ErrorEvent) {
  const file = (event.filename || "").split("/").pop()?.split("?")[0];
  track("client.error", { message: String(event.message || "error").slice(0, 120), file, line: event.lineno, column: event.colno });
}

function onRejection(event: PromiseRejectionEvent) {
  const reason = event.reason instanceof Error ? event.reason.message : String(event.reason ?? "");
  track("client.unhandled_rejection", { message: reason.slice(0, 120) });
}

function markInteraction() {
  lastInteraction = Date.now();
}

function onVisibility() {
  if (document.visibilityState === "hidden") {
    if (currentPage?.visibleSince != null) {
      currentPage.visibleMs += Date.now() - currentPage.visibleSince;
      currentPage.visibleSince = null;
    }
    flush({ beacon: true });
  } else if (currentPage) {
    currentPage.visibleSince = Date.now();
  }
}

export function startClientAnalytics() {
  if (!isBrowser() || started) return;
  if (navigator.webdriver && !window.location.search.includes("analytics=1")) return;
  started = true;
  ensureIds();
  document.addEventListener("click", onClick, { capture: true, passive: true });
  document.addEventListener("paste", onPaste, { capture: true });
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", () => { closePage(); flush({ beacon: true }); });
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  for (const type of ["pointerdown", "keydown", "scroll", "wheel", "touchstart"]) {
    window.addEventListener(type, markInteraction, { capture: true, passive: true });
  }
  markInteraction();
  flushTimer = window.setInterval(() => flush(), FLUSH_INTERVAL_MS);
  heartbeatTimer = window.setInterval(() => {
    if (document.visibilityState === "visible" && Date.now() - lastInteraction < ACTIVE_WINDOW_MS) {
      activeSeconds += HEARTBEAT_MS / 1000;
      touchSession();
    }
  }, HEARTBEAT_MS);
}

export function stopClientAnalyticsForTests() {
  if (flushTimer) window.clearInterval(flushTimer);
  if (heartbeatTimer) window.clearInterval(heartbeatTimer);
  started = false;
  queue = [];
}

/** Once per browser and account: hand the anonymous id and marketing touches to the server. */
export async function linkAttributionOnce(userKey: string) {
  if (!started || !userKey) return;
  const marker = `${STORAGE.attributionLinked}:${userKey}`;
  if (storageGet(marker)) return;
  const parse = (key: string) => {
    try { return JSON.parse(storageGet(key) || "{}"); } catch { return {}; }
  };
  const response = await fetch("/api/me/attribution", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      anonymousId,
      firstTouch: parse(STORAGE.firstTouch),
      lastTouch: parse(STORAGE.lastTouch),
      firstSeenAt: storageGet(STORAGE.firstSeen),
    }),
  }).catch(() => null);
  if (response?.ok) storageSet(marker, new Date().toISOString());
}
