import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEEPSEEK_ENDPOINT = "https://api.deepseek.com/chat/completions";
const DEEPSEEK_FAST_MODEL = "deepseek-v4-flash";
const DEEPSEEK_REASONING_MODEL = "deepseek-v4-pro";
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_TOKENS = 700;
const DEFAULT_EVIDENCE_PATH = "../docs/superpowers/specs/assets/qa/deepseek-live-qa-latest.json";

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function deepSeekApiKey(env) {
  return value(env, "DEEPSEEK_API_KEY");
}

function positiveInteger(raw, fallback) {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function estimateDeepSeekCostUsd(model, usage = {}) {
  const promptTokens = Number(usage.prompt_tokens ?? 0);
  const completionTokens = Number(usage.completion_tokens ?? 0);
  const pricing = model.includes("flash")
    ? { inputPerMillion: 0.14, outputPerMillion: 0.28 }
    : { inputPerMillion: 0.435, outputPerMillion: 0.87 };
  return Number((
    promptTokens / 1_000_000 * pricing.inputPerMillion +
    completionTokens / 1_000_000 * pricing.outputPerMillion
  ).toFixed(8));
}

function statusFromChecks(checks) {
  return checks.every((check) => check.status === "pass") ? "ready" : "not-ready";
}

const PROBES = [
  {
    task: "global_planning",
    model: DEEPSEEK_REASONING_MODEL,
    thinkingType: "enabled",
    reasoningEffort: "high",
    minMaxTokens: 2400,
    messages: [
      { role: "system", content: "You are Atlas global_planning_agent. Build a grounded long-form plan without mutating canon." },
      { role: "user", content: "근거: 주인공은 3화까지 열쇠의 위치를 모른다. 1-5화 전개 원칙을 세 문장으로 계획하라." }
    ]
  },
  {
    task: "project_genesis",
    model: DEEPSEEK_FAST_MODEL,
    thinkingType: "disabled",
    responseFormat: "json_object",
    messages: [
      {
        role: "system",
        content: "You are Atlas project_genesis_agent. Return compact valid JSON for a genre-general web novel workspace seed."
      },
      {
        role: "user",
        content: "주제: 사라진 기록실과 거짓 기억을 다루는 범용 웹소설. title, genre, logline만 JSON으로 반환하라."
      }
    ]
  },
  {
    task: "extraction",
    model: DEEPSEEK_FAST_MODEL,
    thinkingType: "disabled",
    messages: [
      {
        role: "system",
        content: "You are Atlas extraction_agent. Return concise Korean canon-candidate notes. Do not mutate canon."
      },
      {
        role: "user",
        content: "작가 메모: 기록실 열쇠는 주인공의 스승이 숨겼고, 3화까지 주인공은 이 사실을 모른다. 후보 사실 2개를 요약하라."
      }
    ]
  },
  {
    task: "reader_signal",
    model: DEEPSEEK_FAST_MODEL,
    thinkingType: "disabled",
    messages: [
      { role: "system", content: "You are Atlas reader_signal_agent. Return concise exploratory reader signals." },
      { role: "user", content: "단서가 공개되기 직전 장면의 독자 기대와 혼란 가능성을 각각 한 문장으로 요약하라." }
    ]
  },
  {
    task: "scene_generation",
    model: DEEPSEEK_FAST_MODEL,
    thinkingType: "disabled",
    messages: [
      { role: "system", content: "You are Atlas scene_generation_agent. Suggest a non-canon scene candidate for writer approval." },
      { role: "user", content: "비정본 탐색: 잠긴 기록실 앞에서 긴장감을 높이는 짧은 장면 후보를 두 문장으로 제안하라." }
    ]
  },
  {
    task: "continuity_audit",
    model: DEEPSEEK_REASONING_MODEL,
    thinkingType: "enabled",
    reasoningEffort: "high",
    minMaxTokens: 1600,
    messages: [
      {
        role: "system",
        content: "You are Atlas continuity_audit_agent. Return concise Korean continuity risks using only the provided evidence."
      },
      {
        role: "user",
        content: "근거: 1-3화 기준 주인공은 기록실 열쇠의 위치를 모른다. 초안: 2화에서 주인공이 열쇠 위치를 설명한다. 모순 여부를 2문장으로 판단하라."
      }
    ]
  },
  {
    task: "export_package",
    model: DEEPSEEK_REASONING_MODEL,
    thinkingType: "enabled",
    reasoningEffort: "high",
    minMaxTokens: 1600,
    messages: [
      { role: "system", content: "You are Atlas export_package_agent. Use only supplied facts and do not invent claims." },
      { role: "user", content: "승인 사실: 주인공은 3화까지 열쇠 위치를 모른다. 제출용 설정 요약을 두 문장으로 작성하라." }
    ]
  }
];

export function evaluateDeepSeekLiveQaEnv(env = process.env) {
  const hasKey = Boolean(deepSeekApiKey(env));
  return {
    status: hasKey ? "ready" : "not-ready",
    mode: "preflight",
    requirements: [
      {
        id: "deepseek-provider-key",
        status: hasKey ? "pass" : "blocked",
        message: hasKey
          ? "DeepSeek provider key is configured for direct provider QA"
          : "DEEPSEEK_API_KEY is required for direct DeepSeek provider QA",
        ...(hasKey ? {} : { missingEnv: ["DEEPSEEK_API_KEY"] })
      }
    ]
  };
}

function bodyForProbe(probe, env) {
  const configuredMaxTokens = positiveInteger(value(env, "ATLAS_MODEL_MAX_TOKENS"), DEFAULT_MAX_TOKENS);
  const body = {
    model: probe.model,
    messages: probe.messages,
    thinking: { type: probe.thinkingType },
    max_tokens: Math.max(configuredMaxTokens, probe.minMaxTokens ?? 0),
    stream: false
  };
  if (probe.responseFormat) {
    body.response_format = { type: probe.responseFormat };
  }
  if (probe.thinkingType !== "disabled" && probe.reasoningEffort) {
    body.reasoning_effort = probe.reasoningEffort;
  }
  return body;
}

async function callDeepSeekProbe({ probe, apiKey, env, fetcher }) {
  const timeoutMs = positiveInteger(value(env, "ATLAS_MODEL_REQUEST_TIMEOUT_MS"), DEFAULT_TIMEOUT_MS);
  const controller = new AbortController();
  const startedAt = Date.now();
  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetcher(DEEPSEEK_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(bodyForProbe(probe, env)),
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`DeepSeek ${probe.task} probe failed with HTTP ${response.status}`);
    }

    const payload = await response.json();
    const content = payload.choices?.[0]?.message?.content ?? "";
    if (!String(content).trim()) {
      throw new Error(`DeepSeek ${probe.task} probe returned empty content`);
    }

    return {
      task: probe.task,
      status: "pass",
      evidence: {
        provider: "deepseek",
        model: probe.model,
        usedFallback: false,
        latencyMs: Math.max(0, Date.now() - startedAt),
        estimatedCostUsd: estimateDeepSeekCostUsd(probe.model, payload.usage),
        contentLength: String(content).length
      }
    };
  } catch (error) {
    return {
      task: probe.task,
      status: "fail",
      evidence: {
        provider: "deepseek",
        model: probe.model,
        usedFallback: false,
        error: error instanceof Error ? error.message : "DeepSeek probe failed"
      }
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function runDeepSeekLiveQa(options = {}) {
  const env = options.env ?? process.env;
  const fetcher = options.fetcher ?? fetch;
  const preflight = evaluateDeepSeekLiveQaEnv(env);
  const apiKey = deepSeekApiKey(env);
  if (!apiKey) {
    return {
      ...preflight,
      provider: "deepseek",
      checks: []
    };
  }

  const checks = [];
  for (const probe of PROBES) {
    checks.push(await callDeepSeekProbe({ probe, apiKey, env, fetcher }));
  }

  return {
    status: statusFromChecks(checks),
    mode: "live",
    provider: "deepseek",
    checkedAt: (options.now?.() ?? new Date()).toISOString(),
    requirements: preflight.requirements,
    checks
  };
}

export function redactDeepSeekLiveQaReport(report) {
  return {
    ...report,
    requirements: report.requirements?.map((item) => ({
      ...item,
      missingEnv: item.missingEnv
    })),
    checks: report.checks?.map((check) => ({
      ...check,
      evidence: {
        ...check.evidence
      }
    }))
  };
}

export function buildDeepSeekLiveQaEvidence(report, options = {}) {
  const checks = (report.checks ?? []).map((check) => ({
    task: check.task,
    status: check.status,
    provider: check.evidence?.provider,
    model: check.evidence?.model,
    usedFallback: check.evidence?.usedFallback === true,
    latencyMs: check.evidence?.latencyMs,
    estimatedCostUsd: check.evidence?.estimatedCostUsd,
    contentLength: check.evidence?.contentLength,
    error: check.evidence?.error
  }));
  const totalEstimatedCostUsd = Number(checks
    .reduce((sum, check) => sum + Number(check.estimatedCostUsd ?? 0), 0)
    .toFixed(8));
  const totalLatencyMs = checks.reduce((sum, check) => sum + Number(check.latencyMs ?? 0), 0);

  return {
    schemaVersion: "atlas.deepseek_live_qa.v1",
    generatedAt: (options.generatedAt?.() ?? new Date()).toISOString(),
    checkedAt: report.checkedAt,
    status: report.status,
    mode: report.mode,
    provider: report.provider,
    checks,
    auditTelemetry: {
      eventType: "deepseek.live_qa",
      status: report.status,
      provider: report.provider,
      taskCount: checks.length,
      passedTaskCount: checks.filter((check) => check.status === "pass").length,
      fallbackUsed: checks.some((check) => check.usedFallback),
      totalEstimatedCostUsd,
      totalLatencyMs
    }
  };
}

export async function writeDeepSeekLiveQaEvidence(report, options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_EVIDENCE_PATH);
  const evidence = buildDeepSeekLiveQaEvidence(report, {
    generatedAt: options.generatedAt
  });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  return {
    outputPath,
    evidence
  };
}

function evidenceOutputPathFromArgs(args) {
  const explicit = args.find((arg) => arg.startsWith("--evidence-path="));
  if (explicit) {
    const [, outputPath] = explicit.split("=", 2);
    return outputPath?.trim() || DEFAULT_EVIDENCE_PATH;
  }
  return args.includes("--write-evidence") ? DEFAULT_EVIDENCE_PATH : undefined;
}

function formatTextReport(report) {
  const lines = [`Atlas DeepSeek live QA: ${report.status} (${report.mode})`];
  for (const requirement of report.requirements ?? []) {
    lines.push(`- ${requirement.status.toUpperCase()} ${requirement.id}: ${requirement.message}`);
    if (requirement.missingEnv?.length) lines.push(`  missing: ${requirement.missingEnv.join(", ")}`);
  }
  for (const check of report.checks ?? []) {
    lines.push(`- ${check.status.toUpperCase()} ${check.task}: ${check.evidence.provider}/${check.evidence.model}`);
  }
  return lines.join("\n");
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const json = args.has("--json");
  const allowIncomplete = args.has("--allow-incomplete");
  const evidenceOutputPath = evidenceOutputPathFromArgs(rawArgs);
  const report = await runDeepSeekLiveQa();
  const redacted = redactDeepSeekLiveQaReport(report);
  const writtenEvidence = evidenceOutputPath
    ? await writeDeepSeekLiveQaEvidence(redacted, { outputPath: evidenceOutputPath })
    : undefined;

  if (json) {
    console.log(JSON.stringify({
      ...redacted,
      ...(writtenEvidence ? { evidencePath: writtenEvidence.outputPath } : {})
    }, null, 2));
  } else {
    const lines = [formatTextReport(redacted)];
    if (writtenEvidence) lines.push(`Evidence written: ${writtenEvidence.outputPath}`);
    console.log(lines.join("\n"));
  }

  if (!allowIncomplete && report.status !== "ready") {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "DeepSeek live QA failed");
    process.exitCode = 1;
  });
}
