import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CanonCandidate, Project } from "@/lib/atlas2/types";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  saveProject: vi.fn(),
  runExtract: vi.fn(),
  id: 0,
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    getProject: mocks.getProject,
    saveProject: mocks.saveProject,
    newId: (prefix: string) => `${prefix}-${++mocks.id}`,
    projectRoleForUser: vi.fn(async () => "owner"),
  };
});

vi.mock("@/lib/atlas2/ai", () => ({ runExtract: mocks.runExtract }));

import { POST } from "./route";
import { Atlas2WriteConflictError } from "@/lib/atlas2/store";

function makeProject(version = 1, content = "세린은 새벽 기록관의 문을 열었다."): Project {
  return {
    id: "project-1", title: "새벽의 기록관", topic: "새벽의 기록관", genre: "판타지", logline: "", premise: "",
    toneTags: [], characters: [], episodeSeeds: [], sources: [], candidates: [], reviews: [], answers: [],
    creationMode: "manuscript",
    manuscripts: [{ id: "chapter-1", title: "1화", order: 0, content, version, createdAt: 1, updatedAt: version }],
    manuscriptRevisions: [], createdAt: 1, updatedAt: version, genesisProvider: "local", genesisFallback: true,
  };
}

function extractedCandidate(evidence: string): CanonCandidate {
  return {
    id: "candidate-1", kind: "setting", title: "새벽 기록관", statement: "세린은 새벽 기록관의 문을 연다.",
    tags: ["기록관"], confidence: 0.8, confidenceSource: "deepseek", evidence: [evidence], status: "pending",
    origin: "deepseek", createdAt: 2, updatedAt: 2,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.id = 0;
  delete process.env.DATABASE_URL;
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
});

describe("POST manuscript analyze", () => {
  it("merges analysis into the latest project without overwriting a concurrent manuscript save", async () => {
    const initial = makeProject();
    const concurrentlySaved = makeProject(2, "세린은 원고를 고쳐 새벽 기록관의 문을 다시 열었다.");
    mocks.getProject.mockResolvedValueOnce(initial).mockResolvedValueOnce(concurrentlySaved);
    mocks.runExtract.mockImplementation(async (project: Project) => {
      const source = project.sources[0];
      return { candidates: [extractedCandidate(source.spans[0].id)], provider: "deepseek", fallback: false };
    });
    mocks.saveProject.mockImplementation(async (project: Project) => project);

    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/project-1/manuscripts/chapter-1/analyze", { method: "POST" }), {
      params: Promise.resolve({ id: "project-1", chapterId: "chapter-1" }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.project.manuscripts[0]).toMatchObject({ version: 2, content: concurrentlySaved.manuscripts[0].content });
    expect(body.project.manuscripts[0].lastAnalyzedRevisionId).toBeUndefined();
    expect(body.project.sources).toHaveLength(1);
    expect(body.project.candidates).toHaveLength(1);
    expect(body.project.manuscriptRevisions[0]).toMatchObject({ chapterId: "chapter-1", version: 1, reason: "analysis" });
  });

  it("retries a project write conflict against fresh state", async () => {
    const initial = makeProject();
    const latest = makeProject();
    const afterConflict = makeProject(2, "자동 저장된 최신 원고 내용입니다.");
    mocks.getProject.mockResolvedValueOnce(initial).mockResolvedValueOnce(latest).mockResolvedValueOnce(afterConflict);
    mocks.runExtract.mockResolvedValue({ candidates: [], provider: "local", fallback: true });
    mocks.saveProject.mockRejectedValueOnce(new Atlas2WriteConflictError()).mockImplementationOnce(async (project: Project) => project);

    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/project-1/manuscripts/chapter-1/analyze", { method: "POST" }), {
      params: Promise.resolve({ id: "project-1", chapterId: "chapter-1" }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.saveProject).toHaveBeenCalledTimes(2);
    expect(body.project.manuscripts[0]).toMatchObject({ version: 2, content: afterConflict.manuscripts[0].content });
    expect(body.project.sources).toHaveLength(1);
  });
});
