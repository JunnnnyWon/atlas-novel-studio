import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_OUTPUT_PATH = "../docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json";

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function hasAny(env, keys) {
  return keys.some((key) => Boolean(value(env, key)));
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

function normalizedHttps(raw) {
  if (!validUrl(raw, ["https:"])) return undefined;
  const parsed = new URL(raw);
  parsed.hash = "";
  parsed.search = "";
  parsed.pathname = parsed.pathname.replace(/\/+$/g, "") || "/";
  return parsed.toString().replace(/\/$/g, "");
}

function statusFromMissing(missing) {
  return missing.length ? "missing" : "configured";
}

function group(id, title, missing, configured = [], notes = []) {
  return {
    id,
    title,
    status: statusFromMissing(missing),
    missing,
    configured,
    notes
  };
}

function deploymentUrl(env) {
  return normalizedHttps(value(env, "ATLAS_E2E_BASE_URL") ?? value(env, "ATLAS_DEPLOYMENT_URL"));
}

function restoreUrl(env) {
  return normalizedHttps(value(env, "ATLAS_RESTORE_DRILL_BASE_URL"));
}

function r2CredentialConfigured(env) {
  if (value(env, "AWS_ACCESS_KEY_ID") && value(env, "AWS_SECRET_ACCESS_KEY")) {
    return "AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY";
  }
  if (value(env, "CLOUDFLARE_R2_ACCESS_KEY_ID") && value(env, "CLOUDFLARE_R2_SECRET_ACCESS_KEY")) {
    return "CLOUDFLARE_R2_ACCESS_KEY_ID/CLOUDFLARE_R2_SECRET_ACCESS_KEY";
  }
  return undefined;
}

function buildProviderGroup(env) {
  const present = ["GEMINI_API_KEY", "DEEPSEEK_API_KEY", "UPSTAGE_API_KEY"].filter((key) => value(env, key));
  return group(
    "provider-keys",
    "Model provider keys",
    present.length ? [] : ["GEMINI_API_KEY", "DEEPSEEK_API_KEY", "UPSTAGE_API_KEY"],
    present,
    ["Studio routes extract/overview to Gemini 3.6 Flash, review to Gemini 3.1 Pro, ask/genesis to Solar Pro 4, and sentence assist to DeepSeek Flash. Missing keys fall back along that chain."]
  );
}

function buildPostgresGroup(env) {
  const hasDatabase = validUrl(value(env, "DATABASE_URL"), ["postgres:", "postgresql:"]);
  const hasRetrieval = value(env, "ATLAS_RETRIEVAL_MODE") === "postgres";
  const hasVector = value(env, "ATLAS_VECTOR_RETRIEVAL_MODE") === "pgvector";
  return group(
    "managed-postgres-pgvector",
    "Managed PostgreSQL + pgvector",
    [
      ...(hasDatabase ? [] : ["DATABASE_URL"]),
      ...(hasRetrieval ? [] : ["ATLAS_RETRIEVAL_MODE=postgres"]),
      ...(hasVector ? [] : ["ATLAS_VECTOR_RETRIEVAL_MODE=pgvector"])
    ],
    [
      ...(hasDatabase ? ["DATABASE_URL"] : []),
      ...(hasRetrieval ? ["ATLAS_RETRIEVAL_MODE=postgres"] : []),
      ...(hasVector ? ["ATLAS_VECTOR_RETRIEVAL_MODE=pgvector"] : [])
    ],
    ["Run managed migrations before production gate."]
  );
}

function buildR2Group(env) {
  const hasBucket = Boolean(value(env, "ATLAS_OBJECT_STORAGE_BUCKET"));
  const hasEndpoint = validUrl(value(env, "ATLAS_OBJECT_STORAGE_ENDPOINT"), ["https:"]);
  const credential = r2CredentialConfigured(env);
  return group(
    "r2-source-assets",
    "S3/R2 source asset storage",
    [
      ...(hasBucket ? [] : ["ATLAS_OBJECT_STORAGE_BUCKET"]),
      ...(hasEndpoint ? [] : ["ATLAS_OBJECT_STORAGE_ENDPOINT"]),
      ...(credential ? [] : ["AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY or CLOUDFLARE_R2_ACCESS_KEY_ID/CLOUDFLARE_R2_SECRET_ACCESS_KEY"])
    ],
    [
      ...(hasBucket ? ["ATLAS_OBJECT_STORAGE_BUCKET"] : []),
      ...(hasEndpoint ? ["ATLAS_OBJECT_STORAGE_ENDPOINT"] : []),
      ...(credential ? [credential] : [])
    ],
    ["Production gate verifies an S3/R2 put-delete cycle and source asset metadata redaction."]
  );
}

function buildDeploymentGroup(env) {
  const prod = deploymentUrl(env);
  const restore = restoreUrl(env);
  const distinct = Boolean(prod && restore && prod !== restore);
  return group(
    "deployment-urls",
    "Production and restore deployment URLs",
    [
      ...(prod ? [] : ["ATLAS_E2E_BASE_URL or ATLAS_DEPLOYMENT_URL"]),
      ...(restore ? [] : ["ATLAS_RESTORE_DRILL_BASE_URL"]),
      ...(prod && restore && !distinct ? ["ATLAS_RESTORE_DRILL_BASE_URL must be distinct"] : [])
    ],
    [
      ...(prod ? ["ATLAS_E2E_BASE_URL or ATLAS_DEPLOYMENT_URL"] : []),
      ...(restore ? ["ATLAS_RESTORE_DRILL_BASE_URL"] : [])
    ],
    ["Both URLs must be HTTPS; restore must not equal production after normalization."]
  );
}

function buildOcrGroup(env) {
  const base = value(env, "ATLAS_OCR_WORKER_BASE_URL") ?? value(env, "ATLAS_DEPLOYMENT_URL") ?? value(env, "ATLAS_E2E_BASE_URL");
  const hasBase = Boolean(base);
  const hasConcurrency = Boolean(value(env, "ATLAS_OCR_WORKER_CONCURRENCY"));
  const hasInterval = Boolean(value(env, "ATLAS_OCR_SCHEDULER_INTERVAL_MS"));
  return group(
    "ocr-worker-ops",
    "OCR worker scheduler settings",
    [
      ...(hasBase ? [] : ["ATLAS_OCR_WORKER_BASE_URL or ATLAS_DEPLOYMENT_URL"]),
      ...(hasConcurrency ? [] : ["ATLAS_OCR_WORKER_CONCURRENCY"]),
      ...(hasInterval ? [] : ["ATLAS_OCR_SCHEDULER_INTERVAL_MS"])
    ],
    [
      ...(hasBase ? ["ATLAS_OCR_WORKER_BASE_URL or ATLAS_DEPLOYMENT_URL"] : []),
      ...(hasConcurrency ? ["ATLAS_OCR_WORKER_CONCURRENCY"] : []),
      ...(hasInterval ? ["ATLAS_OCR_SCHEDULER_INTERVAL_MS"] : []),
      ...(value(env, "ATLAS_OCR_ALERT_WEBHOOK_URL") ? ["ATLAS_OCR_ALERT_WEBHOOK_URL"] : [])
    ],
    ["Optional for final beta approval, required for production OCR queue operations."]
  );
}

function buildPaymentGroup(env) {
  const configured = Boolean(value(env, "ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"));
  return group(
    "payment-ledger-webhook",
    "Optional external billing webhook",
    configured ? [] : ["ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"],
    [
      ...(configured ? ["ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"] : []),
      ...(value(env, "ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN") ? ["ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN"] : [])
    ],
    ["Optional business integration; Atlas ledger export works without a third-party billing receiver."]
  );
}

function requiredReady(groups) {
  return groups.every((groupItem) => groupItem.status === "configured");
}

function buildEnvTemplate() {
  return [
    'GEMINI_API_KEY="replace-with-gemini-key"',
    'DEEPSEEK_API_KEY="replace-with-deepseek-key"',
    'UPSTAGE_API_KEY="replace-with-upstage-key"',
    'DATABASE_URL="postgresql://..."',
    'ATLAS_RETRIEVAL_MODE="postgres"',
    'ATLAS_VECTOR_RETRIEVAL_MODE="pgvector"',
    'ATLAS_OBJECT_STORAGE_BUCKET="atlas-sources"',
    'ATLAS_OBJECT_STORAGE_ENDPOINT="https://<account_id>.r2.cloudflarestorage.com"',
    'ATLAS_OBJECT_STORAGE_REGION="auto"',
    'ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE="true"',
    'CLOUDFLARE_R2_ACCESS_KEY_ID="replace-with-r2-access-key"',
    'CLOUDFLARE_R2_SECRET_ACCESS_KEY="replace-with-r2-private-key"',
    'ATLAS_DEPLOYMENT_URL="https://atlas.example.com"',
    'ATLAS_RESTORE_DRILL_BASE_URL="https://atlas-restore.example.com"',
    'ATLAS_OCR_WORKER_CONCURRENCY="1"',
    'ATLAS_OCR_SCHEDULER_INTERVAL_MS="300000"',
    'ATLAS_PAYMENT_LEDGER_WEBHOOK_URL="https://billing.example.com/atlas"'
  ].join("\n");
}

function nextCommands() {
  return [
    {
      id: "deepseek-live-qa",
      command: "npm run qa:deepseek:evidence",
      purpose: "Refresh DeepSeek V4 Flash/Pro live evidence."
    },
    {
      id: "managed-migration-plan",
      command: "npm run db:migrate:managed:plan",
      purpose: "Preview Neon/PostgreSQL migrations without applying them."
    },
    {
      id: "managed-migration-apply",
      command: "npm run db:migrate:managed",
      purpose: "Apply Atlas migrations to managed PostgreSQL."
    },
    {
      id: "restore-drill",
      command: "npm run ops:restore-drill",
      purpose: "Verify restore deployment readiness and owner E2E smoke."
    },
    {
      id: "production-evidence",
      command: "npm run qa:production:evidence",
      purpose: "Verify managed DB/R2/deployment/restore live gates and write evidence."
    },
    {
      id: "beta-evidence",
      command: "npm run qa:beta:evidence",
      purpose: "Run final live beta approval bundle."
    }
  ];
}

export function buildBetaEnvHandoffReport(options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const requiredGroups = [
    buildProviderGroup(env),
    buildPostgresGroup(env),
    buildR2Group(env),
    buildDeploymentGroup(env)
  ];
  const optionalGroups = [
    buildOcrGroup(env),
    buildPaymentGroup(env)
  ];
  return {
    schemaVersion: "atlas.beta_env_handoff.v1",
    generatedAt: now().toISOString(),
    status: requiredReady(requiredGroups) ? "ready-for-live-gates" : "needs-operator-input",
    productScope: "genre-general web novel creation workspace",
    requiredGroups,
    optionalGroups,
    nextCommands: nextCommands(),
    envTemplate: buildEnvTemplate(),
    redactionPolicy: {
      secretValuesIncluded: false,
      rawDatabaseUrlIncluded: false,
      rawPromptIncluded: false,
      rawManuscriptIncluded: false
    }
  };
}

export function formatBetaEnvHandoffReport(report) {
  return [
    `Atlas beta env handoff: ${report.status}`,
    ...report.requiredGroups.map((groupItem) => `${groupItem.id}: ${groupItem.status}`),
    ...report.optionalGroups.map((groupItem) => `${groupItem.id}: ${groupItem.status}`)
  ].join("\n");
}

export async function writeBetaEnvHandoffReport(options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_OUTPUT_PATH);
  const report = buildBetaEnvHandoffReport(options);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return {
    outputPath,
    report
  };
}

function outputPathFromArgs(args) {
  const explicit = args.find((arg) => arg.startsWith("--output-path="));
  if (!explicit) return args.includes("--write-report") ? DEFAULT_OUTPUT_PATH : undefined;
  const [, outputPath] = explicit.split("=", 2);
  return outputPath?.trim() || DEFAULT_OUTPUT_PATH;
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const outputPath = outputPathFromArgs(args);
  const written = outputPath ? await writeBetaEnvHandoffReport({ outputPath }) : undefined;
  const report = written?.report ?? buildBetaEnvHandoffReport();

  if (json) {
    console.log(JSON.stringify({
      ...report,
      ...(written ? { reportPath: written.outputPath } : {})
    }, null, 2));
  } else {
    const lines = [formatBetaEnvHandoffReport(report)];
    if (written) lines.push(`Handoff written: ${written.outputPath}`);
    console.log(lines.join("\n"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "beta env handoff failed");
    process.exitCode = 1;
  });
}
