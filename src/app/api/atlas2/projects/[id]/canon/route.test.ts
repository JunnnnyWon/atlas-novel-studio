import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/atlas2/types";

const mocks = vi.hoisted(() => ({ saves: 0, failFirst: 0 }));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  const project = (): Project => ({
    id: "proj-c", title: "t", topic: "t", genre: "g", logline: "", premise: "", toneTags: [], characters: [], episodeSeeds: [],
    sources: [], reviews: [], answers: [], creationMode: "manuscript", manuscripts: [], manuscriptRevisions: [],
    createdAt: 1, updatedAt: 1, genesisProvider: "local", genesisFallback: true,
    candidates: [{ id: "cand-1", kind: "character", title: "공작", statement: "공작은 남편이다.", tags: [], confidence: 0.9, evidence: [], status: "pending", origin: "gemini", createdAt: 1, updatedAt: 1 }],
  } as unknown as Project);
  return {
    ...actual,
    getProject: vi.fn(async () => project()),
    projectRoleForUser: vi.fn(async () => "owner"),
    saveProject: vi.fn(async (value: Project) => {
      mocks.saves += 1;
      if (mocks.failFirst > 0) { mocks.failFirst -= 1; throw new actual.Atlas2WriteConflictError(); }
      return value;
    }),
  };
});
vi.mock("@/lib/atlas2/collaboration", () => ({ recordAuditEvent: vi.fn(async () => undefined) }));

import { POST } from "./route";

const call = () => POST(new Request("http://atlas.test/api/atlas2/projects/proj-c/canon", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ candidateId: "cand-1", action: "approve" }),
}), { params: Promise.resolve({ id: "proj-c" }) });

beforeEach(() => {
  mocks.saves = 0;
  mocks.failFirst = 0;
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
});

describe("POST canon decision under concurrent saves", () => {
  it("reloads and reapplies after a write conflict", async () => {
    mocks.failFirst = 2;
    const response = await call();
    expect(response.status).toBe(200);
    expect((await response.json()).candidate.status).toBe("approved");
    expect(mocks.saves).toBe(3);
  });

  it("gives up with 409 instead of a server error", async () => {
    mocks.failFirst = 10;
    const response = await call();
    expect(response.status).toBe(409);
  });
});
