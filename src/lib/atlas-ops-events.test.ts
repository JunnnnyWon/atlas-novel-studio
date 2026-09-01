import { describe, expect, it } from "vitest";
import { buildOpsEvent, resetOpsEventsForTests, recordOpsEvent, sanitizeOpsEventMeta } from "./atlas-ops-events";

describe("typed ops events", () => {
  it("rejects free text and unknown keys", () => {
    expect(() => sanitizeOpsEventMeta({ prompt: "원문을 넣으면 안 된다" })).toThrow(/not allowed/);
    expect(() => sanitizeOpsEventMeta({ diagnosis: "설정 충돌" })).toThrow(/not allowed/);
    expect(() => buildOpsEvent({ type: "llm.run", meta: { model: "deepseek-v4-flash <script>" } })).toThrow();
    expect(() => buildOpsEvent({ type: "llm.run", projectId: "작품제목" })).toThrow();
  });

  it("accepts numeric metadata and enums", () => {
    const event = buildOpsEvent({
      type: "llm.run",
      actorUserId: "google-user-1",
      projectId: "proj_abc",
      meta: {
        task: "assist",
        provider: "deepseek",
        model: "deepseek-v4-flash",
        estimatedCostUsd: 0.012,
        latencyMs: 800,
        usedFallback: false,
        outcome: "success",
      },
    });
    expect(event.meta.estimatedCostUsd).toBe(0.012);
    expect(JSON.stringify(event)).not.toContain("원문");
  });

  it("stores memory events when DATABASE_URL is unset", async () => {
    resetOpsEventsForTests();
    delete process.env.DATABASE_URL;
    await recordOpsEvent({ type: "auth.login", actorUserId: "user-1" });
    const listed = await import("./atlas-ops-events").then((mod) => mod.listMemoryOpsEvents());
    expect(listed[0]?.type).toBe("auth.login");
  });
});
