import { afterEach, describe, expect, it } from "vitest";
import { setWorkspaceStorageForTests, type WorkspaceStorage } from "@/lib/atlas-storage";
import { createMemoryAtlasUsageLedger, setAtlasUsageLedgerForTests } from "@/lib/atlas-usage-ledger";
import { GET } from "./route";

afterEach(() => {
  setWorkspaceStorageForTests(undefined);
  setAtlasUsageLedgerForTests(undefined);
  delete process.env.ATLAS_AGENT_COST_CAP_USD;
});

describe("ops API route", () => {
  it("returns redacted operator usage and audit summary for the selected workspace", async () => {
    const ledger = createMemoryAtlasUsageLedger();
    await ledger.appendUsageEvent({
      usagePath: "ignored.jsonl",
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      event: {
        task: "export_package",
        provider: "glm",
        model: "glm-5.2",
        usedFallback: false,
        estimatedCostUsd: 0.04,
        latencyMs: 900,
        failedAttemptCount: 0,
        at: new Date().toISOString()
      }
    });
    setAtlasUsageLedgerForTests(ledger);
    const storage: WorkspaceStorage = {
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
          type: "agent.run",
          actor: "agent",
          payload: {
            task: "export_package",
            provider: "glm",
            writerInput: "원문이 들어가면 안 된다"
          }
        }
      ]
    };
    setWorkspaceStorageForTests(storage);

    const response = await GET(
      new Request("http://atlas.test/api/ops", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      workspace: { tenantId: "writer-a", workspaceId: "novel-1" },
      usage: {
        totalCostUsd: 0.04,
        runCount: 1,
        providers: [
          {
            provider: "glm",
            model: "glm-5.2",
            runCount: 1,
            totalCostUsd: 0.04
          }
        ]
      },
      audit: {
        totalEvents: 1,
        byType: { "agent.run": 1 }
      }
    });
    expect(JSON.stringify(payload)).not.toContain("원문이 들어가면 안 된다");
    expect(JSON.stringify(payload)).not.toContain("writerInput");
  });

  it("returns billing-grade monthly cost controls without storing raw manuscript or prompt text", async () => {
    process.env.ATLAS_AGENT_COST_CAP_USD = "2";
    const ledger = createMemoryAtlasUsageLedger();
    const scope = { tenantId: "writer-a", workspaceId: "novel-1" };
    await ledger.appendUsageEvent({
      usagePath: "ignored.jsonl",
      scope,
      event: {
        task: "scene_simulation",
        provider: "glm",
        model: "glm-5.2",
        usedFallback: false,
        estimatedCostUsd: 0.04,
        latencyMs: 1000,
        failedAttemptCount: 0,
        at: new Date().toISOString()
      }
    });
    await ledger.appendUsageEvent({
      usagePath: "ignored.jsonl",
      scope,
      event: {
        task: "continuity_review",
        provider: "deepseek",
        model: "deepseek-v4-pro",
        usedFallback: true,
        estimatedCostUsd: 0.02,
        latencyMs: 2000,
        failedAttemptCount: 1,
        at: new Date().toISOString()
      }
    });
    setAtlasUsageLedgerForTests(ledger);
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
          type: "agent.run",
          actor: "agent",
          payload: {
            task: "scene_simulation",
            promptMessages: ["비용 대시보드에 들어가면 안 되는 프롬프트"]
          }
        }
      ]
    });

    const response = await GET(
      new Request("http://atlas.test/api/ops", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.billing).toMatchObject({
      period: "rolling",
      ledgerKind: "memory",
      costCapUsd: 2,
      totalCostUsd: 0.06,
      remainingBudgetUsd: 1.94,
      utilizationPct: 3,
      fallbackRatePct: 50,
      failedAttemptCount: 1,
      invoiceReady: true,
      policy: {
        rawPromptsStored: false,
        rawManuscriptStored: false,
        externalPaymentLedger: true
      },
      paymentLedger: {
        schemaVersion: "atlas.payment_ledger.v1",
        tenantId: "writer-a",
        workspaceId: "novel-1",
        currency: "USD",
        subtotalUsd: 0.06,
        totalUsd: 0.06,
        runCount: 2,
        invoiceReady: true,
        lineItems: [
          {
            id: "usage-deepseek-deepseek-v4-pro",
            provider: "deepseek",
            model: "deepseek-v4-pro",
            quantity: 1,
            unit: "model_run",
            amountUsd: 0.02,
            averageCostUsd: 0.02
          },
          {
            id: "usage-glm-glm-5-2",
            provider: "glm",
            model: "glm-5.2",
            quantity: 1,
            unit: "model_run",
            amountUsd: 0.04,
            averageCostUsd: 0.04
          }
        ]
      },
      providerLines: [
        {
          provider: "deepseek",
          model: "deepseek-v4-pro",
          runCount: 1,
          totalCostUsd: 0.02,
          averageCostUsd: 0.02,
          averageLatencyMs: 2000
        },
        {
          provider: "glm",
          model: "glm-5.2",
          runCount: 1,
          totalCostUsd: 0.04,
          averageCostUsd: 0.04,
          averageLatencyMs: 1000
        }
      ]
    });
    expect(JSON.stringify(payload)).not.toContain("비용 대시보드에 들어가면 안 되는 프롬프트");
    expect(JSON.stringify(payload)).not.toContain("promptMessages");
  });
});
