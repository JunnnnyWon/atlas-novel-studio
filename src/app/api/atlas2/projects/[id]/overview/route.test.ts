import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/atlas2/types";

const mocks = vi.hoisted(() => ({ getProject: vi.fn(), saveProject: vi.fn() }));

vi.mock("@/lib/atlas2/store", () => ({
  getProject: mocks.getProject,
  saveProject: mocks.saveProject,
  projectRoleForUser: vi.fn(async () => "owner"),
}));

import { PATCH } from "./route";

function project(): Project {
  return {
    id: "project-1", title: "임시 제목", topic: "임시 제목", genre: "장르 미분류", logline: "", premise: "",
    toneTags: [], characters: [], episodeSeeds: [], sources: [], candidates: [], reviews: [], answers: [],
    creationMode: "manuscript", manuscripts: [], manuscriptRevisions: [], createdAt: 1, updatedAt: 1,
    genesisProvider: "local", genesisFallback: true, overviewStatus: "suggested",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
  mocks.getProject.mockResolvedValue(project());
  mocks.saveProject.mockImplementation(async (value: Project) => value);
});

describe("PATCH /api/atlas2/projects/:id/overview", () => {
  it("saves only the writer-confirmed overview and normalizes nested input", async () => {
    const response = await PATCH(new Request("http://atlas.test/api/atlas2/projects/project-1/overview", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: " 새벽의 기록관 ", genre: " 미스터리 ", logline: " 문이 열린다. ", premise: " 기록관의 비밀을 좇는다. ",
        toneTags: [" 서늘함 ", "", 3],
        characters: [{ name: " 서윤 ", role: " 기록관원 ", note: " 문을 발견한다. " }, { name: "" }, "bad"],
        episodeSeeds: [{ no: 1.8, title: " 첫 문 ", beat: " 문이 열린다. " }, null],
      }),
    }), { params: Promise.resolve({ id: "project-1" }) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.project).toMatchObject({ title: "새벽의 기록관", topic: "새벽의 기록관", overviewStatus: "ready" });
    expect(body.project.toneTags).toEqual(["서늘함"]);
    expect(body.project.characters).toEqual([{ name: "서윤", role: "기록관원", note: "문을 발견한다." }]);
    expect(body.project.episodeSeeds).toEqual([{ no: 1, title: "첫 문", beat: "문이 열린다." }]);
  });

  it("does not save an incomplete overview", async () => {
    const response = await PATCH(new Request("http://atlas.test/api/atlas2/projects/project-1/overview", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "제목" }),
    }), { params: Promise.resolve({ id: "project-1" }) });

    expect(response.status).toBe(400);
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });
});
