import { describe, expect, it } from "vitest";
import { auditProject } from "./atlas2-stage0-audit.mjs";

describe("stage 0 audit", () => {
  it("counts lineage violations without echoing manuscript bodies", () => {
    const report = auditProject({
      id: "p1",
      sources: [
        { id: "a", lineageKey: "chapter:c1", state: "active", manuscriptChapterId: "c1" },
        { id: "b", lineageKey: "chapter:c1", state: "active", manuscriptChapterId: "c1" },
      ],
      manuscripts: [{ id: "c1", content: "SECRET_MANUSCRIPT_BODY", deletedAt: null }],
      candidates: [{ status: "needs_revalidation" }],
      manuscriptRevisions: [{ id: "r1" }],
    });
    expect(report.activeViolations).toBe(1);
    expect(report.staleApprovedCanon).toBe(1);
    expect(JSON.stringify(report)).not.toContain("SECRET_MANUSCRIPT_BODY");
  });
});
