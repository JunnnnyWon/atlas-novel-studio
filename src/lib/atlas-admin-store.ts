import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { atlasAuthMode } from "./atlas-auth";
import { resolveAgentCostCapConfig } from "./atlas-cost-cap";
import { recoveryDraftEnabled, rolloutStage, sourceLifecycleV2Enabled } from "./atlas2/flags";
import {
  AGENT_TASK_CHAIN,
  CHAT_KEY_ENV,
  STUDIO_TASK_CHAIN,
  getChatApiKey,
  type AgentChatTask,
  type StudioChatTask,
} from "./atlas2/models";
import { listMemoryOpsEvents, type OpsEventType } from "./atlas-ops-events";
import { listMemoryLlmTraces, type LlmTraceRecord } from "./atlas-llm-traces";
import { isAdminPromptTask, reconstructStudioPrompt, type AdminPromptTask } from "./atlas-admin-prompts";
import { normalizeProject } from "./atlas2/store";
import type { Project, Source, SourceSpan, CanonCandidate, ManuscriptChapter } from "./atlas2/types";
import { evaluateAtlasReadiness } from "./atlas-readiness";
import { resolveAtlasUsageLedger } from "./atlas-usage-ledger";
import { LLM_TRACE_BASE_RETENTION_DAYS, LLM_TRACE_CONSENTED_RETENTION_DAYS } from "./atlas-policy";

export type AdminTone = "ok" | "warn" | "danger" | "idle";

export type AdminKpi = {
  id: string;
  label: string;
  value: string;
  detail: string;
  tone: AdminTone;
  href: string;
};

export type AdminAlert = {
  id: string;
  tone: AdminTone;
  message: string;
  href: string;
};

type AdminQuery = (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;

let queryOverride: AdminQuery | undefined;
let cachedPool: import("pg").Pool | undefined;

export function setAdminQueryForTests(query?: AdminQuery) {
  queryOverride = query;
}

function hasPostgres() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export async function adminQuery(text: string, values: unknown[] = []) {
  if (queryOverride) return queryOverride(text, values);
  if (!hasPostgres()) return { rows: [] as Array<Record<string, unknown>> };
  if (!cachedPool) {
    const { Pool } = await import("pg");
    cachedPool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  const client = await cachedPool.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL ROLE atlas_ops");
    } catch {
      // Role may not exist until migration 0019 is applied; owner queries still work for ops.
    }
    const result = await client.query(text, values);
    await client.query("COMMIT");
    return { rows: result.rows as Array<Record<string, unknown>> };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function adminQuerySafe(text: string, values: unknown[] = []) {
  try {
    return await adminQuery(text, values);
  } catch {
    return { rows: [] as Array<Record<string, unknown>> };
  }
}

function num(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function str(value: unknown) {
  return value == null ? null : String(value);
}

function iso(value: unknown) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function money(value: number) {
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value <= 0) return "$0";
  return `$${value.toFixed(4)}`;
}

function pct(value: number) {
  return `${Number(value.toFixed(1))}%`;
}

export async function backupFreshness(dir = process.env.ATLAS_BACKUP_DIR?.trim() || "/srv/atlas/backups") {
  try {
    const entries = await readdir(dir);
    let newest = 0;
    for (const name of entries) {
      const info = await stat(join(dir, name));
      newest = Math.max(newest, info.mtimeMs);
    }
    if (!newest) {
      return { status: "disconnected" as const, ageHours: null as number | null, dir };
    }
    const ageHours = (Date.now() - newest) / 3_600_000;
    return {
      status: ageHours > 26 ? "stale" as const : "ok" as const,
      ageHours: Number(ageHours.toFixed(1)),
      dir,
    };
  } catch {
    return { status: "disconnected" as const, ageHours: null as number | null, dir };
  }
}

export function modelRouteSnapshot() {
  const studioTasks = Object.keys(STUDIO_TASK_CHAIN) as StudioChatTask[];
  const agentTasks = Object.keys(AGENT_TASK_CHAIN) as AgentChatTask[];
  return {
    keys: {
      deepseek: Boolean(getChatApiKey("deepseek")),
      gemini: Boolean(getChatApiKey("gemini")),
      upstage: Boolean(getChatApiKey("upstage")),
      env: Object.values(CHAT_KEY_ENV),
    },
    studio: studioTasks.map((task) => ({
      task,
      chain: STUDIO_TASK_CHAIN[task].map((step) => ({
        model: step.model,
        thinking: step.thinking ?? null,
        reasoningEffort: step.reasoningEffort ?? null,
      })),
    })),
    agent: agentTasks.map((task) => ({
      task,
      chain: AGENT_TASK_CHAIN[task].map((step) => ({
        model: step.model,
        thinking: step.thinking ?? null,
        reasoningEffort: step.reasoningEffort ?? null,
      })),
    })),
    flags: {
      rolloutStage: rolloutStage(),
      sourceLifecycleV2: sourceLifecycleV2Enabled(),
      recoveryDraft: recoveryDraftEnabled(),
      costCapUsd: resolveAgentCostCapConfig().maxUsd ?? null,
    },
    policy: { secretValuesStored: false as const, costsAreEstimates: true as const },
  };
}

export async function readAdminHealth() {
  const report = evaluateAtlasReadiness();
  const backup = await backupFreshness();
  const ledger = resolveAtlasUsageLedger();
  return {
    health: { ok: true, authMode: atlasAuthMode() },
    ready: report,
    ledgerKind: ledger.kind,
    backup,
    flags: {
      rolloutStage: rolloutStage(),
      sourceLifecycleV2: sourceLifecycleV2Enabled(),
      recoveryDraft: recoveryDraftEnabled(),
    },
    policy: { secretValuesStored: false as const, manuscriptTextStored: false as const },
  };
}

type UsageTotals = {
  totalCostUsd: number;
  runCount: number;
  fallbackRunCount: number;
  failedAttemptCount: number;
  localRunCount: number;
  providers: Array<{ provider: string; model: string; runCount: number; totalCostUsd: number; averageLatencyMs: number | null }>;
};

async function usageWindow(sinceIso: string): Promise<UsageTotals> {
  const result = await adminQuerySafe(
    `SELECT provider, model,
            COUNT(*)::text AS run_count,
            COALESCE(SUM(estimated_cost_usd), 0)::text AS total_cost_usd,
            COUNT(*) FILTER (WHERE used_fallback)::text AS fallback_run_count,
            COALESCE(SUM(failed_attempt_count), 0)::text AS failed_attempt_count,
            COUNT(*) FILTER (WHERE provider = 'local' OR model ILIKE '%local%')::text AS local_run_count,
            ROUND(AVG(latency_ms))::text AS average_latency_ms
     FROM atlas_usage_events
     WHERE at >= $1::timestamptz
     GROUP BY provider, model
     ORDER BY COALESCE(SUM(estimated_cost_usd), 0) DESC`,
    [sinceIso],
  );
  const providers = result.rows.map((row) => ({
    provider: String(row.provider ?? ""),
    model: String(row.model ?? ""),
    runCount: num(row.run_count),
    totalCostUsd: num(row.total_cost_usd),
    averageLatencyMs: row.average_latency_ms == null ? null : num(row.average_latency_ms),
  }));
  return {
    totalCostUsd: providers.reduce((sum, row) => sum + row.totalCostUsd, 0),
    runCount: providers.reduce((sum, row) => sum + row.runCount, 0),
    fallbackRunCount: result.rows.reduce((sum, row) => sum + num(row.fallback_run_count), 0),
    failedAttemptCount: result.rows.reduce((sum, row) => sum + num(row.failed_attempt_count), 0),
    localRunCount: result.rows.reduce((sum, row) => sum + num(row.local_run_count), 0),
    providers,
  };
}

async function dailyCost(days: number) {
  const result = await adminQuerySafe(
    `SELECT (at AT TIME ZONE 'Asia/Seoul')::date::text AS day,
            provider,
            COALESCE(SUM(estimated_cost_usd), 0)::text AS total_cost_usd,
            COUNT(*)::text AS run_count
     FROM atlas_usage_events
     WHERE at >= NOW() - ($1::int * INTERVAL '1 day')
     GROUP BY 1, 2
     ORDER BY 1`,
    [days],
  );
  return result.rows.map((row) => ({
    day: String(row.day),
    provider: String(row.provider),
    totalCostUsd: num(row.total_cost_usd),
    runCount: num(row.run_count),
  }));
}

function fallbackRate(usage: UsageTotals) {
  return usage.runCount > 0 ? (usage.fallbackRunCount / usage.runCount) * 100 : 0;
}

export async function readAdminOverview(revealEmails = false) {
  const now = Date.now();
  const dayAgo = new Date(now - 86_400_000).toISOString();
  const health = await readAdminHealth();
  const usage24h = await usageWindow(dayAgo);
  const cap = resolveAgentCostCapConfig();
  const utilization = cap.maxUsd && cap.maxUsd > 0 ? (usage24h.totalCostUsd / cap.maxUsd) * 100 : 0;
  const fallbackPct = fallbackRate(usage24h);

  const users = await adminQuerySafe(
    `SELECT COUNT(*)::text AS total,
            COUNT(*) FILTER (WHERE last_login_at >= NOW() - INTERVAL '24 hours')::text AS dau,
            COUNT(*) FILTER (WHERE last_login_at >= NOW() - INTERVAL '7 days')::text AS wau
     FROM atlas_users`,
  );
  const projects = await adminQuerySafe(
    `SELECT COUNT(*)::text AS total,
            COUNT(*) FILTER (WHERE updated_at >= NOW() - INTERVAL '24 hours' AND archived_at IS NULL)::text AS active_today,
            COUNT(*) FILTER (WHERE archived_at IS NULL)::text AS live
     FROM atlas_projects`,
  );
  const topCost = await adminQuerySafe(
    `SELECT workspace_id AS project_id,
            COALESCE(SUM(estimated_cost_usd), 0)::text AS total_cost_usd,
            COUNT(*)::text AS run_count
     FROM atlas_usage_events
     WHERE at >= NOW() - INTERVAL '7 days'
     GROUP BY workspace_id
     ORDER BY SUM(estimated_cost_usd) DESC
     LIMIT 5`,
  );
  const userRow = users.rows[0] ?? {};
  const projectRow = projects.rows[0] ?? {};
  const dau = num(userRow.dau);
  const wau = num(userRow.wau);
  const totalUsers = num(userRow.total);
  const totalProjects = num(projectRow.live ?? projectRow.total);
  const activeToday = num(projectRow.active_today);
  const backup = health.backup;

  const kpis: AdminKpi[] = [
    {
      id: "status",
      label: "상태",
      value: health.ready.status === "ready" ? "정상" : health.ready.status === "degraded" ? "주의" : "장애",
      detail: `auth ${health.health.authMode} · ledger ${health.ledgerKind}`,
      tone: health.ready.status === "ready" ? "ok" : health.ready.status === "degraded" ? "warn" : "danger",
      href: "#infra",
    },
    {
      id: "cost",
      label: "오늘 비용",
      value: money(usage24h.totalCostUsd),
      detail: cap.maxUsd ? `cap ${pct(utilization)} · 추정치` : "cap 미설정 · 추정치",
      tone: cap.maxUsd && utilization >= 100 ? "danger" : cap.maxUsd && utilization >= 80 ? "warn" : "ok",
      href: "#ai",
    },
    {
      id: "users",
      label: "활성 사용자",
      value: `${dau} / ${wau}`,
      detail: `24h / 7일 · 가입 ${totalUsers}`,
      tone: wau === 0 && totalUsers > 0 ? "warn" : "ok",
      href: "#users",
    },
    {
      id: "runs",
      label: "AI 실행",
      value: String(usage24h.runCount),
      detail: `폴백 ${pct(fallbackPct)} · 실패 ${usage24h.failedAttemptCount}`,
      tone: usage24h.localRunCount > 0 || fallbackPct > 20 ? "warn" : "ok",
      href: "#ai",
    },
    {
      id: "projects",
      label: "작품",
      value: String(totalProjects),
      detail: `오늘 활동 ${activeToday}`,
      tone: "ok",
      href: "#users",
    },
    {
      id: "backup",
      label: "백업",
      value: backup.status === "ok" ? `${backup.ageHours}h` : backup.status === "stale" ? `${backup.ageHours}h` : "미연결",
      detail: backup.dir,
      tone: backup.status === "ok" ? "ok" : backup.status === "stale" ? "danger" : "idle",
      href: "#infra",
    },
  ];

  const alerts: AdminAlert[] = [];
  if (health.ready.status !== "ready") {
    alerts.push({ id: "ready", tone: "danger", message: `배포 준비 상태: ${health.ready.status}`, href: "#infra" });
  }
  if (health.ledgerKind === "memory") {
    alerts.push({ id: "ledger", tone: "danger", message: "사용량 원장이 메모리입니다. 재시작 시 비용이 사라집니다.", href: "#infra" });
  }
  if (cap.maxUsd && utilization >= 80) {
    alerts.push({
      id: "cap",
      tone: utilization >= 100 ? "danger" : "warn",
      message: `비용 cap 소진율 ${pct(utilization)}`,
      href: "#ai",
    });
  }
  if (fallbackPct > 20) {
    alerts.push({ id: "fallback", tone: "warn", message: `폴백률 ${pct(fallbackPct)}`, href: "#ai" });
  }
  if (usage24h.localRunCount > 0) {
    alerts.push({ id: "local", tone: "warn", message: `로컬 폴백 ${usage24h.localRunCount}회 — 모델 키가 빠졌을 수 있습니다.`, href: "#ai" });
  }
  if (wau === 0) {
    alerts.push({ id: "wau", tone: "warn", message: "최근 7일 로그인한 사용자가 없습니다.", href: "#users" });
  }
  if (backup.status === "stale") {
    alerts.push({ id: "backup", tone: "danger", message: `백업이 ${backup.ageHours}시간 전입니다.`, href: "#infra" });
  }

  const recent = await readAdminActivity({ limit: 30, revealEmails });
  const sparkline = await dailyCost(14);

  return {
    generatedAt: new Date().toISOString(),
    kpis,
    alerts,
    usage24h: { ...usage24h, fallbackRatePct: Number(fallbackPct.toFixed(2)), capUsd: cap.maxUsd ?? null, utilizationPct: Number(utilization.toFixed(2)) },
    sparkline,
    topProjects: topCost.rows.map((row) => ({
      projectId: String(row.project_id),
      totalCostUsd: num(row.total_cost_usd),
      runCount: num(row.run_count),
    })),
    recentActivity: recent.events,
    policy: {
      // Ops events, usage and product analytics carry no text. Prompt traces do.
      redacted: true,
      manuscriptTextStored: true,
      promptTextStored: true,
      textStoredIn: ["atlas_manuscript_chapters", "atlas_llm_traces"],
      llmTraceRetentionDays: {
        default: LLM_TRACE_BASE_RETENTION_DAYS,
        withAiContentConsent: LLM_TRACE_CONSENTED_RETENTION_DAYS,
      },
      secretValuesStored: false,
      costsAreEstimates: true,
    },
  };
}

export async function readAdminUsers(input: { filter?: string; revealEmails?: boolean; limit?: number } = {}) {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 200);
  const result = await adminQuerySafe(
    `SELECT u.id::text AS id, u.provider_subject AS subject, u.email, u.display_name AS "displayName", u.oidc_provider AS provider,
            u.created_at AS "createdAt", u.last_login_at AS "lastLoginAt",
            COUNT(m.project_id)::text AS project_count
     FROM atlas_users u
     LEFT JOIN atlas2_project_memberships m ON m.user_id = u.id
     GROUP BY u.id
     ORDER BY u.last_login_at DESC
     LIMIT $1`,
    [limit],
  );
  const costs = await adminQuerySafe(
    `SELECT user_id, COALESCE(SUM(estimated_cost_usd), 0)::text AS total_cost_usd
     FROM atlas_usage_events
     WHERE at >= NOW() - INTERVAL '7 days' AND user_id IS NOT NULL
     GROUP BY user_id`,
  );
  const costByUser = new Map(costs.rows.map((row) => [String(row.user_id), num(row.total_cost_usd)]));
  const now = Date.now();
  let users = result.rows.map((row) => {
    const lastLoginAt = iso(row.lastLoginAt);
    const dormantDays = lastLoginAt ? Math.floor((now - new Date(lastLoginAt).getTime()) / 86_400_000) : 999;
    return {
      id: String(row.id),
      email: str(row.email),
      displayName: str(row.displayName),
      provider: str(row.provider),
      createdAt: iso(row.createdAt),
      lastLoginAt,
      projectCount: num(row.project_count),
      // The usage ledger records the session subject; older rows may carry the internal id.
      cost7dUsd: (costByUser.get(String(row.subject)) ?? 0) + (costByUser.get(String(row.id)) ?? 0),
      dormantDays,
    };
  });
  if (input.filter === "dormant") users = users.filter((user) => user.dormantDays >= 30);
  if (input.filter === "new") users = users.filter((user) => user.createdAt && now - new Date(user.createdAt).getTime() < 7 * 86_400_000);
  if (input.filter === "high-cost") users = users.toSorted((a, b) => b.cost7dUsd - a.cost7dUsd);
  return { users, policy: { emailsMasked: false, manuscriptTextStored: false } };
}

export async function readAdminProjects(input: { limit?: number } = {}) {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 200);
  const result = await adminQuerySafe(
    `SELECT p.id, p.title, p.created_at AS "createdAt", p.updated_at AS "updatedAt", p.archived_at AS "archivedAt",
            u.email AS owner_email, u.display_name AS owner_name,
            (SELECT COUNT(*) FROM atlas2_project_memberships m WHERE m.project_id = p.id)::text AS member_count
     FROM atlas_projects p
     LEFT JOIN atlas_users u ON u.id = p.created_by
     ORDER BY p.updated_at DESC
     LIMIT $1`,
    [limit],
  );
  const costs = await adminQuerySafe(
    `SELECT workspace_id, COALESCE(SUM(estimated_cost_usd), 0)::text AS total_cost_usd, COUNT(*)::text AS run_count,
            MAX(at) AS last_run_at
     FROM atlas_usage_events
     GROUP BY workspace_id`,
  );
  const costByProject = new Map(costs.rows.map((row) => [String(row.workspace_id), row]));
  return {
    projects: result.rows.map((row) => {
      const usage = costByProject.get(String(row.id));
      return {
        id: String(row.id),
        title: String(row.title ?? ""),
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
        archivedAt: iso(row.archivedAt),
        ownerEmail: str(row.owner_email),
        ownerName: str(row.owner_name),
        memberCount: num(row.member_count),
        totalCostUsd: usage ? num(usage.total_cost_usd) : 0,
        runCount: usage ? num(usage.run_count) : 0,
        lastRunAt: usage ? iso(usage.last_run_at) : null,
      };
    }),
    policy: { manuscriptTextStored: false, emailsMasked: false, costsAreEstimates: true },
  };
}

export async function readAdminUsage(input: { days?: number; provider?: string; projectId?: string } = {}) {
  const days = Math.min(Math.max(input.days ?? 7, 1), 90);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const filters = ["at >= $1::timestamptz"];
  const values: unknown[] = [since];
  if (input.provider) {
    values.push(input.provider);
    filters.push(`provider = $${values.length}`);
  }
  if (input.projectId) {
    values.push(input.projectId);
    filters.push(`workspace_id = $${values.length}`);
  }
  const where = filters.join(" AND ");
  const totals = await adminQuerySafe(
    `SELECT provider, model, task,
            COUNT(*)::text AS run_count,
            COALESCE(SUM(estimated_cost_usd), 0)::text AS total_cost_usd,
            COUNT(*) FILTER (WHERE used_fallback)::text AS fallback_run_count,
            COALESCE(SUM(failed_attempt_count), 0)::text AS failed_attempt_count,
            ROUND(AVG(latency_ms))::text AS average_latency_ms
     FROM atlas_usage_events
     WHERE ${where}
     GROUP BY provider, model, task
     ORDER BY COALESCE(SUM(estimated_cost_usd), 0) DESC`,
    values,
  );
  const sparkline = await dailyCost(days);
  const rows = totals.rows.map((row) => ({
    provider: String(row.provider),
    model: String(row.model),
    task: String(row.task ?? ""),
    runCount: num(row.run_count),
    totalCostUsd: num(row.total_cost_usd),
    fallbackRunCount: num(row.fallback_run_count),
    failedAttemptCount: num(row.failed_attempt_count),
    averageLatencyMs: row.average_latency_ms == null ? null : num(row.average_latency_ms),
  }));
  const runCount = rows.reduce((sum, row) => sum + row.runCount, 0);
  const fallbackRunCount = rows.reduce((sum, row) => sum + row.fallbackRunCount, 0);
  return {
    days,
    totalCostUsd: rows.reduce((sum, row) => sum + row.totalCostUsd, 0),
    runCount,
    fallbackRunCount,
    fallbackRatePct: runCount > 0 ? Number(((fallbackRunCount / runCount) * 100).toFixed(2)) : 0,
    failedAttemptCount: rows.reduce((sum, row) => sum + row.failedAttemptCount, 0),
    rows,
    sparkline,
    policy: { costsAreEstimates: true, manuscriptTextStored: false },
  };
}

export async function readAdminActivity(input: {
  limit?: number;
  type?: string;
  projectId?: string;
  userId?: string;
  revealEmails?: boolean;
} = {}) {
  const limit = Math.min(Math.max(input.limit ?? 40, 1), 100);
  const events: Array<{
    ts: string;
    type: string;
    source: "ops" | "atlas2" | "atlas1";
    actorUserId: string | null;
    actorLabel: string | null;
    actorEmail?: string | null;
    projectId: string | null;
    meta: Record<string, unknown>;
  }> = [];

  const ops = await adminQuerySafe(
    `SELECT e.at, e.type, e.actor_user_id, e.project_id, e.meta,
            u.email, u.display_name
     FROM atlas_ops_events e
     LEFT JOIN atlas_users u ON u.provider_subject = e.actor_user_id OR u.id::text = e.actor_user_id
     WHERE ($1::text IS NULL OR e.type = $1)
       AND ($2::text IS NULL OR e.project_id = $2)
       AND ($3::text IS NULL OR e.actor_user_id = $3)
     ORDER BY e.at DESC
     LIMIT $4`,
    [input.type ?? null, input.projectId ?? null, input.userId ?? null, limit],
  );
  for (const row of ops.rows) {
    events.push({
      ts: iso(row.at) ?? new Date().toISOString(),
      type: String(row.type),
      source: "ops",
      actorUserId: str(row.actor_user_id),
      actorLabel: str(row.display_name) || str(row.email),
      actorEmail: str(row.email),
      projectId: str(row.project_id),
      meta: (row.meta && typeof row.meta === "object" ? row.meta : {}) as Record<string, unknown>,
    });
  }

  const atlas2 = await adminQuerySafe(
    `SELECT a.created_at, a.action, a.actor_id, a.project_id, a.candidate_id, a.chapter_id,
            u.email, u.display_name
     FROM atlas2_audit_events a
     LEFT JOIN atlas_users u ON u.provider_subject = a.actor_id OR u.id::text = a.actor_id
     WHERE ($1::text IS NULL OR a.project_id = $1)
       AND ($2::text IS NULL OR a.actor_id = $2)
     ORDER BY a.created_at DESC
     LIMIT $3`,
    [input.projectId ?? null, input.userId ?? null, limit],
  );
  for (const row of atlas2.rows) {
    events.push({
      ts: iso(row.created_at) ?? new Date().toISOString(),
      type: String(row.action),
      source: "atlas2",
      actorUserId: str(row.actor_id),
      actorLabel: str(row.display_name) || str(row.email),
      actorEmail: str(row.email),
      projectId: str(row.project_id),
      meta: {
        candidateId: str(row.candidate_id),
        chapterId: str(row.chapter_id),
      },
    });
  }

  const atlas1 = await adminQuerySafe(
    `SELECT created_at, tenant_id, workspace_id, event
     FROM atlas_audit_events
     WHERE ($1::text IS NULL OR workspace_id = $1)
     ORDER BY created_at DESC
     LIMIT $2`,
    [input.projectId ?? null, limit],
  );
  for (const row of atlas1.rows) {
    const event = row.event && typeof row.event === "object" ? row.event as Record<string, unknown> : {};
    events.push({
      ts: iso(row.created_at) ?? new Date().toISOString(),
      type: String(event.type ?? "unknown"),
      source: "atlas1",
      actorUserId: null,
      actorLabel: typeof event.actor === "string" ? event.actor : null,
      projectId: str(row.workspace_id),
      meta: {
        tenantId: str(row.tenant_id),
        actorRole: typeof event.actor === "string" ? event.actor : null,
      },
    });
  }

  if (!hasPostgres() && events.length === 0) {
    for (const event of listMemoryOpsEvents().slice(0, limit)) {
      if (input.type && event.type !== input.type) continue;
      if (input.projectId && event.projectId !== input.projectId) continue;
      if (input.userId && event.actorUserId !== input.userId) continue;
      events.push({
        ts: event.at,
        type: event.type,
        source: "ops",
        actorUserId: event.actorUserId,
        actorLabel: event.actorUserId,
        projectId: event.projectId,
        meta: event.meta as Record<string, unknown>,
      });
    }
  }

  events.sort((left, right) => right.ts.localeCompare(left.ts));
  return {
    events: events.slice(0, limit),
    policy: { manuscriptTextStored: false, promptTextStored: false, emailsMasked: false },
  };
}

export async function readAdminUserDetail(userId: string) {
  const user = await adminQuerySafe(
    `SELECT u.id::text AS id, u.email, u.display_name AS "displayName", u.oidc_provider AS provider,
            u.created_at AS "createdAt", u.last_login_at AS "lastLoginAt"
     FROM atlas_users u
     WHERE u.id::text = $1 OR u.provider_subject = $1
     LIMIT 1`,
    [userId],
  );
  const row = user.rows[0];
  if (!row) return null;
  const memberships = await adminQuerySafe(
    `SELECT p.id, p.title, p.updated_at AS "updatedAt", p.archived_at AS "archivedAt", m.role
     FROM atlas2_project_memberships m
     JOIN atlas_projects p ON p.id = m.project_id
     WHERE m.user_id::text = $1
     ORDER BY p.updated_at DESC`,
    [String(row.id)],
  );
  return {
    user: {
      id: String(row.id),
      email: str(row.email),
      displayName: str(row.displayName),
      provider: str(row.provider),
      createdAt: iso(row.createdAt),
      lastLoginAt: iso(row.lastLoginAt),
    },
    projects: memberships.rows.map((item) => ({
      id: String(item.id),
      title: String(item.title ?? ""),
      role: String(item.role ?? ""),
      updatedAt: iso(item.updatedAt),
      archivedAt: iso(item.archivedAt),
    })),
    policy: { emailsMasked: false, manuscriptTextStored: false, secretValuesStored: false },
  };
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item));
  return [];
}

function assembleAdminProject(
  state: Record<string, unknown>,
  id: string,
  chapters: Array<Record<string, unknown>>,
  sources: Array<Record<string, unknown>>,
  spans: Array<Record<string, unknown>>,
  candidates: Array<Record<string, unknown>>,
): Project {
  const spansBySource = new Map<string, SourceSpan[]>();
  for (const span of spans) {
    const sourceId = String(span.sourceId ?? span.source_id ?? "");
    const item: SourceSpan = {
      id: String(span.id),
      sourceId,
      index: num(span.index),
      start: num(span.start),
      end: num(span.end),
      text: String(span.text ?? ""),
      hash: String(span.hash ?? ""),
    };
    spansBySource.set(sourceId, (spansBySource.get(sourceId) ?? []).concat(item));
  }
  const manuscripts: ManuscriptChapter[] = chapters.map((row) => ({
    id: String(row.id),
    title: String(row.title ?? ""),
    order: num(row.order),
    content: String(row.content ?? ""),
    version: num(row.version) || 1,
    createdAt: num(row.createdAt) || Date.now(),
    updatedAt: num(row.updatedAt) || Date.now(),
    deletedAt: row.deletedAt == null ? undefined : num(row.deletedAt),
    characterCount: num(row.characterCount),
    summary: row.summaryText ? {
      text: String(row.summaryText),
      sourceVersions: [{ chapterId: String(row.id), version: num(row.summarySourceVersion || row.version) }],
      updatedAt: num(row.updatedAt) || Date.now(),
    } : undefined,
  }));
  const mappedSources: Source[] = sources.map((row) => ({
    id: String(row.id),
    label: String(row.label ?? ""),
    kind: (String(row.kind ?? "paste") as Source["kind"]),
    text: String(row.text ?? ""),
    createdAt: num(row.createdAt) || Date.now(),
    spans: spansBySource.get(String(row.id)) ?? [],
  }));
  const mappedCandidates: CanonCandidate[] = candidates.map((row) => ({
    id: String(row.id),
    kind: (String(row.kind ?? "setting") as CanonCandidate["kind"]),
    title: String(row.title ?? ""),
    statement: String(row.statement ?? ""),
    detail: str(row.detail) ?? undefined,
    tags: asStringArray(row.tags),
    confidence: num(row.confidence),
    confidenceSource: "local",
    evidence: asStringArray(row.evidence),
    status: (String(row.status ?? "pending") as CanonCandidate["status"]),
    origin: "local",
    createdAt: num(row.createdAt) || Date.now(),
    updatedAt: num(row.updatedAt) || Date.now(),
  }));
  return normalizeProject({
    id,
    title: String(state.title ?? ""),
    topic: String(state.topic ?? ""),
    genre: String(state.genre ?? ""),
    logline: String(state.logline ?? ""),
    premise: String(state.premise ?? ""),
    toneTags: asStringArray(state.toneTags),
    styleGuide: asStringArray(state.styleGuide),
    characters: Array.isArray(state.characters) ? state.characters as Project["characters"] : [],
    episodeSeeds: Array.isArray(state.episodeSeeds) ? state.episodeSeeds as Project["episodeSeeds"] : [],
    sources: mappedSources,
    candidates: mappedCandidates,
    reviews: [],
    answers: [],
    projectSummary: state.projectSummary && typeof state.projectSummary === "object"
      ? state.projectSummary as Project["projectSummary"]
      : undefined,
    creationMode: state.creationMode === "manuscript" ? "manuscript" : "idea",
    manuscripts,
    manuscriptRevisions: [],
    createdAt: num(state.createdAt) || Date.now(),
    updatedAt: num(state.updatedAt) || Date.now(),
    genesisProvider: "local",
    genesisFallback: false,
  });
}

async function loadAdminProjectBundle(projectId: string) {
  const project = await adminQuery(
    `SELECT p.id, p.title, p.created_at AS "createdAt", p.updated_at AS "updatedAt", p.archived_at AS "archivedAt",
            p.created_by, p.project_state AS "projectState",
            u.email AS owner_email, u.display_name AS owner_name, u.id::text AS owner_id
     FROM atlas_projects p
     LEFT JOIN atlas_users u ON u.id = p.created_by
     WHERE p.id = $1
     LIMIT 1`,
    [projectId],
  );
  const row = project.rows[0];
  if (!row) return null;
  const [chapters, sources, spans, candidates, notes, members] = await Promise.all([
    adminQuery(
      `SELECT id, title, chapter_order AS "order", content, version,
              (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
              (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt",
              (extract(epoch FROM deleted_at) * 1000)::bigint AS "deletedAt",
              length(content) AS "characterCount",
              summary_text AS "summaryText",
              summary_source_version AS "summarySourceVersion"
       FROM atlas_manuscript_chapters WHERE project_id = $1 ORDER BY chapter_order`,
      [projectId],
    ),
    adminQuery(
      `SELECT id, label, kind, text,
              (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt"
       FROM atlas2_sources WHERE project_id = $1 ORDER BY created_at`,
      [projectId],
    ),
    adminQuery(
      `SELECT id, source_id AS "sourceId", span_index AS index, start_offset AS start,
              end_offset AS "end", text, hash
       FROM atlas2_source_spans WHERE project_id = $1 ORDER BY source_id, span_index`,
      [projectId],
    ),
    adminQuery(
      `SELECT id, kind, title, statement, detail, tags, confidence, evidence, status,
              (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
              (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt"
       FROM atlas2_canon_candidates WHERE project_id = $1 ORDER BY created_at`,
      [projectId],
    ),
    adminQuery(
      `SELECT id, chapter_id AS "chapterId", kind, body, selected_text AS "selectedText", status,
              (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt"
       FROM atlas2_manuscript_notes WHERE project_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [projectId],
    ),
    adminQuery(
      `SELECT u.id::text AS id, u.email, u.display_name AS "displayName", m.role
       FROM atlas2_project_memberships m
       JOIN atlas_users u ON u.id = m.user_id
       WHERE m.project_id = $1`,
      [projectId],
    ),
  ]);
  const state = (row.projectState && typeof row.projectState === "object"
    ? row.projectState
    : {}) as Record<string, unknown>;
  const assembled = assembleAdminProject(state, projectId, chapters.rows, sources.rows, spans.rows, candidates.rows);
  return {
    meta: {
      id: String(row.id),
      title: String(row.title ?? assembled.title),
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
      archivedAt: iso(row.archivedAt),
      ownerId: str(row.owner_id),
      ownerEmail: str(row.owner_email),
      ownerName: str(row.owner_name),
      topic: assembled.topic,
      genre: assembled.genre,
      logline: assembled.logline,
      premise: assembled.premise,
    },
    members: members.rows.map((item) => ({
      id: String(item.id),
      email: str(item.email),
      displayName: str(item.displayName),
      role: String(item.role ?? ""),
    })),
    chapters: chapters.rows.map((item) => ({
      id: String(item.id),
      title: String(item.title ?? ""),
      order: num(item.order),
      content: String(item.content ?? ""),
      characterCount: num(item.characterCount),
      version: num(item.version),
      updatedAt: iso(new Date(num(item.updatedAt))),
      deletedAt: item.deletedAt == null ? null : iso(new Date(num(item.deletedAt))),
    })),
    sources: sources.rows.map((item) => ({
      id: String(item.id),
      label: String(item.label ?? ""),
      kind: String(item.kind ?? ""),
      text: String(item.text ?? ""),
      createdAt: iso(new Date(num(item.createdAt))),
    })),
    candidates: candidates.rows.map((item) => ({
      id: String(item.id),
      kind: String(item.kind ?? ""),
      title: String(item.title ?? ""),
      statement: String(item.statement ?? ""),
      detail: str(item.detail),
      status: String(item.status ?? ""),
    })),
    notes: notes.rows.map((item) => ({
      id: String(item.id),
      chapterId: str(item.chapterId),
      kind: String(item.kind ?? ""),
      body: String(item.body ?? ""),
      selectedText: String(item.selectedText ?? ""),
      status: String(item.status ?? ""),
      createdAt: iso(item.createdAt),
    })),
    assembled,
  };
}

export async function readAdminProjectDetail(projectId: string) {
  const bundle = await loadAdminProjectBundle(projectId);
  if (!bundle) return null;
  return {
    project: bundle.meta,
    members: bundle.members,
    chapters: bundle.chapters,
    sources: bundle.sources,
    candidates: bundle.candidates,
    notes: bundle.notes,
    policy: {
      manuscriptTextStored: true,
      promptTextStored: true,
      emailsMasked: false,
      secretValuesStored: false,
      readOnly: true,
    },
  };
}

export async function readAdminProjectPrompt(input: {
  projectId: string;
  task: string;
  question?: string;
  chapterId?: string;
}) {
  if (!isAdminPromptTask(input.task)) {
    return { error: "unknown-task" as const };
  }
  const bundle = await loadAdminProjectBundle(input.projectId);
  if (!bundle) return null;
  const prompt = reconstructStudioPrompt({
    project: bundle.assembled,
    task: input.task as AdminPromptTask,
    question: input.question,
    chapterId: input.chapterId,
  });
  return {
    ...prompt,
    projectId: input.projectId,
    policy: {
      manuscriptTextStored: true,
      promptTextStored: true,
      reconstructed: true,
      secretValuesStored: false,
    },
  };
}

export async function readAdminLlmTraces(input: {
  projectId?: string;
  userId?: string;
  limit?: number;
} = {}) {
  const limit = Math.min(Math.max(input.limit ?? 30, 1), 80);
  const result = await adminQuerySafe(
    `SELECT id, at, project_id, actor_user_id, task, provider, model, outcome, used_fallback,
            messages, completion, truncated
     FROM atlas_llm_traces
     WHERE ($1::text IS NULL OR project_id = $1)
       AND ($2::text IS NULL OR actor_user_id = $2)
     ORDER BY at DESC
     LIMIT $3`,
    [input.projectId ?? null, input.userId ?? null, limit],
  );
  let traces: LlmTraceRecord[] = result.rows.map((row) => ({
    id: String(row.id),
    at: iso(row.at) ?? new Date().toISOString(),
    projectId: str(row.project_id),
    actorUserId: str(row.actor_user_id),
    task: str(row.task),
    provider: str(row.provider),
    model: str(row.model),
    outcome: (String(row.outcome) as LlmTraceRecord["outcome"]),
    usedFallback: Boolean(row.used_fallback),
    messages: Array.isArray(row.messages) ? row.messages as LlmTraceRecord["messages"] : [],
    completion: str(row.completion),
    truncated: Boolean(row.truncated),
  }));
  if (!hasPostgres() && traces.length === 0) {
    traces = listMemoryLlmTraces().filter((trace) => {
      if (input.projectId && trace.projectId !== input.projectId) return false;
      if (input.userId && trace.actorUserId !== input.userId) return false;
      return true;
    }).slice(0, limit);
  }
  return {
    traces,
    policy: {
      manuscriptTextStored: true,
      promptTextStored: true,
      secretValuesStored: false,
      retentionDays: { default: LLM_TRACE_BASE_RETENTION_DAYS, withAiContentConsent: LLM_TRACE_CONSENTED_RETENTION_DAYS },
      historicalBeforeDeploy: traces.length === 0,
    },
  };
}

export type { OpsEventType, AdminPromptTask };
