import { pathToFileURL } from "node:url";

const DEFAULT_BASE_URL = "http://localhost:3000";
const DEFAULT_TENANT = "default";
const DEFAULT_WORKSPACE = "demo";
const DEFAULT_MAX_CYCLES = 1;

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function argValue(args, key) {
  const prefix = `--${key}=`;
  const explicit = args.find((arg) => arg.startsWith(prefix));
  return explicit ? explicit.slice(prefix.length).trim() : undefined;
}

function positiveInteger(raw, fallback) {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeBaseUrl(raw) {
  const base = raw?.trim() || DEFAULT_BASE_URL;
  return base.replace(/\/+$/g, "");
}

function endpoint(baseUrl, path) {
  return `${normalizeBaseUrl(baseUrl)}${path}`;
}

function atlasHeaders(config) {
  const headers = {
    "Content-Type": "application/json",
    "X-Atlas-Tenant": config.tenantId,
    "X-Atlas-Workspace": config.workspaceId
  };
  if (config.betaToken) {
    headers.Authorization = `Bearer ${config.betaToken}`;
  }
  return headers;
}

async function readJsonResponse(response, label) {
  if (!response.ok) {
    throw new Error(`${label} failed with HTTP ${response.status}`);
  }
  return response.json();
}

async function fetchJobs(config) {
  const response = await config.fetcher(endpoint(config.baseUrl, "/api/ingestion/jobs"), {
    method: "GET",
    headers: atlasHeaders(config)
  });
  return readJsonResponse(response, "OCR jobs poll");
}

async function runWorker(config) {
  const response = await config.fetcher(endpoint(config.baseUrl, "/api/ingestion/worker"), {
    method: "POST",
    headers: atlasHeaders(config)
  });
  return readJsonResponse(response, "OCR worker run");
}

function alertPayload(config, ops) {
  return {
    eventType: "atlas.ocr_ingestion.alert",
    generatedAt: new Date().toISOString(),
    status: ops.alerting?.status ?? "attention",
    tenantId: config.tenantId,
    workspaceId: config.workspaceId,
    alerts: (ops.alerting?.alerts ?? []).map((alert) => ({
      id: alert.id,
      severity: alert.severity,
      message: alert.message,
      jobIds: alert.jobIds ?? []
    }))
  };
}

async function deliverAlerts(config, ops) {
  if (!config.alertWebhookUrl || ops?.alerting?.status !== "attention") {
    return undefined;
  }
  const response = await config.fetcher(config.alertWebhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(alertPayload(config, ops))
  });
  if (!response.ok) {
    throw new Error(`OCR alert webhook failed with HTTP ${response.status}`);
  }
  return {
    status: "sent",
    alertCount: ops.alerting?.alerts?.length ?? 0
  };
}

function stoppedStatus(ops) {
  const scheduler = ops?.scheduler ?? {};
  if (Number(scheduler.runnable ?? 0) > 0 && Number(scheduler.availableSlots ?? 0) <= 0) {
    return "busy";
  }
  if (ops?.alerting?.status === "attention") {
    return "attention";
  }
  return "drained";
}

export function buildOcrWorkerRunnerConfig(options = {}) {
  const env = options.env ?? process.env;
  const args = options.args ?? process.argv.slice(2);
  const json = args.includes("--json");
  return {
    baseUrl: normalizeBaseUrl(
      argValue(args, "base-url") ??
      value(env, "ATLAS_E2E_BASE_URL") ??
      value(env, "ATLAS_DEPLOYMENT_URL") ??
      value(env, "ATLAS_OCR_WORKER_BASE_URL")
    ),
    tenantId: argValue(args, "tenant") ?? value(env, "ATLAS_E2E_TENANT") ?? DEFAULT_TENANT,
    workspaceId: argValue(args, "workspace") ?? value(env, "ATLAS_E2E_WORKSPACE") ?? DEFAULT_WORKSPACE,
    betaToken: argValue(args, "beta-token") ?? value(env, "ATLAS_E2E_BETA_TOKEN") ?? value(env, "ATLAS_BETA_ACCESS_TOKEN"),
    alertWebhookUrl: argValue(args, "alert-webhook") ?? value(env, "ATLAS_OCR_ALERT_WEBHOOK_URL"),
    maxCycles: positiveInteger(argValue(args, "max-cycles") ?? value(env, "ATLAS_OCR_WORKER_MAX_CYCLES"), DEFAULT_MAX_CYCLES),
    json,
    fetcher: options.fetcher ?? fetch
  };
}

export async function runOcrWorkerCycle(options = {}) {
  const config = {
    ...buildOcrWorkerRunnerConfig(options),
    ...options
  };
  const workerResults = [];
  let finalOps;
  let alertDelivery;

  for (let cycle = 0; cycle < config.maxCycles; cycle += 1) {
    const jobsPayload = await fetchJobs(config);
    finalOps = jobsPayload.ops;
    alertDelivery = await deliverAlerts(config, finalOps);
    if (!finalOps?.scheduler?.shouldRun) {
      return {
        status: stoppedStatus(finalOps),
        workerRuns: workerResults.length,
        workerResults,
        finalOps,
        alertDelivery
      };
    }

    const workerPayload = await runWorker(config);
    workerResults.push({
      status: workerPayload.status,
      jobId: workerPayload.job?.id,
      jobStatus: workerPayload.job?.status
    });
    if (workerPayload.status === "busy") {
      return {
        status: "busy",
        workerRuns: workerResults.length,
        workerResults,
        finalOps: workerPayload.ops ?? finalOps,
        alertDelivery
      };
    }
  }

  const jobsPayload = await fetchJobs(config);
  finalOps = jobsPayload.ops;
  alertDelivery = await deliverAlerts(config, finalOps) ?? alertDelivery;
  return {
    status: finalOps?.scheduler?.shouldRun ? "max-cycles-reached" : stoppedStatus(finalOps),
    workerRuns: workerResults.length,
    workerResults,
    finalOps,
    alertDelivery
  };
}

export function formatOcrWorkerRunnerReport(report) {
  const throughput = report.finalOps?.throughput;
  const lines = [
    `Atlas OCR worker runner: ${report.status}`,
    `Worker runs: ${report.workerRuns}`,
    `Runnable: ${report.finalOps?.scheduler?.runnable ?? 0}`,
    `Available slots: ${report.finalOps?.scheduler?.availableSlots ?? 0}`
  ];
  if (throughput) {
    lines.push(
      `Estimated drain cycles: ${throughput.estimatedDrainCycles}`,
      `Recommended concurrency: ${throughput.recommendedConcurrency}`,
      `Throughput recommendation: ${throughput.recommendation}`
    );
  }
  for (const alert of report.finalOps?.alerting?.alerts ?? []) {
    lines.push(`Alert: ${alert.severity} ${alert.id} (${(alert.jobIds ?? []).join(", ")})`);
  }
  return lines.join("\n");
}

async function main() {
  const config = buildOcrWorkerRunnerConfig();
  const report = await runOcrWorkerCycle(config);
  if (config.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatOcrWorkerRunnerReport(report));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "OCR worker runner failed");
    process.exitCode = 1;
  });
}
