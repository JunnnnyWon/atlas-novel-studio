type CostCapRecord = {
  windowStartedAt: number;
  spentUsd: number;
};

export type AtlasCostCapConfig = {
  maxUsd?: number;
  windowMs: number;
};

export type AtlasCostCapResult = {
  allowed: boolean;
  spentUsd: number;
  maxUsd?: number;
  retryAfterSeconds?: number;
};

type Env = Record<string, string | undefined>;

const defaultCostCapWindowMs = 30 * 24 * 60 * 60 * 1000;
const costCapRecords = new Map<string, CostCapRecord>();

function positiveNumber(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function nowMs() {
  return Date.now();
}

function normalizeCost(value: number) {
  return Number(value.toFixed(8));
}

function activeRecord(key: string, config: AtlasCostCapConfig, now = nowMs()): CostCapRecord {
  const current = costCapRecords.get(key);
  if (current && now - current.windowStartedAt < config.windowMs) {
    return current;
  }

  const next = {
    windowStartedAt: now,
    spentUsd: 0
  };
  costCapRecords.set(key, next);
  return next;
}

export function atlasAgentCostKey(tenantId: string, workspaceId: string) {
  return `agent-cost:${tenantId}:${workspaceId}`;
}

export function resolveAgentCostCapConfig(env: Env = typeof process === "undefined" ? {} : process.env): AtlasCostCapConfig {
  return {
    maxUsd: positiveNumber(env.ATLAS_AGENT_COST_CAP_USD),
    windowMs: positiveInteger(env.ATLAS_AGENT_COST_CAP_WINDOW_MS, defaultCostCapWindowMs)
  };
}

export function checkAtlasCostCap(key: string, config = resolveAgentCostCapConfig()): AtlasCostCapResult {
  const record = activeRecord(key, config);
  const spentUsd = normalizeCost(record.spentUsd);
  if (config.maxUsd === undefined) {
    return { allowed: true, spentUsd };
  }

  const retryAfterSeconds = Math.max(1, Math.ceil((record.windowStartedAt + config.windowMs - nowMs()) / 1000));
  return {
    allowed: spentUsd < config.maxUsd,
    spentUsd,
    maxUsd: config.maxUsd,
    retryAfterSeconds
  };
}

export function recordAtlasModelCost(key: string, estimatedCostUsd: number, config = resolveAgentCostCapConfig()) {
  if (!Number.isFinite(estimatedCostUsd) || estimatedCostUsd <= 0) return;
  const record = activeRecord(key, config);
  record.spentUsd = normalizeCost(record.spentUsd + estimatedCostUsd);
}

export function recordAtlasModelCostForTests(key: string, estimatedCostUsd: number) {
  recordAtlasModelCost(key, estimatedCostUsd);
}

export function resetAtlasModelCostCapsForTests() {
  costCapRecords.clear();
}
