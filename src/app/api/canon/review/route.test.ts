import { afterEach, describe, expect, it } from "vitest";
import { setWorkspaceStorageForTests, type WorkspaceStorage } from "@/lib/atlas-storage";
import { GET, POST } from "./route";

afterEach(() => {
  setWorkspaceStorageForTests(undefined);
});

describe("canon review API route", () => {
  it("records candidate review decisions without mutating canon", async () => {
    const calls: Array<{ operation: "read" | "audit"; payload?: Record<string, unknown> }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async () => {
        calls.push({ operation: "read" });
        return { sources: [], canonFacts: [] };
      },
      writeWorkspacePatch: async () => {
        throw new Error("canon review must not mutate workspace canon");
      },
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => {
        throw new Error("canon review must not approve/reject canon");
      },
      appendAuditEvent: async (input) => {
        calls.push({ operation: "audit", payload: input.payload });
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
      new Request("http://atlas.test/api/canon/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          candidateId: "candidate-ring",
          decision: "needs_changes",
          reviewerRole: "writer",
          comment: "원문 전체가 아니라 요약만 audit에 남겨야 합니다.",
          sourceText: "원문 전문은 저장되면 안 됩니다."
        })
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      review: {
        candidateId: "candidate-ring",
        decision: "needs_changes",
        commentLength: 30
      }
    });
    expect(calls).toEqual([
      { operation: "read" },
      {
        operation: "audit",
        payload: {
          candidateId: "candidate-ring",
          decision: "needs_changes",
          reviewerRole: "writer",
          commentLength: 30
        }
      }
    ]);
    expect(JSON.stringify(calls)).not.toContain("원문 전문");
    expect(JSON.stringify(calls)).not.toContain("원문 전체");
  });

  it("lists redacted candidate review events for the selected workspace", async () => {
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async (input) => ({
        at: input.at ?? "2026-07-06T00:00:00.000Z",
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        type: input.type,
        actor: input.actor,
        payload: input.payload
      }),
      readAuditEvents: async () => [
        {
          at: "2026-07-06T00:00:00.000Z",
          tenantId: "writer-a",
          workspaceId: "novel-1",
          type: "canon.reviewed",
          actor: "writer",
          payload: {
            candidateId: "candidate-ring",
            decision: "ready_for_owner",
            reviewerRole: "writer",
            commentLength: 12
          }
        },
        {
          at: "2026-07-06T00:01:00.000Z",
          tenantId: "writer-a",
          workspaceId: "novel-1",
          type: "agent.run",
          actor: "agent",
          payload: {}
        }
      ]
    });

    const response = await GET(
      new Request("http://atlas.test/api/canon/review", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      reviews: [
        {
          candidateId: "candidate-ring",
          decision: "ready_for_owner",
          reviewerRole: "writer",
          commentLength: 12
        }
      ]
    });
  });
});
