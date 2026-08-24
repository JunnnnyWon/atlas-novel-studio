import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { DELETE, GET, PUT } from "./route";

const tempRoots: string[] = [];
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;

async function withWorkspacePath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-workspace-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_PATH = join(root, "workspace.json");
}

afterEach(async () => {
  process.env.ATLAS_WORKSPACE_PATH = originalWorkspacePath;
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("workspace API route", () => {
  it("round-trips the persisted workspace patch", async () => {
    await withWorkspacePath();
    const patch = {
      sources: [
        {
          id: "src-test",
          label: "route memo",
          kind: "synopsis",
          text: "강서준은 6화까지 회귀 사실을 모른다.",
          tags: ["강서준", "회귀"]
        }
      ],
      canonFacts: []
    };

    const putResponse = await PUT(
      new Request("http://atlas.test/api/workspace", {
        method: "PUT",
        body: JSON.stringify(patch)
      })
    );
    expect(putResponse.status).toBe(200);

    const getResponse = await GET(new Request("http://atlas.test/api/workspace"));
    await expect(getResponse.json()).resolves.toEqual(patch);
  });

  it("uses the selected storage backend with tenant/workspace scope", async () => {
    const calls: Array<{ operation: "read" | "write"; scope?: WorkspaceStorageScope }> = [];
    const patch = {
      sources: [
        {
          id: "src-storage",
          label: "storage memo",
          kind: "synopsis" as const,
          text: "저장소 포트 확인",
          tags: ["저장소"]
        }
      ],
      canonFacts: []
    };
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async (_workspacePath, scope) => {
        calls.push({ operation: "read", scope });
        return patch;
      },
      writeWorkspacePatch: async (nextPatch, _workspacePath, scope) => {
        calls.push({ operation: "write", scope });
        return nextPatch;
      },
      persistEvidenceSource: async () => patch,
      persistCanonDecision: async () => patch,
      appendAuditEvent: async (input) => ({
        at: input.at ?? "2026-07-05T00:00:00.000Z",
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        type: input.type,
        actor: input.actor,
        payload: input.payload
      }),
      readAuditEvents: async () => []
    };
    setWorkspaceStorageForTests(storage);

    const headers = {
      "X-Atlas-Tenant": "Writer A",
      "X-Atlas-Workspace": "Novel 1"
    };
    const putResponse = await PUT(
      new Request("http://atlas.test/api/workspace", {
        method: "PUT",
        headers,
        body: JSON.stringify(patch)
      })
    );
    const getResponse = await GET(new Request("http://atlas.test/api/workspace", { headers }));

    expect(putResponse.status).toBe(200);
    expect(getResponse.status).toBe(200);
    expect(calls).toEqual([
      { operation: "write", scope: { tenantId: "writer-a", workspaceId: "novel-1" } },
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("rejects malformed workspace patches before storage and audit writes", async () => {
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async () => {
        throw new Error("storage should not write malformed workspace patches");
      },
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async () => {
        throw new Error("audit should not run for malformed workspace patches");
      },
      readAuditEvents: async () => []
    });

    const response = await PUT(
      new Request("http://atlas.test/api/workspace", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          sources: [
            {
              id: "",
              label: "bad source",
              kind: "synopsis",
              text: "본문",
              tags: []
            }
          ],
          canonFacts: []
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "valid workspace patch is required"
    });
  });

  it("rejects malformed generated project metadata before storage and audit writes", async () => {
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async () => {
        throw new Error("storage should not write malformed generated projects");
      },
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async () => {
        throw new Error("audit should not run for malformed generated projects");
      },
      readAuditEvents: async () => []
    });

    const response = await PUT(
      new Request("http://atlas.test/api/workspace", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          project: {
            title: "",
            genre: "여성향 BL 미스터리",
            positioning: "주제 입력에서 생성",
            logline: "계약서가 사라진 밤 두 사람이 서로를 의심한다.",
            target: "여성향 BL 독자",
            characters: [],
            episodeBeats: [],
            foreshadowing: [],
            readerComments: []
          },
          sources: [],
          canonFacts: []
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "valid workspace patch is required"
    });
  });

  it("requires a tenant/workspace confirmation before deleting workspace data", async () => {
    await withWorkspacePath();

    const response = await DELETE(
      new Request("http://atlas.test/api/workspace", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ confirm: "wrong" })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "workspace delete confirmation required",
      expected: "writer-a/novel-1"
    });
  });

  it("deletes confirmed workspace data and returns a scoped deletion report", async () => {
    await withWorkspacePath();
    const patch = {
      sources: [
        {
          id: "src-delete",
          label: "delete memo",
          kind: "synopsis" as const,
          text: "삭제 테스트",
          tags: ["삭제"]
        }
      ],
      canonFacts: []
    };
    const headers = {
      "Content-Type": "application/json",
      "X-Atlas-Tenant": "Writer A",
      "X-Atlas-Workspace": "Novel 1"
    };
    const putResponse = await PUT(
      new Request("http://atlas.test/api/workspace", {
        method: "PUT",
        headers,
        body: JSON.stringify(patch)
      })
    );
    expect(putResponse.status).toBe(200);

    const response = await DELETE(
      new Request("http://atlas.test/api/workspace", {
        method: "DELETE",
        headers,
        body: JSON.stringify({ confirm: "writer-a/novel-1" })
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      ok: true,
      workspace: { tenantId: "writer-a", workspaceId: "novel-1" },
      deletion: { workspaceDeleted: true }
    });
    await expect(readFile(process.env.ATLAS_WORKSPACE_PATH as string, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
