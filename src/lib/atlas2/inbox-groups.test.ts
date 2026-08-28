import { describe, expect, it } from "vitest";
import { groupInboxCandidates } from "./inbox-groups";
import type { CanonCandidate } from "./types";

function candidate(id: string, title: string): CanonCandidate {
  return {
    id,
    kind: "character",
    title,
    statement: `${title} 설명`,
    tags: [],
    confidence: 1,
    confidenceSource: "local",
    evidence: [],
    status: "pending",
    origin: "local",
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("inbox groups", () => {
  it("groups similar titles together for bulk decide", () => {
    const groups = groupInboxCandidates([
      candidate("1", "세린"),
      candidate("2", "세린"),
      candidate("3", "도현"),
    ]);
    expect(groups[0]?.items).toHaveLength(2);
    expect(groups[0]?.title).toBe("세린");
    expect(groups.map((group) => group.title)).toEqual(["세린", "도현"]);
  });
});
