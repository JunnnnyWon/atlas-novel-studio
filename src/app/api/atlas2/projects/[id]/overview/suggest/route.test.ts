import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OverviewSuggestion, Project } from "@/lib/atlas2/types";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  saveProject: vi.fn(),
  runManuscriptOverview: vi.fn(),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    getProject: mocks.getProject,
    saveProject: mocks.saveProject,
    projectRoleForUser: vi.fn(async () => "owner"),
  };
});

vi.mock("@/lib/atlas2/ai", () => ({ runManuscriptOverview: mocks.runManuscriptOverview }));

import { POST } from "./route";

function project(overrides: Partial<Project> = {}): Project {
  const now = 1_700_000_000_000;
  return {
    id: "project-1",
    title: "새벽의 기록관",
    topic: "새벽의 기록관",
    genre: "미스터리",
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
    manuscripts: [{ id: "chapter-1", title: "1화", order: 0, content: "기록관 문이 새벽에 열렸다.", version: 1, createdAt: now, updatedAt: now }],
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: "local",
    genesisFallback: true,
    overviewStatus: "empty",
    ...overrides,
  };
}

const suggestion: OverviewSuggestion = {
  title: "새벽의 기록관",
  genre: "미스터리",
  logline: "새벽에 열린 기록관의 비밀을 좇는다.",
  premise: "문이 열리고 한 작가가 안으로 들어간다.",
  toneTags: ["서늘함"],
  characters: [],
  episodeSeeds: [{ no: 1, title: "1화", beat: "기록관 문이 열린다." }],
  sourceChapters: [{ chapterId: "chapter-1", version: 1 }],
  provider: "deepseek",
  generatedAt: 1_700_000_001_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
  mocks.saveProject.mockImplementation(async (value: Project) => value);
});

describe("POST /api/atlas2/projects/:id/overview/suggest", () => {
  it("merges a DeepSeek suggestion into the latest project without replacing a concurrent manuscript save", async () => {
    const initial = project();
    const latest = project({ manuscripts: [{ ...initial.manuscripts[0], content: "작가가 원고를 더 썼다.", version: 2 }] });
    mocks.getProject.mockResolvedValueOnce(initial).mockResolvedValueOnce(latest).mockResolvedValueOnce(latest);
    mocks.runManuscriptOverview.mockResolvedValue({ ok: true, suggestion });

    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/project-1/overview/suggest", { method: "POST" }), { params: Promise.resolve({ id: "project-1" }) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.project.overviewStatus).toBe("suggested");
    expect(body.project.overviewSuggestion.provider).toBe("deepseek");
    expect(body.project.manuscripts[0]).toMatchObject({ version: 2, content: "작가가 원고를 더 썼다." });
    expect(mocks.saveProject).toHaveBeenCalledTimes(1);
  });

  it("records failure without creating a fake suggestion", async () => {
    const initial = project();
    mocks.getProject.mockResolvedValue(initial);
    mocks.runManuscriptOverview.mockResolvedValue({ ok: false, reason: "AI 개요 도우미가 연결되지 않았습니다." });

    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/project-1/overview/suggest", { method: "POST" }), { params: Promise.resolve({ id: "project-1" }) });
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.project.overviewStatus).toBe("failed");
    expect(body.project.overviewSuggestion).toBeUndefined();
  });

  it("keeps overview empty when the manuscript is not ready yet", async () => {
    const initial = project({ manuscripts: [{ ...project().manuscripts[0], content: "" }] });
    mocks.getProject.mockResolvedValue(initial);
    mocks.runManuscriptOverview.mockResolvedValue({ ok: false, reason: "개요를 제안할 원고가 충분하지 않습니다." });

    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/project-1/overview/suggest", { method: "POST" }), { params: Promise.resolve({ id: "project-1" }) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.retryable).toBe(true);
    expect(body.project.overviewStatus).toBe("empty");
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });

  it("rejects overview suggestion for idea projects", async () => {
    mocks.getProject.mockResolvedValue(project({ creationMode: "idea" }));

    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/project-1/overview/suggest", { method: "POST" }), { params: Promise.resolve({ id: "project-1" }) });

    expect(response.status).toBe(400);
    expect(mocks.runManuscriptOverview).not.toHaveBeenCalled();
  });
});
