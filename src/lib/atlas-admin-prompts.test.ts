import { describe, expect, it } from "vitest";
import { reconstructStudioPrompt } from "./atlas-admin-prompts";
import type { Project } from "./atlas2/types";

const project: Project = {
  id: "proj_1",
  title: "모바일 편집기 QA",
  topic: "항구",
  genre: "미스터리",
  logline: "비가 내리는 항구",
  premise: "서윤이 지도를 펼친다",
  toneTags: [],
  characters: [],
  episodeSeeds: [],
  sources: [{
    id: "src_1",
    label: "원고",
    kind: "manuscript",
    text: "비가 내리는 항구에서 서윤은 오래된 지도 한 장을 펼쳤다.",
    createdAt: 1,
    spans: [{ id: "sp1", sourceId: "src_1", index: 0, start: 0, end: 20, text: "비가 내리는 항구에서", hash: "h1" }],
  }],
  candidates: [{
    id: "canon_1",
    kind: "character",
    title: "서윤",
    statement: "서윤은 항구에서 지도를 펼친다",
    tags: [],
    confidence: 1,
    confidenceSource: "local",
    evidence: ["sp1"],
    status: "approved",
    origin: "local",
    createdAt: 1,
    updatedAt: 1,
  }],
  reviews: [],
  answers: [],
  creationMode: "manuscript",
  manuscripts: [{
    id: "ch1",
    title: "1화 - 비 오는 항구",
    order: 0,
    content: "비가 내리는 항구에서 서윤은 오래된 지도 한 장을 펼쳤다.",
    version: 1,
    createdAt: 1,
    updatedAt: 1,
  }],
  manuscriptRevisions: [],
  createdAt: 1,
  updatedAt: 1,
  genesisProvider: "local",
  genesisFallback: false,
};

describe("admin prompt reconstruction", () => {
  it("embeds current manuscript text into the overview prompt", () => {
    const result = reconstructStudioPrompt({ project, task: "overview" });
    expect(result.reconstructed).toBe(true);
    expect(JSON.stringify(result.messages)).toContain("오래된 지도");
    expect(result.disclaimer).toContain("이 시각");
  });
});
