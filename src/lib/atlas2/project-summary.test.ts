import { describe, expect, it } from "vitest";
import { buildProjectSummary } from "./project-summary";
import type { Project } from "./types";

function emptyProject(): Project {
  return {
    id: "p1",
    title: "밤의 기록관",
    topic: "기록",
    genre: "미스터리",
    logline: "",
    premise: "",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: [],
    candidates: [
      {
        id: "c1", kind: "character", title: "세린", statement: "세린은 기록관이다.", tags: [],
        confidence: 1, confidenceSource: "local", evidence: [], status: "pending", origin: "local",
        createdAt: 1, updatedAt: 1,
      },
      {
        id: "c2", kind: "setting", title: "기록관", statement: "문은 밤에만 열린다.", tags: [],
        confidence: 1, confidenceSource: "local", evidence: [], status: "needs_revalidation", origin: "local",
        createdAt: 1, updatedAt: 1,
      },
    ],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [
      {
        id: "ch1", title: "12화", order: 0, content: "열두 글자입니다.", version: 1,
        createdAt: 1, updatedAt: 50,
      },
      {
        id: "ch2", title: "13화", order: 1, content: "다음", version: 1,
        createdAt: 1, updatedAt: 10,
      },
    ],
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 99,
    genesisProvider: "local",
    genesisFallback: true,
  };
}

describe("project summary for work cards", () => {
  it("exposes genre, recent chapter, character count, and review queues", () => {
    const summary = buildProjectSummary(emptyProject(), "owner");
    expect(summary.genre).toBe("미스터리");
    expect(summary.recentChapterTitle).toBe("12화");
    expect(summary.recentChapterId).toBe("ch1");
    expect(summary.characterCount).toBe("열두 글자입니다.".length + 2);
    expect(summary.pendingCanonCount).toBe(1);
    expect(summary.revalidationCount).toBe(1);
    expect(summary.role).toBe("owner");
    expect(summary.manuscriptCount).toBe(2);
  });
});
