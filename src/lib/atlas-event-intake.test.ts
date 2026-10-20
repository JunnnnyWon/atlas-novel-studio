import { beforeEach, describe, expect, it } from "vitest";
import { listMemoryProductEvents, memoryDailyActivity, resetAnalyticsForTests } from "./atlas-analytics";
import { handleClientEvents, resetEventRateLimitForTests } from "./atlas-event-intake";
import { field, rememberRequestActor, trackRoute } from "./atlas-route-tracking";

beforeEach(() => {
  delete process.env.DATABASE_URL;
  delete process.env.ATLAS_PROJECT_ACCESS_MODE;
  resetAnalyticsForTests();
  resetEventRateLimitForTests();
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return handleClientEvents(new Request("http://atlas.test/api/events", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://atlas.test", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));
}

describe("client event intake", () => {
  it("accepts allowed client events and rejects server-owned names", async () => {
    const response = await post({
      anonymousId: "anon_123456789",
      sessionId: "sess_123456789",
      context: { viewportWidth: 1440, theme: "dark" },
      events: [
        { name: "page.view", path: "/projects?utm_source=x", props: { title: "내 작품" } },
        { name: "ui.click", props: { label: "새 작품" } },
        { name: "chapter.split", props: {} },
        { name: "bad name" },
      ],
    });
    expect(await response.json()).toEqual({ ok: true, accepted: 2, rejected: 2 });
    const events = listMemoryProductEvents();
    expect(events.map((event) => event.name)).toEqual(["page.view", "ui.click"]);
    expect(events[0]).toMatchObject({ source: "client", userId: null, path: "/projects", context: { viewportWidth: 1440, theme: "dark" } });
  });

  it("refuses cross-origin posts and oversized bodies", async () => {
    expect((await post({ events: [] }, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await post("x".repeat(70_000))).status).toBe(413);
  });

  it("never trusts a user id from the body", async () => {
    await post({ anonymousId: "anon_123456789", userId: "someone-else", events: [{ name: "page.view" }], activeSeconds: 60 });
    expect(listMemoryProductEvents()[0].userId).toBeNull();
    expect(memoryDailyActivity().size).toBe(0);
  });

  it("rate limits a single browser", async () => {
    let last = 200;
    for (let index = 0; index < 125; index += 1) {
      last = (await post({ anonymousId: "anon_ratelimit1", events: [] })).status;
    }
    expect(last).toBe(429);
  });
});

describe("trackRoute", () => {
  it("records one event per request with response-derived props and the remembered actor", async () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const handler = async (request: Request, _context: { params: Promise<{ id: string; chapterId: string }> }) => {
      rememberRequestActor(request, "google-1");
      return Response.json({ created: { title: "6화", order: 1 } });
    };
    const wrapped = trackRoute("chapter.split", handler, {
      responseJson: true,
      props: ({ responseBody }) => ({ newOrder: field(responseBody, "created", "order") }),
    });
    const response = await wrapped(new Request("http://atlas.test/api/x", { method: "POST" }), {
      params: Promise.resolve({ id: "proj_1", chapterId: "chapter_1" }),
    });
    expect(await response.json()).toEqual({ created: { title: "6화", order: 1 } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listMemoryProductEvents()[0]).toMatchObject({
      name: "chapter.split",
      userId: "google-1",
      projectId: "proj_1",
      chapterId: "chapter_1",
      props: { newOrder: 1, status: 200 },
    });
  });

  it("names failures and skips events when the name callback returns null", async () => {
    const failing = trackRoute("chapter.split", async () => Response.json({ error: "x" }, { status: 409 }));
    await failing(new Request("http://atlas.test/api/x", { method: "POST" }));
    const skipped = trackRoute("chapter.saved", async () => Response.json({ ok: true }), { name: () => null });
    await skipped(new Request("http://atlas.test/api/x", { method: "PATCH" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listMemoryProductEvents().map((event) => [event.name, event.props.status])).toEqual([["chapter.split.failed", 409]]);
  });
});
