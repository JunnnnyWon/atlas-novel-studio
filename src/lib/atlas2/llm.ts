// Multi-provider chat client (Gemini, DeepSeek, Upstage).
// Keys come from process.env or repo `env` / `../env` / `.env.local`.

import type { ChatProvider } from "./types";
import { recordStudioLlmUsage } from "@/lib/atlas-studio-usage";
import { recordLlmTrace } from "@/lib/atlas-llm-traces";
import {
  buildChatCompletionBody,
  CHAT_MODELS,
  chatProviderForModel,
  firstAvailableChatCall,
  getChatApiKey,
  hasAnyChatKey,
  isChatModelId,
  studioTaskChain,
  type ChatCallSpec,
  type ChatCompletionBodyOptions,
  type StudioChatTask,
} from "./models";

export {
  DEEPSEEK_FLASH_MODEL,
  DEEPSEEK_PRO_MODEL,
  GEMINI_FLASH_MODEL,
  GEMINI_PRO_MODEL,
  SOLAR_PRO_MODEL,
} from "./models";

const TIMEOUT_MS = Number(process.env.ATLAS2_LLM_TIMEOUT_MS || 120000);

export function hasLlm(): boolean {
  return hasAnyChatKey();
}

export function hasLlmFor(task: StudioChatTask): boolean {
  return Boolean(firstAvailableChatCall(studioTaskChain(task)));
}

export type LlmMessage = { role: "system" | "user" | "assistant"; content: string };

export type LlmResult =
  | {
      ok: true;
      content: string;
      model: string;
      provider: ChatProvider;
      latencyMs: number;
      usage?: { promptTokens?: number; completionTokens?: number };
    }
  | { ok: false; reason: string };

export type LlmOptions = ChatCompletionBodyOptions & {
  task?: StudioChatTask;
  model?: string;
  timeoutMs?: number;
  requireKeys?: string[];
  projectId?: string;
  actorId?: string;
};

function resolveCalls(options: LlmOptions): ChatCallSpec[] {
  if (options.model && isChatModelId(options.model)) {
    const chain = options.task ? studioTaskChain(options.task) : [];
    const fromTask = chain.find((step) => step.id === options.model);
    const spec = fromTask ?? { ...CHAT_MODELS[options.model] };
    return getChatApiKey(spec.provider) ? [spec] : [];
  }
  const chain = studioTaskChain(options.task ?? "assist");
  return chain.filter((spec) => Boolean(getChatApiKey(spec.provider)));
}

function messageContent(payload: {
  choices?: Array<{
    message?: {
      content?: string | Array<{ text?: string; type?: string }> | Record<string, unknown> | null;
      reasoning?: string;
    };
  }>;
}): string {
  const message = payload.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === "string" && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part.text || ""))
      .join("")
      .trim();
  }
  if (content && typeof content === "object") {
    try {
      return JSON.stringify(content);
    } catch {
      return "";
    }
  }
  return "";
}

async function requestChat(spec: ChatCallSpec, messages: LlmMessage[], options: LlmOptions): Promise<LlmResult> {
  const key = getChatApiKey(spec.provider);
  if (!key) return { ok: false, reason: "no-api-key" };

  const controller = new AbortController();
  const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(spec.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(buildChatCompletionBody(spec, messages, options)),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      return { ok: false, reason: `http-${response.status}:${body.slice(0, 120)}` };
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = messageContent(data);
    if (!content) return { ok: false, reason: "empty-content" };

    const model = data.model || spec.id;
    return {
      ok: true,
      content,
      model,
      provider: chatProviderForModel(model) ?? spec.provider,
      latencyMs: Date.now() - startedAt,
      usage: {
        promptTokens: data.usage?.prompt_tokens,
        completionTokens: data.usage?.completion_tokens,
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "request-failed";
    return { ok: false, reason };
  } finally {
    clearTimeout(timer);
  }
}

export async function callLlm(
  messages: LlmMessage[],
  options: LlmOptions = {},
): Promise<LlmResult> {
  const specs = resolveCalls(options);
  if (specs.length === 0) return { ok: false, reason: "no-api-key" };
  const reasons: string[] = [];
  const wantsJson = Boolean(options.json);
  const telemetry = {
    task: options.task ?? "assist",
    projectId: options.projectId,
    actorId: options.actorId,
  };
  for (let index = 0; index < specs.length; index += 1) {
    const spec = specs[index];
    const timeoutMs = index === 0
      ? options.timeoutMs
      : Math.min(options.timeoutMs ?? TIMEOUT_MS, 45_000);
    const result = await requestChat(spec, messages, { ...options, timeoutMs });
    if (!result.ok) {
      reasons.push(`${spec.id}:${result.reason}`);
      continue;
    }
    if (wantsJson || spec.responseFormat === "json_object") {
      const parsed = extractJson<Record<string, unknown>>(result.content);
      if (!parsed || typeof parsed !== "object") {
        reasons.push(`${spec.id}:invalid-json`);
        continue;
      }
      const missing = (options.requireKeys || []).filter((key) => {
        const value = parsed[key];
        return value == null || (key === "candidates" && !Array.isArray(value)) || (key === "issues" && !Array.isArray(value));
      });
      if (missing.length > 0) {
        reasons.push(`${spec.id}:missing:${missing.join(",")}`);
        continue;
      }
    }
    await recordStudioLlmUsage({
      ...telemetry,
      provider: result.provider,
      model: result.model,
      usedFallback: index > 0,
      failedAttemptCount: index,
      latencyMs: result.latencyMs,
      promptTokens: result.usage?.promptTokens,
      completionTokens: result.usage?.completionTokens,
      outcome: index > 0 ? "fallback" : "success",
    });
    await recordLlmTrace({
      projectId: telemetry.projectId,
      actorUserId: telemetry.actorId,
      task: telemetry.task,
      provider: result.provider,
      model: result.model,
      outcome: index > 0 ? "fallback" : "success",
      usedFallback: index > 0,
      messages,
      completion: result.content,
    });
    return result;
  }
  await recordStudioLlmUsage({
    ...telemetry,
    provider: "local",
    model: "atlas-local-deterministic",
    usedFallback: true,
    failedAttemptCount: specs.length,
    outcome: "error",
  });
  await recordLlmTrace({
    projectId: telemetry.projectId,
    actorUserId: telemetry.actorId,
    task: telemetry.task,
    provider: "local",
    model: "atlas-local-deterministic",
    outcome: "error",
    usedFallback: true,
    messages,
    completion: reasons.join(" | ").slice(0, 500),
  });
  return { ok: false, reason: reasons.join(" | ").slice(0, 500) };
}

export function extractJson<T = unknown>(content: string): T | null {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : content;
  const start = candidate.indexOf("{");
  const startArr = candidate.indexOf("[");
  const from =
    start === -1 ? startArr : startArr === -1 ? start : Math.min(start, startArr);
  if (from === -1) return null;
  const open = candidate[from];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(from, i + 1)) as T;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
