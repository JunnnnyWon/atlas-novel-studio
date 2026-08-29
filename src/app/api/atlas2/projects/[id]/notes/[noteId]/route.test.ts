import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectedTextHash } from "@/lib/atlas2/checksum";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  saveProject: vi.fn(async <T>(project: T) => project),
  getManuscriptNote: vi.fn(),
  updateManuscriptNoteStatus: vi.fn(),
  recordAuditEvent: vi.fn(),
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

vi.mock("@/lib/atlas2/collaboration", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/collaboration")>();
  return {
    ...actual,
    getManuscriptNote: mocks.getManuscriptNote,
    updateManuscriptNoteStatus: mocks.updateManuscriptNoteStatus,
    recordAuditEvent: mocks.recordAuditEvent,
  };
});

import { POST } from "./route";
import type { Project } from "@/lib/atlas2/types";

function projectWith(content: string): Project {
  return {
    id: "p1", title: "작품", topic: "", genre: "", logline: "", premise: "",
    toneTags: [], characters: [], episodeSeeds: [], sources: [], candidates: [],
    reviews: [], answers: [], creationMode: "manuscript",
    manuscripts: [{ id: "c1", title: "1화", order: 0, content, version: 1, createdAt: 1, updatedAt: 1 }],
    manuscriptRevisions: [], createdAt: 1, updatedAt: 1, genesisProvider: "local", genesisFallback: true,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
});

describe("POST suggestion accept", () => {
  it("rejects when the selected span moved", async () => {
    const content = "첫 회 원문";
    mocks.getProject.mockResolvedValue(projectWith(content));
    mocks.getManuscriptNote.mockResolvedValue({
      id: "note-1",
      projectId: "p1",
      chapterId: "c1",
      start: 0,
      end: 3,
      kind: "suggestion",
      body: "첫 회차",
      selectedText: "첫 회",
      selectedTextHash: selectedTextHash("첫 회"),
      status: "open",
      chapterVersion: 1,
      authorId: "u1",
      createdAt: 1,
      updatedAt: 1,
    });
    mocks.getProject.mockResolvedValue(projectWith("다른 문장 원문"));
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/p1/notes/note-1", { method: "POST" }), {
      params: Promise.resolve({ id: "p1", noteId: "note-1" }),
    });
    expect(response.status).toBe(409);
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });
});
