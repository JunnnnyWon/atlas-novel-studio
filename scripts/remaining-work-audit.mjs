import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_OUTPUT_PATH = "../docs/superpowers/specs/assets/qa/remaining-work-audit-latest.json";
const DEFAULT_ARTIFACTS = {
  betaReadiness: "../docs/superpowers/specs/assets/qa/beta-readiness-latest.json",
  betaEnvHandoff: "../docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json",
  deepseekLiveQa: "../docs/superpowers/specs/assets/qa/deepseek-live-qa-latest.json",
  modelCalibration: "../docs/superpowers/specs/assets/qa/model-calibration-latest.json",
  opsRunbook: "../docs/superpowers/specs/assets/qa/ops-runbook-latest.json",
  restoreDrill: "../docs/superpowers/specs/assets/qa/restore-drill-latest.json"
};

function item(id, title, status, evidence = {}) {
  return {
    id,
    title,
    status,
    evidence
  };
}

function productionRequirement(betaReadiness, id) {
  return betaReadiness?.externalGates?.production?.requirements?.find((requirement) => requirement.id === id);
}

function requirementStatus(betaReadiness, id) {
  return productionRequirement(betaReadiness, id)?.status === "pass" ? "complete" : "blocked";
}

function missingForRequirement(betaReadiness, id) {
  const requirement = productionRequirement(betaReadiness, id);
  return requirement?.missingEnv ?? requirement?.invalidEnv ?? [];
}

function gateStatus(gate) {
  return gate?.status === "ready" ? "complete" : "blocked";
}

function localGatesComplete(betaReadiness) {
  const summary = betaReadiness?.localGateSummary;
  return Boolean(summary && summary.total > 0 && summary.failed === 0 && summary.passed === summary.total);
}

function completedItemsFor({ betaReadiness, deepseekLiveQa, modelCalibration, opsRunbook, restoreDrill }) {
  const completed = [];
  if (localGatesComplete(betaReadiness)) {
    completed.push(item("local-gates", "Tests, lint, and build", "complete", betaReadiness.localGateSummary));
  }
  if (betaReadiness?.status === "not-ready" && betaReadiness?.mode === "preflight") {
    completed.push(item("beta-readiness-preflight", "Beta readiness preflight evidence", "complete", {
      status: betaReadiness.status,
      mode: betaReadiness.mode
    }));
  }
  if (gateStatus(betaReadiness?.externalGates?.deepseek) === "complete" || deepseekLiveQa?.status === "ready") {
    completed.push(item("deepseek-live-qa", "DeepSeek live QA", "complete", {
      status: deepseekLiveQa?.status ?? betaReadiness?.externalGates?.deepseek?.status
    }));
  }
  if (modelCalibration?.status === "ready") {
    completed.push(item("model-calibration", "Model calibration", "complete", { status: modelCalibration.status }));
  }
  if (opsRunbook?.ocrScheduler?.dockerCommand === "npm run ops:ocr-scheduler:docker") {
    completed.push(item("ocr-scheduler-docker", "Docker/local OCR scheduler wiring", "complete", {
      command: opsRunbook.ocrScheduler.dockerCommand
    }));
  }
  if (restoreDrill?.status === "ready") {
    completed.push(item("restore-drill-live", "Restore drill live verification", "complete", { status: restoreDrill.status }));
  }
  return completed;
}

function remainingItemsFor(betaReadiness) {
  if (betaReadiness?.status === "ready" && betaReadiness?.mode === "live") return [];
  const remaining = [];
  for (const id of ["managed-postgres-pgvector", "r2-source-assets", "deployment-smoke", "restore-drill"]) {
    if (requirementStatus(betaReadiness, id) !== "complete") {
      remaining.push(item(id, id, "blocked", {
        missingEnv: missingForRequirement(betaReadiness, id)
      }));
    }
  }
  remaining.push(item("beta-readiness-live", "Final live beta readiness evidence", "blocked", {
    requiredCommand: "npm run qa:beta:evidence"
  }));
  return remaining;
}

function statusFor(completionReady, localComplete) {
  if (completionReady) return "ready";
  return localComplete ? "awaiting-external-input" : "needs-local-work";
}

export function buildRemainingWorkAuditReport(options = {}) {
  const betaReadiness = options.betaReadiness ?? {};
  const betaEnvHandoff = options.betaEnvHandoff ?? betaReadiness.environmentHandoff ?? {};
  const completedItems = completedItemsFor(options);
  const remainingItems = remainingItemsFor(betaReadiness);
  const completionReady = betaReadiness.status === "ready" && betaReadiness.mode === "live" && remainingItems.length === 0;
  const localComplete = localGatesComplete(betaReadiness);
  return {
    schemaVersion: "atlas.remaining_work_audit.v1",
    generatedAt: (options.now?.() ?? new Date()).toISOString(),
    productScope: "genre-general web novel creation workspace",
    status: statusFor(completionReady, localComplete),
    completionReady,
    localGateSummary: betaReadiness.localGateSummary ?? { total: 0, passed: 0, failed: 0 },
    environmentHandoff: {
      status: betaEnvHandoff.status ?? "unknown",
      requiredGroups: (betaEnvHandoff.requiredGroups ?? []).map((group) => ({
        id: group.id,
        status: group.status,
        missing: group.missing ?? []
      }))
    },
    completedItems,
    remainingItems,
    nextCommands: [
      "npm run ops:env-handoff:report",
      "npm run qa:deepseek:evidence",
      "npm run db:migrate:managed:plan",
      "npm run db:migrate:managed",
      "npm run qa:production:evidence",
      "npm run qa:beta:evidence"
    ],
    redactionPolicy: {
      sensitiveValuesIncluded: false,
      rawDatabaseUrlIncluded: false,
      rawPromptIncluded: false,
      rawManuscriptIncluded: false
    }
  };
}

export function formatRemainingWorkAuditReport(report) {
  return [
    `Atlas remaining work audit: ${report.status}`,
    `Completed: ${report.completedItems.map((entry) => entry.id).join(", ") || "none"}`,
    `Remaining: ${report.remainingItems.map((entry) => entry.id).join(", ") || "none"}`
  ].join("\n");
}

async function readJsonIfExists(path) {
  if (!path) return undefined;
  try {
    return JSON.parse(await readFile(resolve(path), "utf8"));
  } catch {
    return undefined;
  }
}

async function readDefaultArtifacts() {
  const entries = await Promise.all(Object.entries(DEFAULT_ARTIFACTS).map(async ([key, path]) => [key, await readJsonIfExists(path)]));
  return Object.fromEntries(entries);
}

export async function writeRemainingWorkAuditReport(options = {}) {
  const artifacts = options.betaReadiness
    ? options
    : await readDefaultArtifacts();
  const report = buildRemainingWorkAuditReport({
    ...artifacts,
    now: options.now
  });
  const outputPath = resolve(options.outputPath ?? DEFAULT_OUTPUT_PATH);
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
  const outputPath = outputPathFromArgs(args);
  const written = outputPath ? await writeRemainingWorkAuditReport({ outputPath }) : undefined;
  const report = written?.report ?? buildRemainingWorkAuditReport(await readDefaultArtifacts());
  if (args.includes("--json")) {
    console.log(JSON.stringify({
      ...report,
      ...(written ? { reportPath: written.outputPath } : {})
    }, null, 2));
  } else {
    const lines = [formatRemainingWorkAuditReport(report)];
    if (written) lines.push(`Audit written: ${written.outputPath}`);
    console.log(lines.join("\n"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "remaining work audit failed");
    process.exitCode = 1;
  });
}
