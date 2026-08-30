import { afterEach, describe, expect, it } from "vitest";
import { actorInRollout, rolloutPercent, rolloutStage, sourceLifecycleV2Enabled } from "./flags";
import { dropIndexFromPointer, CHAPTER_ROW_HEIGHT_PX } from "./chapter-workflow";
import { mergeAdjacentChapters } from "./manuscript";
import { patchReviewIssue, removeReview, isOpenReviewIssue } from "./review-issues";
import { characterIdForQuestion, preferredCanonForAsk, scopedProjectForAsk } from "./ask-scope";
import { retrieveCanon } from "./retrieval";
import { chapterDeleteImpact, softDeleteChapter } from "./source-lifecycle";
import type { CanonCandidate, ManuscriptChapter, Project, ReviewIssue } from "./types";

function chapter(partial: Partial<ManuscriptChapter> & Pick<ManuscriptChapter, "id" | "title" | "order">): ManuscriptChapter {
  return {
    content: `${partial.title} 본문`,
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

function project(partial: Partial<Project> = {}): Project {
  return {
    id: "p1",
    title: "작품",
    topic: "",
    genre: "판타지",
    logline: "",
    premise: "",
    toneTags: [],
    characters: [{ name: "세린", role: "주인공", note: "" }],
    episodeSeeds: [],
    sources: [{
      id: "src-1",
      label: "1화",
      kind: "manuscript",
      text: "원문",
      createdAt: 1,
      state: "active",
      manuscriptChapterId: "c1",
      spans: [{ id: "sp-1", sourceId: "src-1", index: 0, start: 0, end: 2, text: "원문", hash: "ab" }],
    }],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [
      chapter({ id: "c1", title: "1화", order: 0, content: "첫 회" }),
      chapter({ id: "c2", title: "2화", order: 1, content: "둘째 회" }),
    ],
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 1,
    genesisProvider: "local",
    genesisFallback: true,
    ...partial,
  };
}

describe("rollout flags", () => {
  afterEach(() => {
    delete process.env.ATLAS2_ROLLOUT_STAGE;
    delete process.env.ATLAS2_ROLLOUT_PERCENT;
    delete process.env.ATLAS2_INTERNAL_ACTORS;
  });
  it("defaults to full rollout", () => {
    delete process.env.ATLAS2_ROLLOUT_STAGE;
    delete process.env.ATLAS2_ROLLOUT_PERCENT;
    expect(rolloutStage()).toBe("beta100");
    expect(rolloutPercent()).toBe(100);
    expect(sourceLifecycleV2Enabled("anyone")).toBe(true);
  });

  it("keeps shadow at 0% and hashes beta10", () => {
    process.env.ATLAS2_ROLLOUT_STAGE = "shadow";
    expect(actorInRollout("user-1")).toBe(false);
    process.env.ATLAS2_ROLLOUT_STAGE = "beta10";
    expect(rolloutPercent()).toBe(10);
    delete process.env.ATLAS2_ROLLOUT_STAGE;
  });
});

describe("chapter list drop index", () => {
  it("maps pointer Y through a scrolled virtual window", () => {
    const index = dropIndexFromPointer(CHAPTER_ROW_HEIGHT_PX * 40, 10, 0, 100);
    expect(index).toBe(40);
  });
});

describe("merge adjacent chapters", () => {
  it("concatenates later chapter into the earlier one", () => {
    const current = project();
    const result = mergeAdjacentChapters(current, "c1", "c2");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapter.content).toContain("첫 회");
    expect(result.chapter.content).toContain("둘째 회");
    expect(result.chapter.contentRich?.type).toBe("doc");
    expect((result.chapter.contentRich?.content || []).length).toBeGreaterThanOrEqual(2);
    expect(current.manuscripts.find((item) => item.id === "c2")?.deletedAt).toBeTruthy();
  });
});

describe("review issue patch", () => {
  it("persists ignored and reported resolutions", () => {
    const issue: ReviewIssue = {
      id: "iss-1",
      severity: "warning",
      category: "style",
      title: "반복",
      detail: "같은 말이 반복됩니다",
      evidence: [],
    };
    const current = project({
      reviews: [{
        id: "rev-1",
        createdAt: 1,
        draftLabel: "1화",
        summary: "요약",
        issues: [issue],
        provider: "local",
        fallback: true,
      }],
    });
    expect(patchReviewIssue(current, "rev-1", "iss-1", "ignored")?.resolution).toBe("ignored");
    expect(patchReviewIssue(current, "rev-1", "iss-1", "reported")?.resolution).toBe("reported");
    expect(isOpenReviewIssue(current.reviews[0].issues[0])).toBe(false);
    expect(removeReview(current, "rev-1")).toBe(true);
    expect(current.reviews).toHaveLength(0);
    expect(removeReview(current, "rev-1")).toBe(false);
  });
});

describe("chapter delete impact and ask knowledge slice", () => {
  it("counts active sources tied to a chapter", () => {
    expect(chapterDeleteImpact(project(), "c1").sourceCount).toBe(1);
    const deleted = project();
    softDeleteChapter(deleted, "c1");
    expect(chapterDeleteImpact(deleted, "c1").sourceCount).toBe(0);
  });

  it("prefers character knowledge when the question names them", () => {
    const knowledge: CanonCandidate = {
      id: "know",
      kind: "knowledge",
      title: "세린의 기억",
      statement: "세린은 3화부터 문을 안다.",
      tags: [],
      confidence: 1,
      confidenceSource: "local",
      evidence: [],
      status: "approved",
      origin: "local",
      createdAt: 1,
      updatedAt: 1,
      knownByCharacterIds: ["세린"],
      revealedAtChapterOrder: 2,
    };
    const current = project({ candidates: [knowledge] });
    expect(characterIdForQuestion(current, "세린은 문을 알까?")).toBe("세린");
    const scoped = scopedProjectForAsk(current, { throughChapterOrder: 3, includePlannedCanon: false, audience: "writer" }, "세린은 문을 알까?");
    expect(scoped.candidates.map((item) => item.id)).toContain("know");
    expect(preferredCanonForAsk(current, 3, "세린은 문을 알까?").map((item) => item.id)).toEqual(["know"]);
    expect(retrieveCanon(scoped, "세린은 문을 알까?").map((hit) => hit.canon.id)).toContain("know");
  });
});
