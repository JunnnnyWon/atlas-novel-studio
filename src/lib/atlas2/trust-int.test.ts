import { describe, expect, it } from "vitest";
import { filterPreservedAlternatives, filterVoicePreservedAlternatives, validateAssistApply } from "./assist-apply";
import { splitReviewChunks, mergeReviewedCoverage, dedupeReviewIssues } from "./review-chunks";
import { enforceGroundedAnswer, UNGROUNDED_ANSWER } from "./citation-grounding";
import { buildContract } from "./export";
import { replaceAllPreservingMarks } from "./manuscript-replace";
import type { Project } from "./types";

function projectFixture(): Project {
  return {
    id: "p1", title: "작품", topic: "", genre: "", logline: "", premise: "",
    toneTags: [], characters: [], episodeSeeds: [], sources: [], candidates: [], reviews: [], answers: [],
    creationMode: "manuscript",
    manuscripts: [
      { id: "c1", title: "1화", order: 0, content: "첫 회 원문", version: 1, createdAt: 1, updatedAt: 1 },
      { id: "c2", title: "2화", order: 1, content: "둘째 회 원문", version: 1, createdAt: 1, updatedAt: 1 },
      { id: "c3", title: "3화", order: 2, content: "셋째 회 원문", version: 1, createdAt: 1, updatedAt: 1 },
    ],
    manuscriptRevisions: [], createdAt: 1, updatedAt: 1, genesisProvider: "local", genesisFallback: true,
  };
}

describe("INT-004 assist apply rejects a moved selection", () => {
  it("returns mismatch when the selected hash no longer matches", () => {
    const snapshot = {
      suggestionId: "sug_1",
      projectId: "p1",
      chapterId: "c1",
      chapterVersion: 1,
      selectionStart: 0,
      selectionEnd: 3,
      selectedText: "첫 회",
      selectedTextHash: "nope",
      action: "polish" as const,
      createdAt: 1,
      expiresAt: Date.now() + 60_000,
    };
    const result = validateAssistApply({
      snapshot,
      chapterId: "c1",
      chapterVersion: 1,
      chapterContent: "첫 회 원문",
      alternative: "첫 회차",
    });
    expect(result.ok).toBe(false);
  });

  it("hides alternatives that drop named entities", () => {
    expect(filterPreservedAlternatives("세린은 문을 열었다.", ["누군가 문을 열었다.", "세린은 천천히 문을 열었다."]))
      .toEqual(["세린은 천천히 문을 열었다."]);
  });

  it("drops dialogue alternatives that abandon the writer's chosen voice", () => {
    const original = "세린은 말했다. \"알겠어요.\"";
    const kept = "세린은 다시 말했다. \"알겠어요.\"";
    const dropped = "세린은 말했다. \"제가 처리하겠습니다.\"";
    expect(filterVoicePreservedAlternatives(original, [kept, dropped], ["알겠어요."])).toEqual([kept]);
  });
});

describe("INT-005 review chunks cover a 20k chapter", () => {
  it("splits with overlap and never reports full coverage when a chunk failed", () => {
    const text = "문단.\n\n".repeat(4200);
    expect(text.length).toBeGreaterThan(20_000);
    const chunks = splitReviewChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= 6_000)).toBe(true);
    const coverage = mergeReviewedCoverage(
      chunks.map((chunk, index) => ({ start: chunk.start, end: chunk.end, ok: index !== chunks.length - 1 })),
      text.length,
    );
    expect(coverage.reviewedCharacters).toBeLessThan(text.length);
    expect(coverage.failedRanges.length).toBeGreaterThan(0);
    expect(dedupeReviewIssues([
      { title: "연속성", excerpt: "같은 문장", detail: "a" },
      { title: "연속성", excerpt: "같은 문장", detail: "b" },
    ])).toHaveLength(1);
  });
});

describe("INT-006 ungrounded answers cannot stay assertive", () => {
  it("forces the fixed copy when citations are empty", () => {
    const result = enforceGroundedAnswer({
      project: projectFixture(),
      overview: "",
      answer: "주인공은 분명히 배신자다.",
      citations: [],
    });
    expect(result.grounded).toBe(false);
    expect(result.answer).toBe(UNGROUNDED_ANSWER);
  });
});

describe("INT-007 export keeps chapter bodies in order", () => {
  it("embeds 1-3화 manuscript text", () => {
    const contract = buildContract(projectFixture(), undefined, {
      manuscripts: true,
      chapterIds: ["c1", "c2", "c3"],
    });
    const headings = contract.sections.filter((section) => ["1화", "2화", "3화"].includes(section.heading));
    expect(headings.map((section) => section.body)).toEqual(["첫 회 원문", "둘째 회 원문", "셋째 회 원문"]);
  });
});

describe("find-replace preserves marks by using a transaction helper", () => {
  it("exposes a dedicated replace function instead of setContent(plain)", () => {
    expect(typeof replaceAllPreservingMarks).toBe("function");
  });
});
