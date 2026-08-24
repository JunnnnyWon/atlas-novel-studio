import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAuditEvents } from "../../../lib/atlas-audit";
import { writeWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { GET, POST } from "./route";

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
  const root = await mkdtemp(join(tmpdir(), "atlas-reader-route-"));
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

describe("reader API route", () => {
  it("returns reader signals with current workspace metadata", async () => {
    const root = await withWorkspaceRoot();
    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    await writeWorkspacePatch(
      {
        sources: [],
        canonFacts: [
          {
            id: "fact-extra",
            subject: "푸른 만년필",
            predicate: "connects-to",
            object: "재단 서고 위조",
            status: "confirmed",
            sourceId: "src-extra",
            tags: ["푸른 만년필"]
          }
        ],
        project: {
          title: "독자 반응 테스트 작품",
          genre: "미스터리",
          positioning: "독자 반응 테스트 fixture",
          logline: "푸른 만년필 단서를 추적하는 미스터리",
          target: "단서 회수를 기대하는 독자",
          characters: [],
          episodeBeats: [],
          foreshadowing: [],
          readerComments: [
            {
              id: "r-typo",
              episode: 3,
              text: "오탈자 있어요. 서고가 서고오로 되어 있습니다."
            }
          ]
        }
      },
      workspace.workspacePath
    );

    const response = await GET(
      new Request("http://atlas.test/api/reader", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.workspace).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      canonFacts: 1
    });
    expect(payload.total).toBeGreaterThan(0);
  });

  it("reads reader workspace patches through the selected storage backend", async () => {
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

    const response = await GET(
      new Request("http://atlas.test/api/reader", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("imports writer-provided platform reader data as opt-in redacted workspace comments", async () => {
    const root = await withWorkspaceRoot();
    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const commentText = "3화 설정 오류 같아요. 검은 반지가 갑자기 나왔습니다.";

    const response = await POST(
      new Request("http://atlas.test/api/reader", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          provider: "naver-series",
          importMode: "writer-opt-in",
          comments: [
            {
              externalId: "comment-1",
              episode: 3,
              text: commentText,
              likeCount: 4
            }
          ]
        })
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      imported: 1,
      provider: "naver-series",
      importMode: "writer-opt-in"
    });
    expect(payload.signals[0]).toMatchObject({
      comment: {
        episode: 3
      },
      category: "설정 오류",
      actionability: "high"
    });

    const getResponse = await GET(
      new Request("http://atlas.test/api/reader", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );
    const getPayload = await getResponse.json();
    expect(JSON.stringify(getPayload.signals)).toContain(commentText);

    const auditEvents = await readAuditEvents(workspace.auditPath);
    expect(auditEvents[0]).toMatchObject({
      type: "reader.imported",
      actor: "writer",
      payload: {
        provider: "naver-series",
        importMode: "writer-opt-in",
        imported: 1
      }
    });
    expect(JSON.stringify(auditEvents)).not.toContain(commentText);
  });
});
