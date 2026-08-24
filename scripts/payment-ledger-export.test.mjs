import { describe, expect, it } from "vitest";
import {
  buildPaymentLedgerExportConfig,
  formatPaymentLedgerExportReport,
  runPaymentLedgerExport
} from "./payment-ledger-export.mjs";

const sampleLedger = {
  schemaVersion: "atlas.payment_ledger.v1",
  generatedAt: "2026-07-06T00:00:00.000Z",
  tenantId: "writer-a",
  workspaceId: "novel-1",
  periodStartedAt: "2026-07-01T00:00:00.000Z",
  periodEndedAt: "2026-07-31T23:59:59.000Z",
  currency: "USD",
  subtotalUsd: 0.07,
  totalUsd: 0.07,
  runCount: 3,
  fallbackRunCount: 1,
  failedAttemptCount: 0,
  invoiceReady: true,
  lineItems: [{
    id: "usage-glm-glm-5-2",
    description: "Atlas model usage: glm/glm-5.2",
    provider: "glm",
    model: "glm-5.2",
    quantity: 3,
    unit: "model_run",
    amountUsd: 0.07,
    averageCostUsd: 0.02333333
  }],
  policy: {
    rawPromptsStored: false,
    rawManuscriptStored: false,
    contactEmailStored: false,
    secretValuesStored: false
  }
};

describe("payment ledger export", () => {
  it("builds config from env and CLI args without printing secrets", () => {
    const config = buildPaymentLedgerExportConfig({
      env: {
        ATLAS_DEPLOYMENT_URL: "https://atlas.example.com",
        ATLAS_PAYMENT_LEDGER_WEBHOOK_URL: "https://billing.example.com/atlas",
        ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN: "billing-secret",
        ATLAS_E2E_TENANT: "writer-a",
        ATLAS_E2E_WORKSPACE: "novel-1",
        ATLAS_BETA_ACCESS_TOKEN: "beta-secret"
      },
      args: ["--json"]
    });

    expect(config).toMatchObject({
      baseUrl: "https://atlas.example.com",
      webhookUrl: "https://billing.example.com/atlas",
      webhookToken: "billing-secret",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      betaToken: "beta-secret",
      json: true
    });
  });

  it("fetches /api/ops and posts only the redacted atlas.payment_ledger.v1 payload", async () => {
    const calls = [];
    const fetcher = async (url, init = {}) => {
      calls.push({
        url: String(url),
        method: init.method ?? "GET",
        headers: init.headers,
        body: init.body
      });
      if (String(url) === "https://atlas.example.com/api/ops") {
        return Response.json({
          billing: {
            paymentLedger: sampleLedger
          },
          promptMessages: ["프롬프트가 외부로 나가면 안 된다"],
          manuscriptText: "원문이 외부로 나가면 안 된다",
          contactEmail: "writer@example.com"
        });
      }
      return Response.json({ ok: true, externalId: "invoice-123" });
    };

    const report = await runPaymentLedgerExport({
      baseUrl: "https://atlas.example.com",
      webhookUrl: "https://billing.example.com/atlas",
      webhookToken: "billing-secret",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      betaToken: "beta-secret",
      fetcher
    });
    const webhookBody = JSON.parse(calls[1].body);

    expect(report).toMatchObject({
      status: "sent",
      ledger: {
        schemaVersion: "atlas.payment_ledger.v1",
        lineItemCount: 1,
        totalUsd: 0.07,
        invoiceReady: true
      },
      delivery: {
        status: "sent",
        externalId: "invoice-123"
      }
    });
    expect(calls.map((call) => [call.method, call.url])).toEqual([
      ["GET", "https://atlas.example.com/api/ops"],
      ["POST", "https://billing.example.com/atlas"]
    ]);
    expect(calls[0].headers.Authorization).toBe("Bearer beta-secret");
    expect(calls[1].headers.Authorization).toBe("Bearer billing-secret");
    expect(webhookBody).toEqual({
      eventType: "atlas.payment_ledger.exported",
      ledger: sampleLedger
    });
    expect(JSON.stringify(webhookBody)).not.toContain("프롬프트");
    expect(JSON.stringify(webhookBody)).not.toContain("원문");
    expect(JSON.stringify(webhookBody)).not.toContain("writer@example.com");
    expect(JSON.stringify(report)).not.toContain("billing-secret");
    expect(JSON.stringify(report)).not.toContain("beta-secret");
  });

  it("returns not-ready when no webhook URL is configured", async () => {
    const report = await runPaymentLedgerExport({
      baseUrl: "https://atlas.example.com",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      fetcher: async () => {
        throw new Error("fetch should not run without webhook");
      }
    });

    expect(report).toMatchObject({
      status: "not-ready",
      missingEnv: ["ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"]
    });
  });

  it("formats a redacted operator summary", () => {
    const text = formatPaymentLedgerExportReport({
      status: "sent",
      ledger: {
        schemaVersion: "atlas.payment_ledger.v1",
        lineItemCount: 2,
        totalUsd: 0.1,
        invoiceReady: true
      },
      delivery: {
        status: "sent",
        externalId: "invoice-123"
      }
    });

    expect(text).toContain("Atlas payment ledger export: sent");
    expect(text).toContain("atlas.payment_ledger.v1");
    expect(text).toContain("line items: 2");
    expect(text).not.toContain("secret");
  });
});
