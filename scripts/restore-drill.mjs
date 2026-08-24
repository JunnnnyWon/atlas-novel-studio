import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const DEFAULT_EVIDENCE_PATH = "../docs/superpowers/specs/assets/qa/restore-drill-latest.json";

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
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

function productionUrl(env) {
  return normalizedUrl(value(env, "ATLAS_E2E_BASE_URL") ?? value(env, "ATLAS_DEPLOYMENT_URL"));
}

function restoreUrl(env) {
  return normalizedUrl(value(env, "ATLAS_RESTORE_DRILL_BASE_URL"));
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

function statusFromItems(items) {
  return items.every((item) => item.status === "pass") ? "ready" : "not-ready";
}

function sanitize(valueToSanitize) {
  if (Array.isArray(valueToSanitize)) {
    return valueToSanitize.map(sanitize);
  }
  if (valueToSanitize && typeof valueToSanitize === "object") {
    return Object.fromEntries(Object.entries(valueToSanitize)
      .filter(([key]) => !/secret|token|password|raw|prompt|manuscript/i.test(key))
      .map(([key, val]) => [key, sanitize(val)]));
  }
  if (typeof valueToSanitize === "string") {
    return valueToSanitize
      .replace(/raw manuscript text/gi, "[redacted-text]")
      .replace(/(bearer\s+)?[a-z0-9_-]*secret[a-z0-9_-]*/gi, "[redacted-secret]");
  }
  return valueToSanitize;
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

async function verifyRestoreReady(url, fetcher) {
  const payload = await readJsonResponse(await fetcher(`${url}/api/ready`), "restore /api/ready");
  if (payload.status && payload.status !== "ready") {
    throw new Error(`restore /api/ready status is ${payload.status}`);
  }
  return {
    id: "restore-ready",
    status: "pass",
    evidence: {
      readyStatus: payload.status ?? "ready"
    }
  };
}

async function runRestoreSmoke(url, runCommand, env) {
  await runCommand("npm", ["run", "e2e:smoke"], {
    env: {
      ...process.env,
      ...env,
      ATLAS_E2E_BASE_URL: url
    }
  });
  return {
    id: "restore-e2e-smoke",
    status: "pass",
    evidence: {
      command: "npm run e2e:smoke",
      baseUrl: url
    }
  };
}

export function evaluateRestoreDrillEnv(env = process.env, options = {}) {
  const now = options.now ?? (() => new Date());
  const prod = productionUrl(env);
  const restore = restoreUrl(env);
  const requirements = [
    requirement(
      "production-url",
      prod ? "pass" : "blocked",
      prod ? "Production deployment URL is configured" : "Production deployment URL is required to prove restore is distinct",
      prod ? {} : { missingEnv: ["ATLAS_E2E_BASE_URL or ATLAS_DEPLOYMENT_URL"] }
    ),
    requirement(
      "restore-url",
      restore ? "pass" : "blocked",
      restore ? "Restore deployment URL is configured" : "Restore deployment URL is required for monthly restore drill",
      restore ? {} : { missingEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"] }
    )
  ];
  if (prod && restore) {
    requirements.push(requirement(
      "restore-distinct",
      prod !== restore ? "pass" : "blocked",
      prod !== restore
        ? "Restore deployment is distinct from production"
        : "Restore-drill URL must be distinct from production deployment URL",
      prod !== restore ? {} : { invalidEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"] }
    ));
  }
  return {
    schemaVersion: "atlas.restore_drill.v1",
    status: statusFromItems(requirements),
    mode: "preflight",
    generatedAt: now().toISOString(),
    productionUrl: prod,
    restoreUrl: restore,
    requirements
  };
}

export async function runLiveRestoreDrill(options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const fetcher = options.fetcher ?? fetch;
  const runCommand = options.runCommand ?? ((command, args, commandOptions) => execFileAsync(command, args, {
    env: commandOptions.env,
    maxBuffer: 10 * 1024 * 1024
  }));
  const preflight = evaluateRestoreDrillEnv(env, { now });
  if (preflight.status !== "ready") {
    return {
      ...preflight,
      mode: "live"
    };
  }
  const checks = [
    await verifyRestoreReady(preflight.restoreUrl, fetcher),
    await runRestoreSmoke(preflight.restoreUrl, runCommand, env)
  ];
  return {
    schemaVersion: "atlas.restore_drill.v1",
    status: statusFromItems(checks),
    mode: "live",
    generatedAt: now().toISOString(),
    productionUrl: preflight.productionUrl,
    restoreUrl: preflight.restoreUrl,
    checks
  };
}

export function buildRestoreDrillEvidence(report, options = {}) {
  const sanitized = sanitize(report);
  return {
    schemaVersion: "atlas.restore_drill.v1",
    generatedAt: (options.generatedAt?.() ?? new Date()).toISOString(),
    reportGeneratedAt: sanitized.generatedAt,
    status: sanitized.status,
    mode: sanitized.mode,
    productionUrl: sanitized.productionUrl,
    restoreUrl: sanitized.restoreUrl,
    requirements: sanitized.requirements ?? [],
    checks: sanitized.checks ?? [],
    auditTelemetry: {
      eventType: "restore.drill",
      status: sanitized.status,
      mode: sanitized.mode,
      requirementCount: sanitized.requirements?.length ?? 0,
      checkCount: sanitized.checks?.length ?? 0
    }
  };
}

export async function writeRestoreDrillEvidence(report, options = {}) {
  const outputPath = resolve(options.outputPath ?? DEFAULT_EVIDENCE_PATH);
  const evidence = buildRestoreDrillEvidence(report, {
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
  const lines = [`Atlas restore drill: ${report.status} (${report.mode})`];
  for (const item of report.requirements ?? report.checks ?? []) {
    lines.push(`- ${item.status.toUpperCase()} ${item.id}`);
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
  const report = live ? await runLiveRestoreDrill() : evaluateRestoreDrillEnv();
  const writtenEvidence = evidenceOutputPath
    ? await writeRestoreDrillEvidence(report, { outputPath: evidenceOutputPath })
    : undefined;

  if (json) {
    console.log(JSON.stringify(sanitize({
      ...report,
      ...(writtenEvidence ? { evidencePath: writtenEvidence.outputPath } : {})
    }), null, 2));
  } else {
    const lines = [formatTextReport(sanitize(report))];
    if (writtenEvidence) lines.push(`Evidence written: ${writtenEvidence.outputPath}`);
    console.log(lines.join("\n"));
  }

  if (!allowIncomplete && report.status !== "ready") {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(sanitize(error instanceof Error ? error.message : "restore drill failed"));
    process.exitCode = 1;
  });
}
