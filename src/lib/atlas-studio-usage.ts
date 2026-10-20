import { estimateModelCostUsd } from "./atlas-model-router";
import { recordOpsEvent } from "./atlas-ops-events";
import { appendAtlasUsageEvent } from "./atlas-usage-ledger";
import { touchDailyActivity } from "./atlas-analytics";

export const ATLAS2_USAGE_TENANT = "atlas2";

export async function recordStudioLlmUsage(input: {
  task: string;
  projectId?: string;
  actorId?: string;
  provider: string;
  model: string;
  usedFallback: boolean;
  failedAttemptCount: number;
  latencyMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  outcome: "success" | "fallback" | "error";
}): Promise<void> {
  const workspaceId = input.projectId?.trim() || "unassigned";
  const estimatedCostUsd = estimateModelCostUsd(input.model, {
    promptTokens: input.promptTokens ?? 0,
    completionTokens: input.completionTokens ?? 0,
  });
  const localFallback = input.provider === "local" || input.model.includes("local");
  try {
    await appendAtlasUsageEvent({
      usagePath: "ignored.jsonl",
      scope: { tenantId: ATLAS2_USAGE_TENANT, workspaceId },
      event: {
        task: input.task,
        provider: input.provider,
        model: input.model,
        usedFallback: input.usedFallback || localFallback,
        estimatedCostUsd,
        latencyMs: input.latencyMs,
        failedAttemptCount: input.failedAttemptCount,
        userId: input.actorId,
      },
    });
  } catch (error) {
    console.error("[atlas-studio-usage] ledger write failed", error instanceof Error ? error.message : error);
  }
  if (input.actorId && !localFallback) await touchDailyActivity(input.actorId, { aiRuns: 1 });
  await recordOpsEvent({
    type: "llm.run",
    actorUserId: input.actorId,
    tenantId: ATLAS2_USAGE_TENANT,
    projectId: input.projectId,
    meta: {
      task: input.task,
      provider: input.provider,
      model: input.model.slice(0, 80),
      usedFallback: input.usedFallback || localFallback,
      localFallback,
      failedAttemptCount: input.failedAttemptCount,
      latencyMs: input.latencyMs,
      estimatedCostUsd,
      outcome: input.outcome,
    },
  });
}
