import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import {
  buildAgentApiResponse,
  buildAgentAuditPayload,
  runAtlasAgent,
  type AtlasAgentTask
} from "@/lib/atlas-agent-harness";
import {
  atlasAgentCostKey,
  checkAtlasCostCap,
  recordAtlasModelCost,
  resolveAgentCostCapConfig
} from "@/lib/atlas-cost-cap";
import { buildContextPacket, isExportPlatformPresetId, mergeWorkspaceProject, sceneTonePresets, type SceneTone } from "@/lib/atlas-engine";
import { resolveMaxAgentInputBytes, textExceedsMaxBytes } from "@/lib/atlas-input-limits";
import { consumeAtlasRateLimit, resolveAgentRateLimitConfig } from "@/lib/atlas-rate-limit";
import { resolveContextRetriever } from "@/lib/atlas-retrieval";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";
import { appendAtlasUsageEvent, readAtlasUsageSummary } from "@/lib/atlas-usage-ledger";
import { recordOpsEvent } from "@/lib/atlas-ops-events";

const allowedTasks = new Set<AtlasAgentTask>([
  "context_qa",
  "continuity_review",
  "intake_canonize",
  "scene_simulation",
  "reader_signal",
  "export_package"
]);

function parseTask(value: unknown): AtlasAgentTask {
  return typeof value === "string" && allowedTasks.has(value as AtlasAgentTask)
    ? (value as AtlasAgentTask)
    : "context_qa";
}

function parseTone(value: unknown): SceneTone | undefined {
  return typeof value === "string" && (sceneTonePresets as readonly string[]).includes(value)
    ? (value as SceneTone)
    : undefined;
}

export async function POST(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const rateLimit = consumeAtlasRateLimit(
    `agent:${workspace.tenantId}:${workspace.workspaceId}`,
    resolveAgentRateLimitConfig()
  );
  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: "rate limited",
        reason: "agent request limit exceeded",
        workspace: {
          tenantId: workspace.tenantId,
          workspaceId: workspace.workspaceId
        }
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds)
        }
      }
    );
  }

  const costCapConfig = resolveAgentCostCapConfig();
  const costKey = atlasAgentCostKey(workspace.tenantId, workspace.workspaceId);
  const costCap = checkAtlasCostCap(costKey, costCapConfig);
  if (!costCap.allowed) {
    return NextResponse.json(
      {
        error: "cost capped",
        reason: "agent cost cap exceeded",
        spentUsd: costCap.spentUsd,
        maxUsd: costCap.maxUsd,
        workspace: {
          tenantId: workspace.tenantId,
          workspaceId: workspace.workspaceId
        }
      },
      {
        status: 402,
        headers: costCap.retryAfterSeconds
          ? { "Retry-After": String(costCap.retryAfterSeconds) }
          : undefined
      }
    );
  }
  if (costCapConfig.maxUsd !== undefined) {
    const durableUsage = await readAtlasUsageSummary({
      usagePath: workspace.usagePath,
      scope: workspaceStorageScope(workspace),
      windowMs: costCapConfig.windowMs
    });
    if (durableUsage.totalCostUsd >= costCapConfig.maxUsd) {
      return NextResponse.json(
        {
          error: "cost capped",
          reason: "agent durable cost cap exceeded",
          spentUsd: durableUsage.totalCostUsd,
          maxUsd: costCapConfig.maxUsd,
          workspace: {
            tenantId: workspace.tenantId,
            workspaceId: workspace.workspaceId
          }
        },
        {
          status: 402,
          headers: costCap.retryAfterSeconds
            ? { "Retry-After": String(costCap.retryAfterSeconds) }
            : undefined
        }
      );
    }
  }

  const body = (await request.json().catch(() => ({}))) as {
    task?: string;
    writerInput?: string;
    selectedDraft?: string;
    platformPresetId?: unknown;
    label?: string;
    tone?: string;
  };

  const task = parseTask(body.task);
  const writerInput = typeof body.writerInput === "string" ? body.writerInput : "";
  const selectedDraft = typeof body.selectedDraft === "string" ? body.selectedDraft.trim() : undefined;
  if (textExceedsMaxBytes(writerInput, resolveMaxAgentInputBytes())) {
    return NextResponse.json({ error: "Agent input exceeds max input size" }, { status: 400 });
  }
  if (selectedDraft && textExceedsMaxBytes(selectedDraft, resolveMaxAgentInputBytes())) {
    return NextResponse.json({ error: "Selected draft exceeds max input size" }, { status: 400 });
  }

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const project = mergeWorkspaceProject(await storage.readWorkspacePatch(workspace.workspacePath, scope));
  const retrieval = await resolveContextRetriever().retrieve({
    query: writerInput,
    project,
    scope
  });
  const contextPacket = buildContextPacket(writerInput, project, retrieval);
  const result = await runAtlasAgent({
    task,
    writerInput,
    selectedDraft,
    platformPresetId: isExportPlatformPresetId(body.platformPresetId) ? body.platformPresetId : undefined,
    label: typeof body.label === "string" ? body.label : undefined,
    tone: parseTone(body.tone),
    project,
    contextPacket
  });
  await storage.appendAuditEvent(
    {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      type: "agent.run",
      actor: "agent",
      payload: buildAgentAuditPayload(result)
    },
    workspace.auditPath,
    scope
  );
  await appendAtlasUsageEvent({
    usagePath: workspace.usagePath,
    scope,
    event: {
      task,
      provider: result.modelRun.provider,
      model: result.modelRun.model,
      usedFallback: result.modelRun.usedFallback,
      estimatedCostUsd: result.modelRun.telemetry?.estimatedCostUsd ?? 0,
      latencyMs: result.modelRun.telemetry?.latencyMs,
      failedAttemptCount: result.modelRun.telemetry?.attempts.filter((attempt) => attempt.status === "failure").length ?? 0
    }
  });
  await recordOpsEvent({
    type: "agent.run",
    tenantId: scope.tenantId,
    projectId: scope.workspaceId,
    meta: {
      task,
      provider: result.modelRun.provider,
      model: result.modelRun.model.slice(0, 80),
      usedFallback: result.modelRun.usedFallback,
      localFallback: result.modelRun.provider === "local",
      estimatedCostUsd: result.modelRun.telemetry?.estimatedCostUsd ?? 0,
      latencyMs: result.modelRun.telemetry?.latencyMs,
      failedAttemptCount: result.modelRun.telemetry?.attempts.filter((attempt) => attempt.status === "failure").length ?? 0,
      outcome: result.modelRun.usedFallback ? "fallback" : "success",
    },
  });
  recordAtlasModelCost(costKey, result.modelRun.telemetry?.estimatedCostUsd ?? 0, costCapConfig);

  return NextResponse.json(buildAgentApiResponse(result));
}
