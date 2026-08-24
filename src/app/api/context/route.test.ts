import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setContextRetrieverForTests } from "../../../lib/atlas-retrieval";
import { writeWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { POST } from "./route";

const tempRoots: string[] = [];
const originalMaxContextQueryBytes = process.env.ATLAS_MAX_CONTEXT_QUERY_BYTES;
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

async function withWorkspacePath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-context-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_PATH = join(root, "workspace.json");
}

afterEach(async () => {
  restoreEnv("ATLAS_MAX_CONTEXT_QUERY_BYTES", originalMaxContextQueryBytes);
  restoreEnv("ATLAS_WORKSPACE_PATH", originalWorkspacePath);
  setContextRetrieverForTests(undefined);
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("context API route", () => {
  it("uses persisted workspace sources and canon facts when building packets", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch(
      {
        sources: [
          {
            id: "src-blue-pen",
            label: "푸른 만년필 단서",
            kind: "clue",
            text: "푸른 만년필은 재단 서고 출입 기록의 위조 흔적과 연결된다.",
            tags: ["푸른 만년필", "재단 서고", "위조"]
          }
        ],
        canonFacts: [
          {
            id: "fact-blue-pen",
            subject: "푸른 만년필",
            predicate: "connects-to",
            object: "재단 서고 출입 기록 위조",
            status: "confirmed",
            sourceId: "src-blue-pen",
            tags: ["푸른 만년필", "위조"]
          }
        ]
      },
      process.env.ATLAS_WORKSPACE_PATH
    );

    const response = await POST(
      new Request("http://atlas.test/api/context", {
        method: "POST",
        body: JSON.stringify({ query: "푸른 만년필은 무엇과 연결되는가?" })
      })
    );

    const packet = await response.json();
    expect(packet.includedSources[0]?.label).toBe("푸른 만년필 단서");
    expect(packet.canonFacts[0]).toContain("재단 서고 출입 기록 위조");
    expect(packet.includedSources.some((source: { retrievalMethods: string[] }) => source.retrievalMethods.includes("graph"))).toBe(true);
    expect(packet.retrievalTrace.some((trace: { method: string }) => trace.method === "graph")).toBe(true);
  });

  it("reads workspace patches through the selected storage backend", async () => {
    const calls: Array<{ operation: "read"; scope?: WorkspaceStorageScope }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async (_workspacePath, scope) => {
        calls.push({ operation: "read", scope });
        return {
          sources: [
            {
              id: "src-storage-context",
              label: "저장소 컨텍스트",
              kind: "clue",
              text: "푸른 만년필은 재단 서고 출입 기록의 위조 흔적과 연결된다.",
              tags: ["푸른 만년필", "재단 서고"]
            }
          ],
          canonFacts: []
        };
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
      new Request("http://atlas.test/api/context", {
        method: "POST",
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ query: "푸른 만년필" })
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("builds packets through the configured context retriever", async () => {
    const calls: Array<{ query: string; scope?: { tenantId: string; workspaceId: string } }> = [];
    setContextRetrieverForTests({
      kind: "postgres",
      retrieve: async (input) => {
        calls.push({ query: input.query, scope: input.scope });
        return {
          sources: [
            {
              sourceId: "src-indexed-route",
              label: "인덱스 검색 결과",
              reason: "configured retriever match",
              score: 91,
              text: "검은 반지는 재단 기록실 출입 권한이다.",
              retrievalMethods: ["exact", "graph"]
            }
          ],
          trace: [
            {
              method: "graph",
              sourceId: "src-indexed-route",
              score: 91,
              reason: "configured retriever match"
            }
          ]
        };
      }
    });
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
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
      new Request("http://atlas.test/api/context", {
        method: "POST",
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ query: "검은 반지" })
      })
    );

    const packet = await response.json();
    expect(packet.includedSources[0]).toMatchObject({
      sourceId: "src-indexed-route",
      reason: "configured retriever match",
      retrievalMethods: ["exact", "graph"]
    });
    expect(packet.retrievalTrace[0]).toMatchObject({
      method: "graph",
      sourceId: "src-indexed-route"
    });
    expect(calls).toEqual([
      {
        query: "검은 반지",
        scope: { tenantId: "writer-a", workspaceId: "novel-1" }
      }
    ]);
  });

  it("rejects oversized context queries before storage and retrieval", async () => {
    process.env.ATLAS_MAX_CONTEXT_QUERY_BYTES = "8";
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => {
        throw new Error("storage should not run for oversized query");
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
    setContextRetrieverForTests({
      kind: "postgres",
      retrieve: async () => {
        throw new Error("retriever should not run for oversized query");
      }
    });

    const response = await POST(
      new Request("http://atlas.test/api/context", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({ query: "가나다" })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Context query exceeds max query size"
    });
  });
});
