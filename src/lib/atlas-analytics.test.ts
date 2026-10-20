import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildProductEvent,
  getConsentState,
  linkAttribution,
  listMemoryProductEvents,
  memoryDailyActivity,
  memoryWritingDaily,
  npsDue,
  parseUserAgent,
  purgeExpiredLlmTraces,
  recordWritingDelta,
  resetAnalyticsForTests,
  sanitizeProps,
  saveConsents,
  saveFeedback,
  saveWriterProfile,
  seedMemoryActiveDaysForTests,
  setAnalyticsQueryForTests,
  textDelta,
  touchDailyActivity,
  trackServerEvent,
} from "./atlas-analytics";
import { ATLAS_POLICY_VERSION } from "./atlas-policy";

beforeEach(() => {
  delete process.env.DATABASE_URL;
  resetAnalyticsForTests();
});

afterEach(() => setAnalyticsQueryForTests(undefined));

describe("event sanitising", () => {
  it("keeps short typed props and drops long text, nested objects and bad keys", () => {
    const props = sanitizeProps({
      ok: true,
      chars: 1234.56789123,
      kind: "hwpx",
      genres: ["fantasy", "romance", { nested: true }],
      manuscript: "가".repeat(500),
      nested: { a: 1 },
      "bad key": 1,
      line: "첫 줄\n둘째 줄",
    });
    expect(props).toEqual({
      ok: true,
      chars: 1234.567891,
      kind: "hwpx",
      genres: ["fantasy", "romance"],
      manuscript: "가".repeat(120),
      line: "첫 줄 둘째 줄",
    });
  });

  it("rejects invalid event names and ids", () => {
    expect(buildProductEvent({ name: "Chapter Saved" })).toBeNull();
    expect(buildProductEvent({ name: "chapter" })).toBeNull();
    const event = buildProductEvent({ name: "chapter.split", anonymousId: "short", projectId: "작품 제목", path: "/w/p?x=1" });
    expect(event).toMatchObject({ name: "chapter.split", anonymousId: null, projectId: null, path: "/w/p" });
  });

  it("parses coarse device facts without keeping the user agent", () => {
    expect(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Version/17.0 Mobile/15E148 Safari/604.1"))
      .toEqual({ browser: "safari", os: "ios", device: "mobile" });
    expect(parseUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130 Safari/537.36 Edg/130"))
      .toEqual({ browser: "edge", os: "windows", device: "desktop" });
  });
});

describe("server events and activity", () => {
  it("records a server event with cookie ids and request context, and counts the active day", async () => {
    const request = new Request("http://atlas.test/api/atlas2/projects/p1/manuscripts/c1/split", {
      headers: {
        cookie: "atlas_aid=anon_123456789; atlas_sid=sess_123456789",
        "user-agent": "Mozilla/5.0 (Macintosh; Mac OS X 14_0) AppleWebKit Chrome/130 Safari/537.36",
        "accept-language": "ko-KR,ko;q=0.9",
      },
    });
    await trackServerEvent(request, "chapter.split", { userId: "google-1", projectId: "p1", chapterId: "c1", props: { blockIndex: 4 } });
    const [event] = listMemoryProductEvents();
    expect(event).toMatchObject({
      name: "chapter.split",
      source: "server",
      userId: "google-1",
      anonymousId: "anon_123456789",
      sessionId: "sess_123456789",
      path: "/api/atlas2/projects/p1/manuscripts/c1/split",
      props: { blockIndex: 4 },
      context: { browser: "chrome", os: "macos", device: "desktop", language: "ko-KR" },
    });
    expect([...memoryDailyActivity().values()][0]).toMatchObject({ eventCount: 1 });
  });

  it("measures inserted and deleted characters, not the text", async () => {
    expect(textDelta("도현이 검을 들었다.", "도현이 붉은 검을 들었다.")).toEqual({ added: 3, removed: 0 });
    // Two separate edits in one save count the span between them (upper bound, autosave keeps spans small).
    expect(textDelta("도현이 검을 들었다.", "도현이 붉은 검을 높이 들었다.")).toEqual({ added: 8, removed: 2 });
    expect(textDelta("abcdef", "abXYef")).toEqual({ added: 2, removed: 2 });
    await recordWritingDelta({ userId: "google-1", projectId: "p1", chapterId: "c1", before: "", after: "가나다라마" });
    await recordWritingDelta({ userId: "google-1", projectId: "p1", chapterId: "c1", before: "가나다라마", after: "가나마" });
    expect([...memoryWritingDaily().values()][0]).toEqual({ charsAdded: 5, charsRemoved: 2, saveCount: 2 });
    expect([...memoryDailyActivity().values()][0]).toMatchObject({ charsAdded: 5, charsRemoved: 2 });
  });

  it("caps heartbeat seconds per call", async () => {
    await touchDailyActivity("google-1", { activeSeconds: 99_999 });
    expect([...memoryDailyActivity().values()][0].activeSeconds).toBe(3600);
  });
});

describe("consent", () => {
  it("requires terms and privacy for the current policy version and records optional choices", async () => {
    expect((await getConsentState("u1")).missingRequired).toEqual(["terms", "privacy"]);
    await expect(saveConsents("u1", { terms: true, privacy: false })).rejects.toThrow("필수");
    const state = await saveConsents("u1", { terms: true, privacy: true, ai_content: true, marketing: false });
    expect(state.needsConsent).toBe(false);
    expect(state.current.ai_content).toMatchObject({ granted: true, version: ATLAS_POLICY_VERSION });
    expect(state.current.marketing?.granted).toBe(false);
    const withdrawn = await saveConsents("u1", { ai_content: false }, "settings");
    expect(withdrawn.current.ai_content?.granted).toBe(false);
    expect(withdrawn.needsConsent).toBe(false);
  });
});

describe("onboarding, attribution and feedback", () => {
  it("keeps only allowed survey answers", async () => {
    const profile = await saveWriterProfile("u1", {
      writer_stage: "serial_paid",
      genres: ["fantasy", "fantasy", "made_up"],
      platforms: ["munpia"],
      experience: "forever",
    });
    expect(profile).toMatchObject({ writerStage: "serial_paid", genres: ["fantasy"], platforms: ["munpia"], experience: null });
    expect(profile.completedAt).toBeTruthy();
  });

  it("keeps the first touch and updates the last touch", async () => {
    await linkAttribution("u1", { anonymousId: "anon_123456789", firstTouch: { utm_source: "instagram", landing_path: "/intro?x" } });
    const linked = await linkAttribution("u1", { firstTouch: { utm_source: "naver" }, lastTouch: { utm_source: "naver" } });
    expect(linked).toMatchObject({ firstTouch: { utm_source: "instagram", landing_path: "/intro" }, lastTouch: { utm_source: "naver" } });
  });

  it("validates feedback and asks for NPS after three active days", async () => {
    await expect(saveFeedback({ userId: "u1", kind: "rant", message: "hi" })).rejects.toThrow();
    await expect(saveFeedback({ userId: "u1", kind: "nps" })).rejects.toThrow("점수");
    expect(await npsDue("u1")).toBe(false);
    seedMemoryActiveDaysForTests("u1", ["2026-10-01", "2026-10-02", "2026-10-03"]);
    expect(await npsDue("u1")).toBe(true);
    await saveFeedback({ userId: "u1", kind: "nps", score: 9 });
    expect(await npsDue("u1")).toBe(false);
    await saveFeedback({ userId: "u1", kind: "bug", message: "저장이 늦어요", contactOk: true, path: "/w/p1?x" });
  });
});

describe("trace retention", () => {
  it("deletes unconsented traces after 30 days and all traces after a year", async () => {
    const calls: Array<{ text: string; values?: unknown[] }> = [];
    setAnalyticsQueryForTests(async (text, values) => {
      calls.push({ text, values });
      return { rows: [], rowCount: 3 };
    });
    expect(await purgeExpiredLlmTraces({ force: true })).toEqual({ deleted: 3 });
    expect(calls[0].text).toContain("DELETE FROM atlas_llm_traces");
    expect(calls[0].text).toContain("ai_content");
    expect(calls[0].values).toEqual([30, 365]);
    expect(await purgeExpiredLlmTraces()).toMatchObject({ skipped: true });
  });
});
