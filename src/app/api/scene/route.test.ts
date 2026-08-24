import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { POST } from "./route";

const tempRoots: string[] = [];
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

async function withWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-scene-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_ROOT = root;
  delete process.env.ATLAS_WORKSPACE_PATH;
  return root;
}

afterEach(async () => {
  restoreEnv("ATLAS_WORKSPACE_ROOT", originalWorkspaceRoot);
  restoreEnv("ATLAS_WORKSPACE_PATH", originalWorkspacePath);
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("scene API route", () => {
  it("returns scene candidates with current workspace metadata", async () => {
    const root = await withWorkspaceRoot();
    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    await writeWorkspacePatch(
      {
        sources: [],
        canonFacts: [
          {
            id: "fact-extra",
            subject: "강서준",
            predicate: "protects",
            object: "윤도현",
            status: "confirmed",
            sourceId: "src-extra",
            tags: ["강서준", "윤도현"]
          }
        ]
      },
      workspace.workspacePath
    );

    const response = await POST(
      new Request("http://atlas.test/api/scene", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ tone: "보호" })
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.workspace).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      canonFacts: 1
    });
    expect(payload.candidates.length).toBeGreaterThan(0);
  });

  it("reads scene workspace patches through the selected storage backend", async () => {
    const calls: Array<{ operation: "read"; scope?: WorkspaceStorageScope }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async (_workspacePath, scope) => {
        calls.push({ operation: "read", scope });
        return { sources: [], canonFacts: [] };
      },
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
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

    const response = await POST(
      new Request("http://atlas.test/api/scene", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ tone: "보호" })
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("accepts expanded genre-neutral scene tones", async () => {
    const response = await POST(
      new Request("http://atlas.test/api/scene", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ tone: "단서" })
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      tone: "단서",
      candidates: expect.arrayContaining([
        expect.objectContaining({
          note: expect.stringContaining("단서")
        })
      ])
    });
  });

  it("rejects unsupported scene tones before reading workspace storage", async () => {
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => {
        throw new Error("storage should not run for unsupported tone");
      },
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async (input) => ({
        at: input.at ?? "2026-07-05T00:00:00.000Z",
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        type: input.type,
        actor: input.actor,
        payload: input.payload
      }),
      readAuditEvents: async () => []
    });

    const response = await POST(
      new Request("http://atlas.test/api/scene", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ tone: "복수" })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Unsupported scene tone",
      allowedTones: ["의심", "후회", "보호", "갈등", "단서", "화해"]
    });
  });
});
