import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const execFileAsync = promisify(execFile);
const REQUIRED_POSTGRES_TABLES = [
  "atlas_workspaces",
  "atlas_source_index",
  "atlas_source_vectors",
  "atlas_usage_events"
];
const DEFAULT_EVIDENCE_PATH = "../docs/superpowers/specs/assets/qa/production-gate-latest.json";

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function validUrl(raw, protocols) {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return protocols.includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function normalizedUrl(raw) {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    parsed.hash = "";
    parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\/+$/g, "") || "/";
    return parsed.toString().replace(/\/$/g, "");
  } catch {
    return undefined;
  }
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

function deploymentUrl(env) {
  return value(env, "ATLAS_E2E_BASE_URL") ?? value(env, "ATLAS_DEPLOYMENT_URL");
}

function r2CredentialKeys(env) {
  if (value(env, "AWS_ACCESS_KEY_ID") && value(env, "AWS_SECRET_ACCESS_KEY")) {
    return ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"];
  }
  if (value(env, "CLOUDFLARE_R2_ACCESS_KEY_ID") && value(env, "CLOUDFLARE_R2_SECRET_ACCESS_KEY")) {
    return ["CLOUDFLARE_R2_ACCESS_KEY_ID", "CLOUDFLARE_R2_SECRET_ACCESS_KEY"];
  }
  return [];
}

function hasManagedInfraConfig(env) {
  const report = evaluateProductionGateEnv(env);
  return ["managed-postgres-pgvector", "r2-source-assets"]
    .every((id) => report.requirements.find((item) => item.id === id)?.status === "pass");
}

export function evaluateProductionGateEnv(env = process.env) {
  const hasChatProvider = Boolean(
    value(env, "DEEPSEEK_API_KEY") || value(env, "GEMINI_API_KEY") || value(env, "UPSTAGE_API_KEY")
  );
  const hasDatabase = validUrl(value(env, "DATABASE_URL"), ["postgres:", "postgresql:"]);
  const hasPgRetrieval = value(env, "ATLAS_RETRIEVAL_MODE") === "postgres";
  const hasPgVector = value(env, "ATLAS_VECTOR_RETRIEVAL_MODE") === "pgvector";
  const objectEndpoint = value(env, "ATLAS_OBJECT_STORAGE_ENDPOINT");
  const hasObjectBucket = Boolean(value(env, "ATLAS_OBJECT_STORAGE_BUCKET"));
  const hasObjectEndpoint = Boolean(objectEndpoint) && validUrl(objectEndpoint, ["https:"]);
  const hasR2Credentials = r2CredentialKeys(env).length === 2;
  const baseUrl = deploymentUrl(env);
  const restoreUrl = value(env, "ATLAS_RESTORE_DRILL_BASE_URL");
  const restoreUrlDistinct = Boolean(
    restoreUrl &&
    baseUrl &&
    validUrl(restoreUrl, ["https:"]) &&
    validUrl(baseUrl, ["https:"]) &&
    normalizedUrl(restoreUrl) !== normalizedUrl(baseUrl)
  );

  const requirements = [
    requirement(
      "deepseek-provider-qa",
      hasChatProvider ? "pass" : "blocked",
      hasChatProvider
        ? "Chat LLM key is configured (Gemini, DeepSeek, or Upstage)"
        : "At least one chat LLM key is required (GEMINI_API_KEY, DEEPSEEK_API_KEY, or UPSTAGE_API_KEY)",
      hasChatProvider ? {} : { missingEnv: ["GEMINI_API_KEY", "DEEPSEEK_API_KEY", "UPSTAGE_API_KEY"] }
    ),
    requirement(
      "managed-postgres-pgvector",
      hasDatabase && hasPgRetrieval && hasPgVector ? "pass" : "blocked",
      "Neon/PostgreSQL + pgvector configuration is required for managed retrieval",
      {
        missingEnv: [
          ...(hasDatabase ? [] : ["DATABASE_URL"]),
          ...(hasPgRetrieval ? [] : ["ATLAS_RETRIEVAL_MODE=postgres"]),
          ...(hasPgVector ? [] : ["ATLAS_VECTOR_RETRIEVAL_MODE=pgvector"])
        ]
      }
    ),
    requirement(
      "r2-source-assets",
      hasObjectBucket && hasObjectEndpoint && hasR2Credentials ? "pass" : "blocked",
      "Cloudflare R2/S3-compatible bucket and write credentials are required for source assets",
      {
        missingEnv: [
          ...(hasObjectBucket ? [] : ["ATLAS_OBJECT_STORAGE_BUCKET"]),
          ...(objectEndpoint ? [] : ["ATLAS_OBJECT_STORAGE_ENDPOINT"]),
          ...(hasR2Credentials ? [] : ["AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY or CLOUDFLARE_R2_ACCESS_KEY_ID/CLOUDFLARE_R2_SECRET_ACCESS_KEY"])
        ],
        invalidEnv: objectEndpoint && !hasObjectEndpoint ? ["ATLAS_OBJECT_STORAGE_ENDPOINT"] : []
      }
    ),
    requirement(
      "deployment-smoke",
      baseUrl && validUrl(baseUrl, ["https:"]) ? "pass" : "blocked",
      "HTTPS deployment URL is required for /api/ready and E2E smoke",
      baseUrl ? { invalidEnv: ["ATLAS_E2E_BASE_URL or ATLAS_DEPLOYMENT_URL"] } : { missingEnv: ["ATLAS_E2E_BASE_URL or ATLAS_DEPLOYMENT_URL"] }
    ),
    requirement(
      "restore-drill",
      restoreUrlDistinct ? "pass" : "blocked",
      restoreUrl && baseUrl && normalizedUrl(restoreUrl) === normalizedUrl(baseUrl)
        ? "Restore-drill URL must be a distinct HTTPS deployment from production"
        : "HTTPS restore-drill deployment URL is required for restore /api/ready and E2E smoke",
      restoreUrl ? { invalidEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"] } : { missingEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"] }
    )
  ];

  return {
    status: statusFromRequirements(requirements),
    mode: "preflight",
    requirements
  };
}

export function buildAtlasHeaders(env = process.env) {
  const headers = {
    "Content-Type": "application/json",
    "X-Atlas-Tenant": value(env, "ATLAS_E2E_TENANT") ?? "production-gate",
    "X-Atlas-Workspace": value(env, "ATLAS_E2E_WORKSPACE") ?? `gate-${Date.now()}`
  };
  const token = value(env, "ATLAS_E2E_BETA_TOKEN") ?? value(env, "ATLAS_BETA_ACCESS_TOKEN");
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function redactProductionGateReport(report) {
  return {
    ...report,
    requirements: report.requirements.map((item) => ({
      id: item.id,
      status: item.status,
      message: item.message,
      missingEnv: item.missingEnv,
      invalidEnv: item.invalidEnv,
      evidence: item.evidence
    }))
  };
}

function sanitizeProductionGateEvidenceValue(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizeProductionGateEvidenceValue);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/secret|token|password|raw|prompt|manuscript/i.test(key))
      .map(([key, val]) => [key, sanitizeProductionGateEvidenceValue(val)]));
  }
  if (typeof value === "string") {
    return value
      .replace(/프로덕션 게이트 원문[^\s"]*/g, "[redacted-source]")
      .replace(/(zai|glm|deepseek|r2|aws)-secret[^\s"]*/gi, "[redacted-secret]");
  }
  return value;
}

export function buildProductionGateEvidence(report, options = {}) {
  const redacted = redactProductionGateReport(report);
  const requirements = redacted.requirements.map((item) => sanitizeProductionGateEvidenceValue({
    id: item.id,
    status: item.status,
    message: item.message,
    missingEnv: item.missingEnv,
    invalidEnv: item.invalidEnv,
    evidence: item.evidence
  }));
  return {
    schemaVersion: "atlas.production_gate.v1",
    generatedAt: (options.generatedAt?.() ?? new Date()).toISOString(),
    status: redacted.status,
    mode: redacted.mode,
    requirements,
    auditTelemetry: {
      eventType: "production.gate",
      status: redacted.status,
      mode: redacted.mode,
      requirementCount: requirements.length,
      passedRequirementCount: requirements.filter((item) => item.status === "pass").length,
      blockedRequirementCount: requirements.filter((item) => item.status !== "pass").length
    }
  };
}

export async function writeProductionGateEvidence(report, options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_EVIDENCE_PATH);
  const evidence = buildProductionGateEvidence(report, {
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

function mergeLiveRequirement(requirements, id, status, evidence, message) {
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

async function verifyReady(baseUrl, fetcher) {
  const payload = await readJsonResponse(await fetcher(`${baseUrl}/api/ready`), `${baseUrl}/api/ready`);
  if (payload.status && payload.status !== "ready") {
    throw new Error(`${baseUrl}/api/ready status is ${payload.status}`);
  }
  return payload;
}

async function verifyDeepSeekAgent(baseUrl, fetcher, headers, task, body) {
  const payload = await readJsonResponse(await fetcher(`${baseUrl}/api/agent`, {
    method: "POST",
    headers,
    body: JSON.stringify({ task, ...body })
  }), `${baseUrl}/api/agent ${task}`);
  const modelRun = payload.modelRun;
  if (modelRun?.provider !== "deepseek" || modelRun?.usedFallback !== false) {
    throw new Error(`${task} expected provider deepseek with fallback false`);
  }
  return {
    provider: modelRun.provider,
    model: modelRun.model,
    usedFallback: modelRun.usedFallback,
    latencyMs: modelRun.telemetry?.latencyMs,
    estimatedCostUsd: modelRun.telemetry?.estimatedCostUsd
  };
}

async function verifyDeployedSourceAssetFlow(baseUrl, fetcher, headers) {
  const rawText = "프로덕션 게이트 원문 redaction 검증 문자열";
  const importPayload = await readJsonResponse(await fetcher(`${baseUrl}/api/import`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      label: "Production gate source asset smoke",
      text: rawText,
      persist: true
    })
  }), `${baseUrl}/api/import source asset smoke`);
  if (importPayload.asset?.storageKind !== "s3") {
    throw new Error("/api/import expected source asset storageKind s3");
  }
  if (!importPayload.asset.key || !importPayload.asset.sha256) {
    throw new Error("/api/import expected redacted source asset metadata");
  }

  const auditPayload = await readJsonResponse(await fetcher(`${baseUrl}/api/audit`, {
    headers
  }), `${baseUrl}/api/audit source asset smoke`);
  const auditJson = JSON.stringify(auditPayload);
  if (auditJson.includes(rawText)) {
    throw new Error("/api/audit leaked raw source text");
  }
  if (!auditJson.includes(importPayload.asset.key) || !auditJson.includes('"storageKind":"s3"')) {
    throw new Error("/api/audit did not record s3 source asset metadata");
  }

  return {
    deployedImport: {
      storageKind: "s3",
      key: importPayload.asset.key,
      bytes: importPayload.asset.bytes,
      sha256: importPayload.asset.sha256,
      auditRedacted: true
    }
  };
}

function hasVectorRetrievalEvidence(payload) {
  const sourceEvidence = Array.isArray(payload.includedSources) && payload.includedSources.some((source) =>
    Array.isArray(source.retrievalMethods) && source.retrievalMethods.includes("vector")
  );
  const traceEvidence = Array.isArray(payload.retrievalTrace) && payload.retrievalTrace.some((trace) =>
    trace?.method === "vector"
  );
  return sourceEvidence || traceEvidence;
}

async function verifyContextRetrieval(baseUrl, fetcher, headers) {
  const payload = await readJsonResponse(await fetcher(`${baseUrl}/api/context`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      query: "Production gate source asset smoke retrieval check"
    })
  }), `${baseUrl}/api/context retrieval smoke`);
  const includedSources = Array.isArray(payload.includedSources) ? payload.includedSources : [];
  if (includedSources.length < 1) {
    throw new Error("/api/context expected at least one included source after import");
  }
  if (!hasVectorRetrievalEvidence(payload)) {
    throw new Error("/api/context expected vector retrieval evidence in pgvector mode");
  }

  return {
    contextRetrieval: {
      status: "passed",
      sourceCount: includedSources.length,
      pgvectorEvidence: true
    }
  };
}

async function runSmoke(baseUrl, runCommand, env) {
  await runCommand("npm", ["run", "e2e:smoke"], {
    env: {
      ...process.env,
      ...env,
      ATLAS_E2E_BASE_URL: baseUrl
    }
  });
}

async function verifyWorkspaceDelete(baseUrl, fetcher, headers) {
  const tenantId = headers["X-Atlas-Tenant"];
  const workspaceId = headers["X-Atlas-Workspace"];
  const payload = await readJsonResponse(await fetcher(`${baseUrl}/api/workspace`, {
    method: "DELETE",
    headers,
    body: JSON.stringify({
      confirm: `${tenantId}/${workspaceId}`
    })
  }), `${baseUrl}/api/workspace DELETE`);
  if (payload.ok !== true) {
    throw new Error("/api/workspace DELETE did not confirm deletion");
  }
  return {
    workspaceDelete: "passed",
    deletedWorkspace: {
      tenantId: payload.workspace?.tenantId ?? tenantId,
      workspaceId: payload.workspace?.workspaceId ?? workspaceId
    }
  };
}

async function verifyOpsSummary(baseUrl, fetcher, headers) {
  const payload = await readJsonResponse(await fetcher(`${baseUrl}/api/ops`, {
    headers
  }), `${baseUrl}/api/ops`);
  if (payload.policy?.redacted !== true) {
    throw new Error("/api/ops expected redacted policy");
  }
  if (payload.policy?.manuscriptTextStored !== false || payload.policy?.promptTextStored !== false) {
    throw new Error("/api/ops policy must not store raw manuscript or prompt text");
  }
  if (
    payload.billing?.policy?.rawPromptsStored !== false ||
    payload.billing?.policy?.rawManuscriptStored !== false
  ) {
    throw new Error("/api/ops billing policy must not store raw prompt or manuscript text");
  }
  if (payload.billing?.policy?.externalPaymentLedger !== true) {
    throw new Error("/api/ops expected an external payment ledger export");
  }
  if (
    payload.billing?.paymentLedger?.schemaVersion !== "atlas.payment_ledger.v1" ||
    payload.billing.paymentLedger.currency !== "USD" ||
    !Array.isArray(payload.billing.paymentLedger.lineItems)
  ) {
    throw new Error("/api/ops expected atlas.payment_ledger.v1 line items");
  }
  if (!Array.isArray(payload.billing?.providerLines)) {
    throw new Error("/api/ops expected billing provider lines");
  }
  return {
    opsSummary: {
      redacted: true,
      totalCostUsd: payload.billing.totalCostUsd,
      fallbackRatePct: payload.billing.fallbackRatePct,
      failedAttemptCount: payload.billing.failedAttemptCount,
      providerLines: payload.billing.providerLines.map((line) => ({
        provider: line.provider,
        model: line.model,
        runCount: line.runCount,
        totalCostUsd: line.totalCostUsd
      })),
      paymentLedger: {
        schemaVersion: payload.billing.paymentLedger.schemaVersion,
        currency: payload.billing.paymentLedger.currency,
        invoiceReady: payload.billing.paymentLedger.invoiceReady === true,
        lineItemCount: payload.billing.paymentLedger.lineItems.length
      }
    }
  };
}

function productionGateObjectKey(now) {
  return `production-gate/${now().toISOString().replace(/[:.]/g, "-")}.txt`;
}

function r2Credentials(env) {
  if (value(env, "AWS_ACCESS_KEY_ID") && value(env, "AWS_SECRET_ACCESS_KEY")) {
    return {
      accessKeyId: value(env, "AWS_ACCESS_KEY_ID"),
      secretAccessKey: value(env, "AWS_SECRET_ACCESS_KEY")
    };
  }
  if (value(env, "CLOUDFLARE_R2_ACCESS_KEY_ID") && value(env, "CLOUDFLARE_R2_SECRET_ACCESS_KEY")) {
    return {
      accessKeyId: value(env, "CLOUDFLARE_R2_ACCESS_KEY_ID"),
      secretAccessKey: value(env, "CLOUDFLARE_R2_SECRET_ACCESS_KEY")
    };
  }
  throw new Error("R2/S3 credentials are not configured");
}

function createS3Send(env) {
  const endpoint = value(env, "ATLAS_OBJECT_STORAGE_ENDPOINT");
  const client = new S3Client({
    region: value(env, "ATLAS_OBJECT_STORAGE_REGION") ?? value(env, "AWS_REGION") ?? "auto",
    ...(endpoint ? { endpoint } : {}),
    forcePathStyle: value(env, "ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE") === "false" ? false : Boolean(endpoint),
    credentials: r2Credentials(env)
  });
  return (command) => client.send(command);
}

async function withPostgresQuery(env, injectedQuery, callback) {
  if (injectedQuery) {
    return callback(injectedQuery);
  }
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: value(env, "DATABASE_URL")
  });
  try {
    return await callback((sql, values) => pool.query(sql, values));
  } finally {
    await pool.end();
  }
}

async function verifyPostgresInfrastructure(query) {
  const extensionResult = await query("SELECT extname FROM pg_extension WHERE extname = 'vector' LIMIT 1");
  if (extensionResult.rows?.[0]?.extname !== "vector") {
    throw new Error("PostgreSQL pgvector extension is not enabled");
  }

  const tableResult = await query(`
    SELECT
      to_regclass('public.atlas_workspaces')::text AS atlas_workspaces,
      to_regclass('public.atlas_source_index')::text AS atlas_source_index,
      to_regclass('public.atlas_source_vectors')::text AS atlas_source_vectors,
      to_regclass('public.atlas_usage_events')::text AS atlas_usage_events
  `);
  const row = tableResult.rows?.[0] ?? {};
  const missingTables = REQUIRED_POSTGRES_TABLES.filter((table) => !row[table]);
  if (missingTables.length) {
    throw new Error(`PostgreSQL managed schema is missing required tables: ${missingTables.join(", ")}`);
  }

  return {
    pgvector: "enabled",
    tables: REQUIRED_POSTGRES_TABLES
  };
}

async function verifyR2Infrastructure(env, s3Send, now) {
  const bucket = value(env, "ATLAS_OBJECT_STORAGE_BUCKET");
  if (!bucket) {
    throw new Error("ATLAS_OBJECT_STORAGE_BUCKET is required");
  }
  const key = productionGateObjectKey(now);
  await s3Send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: "atlas production gate\n",
    ContentType: "text/plain"
  }));
  await s3Send(new DeleteObjectCommand({
    Bucket: bucket,
    Key: key
  }));
  return {
    bucket,
    key,
    putDelete: "passed"
  };
}

export async function verifyManagedInfrastructure(options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const s3Send = options.s3Send ?? createS3Send(env);
  return withPostgresQuery(env, options.query, async (query) => ({
    postgres: await verifyPostgresInfrastructure(query),
    r2: await verifyR2Infrastructure(env, s3Send, now)
  }));
}

export async function runLiveProductionGate(options = {}) {
  const env = options.env ?? process.env;
  const fetcher = options.fetcher ?? fetch;
  const runCommand = options.runCommand ?? ((command, args, commandOptions) => execFileAsync(command, args, {
    env: commandOptions.env,
    maxBuffer: 10 * 1024 * 1024
  }));
  const baseUrl = deploymentUrl(env)?.replace(/\/+$/g, "");
  const restoreUrl = value(env, "ATLAS_RESTORE_DRILL_BASE_URL")?.replace(/\/+$/g, "");
  const headers = buildAtlasHeaders(env);
  let report = evaluateProductionGateEnv(env);
  report = {
    ...report,
    mode: "live"
  };

  if (hasManagedInfraConfig(env)) {
    const infrastructure = await verifyManagedInfrastructure({
      env,
      query: options.query,
      s3Send: options.s3Send,
      now: options.now
    });
    report = {
      ...report,
      requirements: mergeLiveRequirement(report.requirements, "managed-postgres-pgvector", "pass", infrastructure.postgres)
    };
    report = {
      ...report,
      requirements: mergeLiveRequirement(report.requirements, "r2-source-assets", "pass", infrastructure.r2)
    };
  }

  if (baseUrl && validUrl(baseUrl, ["https:"])) {
    const ready = await verifyReady(baseUrl, fetcher);
    const sourceAsset = await verifyDeployedSourceAssetFlow(baseUrl, fetcher, headers);
    const contextRetrieval = await verifyContextRetrieval(baseUrl, fetcher, headers);
    const scene = await verifyDeepSeekAgent(baseUrl, fetcher, headers, "scene_simulation", {
      writerInput: "프로덕션 게이트: 비정본 장면 후보를 생성하되 canon을 변경하지 말라.",
      tone: "의심"
    });
    const exportPackage = await verifyDeepSeekAgent(baseUrl, fetcher, headers, "export_package", {
      writerInput: "프로덕션 게이트: 제출 패키지 생성",
      selectedDraft: "프로덕션 게이트 검증용 선택 원고"
    });
    const opsSummary = await verifyOpsSummary(baseUrl, fetcher, headers);
    await runSmoke(baseUrl, runCommand, env);
    const workspaceDelete = await verifyWorkspaceDelete(baseUrl, fetcher, headers);

    report = {
      ...report,
      requirements: mergeLiveRequirement(report.requirements, "r2-source-assets", "pass", sourceAsset)
    };
    report = {
      ...report,
      requirements: mergeLiveRequirement(report.requirements, "deployment-smoke", "pass", {
        readyStatus: ready.status ?? "ready",
        e2eSmoke: "passed",
        ...contextRetrieval,
        ...opsSummary,
        ...workspaceDelete
      })
    };
    report = {
      ...report,
      requirements: mergeLiveRequirement(report.requirements, "deepseek-provider-qa", "pass", {
        scene,
        exportPackage
      })
    };
  }

  if (restoreUrl && validUrl(restoreUrl, ["https:"])) {
    const restoreReady = await verifyReady(restoreUrl, fetcher);
    await runSmoke(restoreUrl, runCommand, env);
    report = {
      ...report,
      requirements: mergeLiveRequirement(report.requirements, "restore-drill", "pass", {
        readyStatus: restoreReady.status ?? "ready",
        e2eSmoke: "passed"
      })
    };
  }

  return {
    ...report,
    status: statusFromRequirements(report.requirements)
  };
}

function formatTextReport(report) {
  const lines = [
    `Atlas production gate: ${report.status} (${report.mode})`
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
    ? await runLiveProductionGate()
    : evaluateProductionGateEnv(process.env);
  const redacted = redactProductionGateReport(report);
  const writtenEvidence = evidenceOutputPath
    ? await writeProductionGateEvidence(redacted, { outputPath: evidenceOutputPath })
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
    console.error(error instanceof Error ? error.message : "production gate failed");
    process.exitCode = 1;
  });
}
