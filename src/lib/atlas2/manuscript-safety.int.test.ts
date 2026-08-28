import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/atlas2/types";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  saveProject: vi.fn(),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    getProject: mocks.getProject,
    saveProject: mocks.saveProject,
    hasAtlas2Postgres: () => false,
    projectRoleForUser: vi.fn(async () => "owner"),
  };
});

import { PATCH } from "@/app/api/atlas2/projects/[id]/manuscripts/[chapterId]/route";
import { getRecoveryDraft } from "./recovery-drafts";

function makeProject(version: number, content: string): Project {
  return {
    id: "project-1", title: "작품", topic: "", genre: "", logline: "", premise: "",
    toneTags: [], characters: [], episodeSeeds: [], sources: [], candidates: [], reviews: [], answers: [],
    creationMode: "manuscript",
    manuscripts: [{ id: "chapter-1", title: "1화", order: 0, content, version, createdAt: 1, updatedAt: version }],
    manuscriptRevisions: [], createdAt: 1, updatedAt: version, genesisProvider: "local", genesisFallback: true,
  };
}

describe("INT-003 manuscript conflict preserves both sides", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "atlas2-rcv-"));
    process.env.ATLAS2_DATA_DIR = dir;
    delete process.env.DATABASE_URL;
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("stores the losing client draft and keeps the server chapter", async () => {
    const server = makeProject(2, "서버에 먼저 저장된 원고입니다.");
    mocks.getProject.mockResolvedValue(server);
    const response = await PATCH(new Request("http://atlas.test/api/atlas2/projects/project-1/manuscripts/chapter-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseVersion: 1,
        title: "1화",
        content: "이 창에서만 고친 원고입니다.",
      }),
    }), { params: Promise.resolve({ id: "project-1", chapterId: "chapter-1" }) });
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error).toBe("version-conflict");
    expect(body.serverChapter.content).toBe("서버에 먼저 저장된 원고입니다.");
    expect(body.recoveryDraftId).toMatch(/^rcv_/);
    const draft = await getRecoveryDraft("project-1", body.recoveryDraftId);
    expect(draft?.content).toBe("이 창에서만 고친 원고입니다.");
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });

  it("returns a slim chapter payload on success", async () => {
    const project = makeProject(1, "처음 원고");
    mocks.getProject.mockResolvedValue(project);
    mocks.saveProject.mockImplementation(async (next: Project) => next);
    const response = await PATCH(new Request("http://atlas.test/api/atlas2/projects/project-1/manuscripts/chapter-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseVersion: 1, content: "저장한 원고" }),
    }), { params: Promise.resolve({ id: "project-1", chapterId: "chapter-1" }) });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.project).toBeUndefined();
    expect(body.chapter).toMatchObject({ id: "chapter-1", version: 2 });
    expect(body.serverVersion).toBe(2);
  });
});
