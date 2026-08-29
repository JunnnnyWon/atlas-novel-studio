import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  saveProject: vi.fn(async <T>(project: T) => project),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    saveProject: mocks.saveProject,
    projectRoleForUser: vi.fn(async () => "owner"),
  };
});

import { POST } from "./route";
import { buildJsonBackup } from "@/lib/atlas2/export";
import type { Project } from "@/lib/atlas2/types";

function fixture(): Project {
  return {
    id: "old",
    title: "원작",
    topic: "원작",
    genre: "판타지",
    logline: "",
    premise: "",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: [],
    candidates: [{
      id: "canon-1", kind: "setting", title: "문", statement: "문은 밤에 바뀐다.", tags: [],
      confidence: 1, confidenceSource: "local", evidence: [], status: "approved", origin: "local",
      createdAt: 1, updatedAt: 1,
    }],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [
      { id: "c1", title: "1화", order: 0, content: "첫 회", version: 1, createdAt: 1, updatedAt: 1 },
      { id: "c2", title: "2화", order: 1, content: "둘째 회", version: 1, createdAt: 1, updatedAt: 1 },
    ],
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 1,
    genesisProvider: "local",
    genesisFallback: true,
  };
}

beforeEach(() => {
  mocks.saveProject.mockClear();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
});

describe("POST /api/atlas2/projects/from-backup", () => {
  it("creates a new project from a backup JSON", async () => {
    const backup = buildJsonBackup(fixture());
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(backup),
    }));
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.project.manuscripts).toHaveLength(2);
    expect(body.project.candidates).toHaveLength(1);
    expect(mocks.saveProject).toHaveBeenCalled();
  });

  it("rejects backups that include secrets", async () => {
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "x",
        manuscripts: [{ id: "c1", title: "1화", order: 0, content: "본문" }],
        revisions: [],
        settings: [],
        sources: [],
        token: "secret-token",
      }),
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("인증") });
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });
});
