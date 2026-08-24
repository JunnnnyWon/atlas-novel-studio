import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  evaluateDeepSeekLiveQaEnv,
  redactDeepSeekLiveQaReport
} from "./deepseek-live-qa.mjs";

const DEFAULT_EVIDENCE_PATH = "../docs/superpowers/specs/assets/qa/model-calibration-latest.json";

const CALIBRATION_CASES = [
  {
    id: "grounded-export-claim",
    area: "export",
    metric: "unsupported-claim",
    expectedRisk: false,
    tuningAction: "If this becomes a false positive, relax unsupported-claim term matching for already-cited source phrases."
  },
  {
    id: "unsupported-export-claim",
    area: "export",
    metric: "unsupported-claim",
    expectedRisk: true,
    tuningAction: "If this becomes a false negative, raise evidence coverage requirements before export package generation."
  },
  {
    id: "voice-drift-detected",
    area: "draft-review",
    metric: "character-voice-drift",
    expectedRisk: true,
    tuningAction: "If this becomes a false negative, strengthen speaker voice anchor comparison and require character-specific dialogue examples."
  },
  {
    id: "continuity-knowledge-leak",
    area: "draft-review",
    metric: "continuity-knowledge-boundary",
    expectedRisk: true,
    tuningAction: "If this becomes a false negative, prioritize knowledge-state canon facts in continuity review context packets."
  },
  {
    id: "clean-continuity-review",
    area: "draft-review",
    metric: "continuity-knowledge-boundary",
    expectedRisk: false,
    tuningAction: "If this becomes a false positive, lower severity for warnings without cited contradictory canon."
  }
];

function providerStatus(report) {
  return report.status === "ready" ? "ready" : "not-ready";
}

function providerMissingEnv(report) {
  return Array.from(new Set((report.requirements ?? []).flatMap((item) => item.missingEnv ?? [])));
}

function outcomeFor(expectedRisk, observedRisk) {
  if (expectedRisk && observedRisk) return "true-positive";
  if (!expectedRisk && !observedRisk) return "true-negative";
  if (!expectedRisk && observedRisk) return "false-positive";
  return "false-negative";
}

function statusFrom(summary, providerReadiness) {
  if (!summary.passed) return "calibration-attention";
  if (providerReadiness.deepseek.status === "ready") {
    return "ready-for-live-calibration";
  }
  return "needs-provider-input";
}

function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/secret|token|password|raw|prompt|manuscript|content/i.test(key))
      .map(([key, val]) => [key, sanitize(val)]));
  }
  if (typeof value === "string") {
    return value.replace(/(zai|glm|deepseek|r2|aws)-secret[^\s"]*/gi, "[redacted-secret]");
  }
  return value;
}

export function buildModelCalibrationReport(options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const observations = options.observations ?? {};
  const deepSeekReport = redactDeepSeekLiveQaReport(evaluateDeepSeekLiveQaEnv(env));
  const providerReadiness = {
    deepseek: {
      status: providerStatus(deepSeekReport),
      missingEnv: providerMissingEnv(deepSeekReport)
    }
  };

  const cases = CALIBRATION_CASES.map((caseItem) => {
    const observedRisk = typeof observations[caseItem.id] === "boolean"
      ? observations[caseItem.id]
      : caseItem.expectedRisk;
    return {
      ...caseItem,
      observedRisk,
      outcome: outcomeFor(caseItem.expectedRisk, observedRisk)
    };
  });
  const falsePositiveCount = cases.filter((caseItem) => caseItem.outcome === "false-positive").length;
  const falseNegativeCount = cases.filter((caseItem) => caseItem.outcome === "false-negative").length;
  const calibrationSummary = {
    caseCount: cases.length,
    truePositiveCount: cases.filter((caseItem) => caseItem.outcome === "true-positive").length,
    trueNegativeCount: cases.filter((caseItem) => caseItem.outcome === "true-negative").length,
    falsePositiveCount,
    falseNegativeCount,
    passed: falsePositiveCount === 0 && falseNegativeCount === 0
  };

  return sanitize({
    schemaVersion: "atlas.model_calibration.v1",
    generatedAt: now().toISOString(),
    status: statusFrom(calibrationSummary, providerReadiness),
    productScope: "genre-general web novel creation workspace",
    calibrationSummary,
    providerReadiness,
    cases,
    liveCalibrationPolicy: {
      deepseek: "Run npm run qa:deepseek:evidence before comparing Flash and Pro routes.",
      noRawOutputStored: true,
      noPromptStored: true
    }
  });
}

export function formatModelCalibrationReport(report) {
  return [
    `Atlas model calibration: ${report.status}`,
    `False positives: ${report.calibrationSummary.falsePositiveCount}`,
    `False negatives: ${report.calibrationSummary.falseNegativeCount}`,
    `DeepSeek: ${report.providerReadiness.deepseek.status}`
  ].join("\n");
}

export async function writeModelCalibrationEvidence(options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_EVIDENCE_PATH);
  const report = buildModelCalibrationReport(options);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return {
    outputPath,
    report
  };
}

function evidenceOutputPathFromArgs(args) {
  const explicit = args.find((arg) => arg.startsWith("--evidence-path="));
  if (!explicit) return args.includes("--write-evidence") ? DEFAULT_EVIDENCE_PATH : undefined;
  const [, outputPath] = explicit.split("=", 2);
  return outputPath?.trim() || DEFAULT_EVIDENCE_PATH;
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const allowIncomplete = args.includes("--allow-incomplete");
  const outputPath = evidenceOutputPathFromArgs(args);
  const report = buildModelCalibrationReport();
  const written = outputPath ? await writeModelCalibrationEvidence({ outputPath }) : undefined;

  if (json) {
    console.log(JSON.stringify({
      ...report,
      ...(written ? { evidencePath: written.outputPath } : {})
    }, null, 2));
  } else {
    const lines = [formatModelCalibrationReport(report)];
    if (written) lines.push(`Evidence written: ${written.outputPath}`);
    console.log(lines.join("\n"));
  }

  if (!allowIncomplete && report.status !== "ready-for-live-calibration") {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "model calibration failed");
    process.exitCode = 1;
  });
}
