// DeepSeek (OpenAI-compatible) client with an honest local-fallback signal.
// Reads DEEPSEEK_API_KEY from process.env, or from the repo `env`/`../env` file
// so `npm run dev` works without duplicating the secret into .env.local.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
export const DEEPSEEK_FLASH_MODEL = "deepseek-v4-flash";
export const DEEPSEEK_PRO_MODEL = "deepseek-v4-pro";
const MODEL = process.env.ATLAS2_DEEPSEEK_MODEL || DEEPSEEK_FLASH_MODEL;
const TIMEOUT_MS = Number(process.env.ATLAS2_LLM_TIMEOUT_MS || 45000);

let cachedKey: string | null | undefined;

function readEnvFileKey(): string | null {
  for (const rel of ["env", "../env", ".env.local"]) {
    try {
      const raw = readFileSync(join(process.cwd(), rel), "utf8");
      for (const line of raw.split(/\r?\n/)) {
        const m = line.match(/^\s*(?:export\s+)?DEEPSEEK_API_KEY\s*=\s*(.+?)\s*$/);
        if (m) return m[1].replace(/^["']|["']$/g, "");
      }
    } catch {
      // file not present; keep looking
    }
  }
  return null;
}

export function getApiKey(): string | null {
  if (cachedKey !== undefined) return cachedKey;
  cachedKey = process.env.DEEPSEEK_API_KEY?.trim() || readEnvFileKey();
  return cachedKey;
}

export function hasLlm(): boolean {
  return Boolean(getApiKey());
}

export type LlmMessage = { role: "system" | "user" | "assistant"; content: string };

export type LlmResult =
  | {
      ok: true;
      content: string;
      model: string;
      latencyMs: number;
      usage?: { promptTokens?: number; completionTokens?: number };
    }
  | { ok: false; reason: string };

export type LlmOptions = {
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  model?: typeof DEEPSEEK_FLASH_MODEL | typeof DEEPSEEK_PRO_MODEL;
  thinking?: "enabled" | "disabled";
  timeoutMs?: number;
};

export async function callLlm(
  messages: LlmMessage[],
  options: LlmOptions = {}
): Promise<LlmResult> {
  const key = getApiKey();
  if (!key) return { ok: false, reason: "no-api-key" };

  const controller = new AbortController();
  const timeoutMs = Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(DEEPSEEK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: options.model || MODEL,
        messages,
        thinking: { type: options.thinking || "disabled" },
        max_tokens: options.maxTokens ?? 1600,
        temperature: options.temperature ?? 0.4,
        stream: false,
        ...(options.json ? { response_format: { type: "json_object" } } : {}),
      }),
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
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) return { ok: false, reason: "empty-content" };

    return {
      ok: true,
      content,
      model: data.model || options.model || MODEL,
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

/** Parse a JSON object out of a model response, tolerating code fences / prose. */
export function extractJson<T = unknown>(content: string): T | null {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : content;
  const start = candidate.indexOf("{");
  const startArr = candidate.indexOf("[");
  const from =
    start === -1 ? startArr : startArr === -1 ? start : Math.min(start, startArr);
  if (from === -1) return null;
  // Walk to the matching closing bracket.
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
