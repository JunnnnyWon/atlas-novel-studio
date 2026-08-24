import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  evaluateDeepSeekLiveQaEnv,
  redactDeepSeekLiveQaReport,
  runDeepSeekLiveQa,
  writeDeepSeekLiveQaEvidence
} from "./deepseek-live-qa.mjs";
import {
  evaluateProductionGateEnv,
  redactProductionGateReport,
  runLiveProductionGate,
  writeProductionGateEvidence
} from "./production-gate.mjs";
import { buildBetaEnvHandoffReport } from "./beta-env-handoff.mjs";

const execFileAsync = promisify(execFile);
const LOCAL_GATES = [
  { command: "npm", args: ["test"] },
  { command: "npm", args: ["run", "lint"] },
  { command: "npm", args: ["run", "build"] }
];
const LOCAL_GATE_ENV_PREFIX_DENYLIST = [
  "ATLAS_",
  "AWS_",
  "CLOUDFLARE_R2_",
  "DEEPSEEK_",
  "GLM_",
  "ZAI_"
];
const LOCAL_GATE_ENV_NAME_DENYLIST = new Set([
  "DATABASE_URL"
]);
const LOCAL_GATE_ENV_SECRET_PATTERN = /(API_KEY|ACCESS_KEY|SECRET|TOKEN|PASSWORD)$/;
const DEFAULT_EVIDENCE_PATH = "../docs/superpowers/specs/assets/qa/beta-readiness-latest.json";
const DEFAULT_COMPONENT_EVIDENCE = [
  {
    id: "beta-env-handoff",
    schemaVersion: "atlas.beta_env_handoff.v1",
    path: "docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json"
  },
  {
    id: "deepseek-live-qa",
    schemaVersion: "atlas.deepseek_live_qa.v1",
    path: "docs/superpowers/specs/assets/qa/deepseek-live-qa-latest.json"
  },
  {
    id: "production-gate",
    schemaVersion: "atlas.production_gate.v1",
    path: "docs/superpowers/specs/assets/qa/production-gate-latest.json"
  }
];

const NEXT_ACTIONS = {
  "deepseek-provider-qa": {
    id: "deepseek-provider-qa",
    title: "DeepSeek actual provider QA",
    action: "Set DEEPSEEK_API_KEY, then run npm run qa:deepseek:evidence.",
    evidence: "Direct project_genesis, extraction, and continuity_audit probes must return provider deepseek with fallback false and write atlas.deepseek_live_qa.v1 evidence."
  },
  "managed-postgres-pgvector": {
    id: "managed-postgres-pgvector",
    title: "Neon PostgreSQL + pgvector provisioning",
    action: "Configure DATABASE_URL, ATLAS_RETRIEVAL_MODE=postgres, ATLAS_VECTOR_RETRIEVAL_MODE=pgvector, run npm run db:migrate:managed, then rerun npm run qa:production.",
    evidence: "Production gate must confirm vector extension and required Atlas tables."
  },
  "r2-source-assets": {
    id: "r2-source-assets",
    title: "Cloudflare R2 source asset storage",
    action: "Configure ATLAS_OBJECT_STORAGE_BUCKET, endpoint, and write/delete credentials scoped to the source bucket.",
    evidence: "Production gate must complete an S3/R2 put-delete cycle under production-gate/."
  },
  "deployment-smoke": {
    id: "deployment-smoke",
    title: "Production deployment smoke",
    action: "Set ATLAS_E2E_BASE_URL or ATLAS_DEPLOYMENT_URL to the HTTPS deployment and run npm run qa:production.",
    evidence: "/api/ready and npm run e2e:smoke must pass against the deployed service."
  },
  "restore-drill": {
    id: "restore-drill",
    title: "Restore-drill smoke",
    action: "Set ATLAS_RESTORE_DRILL_BASE_URL to the HTTPS restore branch deployment and run npm run qa:production.",
    evidence: "The restored branch must pass /api/ready and npm run e2e:smoke."
  }
};

function compactEvidence(text) {
  const normalized = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  const vitestSummary = normalized.match(/Test Files\s+\d+\s+passed\s+\(\d+\)\s+Tests\s+\d+\s+passed\s+\(\d+\)/);
  if (vitestSummary) return vitestSummary[0];
  return normalized.length > 240 ? `...${normalized.slice(-237)}` : normalized;
}

function commandLabel(command, args = []) {
  return [command, ...args].join(" ");
}

function commandId(command) {
  return command.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function summarizeCommandResult(command, result) {
  const exitCode = Number.isInteger(result.exitCode) ? result.exitCode : 0;
  const failed = exitCode !== 0;
  const evidence = compactEvidence(failed ? result.stderr || result.stdout : result.stdout || result.stderr);
  return {
    id: commandId(command),
    command,
    status: failed ? "fail" : "pass",
    exitCode,
    evidence
  };
}

export function sanitizeLocalGateEnv(env = process.env) {
  const clean = {};
  for (const [key, val] of Object.entries(env)) {
    if (LOCAL_GATE_ENV_NAME_DENYLIST.has(key)) continue;
    if (LOCAL_GATE_ENV_PREFIX_DENYLIST.some((prefix) => key.startsWith(prefix))) continue;
    if (LOCAL_GATE_ENV_SECRET_PATTERN.test(key)) continue;
    clean[key] = val;
  }
  return clean;
}

async function runLocalGate(spec, runCommand, env) {
  const label = commandLabel(spec.command, spec.args);
  try {
    const result = await runCommand(spec.command, spec.args, {
      env: sanitizeLocalGateEnv(env)
    });
    return summarizeCommandResult(label, {
      exitCode: 0,
      stdout: result?.stdout,
      stderr: result?.stderr
    });
  } catch (error) {
    return summarizeCommandResult(label, {
      exitCode: Number.isInteger(error?.code) ? error.code : 1,
      stdout: error?.stdout,
      stderr: error?.stderr || error?.message
    });
  }
}

async function runLocalGates(runCommand, env) {
  const results = [];
  for (const gate of LOCAL_GATES) {
    results.push(await runLocalGate(gate, runCommand, env));
  }
  return results;
}

function statusFromParts(localGates, deepSeekReport, productionReport) {
  return localGates.every((gate) => gate.status === "pass") &&
    deepSeekReport.status === "ready" &&
    productionReport.status === "ready"
    ? "ready"
    : "not-ready";
}

function normalizeActionId(requirementId) {
  if (requirementId === "deepseek-provider-key") return "deepseek-provider-qa";
  return requirementId;
}

function buildNextActions(localGates, deepSeekReport, productionReport) {
  const actions = new Map();
  for (const gate of localGates) {
    if (gate.status !== "pass") {
      actions.set(gate.id, {
        id: gate.id,
        title: `Local gate failed: ${gate.command}`,
        action: `Fix the failing local gate and rerun ${gate.command}.`,
        evidence: gate.evidence
      });
    }
  }
  for (const requirement of deepSeekReport.requirements ?? []) {
    if (requirement.status !== "pass") {
      const id = normalizeActionId(requirement.id);
      actions.set(id, NEXT_ACTIONS[id] ?? {
        id,
        title: requirement.id,
        action: requirement.message,
        evidence: requirement.missingEnv?.join(", ") ?? requirement.invalidEnv?.join(", ") ?? requirement.message
      });
    }
  }
  for (const requirement of productionReport.requirements ?? []) {
    if (requirement.status !== "pass") {
      const id = normalizeActionId(requirement.id);
      actions.set(id, NEXT_ACTIONS[id] ?? {
        id,
        title: requirement.id,
        action: requirement.message,
        evidence: requirement.missingEnv?.join(", ") ?? requirement.invalidEnv?.join(", ") ?? requirement.message
      });
    }
  }
  return [...actions.values()];
}

export async function buildBetaReadinessReport(options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const live = Boolean(options.live);
  const runCommand = options.runCommand ?? ((command, args, commandOptions = {}) => execFileAsync(command, args, {
    env: commandOptions.env ?? process.env,
    maxBuffer: 20 * 1024 * 1024
  }));
  const localGates = options.skipLocal
    ? []
    : await runLocalGates(runCommand, env);
  const deepSeekReport = options.runDeepSeekQa
    ? await options.runDeepSeekQa()
    : live
      ? await runDeepSeekLiveQa({ env })
      : evaluateDeepSeekLiveQaEnv(env);
  const productionReport = options.runProductionGate
    ? await options.runProductionGate()
    : live
      ? await runLiveProductionGate({ env })
      : evaluateProductionGateEnv(env);
  const environmentHandoff = options.buildEnvironmentHandoff
    ? options.buildEnvironmentHandoff(env)
    : buildBetaEnvHandoffReport({ env, now });
  const status = statusFromParts(localGates, deepSeekReport, productionReport);

  return {
    status,
    mode: live ? "live" : "preflight",
    generatedAt: now().toISOString(),
    productScope: "genre-general web novel creation workspace",
    demoScope: "BL/women-oriented content is an example project only, not the service boundary",
    localGates,
    externalGates: {
      status: deepSeekReport.status === "ready" && productionReport.status === "ready" ? "ready" : "not-ready",
      deepseek: deepSeekReport,
      production: productionReport
    },
    environmentHandoff,
    nextActions: buildNextActions(localGates, deepSeekReport, productionReport)
  };
}

export function redactBetaReadinessReport(report) {
  return {
    ...report,
    externalGates: {
      ...report.externalGates,
      deepseek: redactDeepSeekLiveQaReport(report.externalGates.deepseek),
      production: redactProductionGateReport(report.externalGates.production)
    }
  };
}

function sanitizeBetaEvidenceValue(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizeBetaEvidenceValue);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/secret|token|password|raw|prompt|manuscript/i.test(key))
      .map(([key, val]) => [key, sanitizeBetaEvidenceValue(val)]));
  }
  if (typeof value === "string") {
    return value
      .replace(/원문[^\s"]*/g, "[redacted-source]")
      .replace(/(zai|glm|deepseek|r2|aws)-secret[^\s"]*/gi, "[redacted-secret]");
  }
  return value;
}

export function buildBetaReadinessEvidence(report, options = {}) {
  const redacted = sanitizeBetaEvidenceValue(redactBetaReadinessReport(report));
  const localGates = redacted.localGates ?? [];
  const components = options.componentEvidence ?? DEFAULT_COMPONENT_EVIDENCE;
  return {
    schemaVersion: "atlas.beta_readiness.v1",
    generatedAt: (options.generatedAt?.() ?? new Date()).toISOString(),
    reportGeneratedAt: redacted.generatedAt,
    status: redacted.status,
    mode: redacted.mode,
    productScope: redacted.productScope,
    demoScope: redacted.demoScope,
    localGates,
    localGateSummary: {
      total: localGates.length,
      passed: localGates.filter((gate) => gate.status === "pass").length,
      failed: localGates.filter((gate) => gate.status !== "pass").length
    },
    externalGates: redacted.externalGates,
    environmentHandoff: redacted.environmentHandoff,
    nextActions: redacted.nextActions ?? [],
    evidenceManifest: {
      self: {
        schemaVersion: "atlas.beta_readiness.v1",
        path: options.selfPath ?? "docs/superpowers/specs/assets/qa/beta-readiness-latest.json"
      },
      components
    },
    auditTelemetry: {
      eventType: "beta.readiness",
      status: redacted.status,
      mode: redacted.mode,
      externalStatus: redacted.externalGates?.status,
      nextActionCount: redacted.nextActions?.length ?? 0
    }
  };
}

function componentOutputPath(manifestPath) {
  const normalized = String(manifestPath ?? "").trim();
  if (!normalized) return undefined;
  return normalized.startsWith("docs/") ? resolve("..", normalized) : resolve(normalized);
}

async function writeComponentEvidenceArtifacts(report, components, options = {}) {
  const writes = [];
  for (const component of components) {
    const outputPath = componentOutputPath(component.path);
    if (!outputPath) continue;
    if (component.id === "deepseek-live-qa") {
      writes.push(await writeDeepSeekLiveQaEvidence(report.externalGates.deepseek, {
        outputPath,
        generatedAt: options.generatedAt
      }));
    } else if (component.id === "production-gate") {
      writes.push(await writeProductionGateEvidence(report.externalGates.production, {
        outputPath,
        generatedAt: options.generatedAt
      }));
    } else if (component.id === "beta-env-handoff") {
      const handoff = report.environmentHandoff ?? buildBetaEnvHandoffReport({
        env: options.env ?? {},
        now: options.generatedAt
      });
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, `${JSON.stringify(handoff, null, 2)}\n`, "utf8");
      writes.push({ outputPath, report: handoff });
    }
  }
  return writes;
}

export async function writeBetaReadinessEvidence(report, options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_EVIDENCE_PATH);
  const componentEvidence = options.componentEvidence ?? DEFAULT_COMPONENT_EVIDENCE;
  const evidence = buildBetaReadinessEvidence(report, {
    generatedAt: options.generatedAt,
    componentEvidence,
    selfPath: options.selfPath
  });
  const redacted = redactBetaReadinessReport(report);
  const componentWrites = options.writeComponents
    ? await writeComponentEvidenceArtifacts(redacted, componentEvidence, {
      generatedAt: options.generatedAt,
      env: options.env
    })
    : [];
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  return {
    outputPath,
    evidence,
    componentEvidence: componentWrites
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

export function resolveBetaReadinessCliOptions(rawArgs = []) {
  const args = new Set(rawArgs);
  const live = args.has("--live");
  const skipComponentEvidence = args.has("--skip-component-evidence");
  return {
    rawArgs,
    json: args.has("--json"),
    live,
    allowIncomplete: args.has("--allow-incomplete"),
    skipLocal: args.has("--skip-local"),
    evidenceOutputPath: evidenceOutputPathFromArgs(rawArgs),
    writeComponents: Boolean(evidenceOutputPathFromArgs(rawArgs)) && live && !skipComponentEvidence
  };
}

function formatTextReport(report) {
  const lines = [
    `Atlas beta readiness: ${report.status} (${report.mode})`,
    `Scope: ${report.productScope}`,
    `Demo: ${report.demoScope}`
  ];
  for (const gate of report.localGates) {
    lines.push(`- ${gate.status.toUpperCase()} ${gate.command}`);
    if (gate.evidence) lines.push(`  evidence: ${gate.evidence}`);
  }
  lines.push(`- ${report.externalGates.status.toUpperCase()} external gates`);
  if (report.environmentHandoff) {
    lines.push(`- ${report.environmentHandoff.status.toUpperCase()} environment handoff`);
  }
  for (const action of report.nextActions) {
    lines.push(`  next: ${action.id} - ${action.action}`);
  }
  return lines.join("\n");
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const {
    json,
    live,
    allowIncomplete,
    skipLocal,
    evidenceOutputPath,
    writeComponents
  } = resolveBetaReadinessCliOptions(rawArgs);
  const report = await buildBetaReadinessReport({ live, skipLocal });
  const redacted = redactBetaReadinessReport(report);
  const writtenEvidence = evidenceOutputPath
    ? await writeBetaReadinessEvidence(redacted, {
      outputPath: evidenceOutputPath,
      writeComponents
    })
    : undefined;

  if (json) {
    console.log(JSON.stringify({
      ...redacted,
      ...(writtenEvidence ? {
        evidencePath: writtenEvidence.outputPath,
        componentEvidencePaths: writtenEvidence.componentEvidence.map((item) => item.outputPath)
      } : {})
    }, null, 2));
  } else {
    const lines = [formatTextReport(redacted)];
    if (writtenEvidence) lines.push(`Evidence written: ${writtenEvidence.outputPath}`);
    for (const item of writtenEvidence?.componentEvidence ?? []) {
      lines.push(`Component evidence written: ${item.outputPath}`);
    }
    console.log(lines.join("\n"));
  }

  if (!allowIncomplete && report.status !== "ready") {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "beta readiness report failed");
    process.exitCode = 1;
  });
}
