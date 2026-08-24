import { afterEach, describe, expect, it } from "vitest";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "@/lib/atlas-storage";
import { POST } from "./route";

afterEach(() => {
  setWorkspaceStorageForTests(undefined);
});

describe("project start API route", () => {
  it("creates and persists a generated workspace patch from one natural-language topic", async () => {
    const calls: Array<{ patchTitle?: string; scope?: WorkspaceStorageScope; auditType?: string }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async (patch, _workspacePath, scope) => {
        calls.push({ patchTitle: patch.project?.title, scope });
        return patch;
      },
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async (input, _auditPath, scope) => {
        calls.push({ auditType: input.type, scope });
        return {
          at: input.at ?? "2026-07-06T00:00:00.000Z",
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

    const response = await POST(
      new Request("http://atlas.test/api/project/start", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          topic: "계약 결혼을 끝내려던 밤 사라진 계약서 때문에 서로를 의심하는 여성향 BL 미스터리",
          persist: true
        })
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.patch.project.title).toContain("계약");
    expect(payload.patch.sources[0].id).toBe("src-genesis-topic");
    expect(payload.modelRun.provider).toBe("local");
    expect(calls).toEqual([
      { patchTitle: expect.stringContaining("계약"), scope: { tenantId: "writer-a", workspaceId: "novel-1" } },
      { auditType: "project.started", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("rejects an empty project topic before storage writes", async () => {
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async () => {
        throw new Error("storage should not write empty project topics");
      },
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async () => {
        throw new Error("audit should not run for empty project topics");
      },
      readAuditEvents: async () => []
    });

    const response = await POST(
      new Request("http://atlas.test/api/project/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: "   ", persist: true })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "project topic is required"
    });
  });
});
