import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAuditEvents } from "../../../lib/atlas-audit";
import { atlasAgentCostKey, recordAtlasModelCostForTests, resetAtlasModelCostCapsForTests } from "../../../lib/atlas-cost-cap";
import { resetAtlasRateLimitsForTests } from "../../../lib/atlas-rate-limit";
import { setContextRetrieverForTests } from "../../../lib/atlas-retrieval";
import { writeWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { createMemoryAtlasUsageLedger, setAtlasUsageLedgerForTests } from "../../../lib/atlas-usage-ledger";
import { POST } from "./route";

const tempRoots: string[] = [];
const originalMaxAgentInputBytes = process.env.ATLAS_MAX_AGENT_INPUT_BYTES;
const originalAgentRateLimitMax = process.env.ATLAS_AGENT_RATE_LIMIT_MAX;
const originalAgentRateLimitWindowMs = process.env.ATLAS_AGENT_RATE_LIMIT_WINDOW_MS;
const originalAgentCostCapUsd = process.env.ATLAS_AGENT_COST_CAP_USD;
const originalAgentCostCapWindowMs = process.env.ATLAS_AGENT_COST_CAP_WINDOW_MS;
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;

async function withWorkspacePath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-agent-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_PATH = join(root, "workspace.json");
}

async function withWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-agent-route-tenants-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_ROOT = root;
  delete process.env.ATLAS_WORKSPACE_PATH;
  return root;
}

afterEach(async () => {
  process.env.ATLAS_MAX_AGENT_INPUT_BYTES = originalMaxAgentInputBytes;
  process.env.ATLAS_AGENT_RATE_LIMIT_MAX = originalAgentRateLimitMax;
  process.env.ATLAS_AGENT_RATE_LIMIT_WINDOW_MS = originalAgentRateLimitWindowMs;
  process.env.ATLAS_AGENT_COST_CAP_USD = originalAgentCostCapUsd;
  process.env.ATLAS_AGENT_COST_CAP_WINDOW_MS = originalAgentCostCapWindowMs;
  process.env.ATLAS_WORKSPACE_PATH = originalWorkspacePath;
  process.env.ATLAS_WORKSPACE_ROOT = originalWorkspaceRoot;
  resetAtlasRateLimitsForTests();
  resetAtlasModelCostCapsForTests();
  setContextRetrieverForTests(undefined);
  setWorkspaceStorageForTests(undefined);
  setAtlasUsageLedgerForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("agent API route", () => {
  it("runs an evidence-backed continuity review agent against persisted workspace", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch(
      {
        sources: [
          {
            id: "src-extra-knowledge",
            label: "추가 지식 상태",
            kind: "clue",
            text: "6화까지 강서준은 회귀 사실을 모른다.",
            tags: ["강서준", "회귀", "지식상태"]
          }
        ],
        canonFacts: [
          {
            id: "fact-extra-knowledge",
            subject: "강서준",
            predicate: "does-not-know",
            object: "6화까지 회귀 사실",
            status: "confirmed",
            sourceId: "src-extra-knowledge",
            tags: ["강서준", "회귀", "지식상태"]
          }
        ]
      },
      process.env.ATLAS_WORKSPACE_PATH
    );

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        body: JSON.stringify({
          task: "continuity_review",
          writerInput: "서준은 도현이 회귀한 걸 알고 있었다."
        })
      })
    );

    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.agent).toBe("continuity_review_agent");
    expect(result.contextPacket.canonFacts.some((fact: string) => fact.includes("6화까지 회귀 사실"))).toBe(true);
    expect(result.output.data.some((issue: { id: string }) => issue.id === "knowledge-leak")).toBe(true);
  });

  it("records agent runs as redacted audit events", async () => {
    const root = await withWorkspaceRoot();
    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    await writeWorkspacePatch(
      {
        sources: [
          {
            id: "src-extra-knowledge",
            label: "추가 지식 상태",
            kind: "clue",
            text: "6화까지 강서준은 회귀 사실을 모른다.",
            tags: ["강서준", "회귀", "지식상태"]
          }
        ],
        canonFacts: []
      },
      workspace.workspacePath
    );

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "continuity_review",
          writerInput: "서준은 도현이 회귀한 걸 알고 있었다."
        })
      })
    );
    expect(response.status).toBe(200);

    const events = await readAuditEvents(workspace.auditPath);
    expect(events[0]).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      type: "agent.run",
      actor: "agent",
      payload: {
        task: "continuity_review",
        agent: "continuity_review_agent",
        provider: "local"
      }
    });
    expect(JSON.stringify(events)).not.toContain("서준은 도현이 회귀한 걸 알고 있었다.");
  });

  it("returns agent results without exposing prompts or provider internals", async () => {
    await withWorkspacePath();

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "context_qa",
          writerInput: "강서준은 회귀 사실을 아는가?"
        })
      })
    );

    const result = await response.json();
    expect(result.agent).toBe("context_builder_agent");
    expect(result.output.kind).toBe("context_packet");
    expect(result.promptMessages).toBeUndefined();
    expect(result.modelRun).toMatchObject({
      provider: "local",
      model: "atlas-local-deterministic",
      usedFallback: true,
      route: {
        task: "global_planning",
        primary: { provider: "gemini", model: "gemini-3.1-pro-preview" },
        fallback: { provider: "deepseek", model: "deepseek-v4-flash" }
      }
    });
    expect(result.modelRun.content).toBeUndefined();
    expect(result.modelRun.route.primary.endpoint).toBeUndefined();
    expect(result.modelRun.route.primary.apiKeyEnv).toBeUndefined();
    expect(result.modelRun.route.primary.reasoningEffort).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("Context packet:");
    expect(JSON.stringify(result)).not.toContain("local deterministic fallback");
    expect(JSON.stringify(result)).not.toContain("ZAI_API_KEY");
  });

  it("runs agents through the selected storage backend", async () => {
    const calls: Array<{ operation: "read" | "audit"; scope?: WorkspaceStorageScope }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async (_workspacePath, scope) => {
        calls.push({ operation: "read", scope });
        return {
          sources: [
            {
              id: "src-storage-agent",
              label: "storage agent source",
              kind: "clue",
              text: "6화까지 강서준은 회귀 사실을 모른다.",
              tags: ["강서준", "회귀"]
            }
          ],
          canonFacts: []
        };
      },
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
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

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "continuity_review",
          writerInput: "서준은 도현이 회귀한 걸 알고 있었다."
        })
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } },
      { operation: "audit", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("passes writer-selected drafts into export package agent output", async () => {
    await withWorkspacePath();

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "export_package",
          writerInput: "제출 패키지 생성",
          selectedDraft: "작가 선택 원고: API 제출 패키지에 포함될 본문"
        })
      })
    );

    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.output.kind).toBe("submission_package");
    expect(result.output.data).toContain("작가 선택 원고: API 제출 패키지에 포함될 본문");
    expect(result.output.data).not.toContain("첫 장면에서");
  });

  it("runs agents with redacted audit metadata from the configured retriever", async () => {
    const calls: Array<{
      operation: "read" | "audit";
      payload?: Record<string, unknown>;
      scope?: WorkspaceStorageScope;
    }> = [];
    setContextRetrieverForTests({
      kind: "postgres",
      retrieve: async () => ({
        sources: [
          {
            sourceId: "src-agent-indexed",
            label: "agent indexed source",
            reason: "configured retriever evidence",
            score: 88,
            text: "6화까지 강서준은 회귀 사실을 모른다.",
            retrievalMethods: ["exact"]
          }
        ],
        trace: [
          {
            method: "exact",
            sourceId: "src-agent-indexed",
            score: 88,
            reason: "configured retriever evidence"
          }
        ]
      })
    });
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async (_workspacePath, scope) => {
        calls.push({ operation: "read", scope });
        return { sources: [], canonFacts: [] };
      },
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async (input, _auditPath, scope) => {
        calls.push({
          operation: "audit",
          payload: input.payload,
          scope
        });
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
    });

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "context_qa",
          writerInput: "강서준은 회귀 사실을 아는가?"
        })
      })
    );

    const result = await response.json();
    expect(result.contextPacket.includedSources[0]).toMatchObject({
      sourceId: "src-agent-indexed",
      reason: "configured retriever evidence"
    });
    expect(calls[1].payload).toMatchObject({
      task: "context_qa",
      agent: "context_builder_agent",
      provider: "local",
      model: "atlas-local-deterministic",
      usedFallback: true,
      modelTask: "global_planning",
      routePrimary: { provider: "gemini", model: "gemini-3.1-pro-preview" },
      routeFallback: { provider: "deepseek", model: "deepseek-v4-flash" },
      outputKind: "context_packet",
      evidenceCount: 1,
      contextConfidence: "medium",
      retrievalMethods: ["exact"],
      evaluatorPassed: true,
      riskCount: 1
    });
    expect(JSON.stringify(calls[1].payload)).not.toContain("강서준은 회귀 사실을 아는가?");
    expect(JSON.stringify(calls[1].payload)).not.toContain("6화까지 강서준은 회귀 사실을 모른다.");
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } },
      {
        operation: "audit",
        payload: calls[1].payload,
        scope: { tenantId: "writer-a", workspaceId: "novel-1" }
      }
    ]);
  });

  it("rate limits repeated agent runs for the same workspace", async () => {
    const root = await withWorkspaceRoot();
    process.env.ATLAS_AGENT_RATE_LIMIT_MAX = "1";
    process.env.ATLAS_AGENT_RATE_LIMIT_WINDOW_MS = "60000";

    const request = () =>
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "context_qa",
          writerInput: "강서준은 회귀 사실을 아는가?"
        })
      });

    const first = await POST(request());
    const second = await POST(request());

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(second.headers.get("Retry-After")).toBe("60");
    await expect(second.json()).resolves.toMatchObject({
      error: "rate limited",
      reason: "agent request limit exceeded",
      workspace: {
        tenantId: "writer-a",
        workspaceId: "novel-1"
      }
    });

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const events = await readAuditEvents(workspace.auditPath);
    expect(events).toHaveLength(1);
  });

  it("rejects agent runs over the configured workspace cost cap before retrieval and audit writes", async () => {
    const root = await withWorkspaceRoot();
    process.env.ATLAS_AGENT_COST_CAP_USD = "0.01";
    recordAtlasModelCostForTests(atlasAgentCostKey("writer-a", "novel-1"), 0.01);
    setContextRetrieverForTests({
      kind: "postgres",
      retrieve: async () => {
        throw new Error("retriever should not run after cost cap is exceeded");
      }
    });

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "context_qa",
          writerInput: "강서준은 회귀 사실을 아는가?"
        })
      })
    );

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toMatchObject({
      error: "cost capped",
      reason: "agent cost cap exceeded",
      spentUsd: 0.01,
      maxUsd: 0.01,
      workspace: {
        tenantId: "writer-a",
        workspaceId: "novel-1"
      }
    });

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const events = await readAuditEvents(workspace.auditPath);
    expect(events).toEqual([]);
  });

  it("records durable model usage ledger entries for agent runs", async () => {
    const root = await withWorkspaceRoot();
    const ledger = createMemoryAtlasUsageLedger();
    setAtlasUsageLedgerForTests(ledger);

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "context_qa",
          writerInput: "강서준은 회귀 사실을 아는가?"
        })
      })
    );

    expect(response.status).toBe(200);
    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const summary = await ledger.readUsageSummary({
      usagePath: workspace.usagePath,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      windowStartedAt: new Date(Date.now() - 60_000)
    });

    expect(summary).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      runCount: 1,
      fallbackRunCount: 1
    });
    expect(summary.providers[0]).toMatchObject({
      provider: "local",
      model: "atlas-local-deterministic",
      runCount: 1
    });
  });

  it("checks durable usage ledger cost before retrieval and audit writes", async () => {
    await withWorkspaceRoot();
    process.env.ATLAS_AGENT_COST_CAP_USD = "0.01";
    const ledger = createMemoryAtlasUsageLedger();
    await ledger.appendUsageEvent({
      usagePath: "ignored.jsonl",
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      event: {
        task: "scene_simulation",
        provider: "glm",
        model: "glm-5.2",
        usedFallback: false,
        estimatedCostUsd: 0.01,
        failedAttemptCount: 0,
        at: new Date().toISOString()
      }
    });
    setAtlasUsageLedgerForTests(ledger);
    setContextRetrieverForTests({
      kind: "postgres",
      retrieve: async () => {
        throw new Error("retriever should not run after durable cost cap is exceeded");
      }
    });

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "context_qa",
          writerInput: "강서준은 회귀 사실을 아는가?"
        })
      })
    );

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toMatchObject({
      error: "cost capped",
      reason: "agent durable cost cap exceeded",
      spentUsd: 0.01,
      maxUsd: 0.01
    });
  });

  it("rejects oversized agent input before retrieval and audit writes", async () => {
    const root = await withWorkspaceRoot();
    process.env.ATLAS_MAX_AGENT_INPUT_BYTES = "8";
    setContextRetrieverForTests({
      kind: "postgres",
      retrieve: async () => {
        throw new Error("retriever should not run for oversized input");
      }
    });

    const response = await POST(
      new Request("http://atlas.test/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          task: "context_qa",
          writerInput: "가나다"
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Agent input exceeds max input size"
    });

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const events = await readAuditEvents(workspace.auditPath);
    expect(events).toEqual([]);
  });
});
