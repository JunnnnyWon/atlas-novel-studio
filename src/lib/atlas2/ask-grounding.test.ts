import { describe, expect, it } from "vitest";
import {
  isWholeWorkQuestion,
  overviewContextBlock,
  seedAskSpans,
  withAskRetrievalSources,
} from "./ask-grounding";
import type { Project } from "./types";

function project(partial: Partial<Project> = {}): Project {
  return {
    id: "project-1",
    title: "왕관을 돌려줘",
    topic: "왕관을 돌려줘",
    genre: "현대 판타지",
    logline: "왕관을 잃은 한서아가 자리를 되찾으려 한다.",
    premise: "한서아는 윤재현에게 왕관을 돌려달라고 한다.",
    toneTags: [],
    characters: [{ name: "한서아", role: "주인공", note: "왕관을 잃은 기사" }],
    episodeSeeds: [{ no: 6, title: "6화", beat: "초대장을 받아들인다." }],
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [{
      id: "chapter_6",
      title: "6화",
      order: 0,
      content: "옛 명부에는 한서아에 대한 기록이 짧게 남아 있었다. 윤재현은 문을 열지 않았다.",
      version: 1,
      createdAt: 1,
      updatedAt: 1,
    }],
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 1,
    genesisProvider: "local",
    genesisFallback: true,
    overviewStatus: "ready",
    ...partial,
  };
}

describe("ask grounding", () => {
  it("treats plot and inner-life questions as whole-work questions", () => {
    expect(isWholeWorkQuestion("무슨 내용인지 설명해줘.")).toBe(true);
    expect(isWholeWorkQuestion("주인공의 현재 내면 심리는?")).toBe(true);
    expect(isWholeWorkQuestion("윤재현이 문을 연 이유는?")).toBe(false);
  });

  it("puts saved overview and live chapters into retrieval sources without extract", () => {
    const grounded = withAskRetrievalSources(project());
    expect(grounded.sources.map((source) => source.label)).toEqual(["작품 개요", "6화"]);
    expect(overviewContextBlock(project())).toContain("왕관을 잃은 한서아");
    expect(overviewContextBlock(project())).toContain("한서아");
  });

  it("seeds overview and chapter openings when lexical search misses", () => {
    const grounded = withAskRetrievalSources(project());
    const seeded = seedAskSpans(grounded, [], "무슨 내용인지 설명해줘");
    expect(seeded.length).toBeGreaterThan(0);
    expect(seeded.some((hit) => hit.sourceLabel === "작품 개요")).toBe(true);
    expect(seeded.some((hit) => hit.span.text.includes("한서아"))).toBe(true);
  });
});
