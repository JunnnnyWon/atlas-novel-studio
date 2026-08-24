import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildOpsRunbookReport,
  formatOpsRunbookReport,
  writeOpsRunbookReport
} from "./ops-runbook.mjs";

const completeEnv = {
  ZAI_API_KEY: "zai-secret-value",
  DATABASE_URL: "postgresql://writer:db-secret@db.example.com/atlas",
  ATLAS_RETRIEVAL_MODE: "postgres",
  ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
  ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
  ATLAS_OBJECT_STORAGE_ENDPOINT: "https://account.r2.cloudflarestorage.com",
  AWS_ACCESS_KEY_ID: "r2-key",
  AWS_SECRET_ACCESS_KEY: "r2-secret",
  ATLAS_E2E_BASE_URL: "https://atlas.example.com",
  ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas-restore.example.com",
  ATLAS_BETA_ACCESS_TOKEN: "beta-secret",
  ATLAS_OCR_WORKER_MAX_CYCLES: "3",
  ATLAS_OCR_WORKER_CONCURRENCY: "2",
  ATLAS_OCR_TARGET_DRAIN_CYCLES: "4",
  ATLAS_OCR_ALERT_WEBHOOK_URL: "https://hooks.example.com/atlas-ocr",
  ATLAS_PAYMENT_LEDGER_WEBHOOK_URL: "https://billing.example.com/atlas-ledger",
  ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN: "billing-secret"
};

describe("ops runbook report", () => {
  it("builds a monthly restore drill and OCR scheduler checklist without leaking secrets", () => {
    const report = buildOpsRunbookReport({
      env: completeEnv,
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });
    const serialized = JSON.stringify(report);

    expect(report).toMatchObject({
      schemaVersion: "atlas.ops_runbook.v1",
      generatedAt: "2026-07-06T00:00:00.000Z",
      status: "ready-for-ops-wiring",
      restoreDrill: {
        cadence: "monthly",
        status: "ready",
        productionUrl: "https://atlas.example.com",
        restoreUrl: "https://atlas-restore.example.com",
        mustBeDistinctFromProduction: true,
        command: "npm run ops:restore-drill"
      },
      ocrScheduler: {
        status: "ready-for-hosting-scheduler",
        recommendedCadence: "every 5 minutes",
        command: "npm run ocr:worker:run -- --max-cycles=3 --json",
        daemonCommand: "npm run ocr:scheduler:run -- --interval-ms=300000 --json",
        dockerCommand: "npm run ops:ocr-scheduler:docker",
        targetDrainCycles: 4,
        configuredConcurrency: 2
      },
      paymentLedgerHandoff: {
        status: "webhook-export-ready",
        schemaVersion: "atlas.payment_ledger.v1",
        exportCommand: "npm run ops:payment-ledger:export",
        webhookConfigured: true
      },
      betaEnvHandoff: {
        command: "npm run ops:env-handoff:report",
        artifact: "docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json"
      }
    });
    expect(report.restoreDrill.commands).toContain("npm run qa:production");
    expect(report.restoreDrill.commands).toContain("npm run ops:restore-drill");
    expect(report.restoreDrill.commands).toContain("ATLAS_E2E_BASE_URL=https://atlas-restore.example.com npm run e2e:smoke");
    expect(report.ocrScheduler.requiredEnv).toEqual([
      "ATLAS_DEPLOYMENT_URL or ATLAS_OCR_WORKER_BASE_URL",
      "ATLAS_OCR_WORKER_CONCURRENCY",
      "ATLAS_OCR_TARGET_DRAIN_CYCLES",
      "ATLAS_OCR_SCHEDULER_INTERVAL_MS",
      "ATLAS_OCR_ALERT_WEBHOOK_URL"
    ]);
    expect(report.paymentLedgerHandoff.requiredEnv).toEqual([
      "ATLAS_PAYMENT_LEDGER_WEBHOOK_URL"
    ]);
    expect(report.paymentLedgerHandoff.optionalEnv).toEqual([
      "ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN"
    ]);
    expect(serialized).not.toContain("zai-secret-value");
    expect(serialized).not.toContain("db-secret");
    expect(serialized).not.toContain("r2-secret");
    expect(serialized).not.toContain("beta-secret");
    expect(serialized).not.toContain("billing-secret");
  });

  it("marks restore drill blocked until the restore deployment is distinct from production", () => {
    const report = buildOpsRunbookReport({
      env: {
        ...completeEnv,
        ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas.example.com/"
      },
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });

    expect(report.status).toBe("needs-operator-input");
    expect(report.restoreDrill).toMatchObject({
      status: "blocked",
      blockers: ["ATLAS_RESTORE_DRILL_BASE_URL"]
    });
  });

  it("formats a text runbook summary for operators", () => {
    const report = buildOpsRunbookReport({
      env: completeEnv,
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });
    const text = formatOpsRunbookReport(report);

    expect(text).toContain("Atlas ops runbook: ready-for-ops-wiring");
    expect(text).toContain("Restore drill: ready monthly");
    expect(text).toContain("Restore command: npm run ops:restore-drill");
    expect(text).toContain("OCR scheduler: npm run ocr:worker:run -- --max-cycles=3 --json");
    expect(text).toContain("OCR daemon: npm run ocr:scheduler:run -- --interval-ms=300000 --json");
    expect(text).toContain("OCR Docker: npm run ops:ocr-scheduler:docker");
    expect(text).toContain("Payment ledger: webhook-export-ready atlas.payment_ledger.v1");
    expect(text).toContain("Payment export: npm run ops:payment-ledger:export");
    expect(text).toContain("Env handoff: npm run ops:env-handoff:report");
    expect(text).not.toContain("zai-secret-value");
    expect(text).not.toContain("beta-secret");
    expect(text).not.toContain("billing-secret");
  });

  it("writes a redacted ops runbook artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-ops-runbook-"));
    try {
      const outputPath = join(root, "ops-runbook.json");
      const result = await writeOpsRunbookReport({
        env: completeEnv,
        outputPath,
        now: () => new Date("2026-07-06T00:00:00.000Z")
      });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(result.outputPath).toBe(outputPath);
      expect(written.schemaVersion).toBe("atlas.ops_runbook.v1");
      expect(written.restoreDrill.status).toBe("ready");
      expect(JSON.stringify(written)).not.toContain("r2-secret");
      expect(JSON.stringify(written)).not.toContain("beta-secret");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
