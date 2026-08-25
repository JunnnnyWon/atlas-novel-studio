import type { ChatProvider } from "./types";
import { readRepoEnv } from "./env-file";

export const DEEPSEEK_FLASH_MODEL = "deepseek-v4-flash";
export const DEEPSEEK_PRO_MODEL = "deepseek-v4-pro";
export const GEMINI_FLASH_MODEL = "gemini-3.6-flash";
export const GEMINI_PRO_MODEL = "gemini-3.1-pro-preview";
export const SOLAR_PRO_MODEL = "solar-pro4";

export const DEEPSEEK_CHAT_URL = "https://api.deepseek.com/chat/completions";
export const GEMINI_CHAT_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
export const UPSTAGE_CHAT_URL = "https://api.upstage.ai/v1/chat/completions";

export const CHAT_KEY_ENV = {
  deepseek: "DEEPSEEK_API_KEY",
  gemini: "GEMINI_API_KEY",
  upstage: "UPSTAGE_API_KEY",
} as const;

export type StudioChatTask = "extract" | "context" | "review" | "overview" | "genesis" | "assist";

export type AgentChatTask =
  | "global_planning"
  | "project_genesis"
  | "continuity_audit"
  | "scene_generation"
  | "extraction"
  | "reader_signal"
  | "export_package";

export type ReasoningEffort = "minimal" | "low" | "medium" | "high";
export type ThinkingMode = "enabled" | "disabled";

export type ChatModelId =
  | typeof DEEPSEEK_FLASH_MODEL
  | typeof DEEPSEEK_PRO_MODEL
  | typeof GEMINI_FLASH_MODEL
  | typeof GEMINI_PRO_MODEL
  | typeof SOLAR_PRO_MODEL;

export type ChatModelDef = {
  id: ChatModelId;
  provider: ChatProvider;
  label: string;
  endpoint: string;
  apiKeyEnv: string;
  supportsJson: boolean;
  omitTemperature: boolean;
  supportsThinking: boolean;
  supportsReasoningEffort: boolean;
};

export type ChatRouteStep = {
  model: ChatModelId;
  thinking?: ThinkingMode;
  reasoningEffort?: ReasoningEffort;
  responseFormat?: "json_object";
};

export type ChatCallSpec = ChatModelDef & {
  thinking?: ThinkingMode;
  reasoningEffort?: ReasoningEffort;
  responseFormat?: "json_object";
};

export const CHAT_MODELS: Record<ChatModelId, ChatModelDef> = {
  [DEEPSEEK_FLASH_MODEL]: {
    id: DEEPSEEK_FLASH_MODEL,
    provider: "deepseek",
    label: "DeepSeek V4 Flash",
    endpoint: DEEPSEEK_CHAT_URL,
    apiKeyEnv: CHAT_KEY_ENV.deepseek,
    supportsJson: true,
    omitTemperature: false,
    supportsThinking: true,
    supportsReasoningEffort: false,
  },
  [DEEPSEEK_PRO_MODEL]: {
    id: DEEPSEEK_PRO_MODEL,
    provider: "deepseek",
    label: "DeepSeek V4 Pro",
    endpoint: DEEPSEEK_CHAT_URL,
    apiKeyEnv: CHAT_KEY_ENV.deepseek,
    supportsJson: true,
    omitTemperature: false,
    supportsThinking: true,
    supportsReasoningEffort: true,
  },
  [GEMINI_FLASH_MODEL]: {
    id: GEMINI_FLASH_MODEL,
    provider: "gemini",
    label: "Gemini 3.6 Flash",
    endpoint: GEMINI_CHAT_URL,
    apiKeyEnv: CHAT_KEY_ENV.gemini,
    supportsJson: true,
    omitTemperature: true,
    supportsThinking: false,
    supportsReasoningEffort: true,
  },
  [GEMINI_PRO_MODEL]: {
    id: GEMINI_PRO_MODEL,
    provider: "gemini",
    label: "Gemini 3.1 Pro",
    endpoint: GEMINI_CHAT_URL,
    apiKeyEnv: CHAT_KEY_ENV.gemini,
    supportsJson: true,
    omitTemperature: true,
    supportsThinking: false,
    supportsReasoningEffort: true,
  },
  [SOLAR_PRO_MODEL]: {
    id: SOLAR_PRO_MODEL,
    provider: "upstage",
    label: "Solar Pro 4",
    endpoint: UPSTAGE_CHAT_URL,
    apiKeyEnv: CHAT_KEY_ENV.upstage,
    supportsJson: true,
    omitTemperature: false,
    supportsThinking: false,
    supportsReasoningEffort: true,
  },
};

const geminiFlashLow: ChatRouteStep = { model: GEMINI_FLASH_MODEL, reasoningEffort: "low" };
const geminiFlashMedium: ChatRouteStep = { model: GEMINI_FLASH_MODEL, reasoningEffort: "medium" };
const geminiProHigh: ChatRouteStep = { model: GEMINI_PRO_MODEL, reasoningEffort: "high" };
const solarPro: ChatRouteStep = { model: SOLAR_PRO_MODEL };
const solarProCreative: ChatRouteStep = { model: SOLAR_PRO_MODEL };
const deepseekFlash: ChatRouteStep = { model: DEEPSEEK_FLASH_MODEL, thinking: "disabled" };
const deepseekPro: ChatRouteStep = { model: DEEPSEEK_PRO_MODEL, thinking: "enabled", reasoningEffort: "high" };

function jsonStep(step: ChatRouteStep): ChatRouteStep {
  return { ...step, responseFormat: "json_object" };
}

export const STUDIO_TASK_CHAIN: Record<StudioChatTask, ChatRouteStep[]> = {
  extract: [geminiFlashLow, deepseekFlash, deepseekPro],
  context: [solarPro, geminiFlashLow, deepseekFlash],
  review: [geminiProHigh, deepseekPro, deepseekFlash],
  overview: [geminiFlashMedium, geminiProHigh, deepseekPro, deepseekFlash],
  genesis: [solarProCreative, geminiFlashLow, deepseekFlash, deepseekPro].map(jsonStep),
  assist: [deepseekFlash, geminiFlashLow],
};

export const AGENT_TASK_CHAIN: Record<AgentChatTask, ChatRouteStep[]> = {
  extraction: STUDIO_TASK_CHAIN.extract,
  reader_signal: STUDIO_TASK_CHAIN.extract,
  scene_generation: STUDIO_TASK_CHAIN.extract,
  project_genesis: STUDIO_TASK_CHAIN.genesis,
  continuity_audit: STUDIO_TASK_CHAIN.review,
  global_planning: STUDIO_TASK_CHAIN.review,
  export_package: STUDIO_TASK_CHAIN.overview,
};

export function isChatModelId(value: string): value is ChatModelId {
  return Object.hasOwn(CHAT_MODELS, value);
}

export function chatProviderForModel(model: string): ChatProvider | undefined {
  return isChatModelId(model) ? CHAT_MODELS[model].provider : undefined;
}

export function getChatApiKey(provider: ChatProvider, env: Record<string, string | undefined> = process.env): string | null {
  const name = CHAT_KEY_ENV[provider];
  const fromEnv = env[name]?.trim();
  if (fromEnv) return fromEnv;
  if (env === process.env) return readRepoEnv(name);
  return null;
}

export function hasAnyChatKey(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(getChatApiKey("deepseek", env) || getChatApiKey("gemini", env) || getChatApiKey("upstage", env));
}

export function chatKeyEnvNames(): string[] {
  return [CHAT_KEY_ENV.gemini, CHAT_KEY_ENV.deepseek, CHAT_KEY_ENV.upstage];
}

export function expandRouteStep(step: ChatRouteStep): ChatCallSpec {
  return { ...CHAT_MODELS[step.model], ...step };
}

export function studioTaskChain(task: StudioChatTask): ChatCallSpec[] {
  return STUDIO_TASK_CHAIN[task].map(expandRouteStep);
}

export function agentTaskChain(task: AgentChatTask): ChatCallSpec[] {
  return AGENT_TASK_CHAIN[task].map(expandRouteStep);
}

export function advertisedStudioRoute(task: StudioChatTask): { primary: ChatCallSpec; fallback: ChatCallSpec } {
  const chain = studioTaskChain(task);
  return { primary: chain[0], fallback: advertisedFallback(chain) };
}

export function firstAvailableChatCall(
  chain: ChatCallSpec[],
  env: Record<string, string | undefined> = process.env,
): ChatCallSpec | null {
  return chain.find((step) => Boolean(getChatApiKey(step.provider, env))) ?? null;
}

export function advertisedFallback(chain: ChatCallSpec[]): ChatCallSpec {
  return chain[chain.length - 1] ?? chain[0];
}

export type ChatCompletionBodyOptions = {
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  thinking?: ThinkingMode;
  reasoningEffort?: ReasoningEffort;
};

export function buildChatCompletionBody(
  spec: ChatCallSpec,
  messages: Array<{ role: string; content: string }>,
  options: ChatCompletionBodyOptions = {},
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: spec.id,
    messages,
    max_tokens: options.maxTokens ?? 1600,
    stream: false,
  };

  if (!spec.omitTemperature) {
    body.temperature = options.temperature ?? 0.4;
  }

  if (spec.supportsThinking) {
    body.thinking = { type: options.thinking ?? spec.thinking ?? "disabled" };
  }

  const effort = options.reasoningEffort ?? spec.reasoningEffort;
  if (spec.supportsReasoningEffort && effort) {
    const thinkingOff = (options.thinking ?? spec.thinking) === "disabled";
    // Solar Pro puts the answer in `reasoning` and leaves `content` empty when
    // reasoning_effort is set, which breaks JSON orchestration.
    if (!(spec.provider === "deepseek" && thinkingOff) && spec.provider !== "upstage") {
      body.reasoning_effort = effort;
    }
  }

  if ((options.json || spec.responseFormat === "json_object") && spec.supportsJson) {
    body.response_format = { type: "json_object" };
  }

  return body;
}
