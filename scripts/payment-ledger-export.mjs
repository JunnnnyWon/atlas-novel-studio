import { pathToFileURL } from "node:url";

const DEFAULT_BASE_URL = "http://localhost:3000";

function value(env, key) {
  return typeof env[key] === "string" && env[key].trim() ? env[key].trim() : undefined;
}

function argValue(args, key) {
  const prefix = `--${key}=`;
  const explicit = args.find((arg) => arg.startsWith(prefix));
  return explicit ? explicit.slice(prefix.length).trim() : undefined;
}

function normalizeBaseUrl(raw) {
  const base = raw?.trim() || DEFAULT_BASE_URL;
  return base.replace(/\/+$/g, "");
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

function summarizeLedger(ledger) {
  return {
    schemaVersion: ledger.schemaVersion,
    lineItemCount: Array.isArray(ledger.lineItems) ? ledger.lineItems.length : 0,
    totalUsd: ledger.totalUsd,
    invoiceReady: ledger.invoiceReady === true
  };
}

function validatePaymentLedger(ledger) {
  if (!ledger || typeof ledger !== "object") {
    throw new Error("/api/ops did not return a payment ledger");
  }
  if (ledger.schemaVersion !== "atlas.payment_ledger.v1") {
    throw new Error("payment ledger schemaVersion must be atlas.payment_ledger.v1");
  }
  if (ledger.currency !== "USD") {
    throw new Error("payment ledger currency must be USD");
  }
  if (!Array.isArray(ledger.lineItems)) {
    throw new Error("payment ledger lineItems must be an array");
  }
  if (ledger.policy?.rawPromptsStored !== false ||
    ledger.policy?.rawManuscriptStored !== false ||
    ledger.policy?.contactEmailStored !== false ||
    ledger.policy?.secretValuesStored !== false) {
    throw new Error("payment ledger redaction policy is not safe for export");
  }
}

export function buildPaymentLedgerExportConfig(options = {}) {
  const env = options.env ?? process.env;
  const args = options.args ?? process.argv.slice(2);
  return {
    baseUrl: normalizeBaseUrl(
      argValue(args, "base-url") ??
      value(env, "ATLAS_E2E_BASE_URL") ??
      value(env, "ATLAS_DEPLOYMENT_URL")
    ),
    webhookUrl: argValue(args, "webhook-url") ?? value(env, "ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"),
    webhookToken: argValue(args, "webhook-token") ?? value(env, "ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN"),
    tenantId: argValue(args, "tenant") ?? value(env, "ATLAS_E2E_TENANT") ?? "default",
    workspaceId: argValue(args, "workspace") ?? value(env, "ATLAS_E2E_WORKSPACE") ?? "demo",
    betaToken: argValue(args, "beta-token") ?? value(env, "ATLAS_E2E_BETA_TOKEN") ?? value(env, "ATLAS_BETA_ACCESS_TOKEN"),
    json: args.includes("--json"),
    fetcher: options.fetcher ?? fetch
  };
}

export async function runPaymentLedgerExport(options = {}) {
  const config = {
    ...buildPaymentLedgerExportConfig(options),
    ...options
  };
  if (!config.webhookUrl) {
    return {
      status: "not-ready",
      missingEnv: ["ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"]
    };
  }

  const ops = await readJsonResponse(await config.fetcher(`${normalizeBaseUrl(config.baseUrl)}/api/ops`, {
    method: "GET",
    headers: atlasHeaders(config)
  }), "/api/ops payment ledger export");
  const ledger = ops.billing?.paymentLedger;
  validatePaymentLedger(ledger);

  const webhookHeaders = {
    "Content-Type": "application/json"
  };
  if (config.webhookToken) {
    webhookHeaders.Authorization = `Bearer ${config.webhookToken}`;
  }

  const delivery = await readJsonResponse(await config.fetcher(config.webhookUrl, {
    method: "POST",
    headers: webhookHeaders,
    body: JSON.stringify({
      eventType: "atlas.payment_ledger.exported",
      ledger
    })
  }), "payment ledger webhook");

  return {
    status: "sent",
    ledger: summarizeLedger(ledger),
    delivery: {
      status: "sent",
      externalId: typeof delivery.externalId === "string" ? delivery.externalId : undefined
    }
  };
}

export function formatPaymentLedgerExportReport(report) {
  if (report.status !== "sent") {
    return `Atlas payment ledger export: ${report.status}`;
  }
  return [
    `Atlas payment ledger export: ${report.status}`,
    `Ledger: ${report.ledger.schemaVersion}`,
    `line items: ${report.ledger.lineItemCount}`,
    `total USD: ${report.ledger.totalUsd}`,
    `invoice ready: ${report.ledger.invoiceReady ? "yes" : "no"}`
  ].join("\n");
}

async function main() {
  const config = buildPaymentLedgerExportConfig();
  const report = await runPaymentLedgerExport(config);
  if (config.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatPaymentLedgerExportReport(report));
  }
  if (report.status !== "sent") {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "payment ledger export failed");
    process.exitCode = 1;
  });
}
