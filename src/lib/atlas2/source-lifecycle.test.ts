import { describe, expect, it } from "vitest";
import {
  applyChapterAnalysis,
  backfillProjectLifecycle,
  freshApprovedCanon,
  retrievalSources,
  softDeleteChapter,
} from "./source-lifecycle";
import type { CanonCandidate, Project, Source } from "./types";

function source(partial: Partial<Source> & Pick<Source, "id">): Source {
  return {
    lineageKey: partial.lineageKey || (partial.manuscriptChapterId ? `chapter:${partial.manuscriptChapterId}` : `upload:${partial.id}`),
    label: partial.label || partial.id,
    kind: partial.kind || "manuscript",
    text: partial.text || "원문",
    state: partial.state || "active",
    createdAt: partial.createdAt || 1,
    spans: partial.spans || [{
      id: `${partial.id}-span`,
      sourceId: partial.id,
      index: 0,
      start: 0,
      end: 2,
      text: "원문",
      hash: "abcd",
    }],
    ...partial,
  };
}

function candidate(partial: Partial<CanonCandidate> & Pick<CanonCandidate, "id" | "status">): CanonCandidate {
  return {
    kind: "setting",
    title: "기록관",
    statement: "세린은 기록관의 문을 연다.",
    tags: [],
    confidence: 1,
    confidenceSource: "local",
    evidence: [],
    evidenceSourceIds: [],
    origin: "local",
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

function project(partial: Partial<Project> = {}): Project {
  const now = 10;
  return {
    id: "project-1",
    title: "테스트",
    topic: "테스트",
    genre: "판타지",
    logline: "",
    premise: "",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [{
      id: "chapter-1",
      title: "1화",
      order: 0,
      content: "세린은 새벽 기록관의 문을 열었다.",
      version: 1,
      createdAt: 1,
      updatedAt: 1,
    }],
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: "local",
    genesisFallback: true,
    ...partial,
  };
}

describe("source lifecycle", () => {
  it("keeps one active manuscript source per chapter and revalidates approved canon", () => {
    const old = source({
      id: "src-old",
      manuscriptChapterId: "chapter-1",
      manuscriptVersion: 1,
      createdAt: 1,
      spans: [{ id: "span-old", sourceId: "src-old", index: 0, start: 0, end: 2, text: "이전", hash: "old1" }],
    });
    const current = project({
      sources: [old],
      candidates: [candidate({
        id: "canon-1",
        status: "approved",
        evidence: ["span-old"],
        evidenceSourceIds: ["src-old"],
      })],
    });
    const next = source({
      id: "src-new",
      manuscriptChapterId: "chapter-1",
      manuscriptVersion: 2,
      createdAt: 2,
    });
    const result = applyChapterAnalysis(current, {
      chapterId: "chapter-1",
      source: next,
      candidates: [candidate({ id: "canon-2", status: "pending", evidence: ["src-new-span"], evidenceSourceIds: ["src-new"] })],
    });

    expect(result.activeSourceId).toBe("src-new");
    expect(result.supersededSourceId).toBe("src-old");
    expect(result.revalidationCount).toBe(1);
    expect(current.sources.filter((item) => item.state === "active")).toHaveLength(1);
    expect(current.sources.find((item) => item.id === "src-old")?.state).toBe("superseded");
    expect(current.candidates.find((item) => item.id === "canon-1")?.status).toBe("needs_revalidation");
    expect(freshApprovedCanon(current)).toHaveLength(0);
  });

  it("moves deleted chapter sources out of retrieval", () => {
    const src = source({ id: "src-1", manuscriptChapterId: "chapter-1" });
    const current = project({
      sources: [src],
      candidates: [candidate({ id: "canon-1", status: "approved", evidenceSourceIds: ["src-1"], evidence: ["src-1-span"] })],
    });
    const deleted = softDeleteChapter(current, "chapter-1");
    expect(deleted.ok).toBe(true);
    expect(current.manuscripts[0].deletedAt).toBeTruthy();
    expect(current.sources[0].state).toBe("deleted_history");
    expect(retrievalSources(current)).toHaveLength(0);
    expect(current.candidates[0].status).toBe("needs_revalidation");
  });

  it("backfills newest manuscript source as the only active one", () => {
    const older = source({ id: "src-a", manuscriptChapterId: "chapter-1", manuscriptVersion: 1, createdAt: 1 });
    const newer = source({ id: "src-b", manuscriptChapterId: "chapter-1", manuscriptVersion: 2, createdAt: 2 });
    const current = project({
      sources: [older, newer],
      candidates: [candidate({
        id: "canon-1",
        status: "approved",
        evidence: ["src-a-span"],
        evidenceSourceIds: ["src-a"],
      })],
    });
    const { report } = backfillProjectLifecycle(current);
    expect(current.sources.find((item) => item.id === "src-b")?.state).toBe("active");
    expect(current.sources.find((item) => item.id === "src-a")?.state).toBe("superseded");
    expect(current.sources.find((item) => item.id === "src-a")?.supersededBySourceId).toBe("src-b");
    expect(current.candidates[0].status).toBe("needs_revalidation");
    expect(report.sourcesActive).toBe(1);
    const again = backfillProjectLifecycle(current);
    expect(again.report.sourcesActive).toBe(1);
    expect(again.report.canonRevalidated).toBe(0);
  });

  it("excludes retired canon from ask and review evidence", () => {
    const src = source({ id: "src-1" });
    const current = project({
      sources: [src],
      candidates: [
        candidate({ id: "live", status: "approved", evidenceSourceIds: ["src-1"], evidence: ["src-1-span"] }),
        candidate({ id: "dead", status: "retired", evidenceSourceIds: ["src-1"], evidence: ["src-1-span"] }),
      ],
    });
    expect(freshApprovedCanon(current).map((item) => item.id)).toEqual(["live"]);
  });
});
