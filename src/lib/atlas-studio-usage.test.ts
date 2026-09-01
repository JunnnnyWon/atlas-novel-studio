import { afterEach, describe, expect, it } from "vitest";
import { createMemoryAtlasUsageLedger, setAtlasUsageLedgerForTests } from "./atlas-usage-ledger";
import { resetOpsEventsForTests, listMemoryOpsEvents } from "./atlas-ops-events";
import { recordStudioLlmUsage } from "./atlas-studio-usage";

afterEach(() => {
  setAtlasUsageLedgerForTests(undefined);
  resetOpsEventsForTests();
});

describe("studio LLM usage recording", () => {
  it("writes ledger and ops events without manuscript text", async () => {
    const ledger = createMemoryAtlasUsageLedger();
    setAtlasUsageLedgerForTests(ledger);
    delete process.env.DATABASE_URL;

    await recordStudioLlmUsage({
      task: "assist",
      projectId: "proj_1",
      actorId: "google-user-1",
      provider: "deepseek",
      model: "deepseek-v4-flash",
      usedFallback: false,
      failedAttemptCount: 0,
      latencyMs: 420,
      promptTokens: 100,
      completionTokens: 40,
      outcome: "success",
    });

    const summary = await ledger.readUsageSummary({
      usagePath: "ignored",
      scope: { tenantId: "atlas2", workspaceId: "proj_1" },
      windowStartedAt: new Date(Date.now() - 60_000),
    });
    expect(summary.runCount).toBe(1);
    expect(summary.totalCostUsd).toBeGreaterThan(0);
    expect(listMemoryOpsEvents()[0]).toMatchObject({ type: "llm.run", projectId: "proj_1" });
    expect(JSON.stringify(summary)).not.toContain("원문");
    expect(JSON.stringify(listMemoryOpsEvents())).not.toContain("프롬프트");
  });
});
