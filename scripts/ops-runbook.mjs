import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { evaluateProductionGateEnv } from "./production-gate.mjs";

const DEFAULT_REPORT_PATH = "../docs/superpowers/specs/assets/qa/ops-runbook-latest.json";
const DEFAULT_OCR_MAX_CYCLES = 3;
const DEFAULT_OCR_CONCURRENCY = 1;
const DEFAULT_OCR_TARGET_DRAIN_CYCLES = 5;
const DEFAULT_OCR_SCHEDULER_INTERVAL_MS = 300000;

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function positiveInteger(raw, fallback) {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function validHttpsUrl(raw) {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function normalizedUrl(raw) {
  if (!raw || !validHttpsUrl(raw)) return undefined;
  const parsed = new URL(raw);
  parsed.hash = "";
  parsed.search = "";
  parsed.pathname = parsed.pathname.replace(/\/+$/g, "") || "/";
  return parsed.toString().replace(/\/$/g, "");
}

function deploymentUrl(env) {
  return value(env, "ATLAS_E2E_BASE_URL") ?? value(env, "ATLAS_DEPLOYMENT_URL");
}

function restoreBlockers(requirement) {
  return [
    ...(requirement?.missingEnv ?? []),
    ...(requirement?.invalidEnv ?? [])
  ];
}

function buildRestoreDrillSection(env, productionGate) {
  const restoreRequirement = productionGate.requirements.find((item) => item.id === "restore-drill");
  const productionUrl = normalizedUrl(deploymentUrl(env));
  const restoreUrl = normalizedUrl(value(env, "ATLAS_RESTORE_DRILL_BASE_URL"));
  const status = restoreRequirement?.status === "pass" ? "ready" : "blocked";
  return {
    status,
    cadence: "monthly",
    productionUrl,
    restoreUrl,
    mustBeDistinctFromProduction: Boolean(productionUrl && restoreUrl && productionUrl !== restoreUrl),
    blockers: status === "ready" ? [] : restoreBlockers(restoreRequirement),
    evidenceArtifact: "docs/superpowers/specs/assets/qa/production-gate-latest.json",
    command: "npm run ops:restore-drill",
    evidenceCommand: "npm run ops:restore-drill:report",
    commands: [
      "npm run ops:restore-drill",
      "npm run ops:restore-drill:report",
      "npm run qa:production",
      "npm run qa:production:evidence",
      restoreUrl ? `curl -f ${restoreUrl}/api/ready` : "curl -f $ATLAS_RESTORE_DRILL_BASE_URL/api/ready",
      restoreUrl ? `ATLAS_E2E_BASE_URL=${restoreUrl} npm run e2e:smoke` : "ATLAS_E2E_BASE_URL=$ATLAS_RESTORE_DRILL_BASE_URL npm run e2e:smoke"
    ],
    checklist: [
      "Create or refresh a non-production Neon restore branch from a recent production point-in-time restore or snapshot.",
      "Deploy Atlas against the restore branch and restored source-asset configuration.",
      "Set ATLAS_RESTORE_DRILL_BASE_URL to the restore deployment URL; it must be distinct from production.",
      "Run npm run qa:production:evidence and keep the redacted production-gate artifact.",
      "Record result, operator, restore branch, production evidence path, and any corrective action in the external ops log."
    ]
  };
}

function buildOcrSchedulerSection(env) {
  const maxCycles = positiveInteger(value(env, "ATLAS_OCR_WORKER_MAX_CYCLES"), DEFAULT_OCR_MAX_CYCLES);
  const configuredConcurrency = positiveInteger(value(env, "ATLAS_OCR_WORKER_CONCURRENCY"), DEFAULT_OCR_CONCURRENCY);
  const targetDrainCycles = positiveInteger(value(env, "ATLAS_OCR_TARGET_DRAIN_CYCLES"), DEFAULT_OCR_TARGET_DRAIN_CYCLES);
  const schedulerIntervalMs = positiveInteger(value(env, "ATLAS_OCR_SCHEDULER_INTERVAL_MS"), DEFAULT_OCR_SCHEDULER_INTERVAL_MS);
  const baseUrl = normalizedUrl(value(env, "ATLAS_OCR_WORKER_BASE_URL") ?? deploymentUrl(env));
  return {
    status: baseUrl ? "ready-for-hosting-scheduler" : "needs-base-url",
    baseUrl,
    recommendedCadence: "every 5 minutes",
    command: `npm run ocr:worker:run -- --max-cycles=${maxCycles} --json`,
    daemonCommand: `npm run ocr:scheduler:run -- --interval-ms=${schedulerIntervalMs} --json`,
    dockerCommand: "npm run ops:ocr-scheduler:docker",
    requiredEnv: [
      "ATLAS_DEPLOYMENT_URL or ATLAS_OCR_WORKER_BASE_URL",
      "ATLAS_OCR_WORKER_CONCURRENCY",
      "ATLAS_OCR_TARGET_DRAIN_CYCLES",
      "ATLAS_OCR_SCHEDULER_INTERVAL_MS",
      "ATLAS_OCR_ALERT_WEBHOOK_URL"
    ],
    configuredConcurrency,
    targetDrainCycles,
    schedulerIntervalMs,
    alertWebhookConfigured: Boolean(value(env, "ATLAS_OCR_ALERT_WEBHOOK_URL")),
    hostingNotes: [
      "Wire the command into the deployment platform scheduler, cron, or queue worker.",
      "Use daemonCommand for Docker/local worker processes when a managed cron scheduler is unavailable.",
      "Use dockerCommand to run the Docker Compose ops-profile scheduler service on local or self-hosted runtimes.",
      "Keep max-cycles bounded so one scheduled invocation cannot monopolize runtime.",
      "Use the runner JSON output and webhook alerts for dead/stale OCR job monitoring.",
      "Tune ATLAS_OCR_WORKER_CONCURRENCY from the runner recommendedConcurrency field after real beta traffic appears."
    ]
  };
}

function buildPaymentLedgerHandoff(env) {
  const baseUrl = normalizedUrl(deploymentUrl(env));
  const webhookConfigured = Boolean(value(env, "ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"));
  return {
    status: webhookConfigured ? "webhook-export-ready" : "manual-export-ready",
    schemaVersion: "atlas.payment_ledger.v1",
    sourceEndpoint: "/api/ops",
    command: baseUrl
      ? `curl -sS ${baseUrl}/api/ops | jq '.billing.paymentLedger'`
      : "curl -sS $ATLAS_DEPLOYMENT_URL/api/ops | jq '.billing.paymentLedger'",
    exportCommand: "npm run ops:payment-ledger:export",
    webhookConfigured,
    requiredEnv: ["ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"],
    optionalEnv: ["ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN"],
    handoffPolicy: [
      "Use the ledger only as redacted billing metadata; do not export manuscript, prompt, contact email, or provider raw output.",
      "Connect this JSON to an external payment or invoice system only if a payment agency integration is required.",
      "Keep provider, model, quantity, amountUsd, currency, and invoiceReady as the integration contract."
    ]
  };
}

function buildBetaEnvHandoff() {
  return {
    command: "npm run ops:env-handoff:report",
    artifact: "docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json",
    purpose: "Collect required GLM, Neon, R2, deployment, restore, OCR, and billing environment handoff without secret values."
  };
}

export function buildOpsRunbookReport(options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const productionGate = evaluateProductionGateEnv(env);
  const restoreDrill = buildRestoreDrillSection(env, productionGate);
  const ocrScheduler = buildOcrSchedulerSection(env);
  const paymentLedgerHandoff = buildPaymentLedgerHandoff(env);
  const betaEnvHandoff = buildBetaEnvHandoff();
  const readyForOps = restoreDrill.status === "ready" &&
    ocrScheduler.status === "ready-for-hosting-scheduler";
  return {
    schemaVersion: "atlas.ops_runbook.v1",
    generatedAt: now().toISOString(),
    status: readyForOps ? "ready-for-ops-wiring" : "needs-operator-input",
    productScope: "genre-general web novel creation workspace",
    restoreDrill,
    ocrScheduler,
    paymentLedgerHandoff,
    betaEnvHandoff,
    redactionPolicy: {
      secretsIncluded: false,
      rawManuscriptIncluded: false,
      rawPromptIncluded: false,
      contactEmailIncluded: false
    }
  };
}

export function formatOpsRunbookReport(report) {
  return [
    `Atlas ops runbook: ${report.status}`,
    `Restore drill: ${report.restoreDrill.status} ${report.restoreDrill.cadence}`,
    `Restore command: ${report.restoreDrill.command}`,
    `OCR scheduler: ${report.ocrScheduler.command}`,
    `OCR daemon: ${report.ocrScheduler.daemonCommand}`,
    `OCR Docker: ${report.ocrScheduler.dockerCommand}`,
    `Payment ledger: ${report.paymentLedgerHandoff.status} ${report.paymentLedgerHandoff.schemaVersion}`,
    `Payment export: ${report.paymentLedgerHandoff.exportCommand}`,
    `Env handoff: ${report.betaEnvHandoff.command}`
  ].join("\n");
}

export async function writeOpsRunbookReport(options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_REPORT_PATH);
  const report = buildOpsRunbookReport(options);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return {
    outputPath,
    report
  };
}

function reportOutputPathFromArgs(args) {
  const explicit = args.find((arg) => arg.startsWith("--report-path="));
  if (!explicit) return args.includes("--write-report") ? DEFAULT_REPORT_PATH : undefined;
  const [, outputPath] = explicit.split("=", 2);
  return outputPath?.trim() || DEFAULT_REPORT_PATH;
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const allowIncomplete = args.includes("--allow-incomplete");
  const outputPath = reportOutputPathFromArgs(args);
  const report = buildOpsRunbookReport();
  const written = outputPath ? await writeOpsRunbookReport({ outputPath }) : undefined;

  if (json) {
    console.log(JSON.stringify({
      ...report,
      ...(written ? { reportPath: written.outputPath } : {})
    }, null, 2));
  } else {
    const lines = [formatOpsRunbookReport(report)];
    if (written) lines.push(`Runbook written: ${written.outputPath}`);
    console.log(lines.join("\n"));
  }

  if (!allowIncomplete && report.status !== "ready-for-ops-wiring") {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "ops runbook failed");
    process.exitCode = 1;
  });
}
