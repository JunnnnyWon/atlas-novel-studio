import type { ContextPacket } from "./atlas-engine";
import type { ChatProvider } from "./atlas2/types";
import {
  agentTaskChain,
  buildChatCompletionBody,
  CHAT_MODELS,
  isChatModelId,
  type ChatCallSpec,
} from "./atlas2/models";

export type ModelTask =
  | "global_planning"
  | "project_genesis"
  | "continuity_audit"
  | "scene_generation"
  | "extraction"
  | "reader_signal"
  | "export_package";

export type ModelProvider = ChatProvider | "local";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type ProviderRoute = {
  provider: Exclude<ModelProvider, "local">;
  model: string;
  endpoint: string;
  apiKeyEnv: string[];
  reasoningEffort?: "low" | "medium" | "high" | "max";
  thinkingMode?: "enabled" | "disabled";
  responseFormat?: "text" | "json_object";
};

export type ModelRoute = {
  task: ModelTask;
  primary: ProviderRoute;
  fallback: ProviderRoute;
};

export type ModelRunResult = {
  provider: ModelProvider;
  model: string;
  content: string;
  usedFallback: boolean;
  route: ModelRoute;
  usage?: {
    promptTokens: number;
    completionTokens: number;
  };
  telemetry?: {
    latencyMs: number;
    estimatedCostUsd: number;
    attempts: Array<{
      provider: ModelProvider;
      model: string;
      status: "success" | "failure";
      latencyMs: number;
      estimatedCostUsd?: number;
      error?: string;
    }>;
  };
  error?: string;
};

type Env = Record<string, string | undefined>;

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
const defaultModelRequestTimeoutMs = 30_000;
const defaultModelMaxTokens = 2400;

function toProviderRoute(spec: ChatCallSpec): ProviderRoute {
  return {
    provider: spec.provider,
    model: spec.id,
    endpoint: spec.endpoint,
    apiKeyEnv: [spec.apiKeyEnv],
    reasoningEffort: spec.reasoningEffort === "minimal" ? "low" : spec.reasoningEffort,
    thinkingMode: spec.thinking,
    responseFormat: spec.responseFormat,
  };
}

export function selectModelRoute(task: ModelTask): ModelRoute {
  const chain = agentTaskChain(task);
  return {
    task,
    primary: toProviderRoute(chain[0]),
    fallback: toProviderRoute(chain[chain.length - 1]),
  };
}

export function buildChatMessages(input: {
  agent: string;
  instruction: string;
  writerInput: string;
  contextPacket: ContextPacket;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        `You are ${input.agent} inside Atlas, a Korean web novel creation workspace.`,
        "Use only the provided evidence for factual claims.",
        "Never mutate canon. Return suggestions, warnings, or candidates for writer approval.",
        input.instruction
      ].join("\n")
    },
    {
      role: "user",
      content: [
        "Context packet:",
        JSON.stringify(input.contextPacket, null, 2),
        "",
        "Writer input:",
        input.writerInput
      ].join("\n")
    }
  ];
}

function envValue(env: Env, keys: string[]): string | undefined {
  return keys.map((key) => env[key]).find(Boolean);
}

function currentEnv(): Env {
  return typeof process === "undefined" ? {} : process.env;
}

function modelRequestTimeoutMs(env: Env, override?: number) {
  if (override && Number.isFinite(override) && override > 0) {
    return override;
  }

  const configured = Number(env.ATLAS_MODEL_REQUEST_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : defaultModelRequestTimeoutMs;
}

function modelMaxTokens(env: Env) {
  const configured = Number(env.ATLAS_MODEL_MAX_TOKENS);
  return Number.isInteger(configured) && configured > 0 ? configured : defaultModelMaxTokens;
}

export function estimateModelCostUsd(model: string, usage?: ModelRunResult["usage"]): number {
  if (!usage) return 0;
  const pricing = model.includes("solar")
    ? { inputPerMillion: 0.3, outputPerMillion: 1.2 }
    : model.includes("gemini-3.1-pro")
      ? { inputPerMillion: 2, outputPerMillion: 12 }
      : model.includes("gemini")
        ? { inputPerMillion: 0.75, outputPerMillion: 3.75 }
        : model.includes("flash")
          ? { inputPerMillion: 0.14, outputPerMillion: 0.28 }
          : { inputPerMillion: 0.435, outputPerMillion: 0.87 };

  return Number((
    usage.promptTokens / 1_000_000 * pricing.inputPerMillion +
    usage.completionTokens / 1_000_000 * pricing.outputPerMillion
  ).toFixed(8));
}

function failureAttempt(
  provider: ProviderRoute,
  error: unknown
): NonNullable<ModelRunResult["telemetry"]>["attempts"][number] {
  return {
    provider: provider.provider,
    model: provider.model,
    status: "failure",
    latencyMs: 0,
    error: error instanceof Error ? error.message : "provider failed"
  };
}

function mergeTelemetry(
  result: ModelRunResult,
  previousAttempts: NonNullable<ModelRunResult["telemetry"]>["attempts"]
): ModelRunResult {
  const attempts = previousAttempts.concat(result.telemetry?.attempts ?? []);
  return {
    ...result,
    telemetry: {
      latencyMs: attempts.reduce((sum, attempt) => sum + attempt.latencyMs, 0),
      estimatedCostUsd: attempts.reduce((sum, attempt) => sum + (attempt.estimatedCostUsd ?? 0), 0),
      attempts
    }
  };
}

function localFallback(
  route: ModelRoute,
  error?: string,
  attempts: NonNullable<ModelRunResult["telemetry"]>["attempts"] = []
): ModelRunResult {
  const allAttempts = attempts.concat({
    provider: "local",
    model: "atlas-local-deterministic",
    status: "success",
    latencyMs: 0,
    estimatedCostUsd: 0
  });
  return {
    provider: "local",
    model: "atlas-local-deterministic",
    content: `local deterministic fallback for ${route.task}`,
    usedFallback: true,
    route,
    telemetry: {
      latencyMs: allAttempts.reduce((sum, attempt) => sum + attempt.latencyMs, 0),
      estimatedCostUsd: 0,
      attempts: allAttempts
    },
    error
  };
}

function specFromRoute(provider: ProviderRoute): ChatCallSpec {
  const base = isChatModelId(provider.model) ? CHAT_MODELS[provider.model] : undefined;
  if (!base) {
    throw new Error(`unknown chat model ${provider.model}`);
  }
  return {
    ...base,
    thinking: provider.thinkingMode,
    reasoningEffort: provider.reasoningEffort === "max" ? "high" : provider.reasoningEffort,
    responseFormat: provider.responseFormat === "json_object" ? "json_object" : undefined,
  };
}

async function callProvider(input: {
  provider: ProviderRoute;
  messages: ChatMessage[];
  apiKey: string;
  fetcher: Fetcher;
  timeoutMs: number;
  maxTokens: number;
}): Promise<ModelRunResult> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const spec = specFromRoute(input.provider);
  const body = buildChatCompletionBody(spec, input.messages, {
    maxTokens: input.maxTokens,
    json: input.provider.responseFormat === "json_object",
    thinking: input.provider.thinkingMode,
    reasoningEffort: input.provider.reasoningEffort === "max" ? "high" : input.provider.reasoningEffort,
  });

  const response = await new Promise<Response>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`provider ${input.provider.provider} timed out after ${input.timeoutMs}ms`));
      controller.abort();
    }, input.timeoutMs);

    input.fetcher(input.provider.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    }).then(resolve, reject).finally(() => {
      clearTimeout(timeout);
    });
  });

  if (!response.ok) {
    throw new Error(`provider ${input.provider.provider} failed with ${response.status}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
    };
  };
  const content = payload.choices?.[0]?.message?.content ?? "";
  if (!content.trim()) {
    throw new Error(`provider ${input.provider.provider} returned empty content`);
  }
  const usage = {
    promptTokens: payload.usage?.prompt_tokens ?? 0,
    completionTokens: payload.usage?.completion_tokens ?? 0
  };
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const estimatedCostUsd = estimateModelCostUsd(input.provider.model, usage);

  return {
    provider: input.provider.provider,
    model: input.provider.model,
    content,
    usedFallback: false,
    route: {
      task: "global_planning",
      primary: input.provider,
      fallback: input.provider
    },
    usage,
    telemetry: {
      latencyMs,
      estimatedCostUsd,
      attempts: [
        {
          provider: input.provider.provider,
          model: input.provider.model,
          status: "success",
          latencyMs,
          estimatedCostUsd
        }
      ]
    }
  };
}

export async function invokeRoutedModel(input: {
  task: ModelTask;
  messages: ChatMessage[];
  env?: Env;
  fetcher?: Fetcher;
  timeoutMs?: number;
}): Promise<ModelRunResult> {
  const route = selectModelRoute(input.task);
  const chain = agentTaskChain(input.task).map(toProviderRoute);
  const env = input.env ?? currentEnv();
  const fetcher = input.fetcher ?? fetch;
  const timeoutMs = modelRequestTimeoutMs(env, input.timeoutMs);
  const maxTokens = modelMaxTokens(env);
  const attempts: NonNullable<ModelRunResult["telemetry"]>["attempts"] = [];

  for (const provider of chain) {
    const apiKey = envValue(env, provider.apiKeyEnv);
    if (!apiKey) continue;
    try {
      const result = await callProvider({
        provider,
        messages: input.messages,
        apiKey,
        fetcher,
        timeoutMs,
        maxTokens
      });
      const usedFallback = attempts.length > 0;
      return mergeTelemetry({ ...result, usedFallback, route }, attempts);
    } catch (error) {
      attempts.push(failureAttempt(provider, error));
    }
  }

  return localFallback(route, attempts.at(-1)?.error, attempts);
}
