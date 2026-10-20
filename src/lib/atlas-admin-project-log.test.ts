import { afterEach, describe, expect, it } from "vitest";
import { setAdminQueryForTests } from "./atlas-admin-store";
import { describeProductEvent, projectLogLabel, readAdminProjectLog } from "./atlas-admin-project-log";

afterEach(() => setAdminQueryForTests(undefined));

describe("admin project log", () => {
  it("labels events in Korean, including failures", () => {
    expect(projectLogLabel("chapter.opened")).toBe("회차 열기");
    expect(projectLogLabel("import.batch_analyzed.failed")).toBe("가져온 파일 분석 실패");
    expect(projectLogLabel("unknown.thing")).toBe("unknown.thing");
  });

  it("describes props without text bodies", () => {
    expect(describeProductEvent("ask.asked", { kind: "knowledge", verdict: "partial", citations: 2, latencyMs: 6464, status: 200 }))
      .toBe("인물이 아는 것 · 판정 partial · 근거 2개 · 6.5초");
    expect(describeProductEvent("chapter.opened", { chars: 4539, status: 500 })).toBe("4,539자 · 오류 500");
  });

  it("merges writer, AI, feedback and system records into one timeline", async () => {
    setAdminQueryForTests(async (text) => {
      if (text.includes("SUM(estimated_cost_usd)")) return { rows: [{ runs: "3", cost: "0.05", failures: "1", last_at: "2026-10-20T10:00:00Z" }] };
      if (text.includes("SUM(chars_added)")) return { rows: [{ added: "1200", last_at: "2026-10-20T09:00:00Z" }] };
      if (text.includes("FROM atlas_users u")) return { rows: [{ sub: "google-sub", id: "u-1", email: "writer@x.com", display_name: "작가" }] };
      if (text.includes("FROM atlas_manuscript_chapters")) return { rows: [{ id: "ch-1", title: "1화" }] };
      if (text.includes("FROM atlas_product_events")) return { rows: [
        { id: 1, at: "2026-10-20T10:00:05Z", name: "canon.approve", user_id: "google-sub", chapter_id: null, props: { kind: "character", status: 200 } },
        { id: 2, at: "2026-10-20T09:59:00Z", name: "chapter.opened", user_id: "google-sub", chapter_id: "ch-1", props: { chars: 10, status: 200 } },
        { id: 3, at: "2026-10-20T09:58:00Z", name: "ui.click", user_id: "google-sub", chapter_id: null, props: { label: "저장" } },
      ] };
      if (text.includes("FROM atlas_writing_daily")) return { rows: [{ day: "2026-10-20", user_id: "google-sub", chars_added: 1200, chars_removed: 10, save_count: 4, chapters_touched: ["ch-1"], last_at: "2026-10-20T09:00:00Z" }] };
      if (text.includes("FROM atlas_usage_events")) return { rows: [{ id: 9, at: "2026-10-20T10:00:00Z", user_id: "google-sub", task: "extract", provider: "gemini", model: "flash", used_fallback: true, estimated_cost_usd: "0.01", latency_ms: 1500, failed_attempt_count: 1 }] };
      if (text.includes("FROM atlas_feedback")) return { rows: [{ id: 4, at: "2026-10-19T00:00:00Z", user_id: "google-sub", kind: "nps", score: 5, message: null, status: "new" }] };
      if (text.includes("FROM atlas_ops_events")) expect(text).toContain("NOT LIKE 'admin.%'");
      if (text.includes("FROM atlas_ops_events")) return { rows: [{ id: 5, at: "2026-10-18T00:00:00Z", type: "project.created", actor_user_id: "google-sub", meta: {} }] };
      if (text.includes("FROM atlas2_audit_events")) return { rows: [
        { id: "a1", at: "2026-10-20T10:00:02Z", action: "canon.approve", actor_id: "google-sub", chapter_id: null, candidate_id: "c1" },
        { id: "a2", at: "2026-10-17T00:00:00Z", action: "canon.retire", actor_id: "google-sub", chapter_id: null, candidate_id: "c2" },
      ] };
      return { rows: [] };
    });
    const log = await readAdminProjectLog("proj-1");
    expect(log.entries.map((entry) => entry.label)).toEqual([
      "설정 승인", "AI · 설정 추출", "회차 열기", "클릭", "10/20 하루 집필", "만족도 5점", "작품 만들기", "설정 폐기",
    ]);
    const ai = log.entries.find((entry) => entry.category === "ai")!;
    expect(ai.tone).toBe("warn");
    expect(ai.actor.email).toBe("writer@x.com");
    expect(log.entries.find((entry) => entry.type === "chapter.opened")?.chapter?.title).toBe("1화");
    expect(log.summary).toMatchObject({ aiRuns: 3, aiFailures: 1, charsAdded: 1200, lastActivityAt: "2026-10-20T10:00:05.000Z" });
    expect(log.summary.byCategory).toMatchObject({ writer: 4, ai: 1, feedback: 1, system: 1, navigation: 1 });
    expect(log.summary.actors[0]).toMatchObject({ email: "writer@x.com" });
    expect(JSON.stringify(log)).not.toContain("content");
  });
});
