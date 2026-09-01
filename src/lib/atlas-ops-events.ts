const OPS_EVENT_TYPES = [
  "auth.login",
  "auth.signup",
  "project.created",
  "project.archived",
  "llm.run",
  "agent.run",
  "cost_cap.warning",
  "admin.breakglass",
  "admin.project_view",
  "admin.llm_view",
] as const;

export type OpsEventType = (typeof OPS_EVENT_TYPES)[number];

const META_KEYS = [
  "count",
  "latencyMs",
  "estimatedCostUsd",
  "usedFallback",
  "failedAttemptCount",
  "localFallback",
  "provider",
  "model",
  "task",
  "outcome",
] as const;

const ENUM_META: Record<string, readonly string[]> = {
  provider: ["deepseek", "gemini", "upstage", "local", "glm"],
  model: [],
  task: [
    "extract",
    "context",
    "review",
    "overview",
    "genesis",
    "assist",
    "global_planning",
    "project_genesis",
    "continuity_audit",
    "scene_generation",
    "extraction",
    "reader_signal",
    "export_package",
    "context_qa",
    "continuity_review",
    "intake_canonize",
    "scene_simulation",
  ],
  outcome: ["success", "fallback", "error"],
};

export type OpsEventMeta = {
  count?: number;
  latencyMs?: number;
  estimatedCostUsd?: number;
  usedFallback?: boolean;
  failedAttemptCount?: number;
  localFallback?: boolean;
  provider?: string;
  model?: string;
  task?: string;
  outcome?: "success" | "fallback" | "error";
};

export type OpsEventInput = {
  type: OpsEventType;
  actorUserId?: string;
  tenantId?: string;
  projectId?: string;
  meta?: OpsEventMeta;
  at?: string;
};

export type StoredOpsEvent = {
  id?: string;
  at: string;
  type: OpsEventType;
  actorUserId: string | null;
  tenantId: string | null;
  projectId: string | null;
  meta: OpsEventMeta;
};

const allowedMetaKeys = new Set<string>(META_KEYS);
const memoryEvents: StoredOpsEvent[] = [];
let idCounter = 1;
let cachedPool: import("pg").Pool | undefined;

function isOpsEventType(value: string): value is OpsEventType {
  return (OPS_EVENT_TYPES as readonly string[]).includes(value);
}

function assertSafeIdentifier(value: string, field: string) {
  if (value.length > 80 || /[\s<>'"\\]/.test(value) || /[가-힣]/.test(value)) {
    throw new Error(`ops event ${field} must be a short identifier`);
  }
}

export function sanitizeOpsEventMeta(raw: unknown): OpsEventMeta {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("ops event meta must be a flat object");
  }
  const meta: OpsEventMeta = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowedMetaKeys.has(key)) {
      throw new Error(`ops event meta key not allowed: ${key}`);
    }
    if (value == null) continue;
    if (key === "usedFallback" || key === "localFallback") {
      if (typeof value !== "boolean") throw new Error(`ops event meta.${key} must be boolean`);
      meta[key] = value;
      continue;
    }
    if (key === "count" || key === "latencyMs" || key === "failedAttemptCount") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new Error(`ops event meta.${key} must be a non-negative number`);
      }
      meta[key] = value;
      continue;
    }
    if (key === "estimatedCostUsd") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new Error("ops event meta.estimatedCostUsd must be a non-negative number");
      }
      meta.estimatedCostUsd = Number(value.toFixed(8));
      continue;
    }
    if (typeof value !== "string") {
      throw new Error(`ops event meta.${key} must be a string enum`);
    }
    assertSafeIdentifier(value, `meta.${key}`);
    const allowed = ENUM_META[key];
    if (allowed && allowed.length > 0 && !allowed.includes(value)) {
      throw new Error(`ops event meta.${key} is not an allowed enum`);
    }
    if (key === "provider") meta.provider = value;
    else if (key === "model") meta.model = value;
    else if (key === "task") meta.task = value;
    else if (key === "outcome" && (value === "success" || value === "fallback" || value === "error")) {
      meta.outcome = value;
    }
  }
  return meta;
}

export function buildOpsEvent(input: OpsEventInput): StoredOpsEvent {
  if (!isOpsEventType(input.type)) {
    throw new Error("ops event type is not allowed");
  }
  for (const [field, value] of [
    ["actorUserId", input.actorUserId],
    ["tenantId", input.tenantId],
    ["projectId", input.projectId],
  ] as const) {
    if (value) assertSafeIdentifier(value, field);
  }
  return {
    at: input.at ?? new Date().toISOString(),
    type: input.type,
    actorUserId: input.actorUserId ?? null,
    tenantId: input.tenantId ?? null,
    projectId: input.projectId ?? null,
    meta: sanitizeOpsEventMeta(input.meta ?? {}),
  };
}

async function persistPostgres(event: StoredOpsEvent) {
  if (!cachedPool) {
    const { Pool } = await import("pg");
    cachedPool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  await cachedPool.query(
    `INSERT INTO atlas_ops_events (at, type, actor_user_id, tenant_id, project_id, meta)
     VALUES ($1::timestamptz, $2, $3, $4, $5, $6::jsonb)`,
    [event.at, event.type, event.actorUserId, event.tenantId, event.projectId, JSON.stringify(event.meta)],
  );
}

export async function recordOpsEvent(input: OpsEventInput): Promise<StoredOpsEvent | null> {
  try {
    const event: StoredOpsEvent = { ...buildOpsEvent(input), id: String(idCounter++) };
    if (process.env.DATABASE_URL?.trim()) {
      await persistPostgres(event);
    } else {
      memoryEvents.push(event);
      if (memoryEvents.length > 2000) memoryEvents.splice(0, memoryEvents.length - 2000);
    }
    return event;
  } catch (error) {
    console.error("[atlas-ops-events] failed to record", error instanceof Error ? error.message : error);
    return null;
  }
}

export function listMemoryOpsEvents(): StoredOpsEvent[] {
  return [...memoryEvents].reverse();
}

export function resetOpsEventsForTests() {
  memoryEvents.length = 0;
  idCounter = 1;
}
