import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

export type AtlasUsageScope = {
  tenantId: string;
  workspaceId: string;
};

export type AtlasUsageEvent = {
  at?: string;
  task: string;
  provider: string;
  model: string;
  usedFallback: boolean;
  estimatedCostUsd: number;
  latencyMs?: number;
  failedAttemptCount: number;
  userId?: string;
};

export type StoredAtlasUsageEvent = AtlasUsageScope & Required<Pick<AtlasUsageEvent, "at">> & Omit<AtlasUsageEvent, "at">;

export type AtlasUsageProviderSummary = {
  provider: string;
  model: string;
  runCount: number;
  totalCostUsd: number;
  averageLatencyMs?: number;
};

export type AtlasUsageSummary = AtlasUsageScope & {
  windowStartedAt: string;
  windowEndedAt: string;
  totalCostUsd: number;
  runCount: number;
  fallbackRunCount: number;
  failedAttemptCount: number;
  providers: AtlasUsageProviderSummary[];
};

export type AtlasPaymentLedgerLineItem = {
  id: string;
  description: string;
  provider: string;
  model: string;
  quantity: number;
  unit: "model_run";
  amountUsd: number;
  averageCostUsd: number;
  averageLatencyMs?: number;
};

export type AtlasPaymentLedgerSnapshot = AtlasUsageScope & {
  schemaVersion: "atlas.payment_ledger.v1";
  generatedAt: string;
  periodStartedAt: string;
  periodEndedAt: string;
  currency: "USD";
  costCapUsd?: number;
  subtotalUsd: number;
  totalUsd: number;
  runCount: number;
  fallbackRunCount: number;
  failedAttemptCount: number;
  invoiceReady: boolean;
  lineItems: AtlasPaymentLedgerLineItem[];
  policy: {
    rawPromptsStored: false;
    rawManuscriptStored: false;
    contactEmailStored: false;
    secretValuesStored: false;
  };
};

export type AtlasUsageQueryResult = {
  rows: Array<Record<string, unknown>>;
};

export type AtlasUsageQuery = (
  text: string,
  values?: unknown[]
) => Promise<AtlasUsageQueryResult>;

export type AtlasUsageLedger = {
  kind: "file" | "postgres" | "memory";
  appendUsageEvent(input: {
    usagePath: string;
    scope: AtlasUsageScope;
    event: AtlasUsageEvent;
  }): Promise<StoredAtlasUsageEvent>;
  readUsageSummary(input: {
    usagePath: string;
    scope: AtlasUsageScope;
    windowStartedAt: Date;
    now?: Date;
  }): Promise<AtlasUsageSummary>;
};

type UsageEnv = Record<string, string | undefined>;

let ledgerOverride: AtlasUsageLedger | undefined;
let cachedUsagePool:
  | {
      databaseUrl: string;
      query: AtlasUsageQuery;
    }
  | undefined;

function currentEnv(): UsageEnv {
  return typeof process === "undefined" ? {} : process.env;
}

function normalizeCost(value: number) {
  return Number((Number.isFinite(value) && value > 0 ? value : 0).toFixed(8));
}

function normalizeNonNegativeInteger(value: number | undefined) {
  return Number.isInteger(value) && Number(value) >= 0 ? Number(value) : 0;
}

function paymentLedgerId(provider: string, model: string) {
  return `usage-${provider}-${model}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function storedEvent(scope: AtlasUsageScope, event: AtlasUsageEvent): StoredAtlasUsageEvent {
  return {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    at: event.at ?? new Date().toISOString(),
    task: event.task,
    provider: event.provider,
    model: event.model,
    usedFallback: event.usedFallback,
    estimatedCostUsd: normalizeCost(event.estimatedCostUsd),
    latencyMs: event.latencyMs,
    failedAttemptCount: normalizeNonNegativeInteger(event.failedAttemptCount),
    userId: event.userId
  };
}

export function createAtlasPaymentLedgerSnapshot(input: {
  usage: AtlasUsageSummary;
  generatedAt?: Date;
  costCapUsd?: number;
}): AtlasPaymentLedgerSnapshot {
  const lineItems = input.usage.providers.map((provider) => ({
    id: paymentLedgerId(provider.provider, provider.model),
    description: `Atlas model usage: ${provider.provider}/${provider.model}`,
    provider: provider.provider,
    model: provider.model,
    quantity: provider.runCount,
    unit: "model_run" as const,
    amountUsd: normalizeCost(provider.totalCostUsd),
    averageCostUsd: provider.runCount > 0 ? normalizeCost(provider.totalCostUsd / provider.runCount) : 0,
    averageLatencyMs: provider.averageLatencyMs
  }));

  return {
    schemaVersion: "atlas.payment_ledger.v1",
    generatedAt: (input.generatedAt ?? new Date()).toISOString(),
    tenantId: input.usage.tenantId,
    workspaceId: input.usage.workspaceId,
    periodStartedAt: input.usage.windowStartedAt,
    periodEndedAt: input.usage.windowEndedAt,
    currency: "USD",
    costCapUsd: input.costCapUsd,
    subtotalUsd: normalizeCost(input.usage.totalCostUsd),
    totalUsd: normalizeCost(input.usage.totalCostUsd),
    runCount: input.usage.runCount,
    fallbackRunCount: input.usage.fallbackRunCount,
    failedAttemptCount: input.usage.failedAttemptCount,
    invoiceReady: input.usage.runCount > 0,
    lineItems,
    policy: {
      rawPromptsStored: false,
      rawManuscriptStored: false,
      contactEmailStored: false,
      secretValuesStored: false
    }
  };
}

function emptySummary(input: {
  scope: AtlasUsageScope;
  windowStartedAt: Date;
  now: Date;
}): AtlasUsageSummary {
  return {
    tenantId: input.scope.tenantId,
    workspaceId: input.scope.workspaceId,
    windowStartedAt: input.windowStartedAt.toISOString(),
    windowEndedAt: input.now.toISOString(),
    totalCostUsd: 0,
    runCount: 0,
    fallbackRunCount: 0,
    failedAttemptCount: 0,
    providers: []
  };
}

function summarizeEvents(input: {
  scope: AtlasUsageScope;
  events: StoredAtlasUsageEvent[];
  windowStartedAt: Date;
  now: Date;
}): AtlasUsageSummary {
  const filtered = input.events.filter((event) => (
    event.tenantId === input.scope.tenantId &&
    event.workspaceId === input.scope.workspaceId &&
    new Date(event.at).getTime() >= input.windowStartedAt.getTime()
  ));
  const providerMap = new Map<string, {
    provider: string;
    model: string;
    runCount: number;
    totalCostUsd: number;
    latencyTotalMs: number;
    latencyCount: number;
  }>();

  for (const event of filtered) {
    const key = `${event.provider}:${event.model}`;
    const current = providerMap.get(key) ?? {
      provider: event.provider,
      model: event.model,
      runCount: 0,
      totalCostUsd: 0,
      latencyTotalMs: 0,
      latencyCount: 0
    };
    current.runCount += 1;
    current.totalCostUsd = normalizeCost(current.totalCostUsd + event.estimatedCostUsd);
    if (event.latencyMs !== undefined) {
      current.latencyTotalMs += event.latencyMs;
      current.latencyCount += 1;
    }
    providerMap.set(key, current);
  }

  const providers = Array.from(providerMap.values())
    .map((entry) => ({
      provider: entry.provider,
      model: entry.model,
      runCount: entry.runCount,
      totalCostUsd: normalizeCost(entry.totalCostUsd),
      averageLatencyMs: entry.latencyCount > 0 ? Math.round(entry.latencyTotalMs / entry.latencyCount) : undefined
    }))
    .toSorted((left, right) => (
      left.provider.localeCompare(right.provider) || left.model.localeCompare(right.model)
    ));

  return {
    ...emptySummary({
      scope: input.scope,
      windowStartedAt: input.windowStartedAt,
      now: input.now
    }),
    totalCostUsd: normalizeCost(filtered.reduce((total, event) => total + event.estimatedCostUsd, 0)),
    runCount: filtered.length,
    fallbackRunCount: filtered.filter((event) => event.usedFallback).length,
    failedAttemptCount: filtered.reduce((total, event) => total + event.failedAttemptCount, 0),
    providers
  };
}

async function readFileEvents(path: string): Promise<StoredAtlasUsageEvent[]> {
  try {
    const raw = await readFile(path, "utf8");
    return raw
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as StoredAtlasUsageEvent);
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export function createFileAtlasUsageLedger(options: { path?: string } = {}): AtlasUsageLedger {
  return {
    kind: "file",
    async appendUsageEvent(input) {
      const path = options.path ?? input.usagePath;
      const event = storedEvent(input.scope, input.event);
      await mkdir(dirname(path), { recursive: true });
      await appendFile(path, `${JSON.stringify(event)}\n`, "utf8");
      return event;
    },
    async readUsageSummary(input) {
      const path = options.path ?? input.usagePath;
      const now = input.now ?? new Date();
      return summarizeEvents({
        scope: input.scope,
        events: await readFileEvents(path),
        windowStartedAt: input.windowStartedAt,
        now
      });
    }
  };
}

export function createMemoryAtlasUsageLedger(): AtlasUsageLedger {
  const events: StoredAtlasUsageEvent[] = [];
  return {
    kind: "memory",
    async appendUsageEvent(input) {
      const event = storedEvent(input.scope, input.event);
      events.push(event);
      return event;
    },
    async readUsageSummary(input) {
      return summarizeEvents({
        scope: input.scope,
        events,
        windowStartedAt: input.windowStartedAt,
        now: input.now ?? new Date()
      });
    }
  };
}

function createDefaultPostgresUsageQuery(databaseUrl: string): AtlasUsageQuery {
  if (cachedUsagePool?.databaseUrl === databaseUrl) {
    return cachedUsagePool.query;
  }

  const query: AtlasUsageQuery = async (text, values = []) => {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    cachedUsagePool = {
      databaseUrl,
      query: (queryText, queryValues = []) =>
        pool.query(queryText, queryValues) as Promise<AtlasUsageQueryResult>
    };
    return cachedUsagePool.query(text, values);
  };

  cachedUsagePool = {
    databaseUrl,
    query
  };
  return query;
}

export function createPostgresAtlasUsageLedger(options: {
  databaseUrl?: string;
  query?: AtlasUsageQuery;
} = {}): AtlasUsageLedger {
  const databaseUrl = options.databaseUrl ?? currentEnv().DATABASE_URL;
  const query = options.query ?? createDefaultPostgresUsageQuery(databaseUrl ?? "");

  return {
    kind: "postgres",
    async appendUsageEvent(input) {
      const event = storedEvent(input.scope, input.event);
      await query(
        `INSERT INTO atlas_usage_events (
           tenant_id, workspace_id, at, task, provider, model, used_fallback,
           estimated_cost_usd, latency_ms, failed_attempt_count, user_id
         )
         VALUES ($1, $2, $3::timestamptz, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          event.tenantId,
          event.workspaceId,
          event.at,
          event.task,
          event.provider,
          event.model,
          event.usedFallback,
          event.estimatedCostUsd,
          event.latencyMs,
          event.failedAttemptCount,
          event.userId ?? null
        ]
      );
      return event;
    },
    async readUsageSummary(input) {
      const now = input.now ?? new Date();
      const result = await query(
        `SELECT provider,
                model,
                COUNT(*) AS run_count,
                COALESCE(SUM(estimated_cost_usd), 0)::text AS total_cost_usd,
                COUNT(*) FILTER (WHERE used_fallback)::text AS fallback_run_count,
                COALESCE(SUM(failed_attempt_count), 0)::text AS failed_attempt_count,
                ROUND(AVG(latency_ms))::text AS average_latency_ms
         FROM atlas_usage_events
         WHERE tenant_id = $1
           AND workspace_id = $2
           AND at >= $3::timestamptz
         GROUP BY provider, model
         ORDER BY provider ASC, model ASC`,
        [input.scope.tenantId, input.scope.workspaceId, input.windowStartedAt.toISOString()]
      );
      const providers = result.rows.map((row) => ({
        provider: String(row.provider ?? ""),
        model: String(row.model ?? ""),
        runCount: Number(row.run_count ?? 0),
        totalCostUsd: normalizeCost(Number(row.total_cost_usd ?? 0)),
        averageLatencyMs: row.average_latency_ms == null ? undefined : Number(row.average_latency_ms)
      }));

      return {
        ...emptySummary({
          scope: input.scope,
          windowStartedAt: input.windowStartedAt,
          now
        }),
        totalCostUsd: normalizeCost(providers.reduce((total, provider) => total + provider.totalCostUsd, 0)),
        runCount: result.rows.reduce((total, row) => total + Number(row.run_count ?? 0), 0),
        fallbackRunCount: result.rows.reduce((total, row) => total + Number(row.fallback_run_count ?? 0), 0),
        failedAttemptCount: result.rows.reduce((total, row) => total + Number(row.failed_attempt_count ?? 0), 0),
        providers
      };
    }
  };
}

export function resolveAtlasUsageLedger(input?: { env?: UsageEnv }): AtlasUsageLedger {
  if (ledgerOverride) {
    return ledgerOverride;
  }

  const env = input?.env ?? currentEnv();
  return env.DATABASE_URL?.trim()
    ? createPostgresAtlasUsageLedger({ databaseUrl: env.DATABASE_URL })
    : createFileAtlasUsageLedger();
}

export function setAtlasUsageLedgerForTests(ledger: AtlasUsageLedger | undefined) {
  ledgerOverride = ledger;
}

export function usageWindowStartedAt(windowMs: number, now = new Date()) {
  return new Date(now.getTime() - windowMs);
}

export function appendAtlasUsageEvent(input: {
  ledger?: AtlasUsageLedger;
  usagePath: string;
  scope: AtlasUsageScope;
  event: AtlasUsageEvent;
}) {
  const ledger = input.ledger ?? resolveAtlasUsageLedger();
  return ledger.appendUsageEvent({
    usagePath: input.usagePath,
    scope: input.scope,
    event: input.event
  });
}

export function readAtlasUsageSummary(input: {
  ledger?: AtlasUsageLedger;
  usagePath: string;
  scope: AtlasUsageScope;
  now?: Date;
  windowMs: number;
}) {
  const ledger = input.ledger ?? resolveAtlasUsageLedger();
  const now = input.now ?? new Date();
  return ledger.readUsageSummary({
    usagePath: input.usagePath,
    scope: input.scope,
    windowStartedAt: usageWindowStartedAt(input.windowMs, now),
    now
  });
}
