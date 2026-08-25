import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { verifyManagedInfrastructure } from "./production-gate.mjs";

const execFileAsync = promisify(execFile);
const DEFAULT_EVIDENCE_PATH = "../docs/superpowers/specs/assets/qa/local-docker-gate-latest.json";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "host.docker.internal"]);
const DOCKER_SERVICE_HOSTS = new Set(["atlas-postgres", "atlas-minio", "atlas-app"]);

const DEFAULT_LOCAL_DOCKER_ENV = {
  DATABASE_URL: "postgresql://atlas:atlas@localhost:54329/atlas",
  ATLAS_RETRIEVAL_MODE: "postgres",
  ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
  ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
  ATLAS_OBJECT_STORAGE_ENDPOINT: "http://localhost:9000",
  ATLAS_OBJECT_STORAGE_REGION: "us-east-1",
  ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE: "true",
  AWS_ACCESS_KEY_ID: "atlas",
  AWS_SECRET_ACCESS_KEY: "atlas-local-secret",
  ATLAS_E2E_BASE_URL: "http://localhost:3000",
  ATLAS_E2E_TENANT: "local-docker",
  ATLAS_E2E_WORKSPACE: "owner-flow"
};

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function parsedUrl(raw, protocols) {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (!protocols.includes(parsed.protocol) || !parsed.hostname) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function isLocalOrComposeHost(hostname) {
  return LOCAL_HOSTS.has(hostname) || DOCKER_SERVICE_HOSTS.has(hostname);
}

function requirement(id, status, message, options = {}) {
  return {
    id,
    status,
    message,
    ...(options.missingEnv?.length ? { missingEnv: options.missingEnv } : {}),
    ...(options.invalidEnv?.length ? { invalidEnv: options.invalidEnv } : {}),
    ...(options.evidence ? { evidence: options.evidence } : {})
  };
}

function statusFromRequirements(requirements) {
  return requirements.every((item) => item.status === "pass") ? "ready" : "not-ready";
}

function baseUrlFromEnv(env) {
  return value(env, "ATLAS_E2E_BASE_URL") ?? value(env, "ATLAS_DEPLOYMENT_URL");
}

function localProviderEvidence(env) {
  if (value(env, "GEMINI_API_KEY") || value(env, "DEEPSEEK_API_KEY") || value(env, "UPSTAGE_API_KEY")) {
    return { mode: "external-chat-configured" };
  }
  return { mode: "local-fallback" };
}

export function defaultLocalDockerEnv(overrides = {}) {
  const localAppPort = typeof overrides.ATLAS_LOCAL_APP_PORT === "string" && overrides.ATLAS_LOCAL_APP_PORT.trim()
    ? overrides.ATLAS_LOCAL_APP_PORT.trim()
    : "3000";
  return {
    ...DEFAULT_LOCAL_DOCKER_ENV,
    ATLAS_E2E_BASE_URL: `http://localhost:${localAppPort}`,
    ...overrides
  };
}

export function evaluateLocalDockerGateEnv(inputEnv = process.env) {
  const env = defaultLocalDockerEnv(inputEnv);
  const databaseUrl = parsedUrl(value(env, "DATABASE_URL"), ["postgres:", "postgresql:"]);
  const hasPgRetrieval = value(env, "ATLAS_RETRIEVAL_MODE") === "postgres";
  const hasPgVector = value(env, "ATLAS_VECTOR_RETRIEVAL_MODE") === "pgvector";
  const databaseIsLocal = Boolean(databaseUrl && isLocalOrComposeHost(databaseUrl.hostname));

  const objectEndpoint = parsedUrl(value(env, "ATLAS_OBJECT_STORAGE_ENDPOINT"), ["http:", "https:"]);
  const objectEndpointIsLocal = Boolean(objectEndpoint && isLocalOrComposeHost(objectEndpoint.hostname));
  const hasBucket = Boolean(value(env, "ATLAS_OBJECT_STORAGE_BUCKET"));
  const hasObjectCredentials = Boolean(value(env, "AWS_ACCESS_KEY_ID") && value(env, "AWS_SECRET_ACCESS_KEY"));

  const serviceUrl = parsedUrl(baseUrlFromEnv(env), ["http:", "https:"]);
  const serviceIsLocal = Boolean(serviceUrl && isLocalOrComposeHost(serviceUrl.hostname));

  const requirements = [
    requirement(
      "docker-postgres-pgvector",
      databaseUrl && databaseIsLocal && hasPgRetrieval && hasPgVector ? "pass" : "blocked",
      "Docker PostgreSQL + pgvector must be configured as the local retrieval and storage backend",
      {
        missingEnv: [
          ...(databaseUrl ? [] : ["DATABASE_URL"]),
          ...(hasPgRetrieval ? [] : ["ATLAS_RETRIEVAL_MODE=postgres"]),
          ...(hasPgVector ? [] : ["ATLAS_VECTOR_RETRIEVAL_MODE=pgvector"])
        ],
        invalidEnv: databaseUrl && !databaseIsLocal ? ["DATABASE_URL"] : [],
        evidence: databaseUrl && databaseIsLocal ? {
          databaseHost: databaseUrl.hostname,
          databaseName: databaseUrl.pathname.replace(/^\//, "") || "atlas",
          retrievalMode: value(env, "ATLAS_RETRIEVAL_MODE"),
          vectorMode: value(env, "ATLAS_VECTOR_RETRIEVAL_MODE")
        } : undefined
      }
    ),
    requirement(
      "docker-minio-source-assets",
      hasBucket && objectEndpoint && objectEndpointIsLocal && hasObjectCredentials ? "pass" : "blocked",
      "Docker MinIO must be configured as the local S3/R2-compatible source asset store",
      {
        missingEnv: [
          ...(hasBucket ? [] : ["ATLAS_OBJECT_STORAGE_BUCKET"]),
          ...(objectEndpoint ? [] : ["ATLAS_OBJECT_STORAGE_ENDPOINT"]),
          ...(hasObjectCredentials ? [] : ["AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY"])
        ],
        invalidEnv: objectEndpoint && !objectEndpointIsLocal ? ["ATLAS_OBJECT_STORAGE_ENDPOINT"] : [],
        evidence: hasBucket && objectEndpoint && objectEndpointIsLocal ? {
          bucket: value(env, "ATLAS_OBJECT_STORAGE_BUCKET"),
          endpointProtocol: objectEndpoint.protocol.replace(":", ""),
          endpointHost: objectEndpoint.hostname,
          forcePathStyle: value(env, "ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE") === "true"
        } : undefined
      }
    ),
    requirement(
      "localhost-service-smoke",
      serviceUrl && serviceIsLocal ? "pass" : "blocked",
      "Atlas web service must be reachable through localhost for owner-flow E2E smoke",
      {
        missingEnv: serviceUrl ? [] : ["ATLAS_E2E_BASE_URL"],
        invalidEnv: serviceUrl && !serviceIsLocal ? ["ATLAS_E2E_BASE_URL"] : [],
        evidence: serviceUrl && serviceIsLocal ? {
          serviceProtocol: serviceUrl.protocol.replace(":", ""),
          serviceHost: serviceUrl.hostname,
          servicePort: serviceUrl.port || (serviceUrl.protocol === "https:" ? "443" : "80")
        } : undefined
      }
    ),
    requirement(
      "local-model-provider",
      "pass",
      value(env, "GEMINI_API_KEY") || value(env, "DEEPSEEK_API_KEY") || value(env, "UPSTAGE_API_KEY")
        ? "Chat LLM key is available for optional local live checks"
        : "Local fallback is available; a chat LLM key is optional for local Docker acceptance",
      { evidence: localProviderEvidence(env) }
    )
  ];

  return {
    status: statusFromRequirements(requirements),
    mode: "preflight",
    requirements
  };
}

function mergeRequirement(requirements, id, status, evidence, message) {
  return requirements.map((item) => item.id === id ? {
    ...item,
    status,
    message: message ?? item.message,
    evidence: {
      ...(item.evidence ?? {}),
      ...evidence
    }
  } : item);
}

async function readJsonResponse(response, label) {
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${label} returned non-JSON response`);
  }
  if (!response.ok) {
    throw new Error(`${label} failed with HTTP ${response.status}: ${text.slice(0, 160)}`);
  }
  return payload;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function retryLocalCheck(operation, options = {}) {
  const attempts = options.attempts ?? 12;
  const delayMs = options.delayMs ?? 1000;
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await (options.sleep ?? sleep)(delayMs);
      }
    }
  }

  throw lastError;
}

async function verifyLocalHealth(baseUrl, fetcher, retryOptions = {}) {
  const payload = await retryLocalCheck(async () => (
    readJsonResponse(await fetcher(`${baseUrl}/api/health`), `${baseUrl}/api/health`)
  ), retryOptions);
  if (payload.ok !== true) {
    throw new Error("/api/health expected ok=true");
  }
  return {
    health: payload.status ?? "ok",
    service: payload.service ?? "atlas-service"
  };
}

async function runLocalSmoke(baseUrl, runCommand, env) {
  await runCommand("npm", ["run", "e2e:smoke"], {
    env: {
      ...process.env,
      ...env,
      ATLAS_E2E_BASE_URL: baseUrl
    }
  });
  return { e2eSmoke: "passed" };
}

function errorEvidence(error) {
  return {
    error: error instanceof Error ? error.message.slice(0, 240) : "unknown local Docker gate error"
  };
}

export async function runLiveLocalDockerGate(options = {}) {
  const env = defaultLocalDockerEnv(options.env ?? process.env);
  const fetcher = options.fetcher ?? fetch;
  const runCommand = options.runCommand ?? ((command, args, commandOptions) => execFileAsync(command, args, {
    env: commandOptions.env,
    maxBuffer: 10 * 1024 * 1024
  }));
  const baseUrl = baseUrlFromEnv(env)?.replace(/\/+$/g, "");
  let report = {
    ...evaluateLocalDockerGateEnv(env),
    mode: "live"
  };

  if (report.requirements.find((item) => item.id === "docker-postgres-pgvector")?.status === "pass" &&
      report.requirements.find((item) => item.id === "docker-minio-source-assets")?.status === "pass") {
    try {
      const infrastructure = await verifyManagedInfrastructure({
        env,
        query: options.query,
        s3Send: options.s3Send,
        now: options.now
      });
      report = {
        ...report,
        requirements: mergeRequirement(report.requirements, "docker-postgres-pgvector", "pass", infrastructure.postgres)
      };
      report = {
        ...report,
        requirements: mergeRequirement(report.requirements, "docker-minio-source-assets", "pass", {
          bucket: infrastructure.r2.bucket,
          putDelete: infrastructure.r2.putDelete
        })
      };
    } catch (error) {
      report = {
        ...report,
        requirements: mergeRequirement(report.requirements, "docker-postgres-pgvector", "blocked", errorEvidence(error), "Docker PostgreSQL/MinIO live infrastructure check failed")
      };
      report = {
        ...report,
        requirements: mergeRequirement(report.requirements, "docker-minio-source-assets", "blocked", errorEvidence(error), "Docker PostgreSQL/MinIO live infrastructure check failed")
      };
    }
  }

  if (baseUrl && report.requirements.find((item) => item.id === "localhost-service-smoke")?.status === "pass") {
    try {
      const health = await verifyLocalHealth(baseUrl, fetcher, {
        attempts: options.healthRetryAttempts,
        delayMs: options.healthRetryDelayMs,
        sleep: options.sleep
      });
      const smoke = await runLocalSmoke(baseUrl, runCommand, env);
      report = {
        ...report,
        requirements: mergeRequirement(report.requirements, "localhost-service-smoke", "pass", {
          ...health,
          ...smoke
        })
      };
    } catch (error) {
      report = {
        ...report,
        requirements: mergeRequirement(report.requirements, "localhost-service-smoke", "blocked", errorEvidence(error), "Local Atlas web service health or owner-flow smoke failed")
      };
    }
  }

  return {
    ...report,
    status: statusFromRequirements(report.requirements)
  };
}

function sanitizeEvidenceValue(input) {
  if (Array.isArray(input)) {
    return input.map(sanitizeEvidenceValue);
  }
  if (input && typeof input === "object") {
    return Object.fromEntries(Object.entries(input)
      .filter(([key]) => !/secret|token|password|raw|prompt|manuscript|databaseUrl/i.test(key))
      .map(([key, value]) => [key, sanitizeEvidenceValue(value)]));
  }
  if (typeof input === "string") {
    return input
      .replace(/postgres(?:ql)?:\/\/[^\s"]+/gi, "[redacted-database-url]")
      .replace(/atlas-local-secret/gi, "[redacted-secret]");
  }
  return input;
}

export function redactLocalDockerGateReport(report) {
  return {
    ...report,
    requirements: report.requirements.map((item) => sanitizeEvidenceValue({
      id: item.id,
      status: item.status,
      message: item.message,
      missingEnv: item.missingEnv,
      invalidEnv: item.invalidEnv,
      evidence: item.evidence
    }))
  };
}

export function buildLocalDockerGateEvidence(report, options = {}) {
  const redacted = redactLocalDockerGateReport(report);
  const requirements = redacted.requirements.map((item) => sanitizeEvidenceValue(item));
  return {
    schemaVersion: "atlas.local_docker_gate.v1",
    generatedAt: (options.generatedAt?.() ?? new Date()).toISOString(),
    status: redacted.status,
    mode: redacted.mode,
    requirements,
    acceptanceTarget: "local-full-stack-before-production",
    redactionPolicy: {
      sensitiveValuesIncluded: false,
      rawDatabaseUrlIncluded: false,
      rawPromptIncluded: false,
      rawManuscriptIncluded: false
    }
  };
}

export async function writeLocalDockerGateEvidence(report, options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_EVIDENCE_PATH);
  const evidence = buildLocalDockerGateEvidence(report, {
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

export function formatLocalDockerGateReport(report) {
  const lines = [
    `Atlas local Docker gate: ${report.status} (${report.mode})`
  ];
  for (const item of report.requirements) {
    lines.push(`- ${item.status.toUpperCase()} ${item.id}: ${item.message}`);
    if (item.missingEnv?.length) lines.push(`  missing: ${item.missingEnv.join(", ")}`);
    if (item.invalidEnv?.length) lines.push(`  invalid: ${item.invalidEnv.join(", ")}`);
  }
  return lines.join("\n");
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const live = args.has("--live");
  const json = args.has("--json");
  const allowIncomplete = args.has("--allow-incomplete");
  const evidenceOutputPath = evidenceOutputPathFromArgs(rawArgs);
  const report = live
    ? await runLiveLocalDockerGate()
    : evaluateLocalDockerGateEnv(process.env);
  const redacted = redactLocalDockerGateReport(report);
  const writtenEvidence = evidenceOutputPath
    ? await writeLocalDockerGateEvidence(redacted, { outputPath: evidenceOutputPath })
    : undefined;

  if (json) {
    console.log(JSON.stringify({
      ...redacted,
      ...(writtenEvidence ? { evidencePath: writtenEvidence.outputPath } : {})
    }, null, 2));
  } else {
    const lines = [formatLocalDockerGateReport(redacted)];
    if (writtenEvidence) lines.push(`Evidence written: ${writtenEvidence.outputPath}`);
    console.log(lines.join("\n"));
  }

  if (!allowIncomplete && report.status !== "ready") {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "local Docker gate failed");
    process.exitCode = 1;
  });
}
