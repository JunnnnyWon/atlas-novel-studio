import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/atlas2/types";

const mocks = vi.hoisted(() => ({
  project: null as Project | null,
  saveProject: vi.fn(async <T>(project: T) => project),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    getProject: vi.fn(async () => mocks.project),
    saveProject: mocks.saveProject,
    projectRoleForUser: vi.fn(async () => "owner"),
  };
});

import { POST } from "./route";

function project(): Project {
  return {
    id: "proj-split",
    title: "한 파일 원고",
    topic: "한 파일 원고",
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
      content: "1화\n도현이 검을 들었다.\n2화\n유진이 불렀다.",
      version: 3,
      createdAt: 1,
      updatedAt: 1,
    }],
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 1,
    genesisProvider: "local",
    genesisFallback: true,
  };
}

function call(body: unknown) {
  return POST(new Request("http://atlas.test/api/atlas2/projects/proj-split/manuscripts/chapter-1/split", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: "proj-split", chapterId: "chapter-1" }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.project = project();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
});

describe("POST /api/atlas2/projects/:id/manuscripts/:chapterId/split", () => {
  it("splits at the chosen paragraph and returns the new chapter", async () => {
    const response = await call({ baseVersion: 3, blockIndex: 2 });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.chapter).toMatchObject({ id: "chapter-1", version: 4 });
    expect(body.created).toMatchObject({ title: "2화", order: 1 });
    expect(mocks.saveProject).toHaveBeenCalledTimes(1);
    const saved = mocks.saveProject.mock.calls[0][0] as Project;
    expect(saved.manuscripts.map((chapter) => chapter.content)).toEqual(["1화\n도현이 검을 들었다.", "유진이 불렀다."]);
    // Metadata responses never ship manuscript bodies.
    expect(body.project.manuscripts.every((chapter: { content?: string }) => chapter.content === undefined)).toBe(true);
  });

  it("refuses a stale version without saving", async () => {
    const response = await call({ baseVersion: 2, blockIndex: 2 });
    expect(response.status).toBe(409);
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });

  it("refuses splitting at the first paragraph", async () => {
    const response = await call({ baseVersion: 3, blockIndex: 0 });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("첫 문단") });
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });

  it("validates the request body", async () => {
    const response = await call({ blockIndex: "2" });
    expect(response.status).toBe(400);
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });
});

describe("POST split with blockIndexes", () => {
  it("splits at several positions at once", async () => {
    mocks.project!.manuscripts[0].content = "1화\n도현이 검을 들었다.\n2화\n유진이 불렀다.\n3화\n검은 안개이다.";
    const response = await call({ baseVersion: 3, blockIndexes: [2, 4] });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.createdAll.map((item: { title: string }) => item.title)).toEqual(["2화", "3화"]);
    const saved = mocks.saveProject.mock.calls[0][0] as Project;
    expect(saved.manuscripts.map((chapter) => chapter.content)).toEqual(["1화\n도현이 검을 들었다.", "유진이 불렀다.", "검은 안개이다."]);
  });

  it("rejects non-numeric positions", async () => {
    expect((await call({ baseVersion: 3, blockIndexes: [2, "4"] })).status).toBe(400);
  });
});
