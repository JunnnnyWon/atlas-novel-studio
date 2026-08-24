import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAuditEvents } from "../../../lib/atlas-audit";
import { readWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { POST } from "./route";

const tempRoots: string[] = [];
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;
const originalObjectStorageRoot = process.env.ATLAS_OBJECT_STORAGE_ROOT;
const originalObjectStorageBucket = process.env.ATLAS_OBJECT_STORAGE_BUCKET;

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

async function withWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-upload-persist-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_ROOT = root;
  delete process.env.ATLAS_WORKSPACE_PATH;
  return root;
}

afterEach(async () => {
  restoreEnv("ATLAS_WORKSPACE_ROOT", originalWorkspaceRoot);
  restoreEnv("ATLAS_WORKSPACE_PATH", originalWorkspacePath);
  restoreEnv("ATLAS_OBJECT_STORAGE_ROOT", originalObjectStorageRoot);
  restoreEnv("ATLAS_OBJECT_STORAGE_BUCKET", originalObjectStorageBucket);
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("upload API source persistence", () => {
  it("persists uploaded text source evidence when persist is requested", async () => {
    const root = await withWorkspaceRoot();
    process.env.ATLAS_OBJECT_STORAGE_ROOT = join(root, "source-assets");
    const text = "강의실 창가에 오래된 사진이 놓여 있다.";
    const formData = new FormData();
    formData.set("file", new File([text], "atmosphere.txt", { type: "text/plain" }));
    formData.set("persist", "true");

    const response = await POST(
      new Request("http://atlas.test/api/upload", {
        method: "POST",
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: formData
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.workspace).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      sources: 1,
      canonFacts: 0
    });
    expect(payload.asset).toMatchObject({
      storageKind: "file",
      bytes: Buffer.byteLength(text, "utf8"),
      contentType: "text/plain; charset=utf-8"
    });
    expect(await readFile(payload.asset.uri.replace("file://", ""), "utf8")).toBe(text);

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const persisted = await readWorkspacePatch(workspace.workspacePath);
    expect(persisted.sources[0]).toMatchObject({
      label: "atmosphere.txt",
      text
    });

    const auditEvents = await readAuditEvents(workspace.auditPath);
    expect(auditEvents[0]?.type).toBe("source.imported");
    expect(auditEvents[0]?.payload).toMatchObject({
      asset: {
        key: payload.asset.key,
        bytes: Buffer.byteLength(text, "utf8"),
        sha256: payload.asset.sha256,
        storageKind: "file"
      }
    });
    expect(JSON.stringify(auditEvents)).not.toContain(text);
  });

  it("persists uploaded sources through the selected storage backend", async () => {
    const assetRoot = await mkdtemp(join(tmpdir(), "atlas-upload-assets-"));
    tempRoots.push(assetRoot);
    process.env.ATLAS_OBJECT_STORAGE_ROOT = assetRoot;
    const calls: Array<{ operation: "source" | "audit"; scope?: WorkspaceStorageScope }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async (source, _workspacePath, scope) => {
        calls.push({ operation: "source", scope });
        return { sources: [source], canonFacts: [] };
      },
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async (input, _auditPath, scope) => {
        calls.push({ operation: "audit", scope });
        return {
          at: input.at ?? "2026-07-05T00:00:00.000Z",
          tenantId: input.tenantId,
          workspaceId: input.workspaceId,
          type: input.type,
          actor: input.actor,
          payload: input.payload
        };
      },
      readAuditEvents: async () => []
    };
    setWorkspaceStorageForTests(storage);

    const formData = new FormData();
    formData.set("file", new File(["장면 메모"], "scene.txt", { type: "text/plain" }));
    formData.set("persist", "true");

    const response = await POST(
      new Request("http://atlas.test/api/upload", {
        method: "POST",
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: formData
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "source", scope: { tenantId: "writer-a", workspaceId: "novel-1" } },
      { operation: "audit", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });
});
