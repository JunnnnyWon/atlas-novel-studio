import { describe, expect, it } from "vitest";
import { formatRevisionTime, revisionReasonLabel, revisionSummaries } from "./revision-history";
import type { ManuscriptRevision } from "./types";

function rev(partial: Partial<ManuscriptRevision> & Pick<ManuscriptRevision, "id" | "createdAt">): ManuscriptRevision {
  return { chapterId: "c1", content: "본문", version: 1, reason: "manual", ...partial };
}

describe("revision history", () => {
  it("lists one chapter newest first without bodies", () => {
    const list = revisionSummaries([
      rev({ id: "a", createdAt: 10, content: "하나" }),
      rev({ id: "b", createdAt: 30, content: "둘둘둘" }),
      rev({ id: "x", createdAt: 40, chapterId: "c2" }),
      rev({ id: "c", createdAt: 20 }),
    ], "c1");
    expect(list.map((item) => item.id)).toEqual(["b", "c", "a"]);
    expect(list[0]).toMatchObject({ characterCount: 3 });
    expect(list[0]).not.toHaveProperty("content");
  });

  it("labels reasons in writer language", () => {
    expect(revisionReasonLabel("manual")).toBe("직접 저장");
    expect(revisionReasonLabel("before-ai-apply")).toBe("AI 제안 적용 전");
    expect(revisionReasonLabel("unknown")).toBe("저장된 버전");
  });

  it("formats today and yesterday relative to now", () => {
    const now = new Date(2026, 8, 30, 15, 0).getTime();
    expect(formatRevisionTime(new Date(2026, 8, 30, 9, 5).getTime(), now)).toMatch(/^오늘 /);
    expect(formatRevisionTime(new Date(2026, 8, 29, 22, 0).getTime(), now)).toMatch(/^어제 /);
    expect(formatRevisionTime(new Date(2026, 8, 2, 22, 0).getTime(), now)).toMatch(/9월 2일/);
  });
});
