import { describe, expect, it } from "vitest";
import { scopedProjectForAsk, citationsStayInScope } from "./ask-scope";
import type { ManuscriptChapter, Project } from "./types";

function chapter(id: string, order: number, content: string, workflowStatus: ManuscriptChapter["workflowStatus"] = "draft"): ManuscriptChapter {
  return {
    id,
    title: `${order + 1}화`,
    order,
    content,
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    workflowStatus,
  };
}

function project(chapters: ManuscriptChapter[]): Project {
  const now = 1;
  return {
    id: "p",
    title: "작품",
    topic: "주제",
    genre: "장르",
    logline: "",
    premise: "",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: chapters.map((item) => ({
      id: `src-${item.id}`,
      label: item.title,
      kind: "manuscript",
      text: item.content || "",
      createdAt: 1,
      spans: [],
      manuscriptChapterId: item.id,
      state: "active",
    })),
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: chapters,
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: "local",
    genesisFallback: true,
  };
}

describe("ask scope", () => {
  it("does not keep later-chapter manuscript sources when scoped through an earlier episode", () => {
    const later = "이후 회차에만 있는 고유 문장 구절입니다.";
    const scoped = scopedProjectForAsk(
      project([
        chapter("c1", 0, "1화 문장입니다."),
        chapter("c2", 1, later),
      ]),
      { throughChapterOrder: 0, includePlannedCanon: false, audience: "writer" },
    );
    expect(scoped.manuscripts.map((item) => item.id)).toEqual(["c1"]);
    expect(scoped.sources.some((source) => source.text.includes(later))).toBe(false);
    expect(scoped.sources.some((source) => source.manuscriptChapterId === "c2")).toBe(false);
  });

  it("rejects citations that only exist in later chapters", () => {
    const later = "이후 회차에만 있는 고유 문장 구절입니다.";
    const current = project([
      chapter("c1", 0, "1화 문장입니다."),
      chapter("c2", 1, later),
    ]);
    const scope = { throughChapterOrder: 0, includePlannedCanon: false, audience: "writer" as const };
    expect(citationsStayInScope(current, scope, [{ text: later, chapterId: "c2" }])).toBe(false);
    expect(citationsStayInScope(current, scope, [{ text: "1화 문장입니다.", chapterId: "c1" }])).toBe(true);
  });

  it("does not ground a 12화 question on a fact that is only valid from 20화", () => {
    const current = project([chapter("c1", 0, "1화 문장입니다."), chapter("c12", 11, "12화 문장입니다."), chapter("c20", 19, "20화 문장입니다.")]);
    current.candidates = [{
      id: "late",
      kind: "setting",
      title: "배신",
      statement: "20화에서만 드러나는 배신이다.",
      tags: [],
      confidence: 1,
      confidenceSource: "local",
      evidence: [],
      status: "approved",
      origin: "local",
      createdAt: 1,
      updatedAt: 1,
      validFromChapterOrder: 19,
      revealedAtChapterOrder: 19,
    }];
    const scoped = scopedProjectForAsk(current, { throughChapterOrder: 11, includePlannedCanon: false, audience: "writer" });
    expect(scoped.candidates.map((item) => item.id)).toEqual([]);
  });
});
