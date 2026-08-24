import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { POST } from "./route";

const tempRoots: string[] = [];
const originalMaxReviewDraftBytes = process.env.ATLAS_MAX_REVIEW_DRAFT_BYTES;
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
  const root = await mkdtemp(join(tmpdir(), "atlas-review-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_ROOT = root;
  delete process.env.ATLAS_WORKSPACE_PATH;
  return root;
}

afterEach(async () => {
  restoreEnv("ATLAS_MAX_REVIEW_DRAFT_BYTES", originalMaxReviewDraftBytes);
  restoreEnv("ATLAS_WORKSPACE_ROOT", originalWorkspaceRoot);
  restoreEnv("ATLAS_WORKSPACE_PATH", originalWorkspacePath);
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("review API route", () => {
  it("reviews drafts against persisted workspace knowledge-state canon", async () => {
    const root = await withWorkspaceRoot();
    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    await writeWorkspacePatch(
      {
        sources: [
          {
            id: "src-ring-secret",
            label: "검은 반지 지식 상태",
            kind: "clue",
            text: "강서준은 7화까지 검은 반지의 정체를 모른다.",
            tags: ["강서준", "검은 반지", "지식상태"]
          }
        ],
        canonFacts: [
          {
            id: "fact-ring-secret",
            subject: "강서준",
            predicate: "does-not-know",
            object: "7화까지 검은 반지의 정체",
            status: "confirmed",
            sourceId: "src-ring-secret",
            tags: ["강서준", "검은 반지", "지식상태"]
          }
        ]
      },
      workspace.workspacePath
    );

    const response = await POST(
      new Request("http://atlas.test/api/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          draft: "서준은 검은 반지의 정체를 알고 있었다."
        })
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.workspace).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      canonFacts: 1,
      sources: 1
    });
    expect(payload.issues.some((issue: { id: string; evidence: string }) => (
      issue.id === "knowledge-leak" && issue.evidence.includes("검은 반지의 정체")
    ))).toBe(true);
  });

  it("reads review workspace patches through the selected storage backend", async () => {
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
      new Request("http://atlas.test/api/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ draft: "검토 원고" })
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("reviews long manuscript drafts in episode-sized batches", async () => {
    const root = await withWorkspaceRoot();
    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    await writeWorkspacePatch(
      {
        sources: [
          {
            id: "src-ring-secret",
            label: "검은 반지 지식 상태",
            kind: "clue",
            text: "강서준은 7화까지 검은 반지의 정체를 모른다.",
            tags: ["강서준", "검은 반지", "지식상태"]
          }
        ],
        canonFacts: [
          {
            id: "fact-ring-secret",
            subject: "강서준",
            predicate: "does-not-know",
            object: "7화까지 검은 반지의 정체",
            status: "confirmed",
            sourceId: "src-ring-secret",
            tags: ["강서준", "검은 반지", "지식상태"]
          }
        ]
      },
      workspace.workspacePath
    );

    const response = await POST(
      new Request("http://atlas.test/api/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          drafts: [
            { episode: 1, title: "도입", text: "서준은 검은 반지의 정체를 알고 있었다." },
            { episode: 2, title: "문체", text: "그는 차갑게 차갑게 웃었다." }
          ]
        })
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      mode: "batch",
      batch: {
        mode: "batch",
        itemCount: 2,
        severityCounts: {
          critical: expect.any(Number),
          warning: expect.any(Number)
        }
      }
    });
    expect(payload.batch.severityCounts.critical).toBeGreaterThan(0);
    expect(payload.batch.severityCounts.warning).toBeGreaterThan(0);
    expect(payload.batch.items[0]).toMatchObject({
      episode: 1,
      title: "도입",
      issueCount: expect.any(Number)
    });
  });

  it("rejects oversized draft input before reading workspace storage", async () => {
    process.env.ATLAS_MAX_REVIEW_DRAFT_BYTES = "8";
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => {
        throw new Error("storage should not run for oversized draft");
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
      new Request("http://atlas.test/api/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ draft: "가나다" })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Review draft exceeds max draft size"
    });
  });
});
