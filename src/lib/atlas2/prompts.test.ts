import { describe, expect, it } from "vitest";
import { reviewMessages } from "./prompts";
import type { Project } from "./types";

const emptyProject = {
  id: "project-1",
  title: "작품",
  topic: "",
  genre: "",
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
  manuscripts: [],
  manuscriptRevisions: [],
  createdAt: 1,
  updatedAt: 1,
  genesisProvider: "local",
  genesisFallback: true,
} as Project;

describe("reviewMessages", () => {
  it("forbids spelling and spacing copyedits", () => {
    const user = reviewMessages(emptyProject, "6화", "직원은 내가 올 줄 몰랐다는 듯 받았다.").at(-1)?.content || "";
    expect(user).toContain("맞춤법·띄어쓰기·오탈자·비문 교정기가 아닙니다");
    expect(user).toContain("붙여 쓴 한글, 조사 호응, 가독성 교정은 내지 마세요");
    expect(user).toContain("인물 말투나 서술 시점이 회차 안에서 갑자기 바뀌는 경우만");
  });
});
