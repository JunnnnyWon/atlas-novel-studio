type RateLimitEnv = Record<string, string | undefined>;

export type AtlasRateLimitConfig = {
  max: number;
  windowMs: number;
};

export type AtlasRateLimitDecision =
  | {
      allowed: true;
      limit: number;
      remaining: number;
      resetAt: number;
    }
  | {
      allowed: false;
      limit: number;
      remaining: 0;
      resetAt: number;
      retryAfterSeconds: number;
    };

const defaultAgentRateLimitMax = 60;
const defaultAgentRateLimitWindowMs = 60_000;
const buckets = new Map<string, { count: number; resetAt: number }>();

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function resolveAgentRateLimitConfig(env: RateLimitEnv = process.env): AtlasRateLimitConfig {
  return {
    max: positiveInteger(env.ATLAS_AGENT_RATE_LIMIT_MAX, defaultAgentRateLimitMax),
    windowMs: positiveInteger(env.ATLAS_AGENT_RATE_LIMIT_WINDOW_MS, defaultAgentRateLimitWindowMs)
  };
}

export function consumeAtlasRateLimit(
  key: string,
  config: AtlasRateLimitConfig,
  now = Date.now()
): AtlasRateLimitDecision {
  const bucket = buckets.get(key);
  const current = bucket && bucket.resetAt > now ? bucket : { count: 0, resetAt: now + config.windowMs };
  const nextCount = current.count + 1;
  buckets.set(key, { count: nextCount, resetAt: current.resetAt });

  if (nextCount > config.max) {
    return {
      allowed: false,
      limit: config.max,
      remaining: 0,
      resetAt: current.resetAt,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000))
    };
  }

  return {
    allowed: true,
    limit: config.max,
    remaining: config.max - nextCount,
    resetAt: current.resetAt
  };
}

export function resetAtlasRateLimitsForTests() {
  buckets.clear();
}
