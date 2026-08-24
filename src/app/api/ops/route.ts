import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { resolveAgentCostCapConfig } from "@/lib/atlas-cost-cap";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";
import {
  createAtlasPaymentLedgerSnapshot,
  readAtlasUsageSummary,
  resolveAtlasUsageLedger,
  type AtlasUsageSummary
} from "@/lib/atlas-usage-ledger";

function auditSummary(events: Array<{ type: string; actor: string }>) {
  return {
    totalEvents: events.length,
    byType: events.reduce<Record<string, number>>((summary, event) => {
      summary[event.type] = (summary[event.type] ?? 0) + 1;
      return summary;
    }, {}),
    byActor: events.reduce<Record<string, number>>((summary, event) => {
      summary[event.actor] = (summary[event.actor] ?? 0) + 1;
      return summary;
    }, {})
  };
}

function money(value: number) {
  return Number(Math.max(0, value).toFixed(8));
}

function percent(numerator: number, denominator: number) {
  if (denominator <= 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(2));
}

function billingSummary(input: {
  usage: AtlasUsageSummary;
  ledgerKind: "file" | "postgres" | "memory";
  costCapUsd?: number;
}) {
  const remainingBudgetUsd = input.costCapUsd === undefined
    ? undefined
    : money(input.costCapUsd - input.usage.totalCostUsd);

  const paymentLedger = createAtlasPaymentLedgerSnapshot({
    usage: input.usage,
    costCapUsd: input.costCapUsd
  });

  return {
    period: "rolling",
    ledgerKind: input.ledgerKind,
    windowStartedAt: input.usage.windowStartedAt,
    windowEndedAt: input.usage.windowEndedAt,
    costCapUsd: input.costCapUsd,
    totalCostUsd: input.usage.totalCostUsd,
    remainingBudgetUsd,
    utilizationPct: input.costCapUsd === undefined ? 0 : percent(input.usage.totalCostUsd, input.costCapUsd),
    fallbackRatePct: percent(input.usage.fallbackRunCount, input.usage.runCount),
    failedAttemptCount: input.usage.failedAttemptCount,
    invoiceReady: paymentLedger.invoiceReady,
    paymentLedger,
    policy: {
      rawPromptsStored: false,
      rawManuscriptStored: false,
      externalPaymentLedger: true
    },
    providerLines: input.usage.providers.map((provider) => ({
      provider: provider.provider,
      model: provider.model,
      runCount: provider.runCount,
      totalCostUsd: provider.totalCostUsd,
      averageCostUsd: provider.runCount > 0 ? money(provider.totalCostUsd / provider.runCount) : 0,
      averageLatencyMs: provider.averageLatencyMs
    }))
  };
}

export async function GET(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "admin");
  if (authResponse) return authResponse;

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const costCapConfig = resolveAgentCostCapConfig();
  const usageLedger = resolveAtlasUsageLedger();
  const [usage, events] = await Promise.all([
    readAtlasUsageSummary({
      ledger: usageLedger,
      usagePath: workspace.usagePath,
      scope,
      windowMs: costCapConfig.windowMs
    }),
    storage.readAuditEvents(workspace.auditPath, scope)
  ]);

  return NextResponse.json({
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    },
    usage,
    billing: billingSummary({
      usage,
      ledgerKind: usageLedger.kind,
      costCapUsd: costCapConfig.maxUsd
    }),
    audit: auditSummary(events),
    policy: {
      redacted: true,
      manuscriptTextStored: false,
      promptTextStored: false
    }
  });
}
