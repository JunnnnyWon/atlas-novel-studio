import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendAtlasUsageEvent,
  createAtlasPaymentLedgerSnapshot,
  createFileAtlasUsageLedger,
  createPostgresAtlasUsageLedger,
  readAtlasUsageSummary
} from "./atlas-usage-ledger";

const tempRoots: string[] = [];

async function tempFile(name: string) {
  const root = await mkdtemp(join(tmpdir(), "atlas-usage-ledger-"));
  tempRoots.push(root);
  return join(root, name);
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("atlas usage ledger", () => {
  it("ships a PostgreSQL migration for durable monthly model usage", async () => {
    const sql = await readFile(join(process.cwd(), "db", "migrations", "0006_atlas_usage_ledger.sql"), "utf8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_usage_events");
    expect(sql).toContain("estimated_cost_usd");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS atlas_usage_events_workspace_at_idx");
  });

  it("persists redacted local usage events and summarizes a billing window", async () => {
    const usagePath = await tempFile("usage.jsonl");
    const ledger = createFileAtlasUsageLedger({ path: usagePath });

    await appendAtlasUsageEvent({
      ledger,
      usagePath,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      event: {
        task: "scene_simulation",
        provider: "glm",
        model: "glm-5.2",
        usedFallback: false,
        estimatedCostUsd: 0.012345678,
        latencyMs: 1200,
        failedAttemptCount: 0,
        at: "2026-07-06T00:00:00.000Z"
      }
    });
    await appendAtlasUsageEvent({
      ledger,
      usagePath,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      event: {
        task: "export_package",
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usedFallback: true,
        estimatedCostUsd: 0.02,
        latencyMs: 800,
        failedAttemptCount: 1,
        at: "2026-07-06T00:01:00.000Z"
      }
    });

    const summary = await readAtlasUsageSummary({
      ledger,
      usagePath,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      now: new Date("2026-07-06T00:02:00.000Z"),
      windowMs: 60 * 60 * 1000
    });
    const raw = await readFile(usagePath, "utf8");

    expect(summary).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      totalCostUsd: 0.03234568,
      runCount: 2,
      fallbackRunCount: 1,
      failedAttemptCount: 1
    });
    expect(summary.providers).toEqual([
      { provider: "deepseek", model: "deepseek-v4-flash", runCount: 1, totalCostUsd: 0.02, averageLatencyMs: 800 },
      { provider: "glm", model: "glm-5.2", runCount: 1, totalCostUsd: 0.01234568, averageLatencyMs: 1200 }
    ]);
    expect(raw).not.toContain("writerInput");
    expect(raw).not.toContain("prompt");
  });

  it("writes and summarizes usage through the PostgreSQL ledger", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const ledger = createPostgresAtlasUsageLedger({
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("SELECT")) {
          return {
            rows: [
              {
                provider: "glm",
                model: "glm-5.2",
                run_count: "2",
                total_cost_usd: "0.05",
                fallback_run_count: "1",
                failed_attempt_count: "3",
                average_latency_ms: "1000"
              }
            ]
          };
        }
        return { rows: [] };
      }
    });

    await appendAtlasUsageEvent({
      ledger,
      usagePath: "ignored.jsonl",
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      event: {
        task: "export_package",
        provider: "glm",
        model: "glm-5.2",
        usedFallback: false,
        estimatedCostUsd: 0.05,
        latencyMs: 1000,
        failedAttemptCount: 0,
        at: "2026-07-06T00:00:00.000Z"
      }
    });
    const summary = await readAtlasUsageSummary({
      ledger,
      usagePath: "ignored.jsonl",
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      now: new Date("2026-07-06T00:10:00.000Z"),
      windowMs: 60 * 60 * 1000
    });

    expect(queries[0].text).toContain("INSERT INTO atlas_usage_events");
    expect(queries[0].values.slice(0, 8)).toEqual([
      "writer-a",
      "novel-1",
      "2026-07-06T00:00:00.000Z",
      "export_package",
      "glm",
      "glm-5.2",
      false,
      0.05
    ]);
    expect(queries[1].text).toContain("FROM atlas_usage_events");
    expect(queries[1].values).toEqual(["writer-a", "novel-1", "2026-07-05T23:10:00.000Z"]);
    expect(summary).toMatchObject({
      totalCostUsd: 0.05,
      runCount: 2,
      fallbackRunCount: 1,
      failedAttemptCount: 3
    });
  });

  it("creates a redacted external payment ledger snapshot from usage summary", async () => {
    const summary = {
      tenantId: "writer-a",
      workspaceId: "novel-1",
      windowStartedAt: "2026-07-01T00:00:00.000Z",
      windowEndedAt: "2026-07-31T23:59:59.000Z",
      totalCostUsd: 0.07,
      runCount: 3,
      fallbackRunCount: 1,
      failedAttemptCount: 2,
      providers: [
        {
          provider: "deepseek",
          model: "deepseek-v4-pro",
          runCount: 1,
          totalCostUsd: 0.03,
          averageLatencyMs: 2000
        },
        {
          provider: "glm",
          model: "glm-5.2",
          runCount: 2,
          totalCostUsd: 0.04,
          averageLatencyMs: 1000
        }
      ]
    };

    const snapshot = createAtlasPaymentLedgerSnapshot({
      usage: summary,
      generatedAt: new Date("2026-08-01T00:00:00.000Z"),
      costCapUsd: 2
    });

    expect(snapshot).toEqual({
      schemaVersion: "atlas.payment_ledger.v1",
      generatedAt: "2026-08-01T00:00:00.000Z",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      periodStartedAt: "2026-07-01T00:00:00.000Z",
      periodEndedAt: "2026-07-31T23:59:59.000Z",
      currency: "USD",
      costCapUsd: 2,
      subtotalUsd: 0.07,
      totalUsd: 0.07,
      runCount: 3,
      fallbackRunCount: 1,
      failedAttemptCount: 2,
      invoiceReady: true,
      lineItems: [
        {
          id: "usage-deepseek-deepseek-v4-pro",
          description: "Atlas model usage: deepseek/deepseek-v4-pro",
          provider: "deepseek",
          model: "deepseek-v4-pro",
          quantity: 1,
          unit: "model_run",
          amountUsd: 0.03,
          averageCostUsd: 0.03,
          averageLatencyMs: 2000
        },
        {
          id: "usage-glm-glm-5-2",
          description: "Atlas model usage: glm/glm-5.2",
          provider: "glm",
          model: "glm-5.2",
          quantity: 2,
          unit: "model_run",
          amountUsd: 0.04,
          averageCostUsd: 0.02,
          averageLatencyMs: 1000
        }
      ],
      policy: {
        rawPromptsStored: false,
        rawManuscriptStored: false,
        contactEmailStored: false,
        secretValuesStored: false
      }
    });
    expect(JSON.stringify(snapshot)).not.toContain("prompt");
    expect(JSON.stringify(snapshot)).not.toContain("manuscript");
  });
});
