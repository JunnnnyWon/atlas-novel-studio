import { purgeExpiredLlmTraces } from "./atlas-analytics";

export type LlmTraceMessage = { role: string; content: string };

export type LlmTraceRecord = {
  id?: string;
  at: string;
  projectId: string | null;
  actorUserId: string | null;
  task: string | null;
  provider: string | null;
  model: string | null;
  outcome: "success" | "fallback" | "error";
  usedFallback: boolean;
  messages: LlmTraceMessage[];
  completion: string | null;
  truncated: boolean;
};

const MESSAGE_BUDGET = 200_000;
const COMPLETION_BUDGET = 80_000;
const memoryTraces: LlmTraceRecord[] = [];
let idCounter = 1;
let cachedPool: import("pg").Pool | undefined;

export function scrubSecretText(text: string): string {
  let out = text.replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***");
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer ***");
  for (const name of ["DEEPSEEK_API_KEY", "GEMINI_API_KEY", "UPSTAGE_API_KEY", "OPENAI_API_KEY"]) {
    const value = process.env[name]?.trim();
    if (value && value.length >= 8) out = out.split(value).join("***");
  }
  return out;
}

export function clipLlmTrace(input: {
  messages: LlmTraceMessage[];
  completion?: string | null;
}): { messages: LlmTraceMessage[]; completion: string | null; truncated: boolean } {
  let truncated = false;
  let remaining = MESSAGE_BUDGET;
  const messages: LlmTraceMessage[] = [];
  for (const message of input.messages) {
    const role = String(message.role || "user").slice(0, 32);
    const content = scrubSecretText(String(message.content ?? ""));
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    if (content.length > remaining) {
      messages.push({ role, content: `${content.slice(0, remaining)}…` });
      truncated = true;
      remaining = 0;
      break;
    }
    messages.push({ role, content });
    remaining -= content.length;
  }
  let completion = input.completion == null ? null : scrubSecretText(String(input.completion));
  if (completion && completion.length > COMPLETION_BUDGET) {
    completion = `${completion.slice(0, COMPLETION_BUDGET)}…`;
    truncated = true;
  }
  return { messages, completion, truncated };
}

async function persistPostgres(trace: LlmTraceRecord) {
  if (!cachedPool) {
    const { Pool } = await import("pg");
    cachedPool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  await cachedPool.query(
    `INSERT INTO atlas_llm_traces
      (at, project_id, actor_user_id, task, provider, model, outcome, used_fallback, messages, completion, truncated)
     VALUES ($1::timestamptz, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
    [
      trace.at,
      trace.projectId,
      trace.actorUserId,
      trace.task,
      trace.provider,
      trace.model,
      trace.outcome,
      trace.usedFallback,
      JSON.stringify(trace.messages),
      trace.completion,
      trace.truncated,
    ],
  );
}

export async function recordLlmTrace(input: {
  projectId?: string;
  actorUserId?: string;
  task?: string;
  provider?: string;
  model?: string;
  outcome: "success" | "fallback" | "error";
  usedFallback?: boolean;
  messages: LlmTraceMessage[];
  completion?: string | null;
}): Promise<LlmTraceRecord | null> {
  try {
    const clipped = clipLlmTrace({ messages: input.messages, completion: input.completion });
    const trace: LlmTraceRecord = {
      id: String(idCounter++),
      at: new Date().toISOString(),
      projectId: input.projectId ?? null,
      actorUserId: input.actorUserId ?? null,
      task: input.task ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      outcome: input.outcome,
      usedFallback: Boolean(input.usedFallback),
      messages: clipped.messages,
      completion: clipped.completion,
      truncated: clipped.truncated,
    };
    if (process.env.DATABASE_URL?.trim()) {
      await persistPostgres(trace);
      void purgeExpiredLlmTraces();
    } else {
      memoryTraces.unshift(trace);
      if (memoryTraces.length > 200) memoryTraces.length = 200;
    }
    return trace;
  } catch (error) {
    console.error("[atlas-llm-traces] failed to record", error instanceof Error ? error.message : error);
    return null;
  }
}

export function listMemoryLlmTraces(): LlmTraceRecord[] {
  return [...memoryTraces];
}

export function resetLlmTracesForTests() {
  memoryTraces.length = 0;
  idCounter = 1;
}
