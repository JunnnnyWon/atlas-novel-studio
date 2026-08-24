import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRemainingWorkAuditReport,
  formatRemainingWorkAuditReport,
  writeRemainingWorkAuditReport
} from "./remaining-work-audit.mjs";

const preflightBetaReadiness = {
  schemaVersion: "atlas.beta_readiness.v1",
  status: "not-ready",
  mode: "preflight",
  localGateSummary: { total: 3, passed: 3, failed: 0 },
  externalGates: {
    status: "not-ready",
    deepseek: { status: "ready" },
    glm: { status: "not-ready" },
    production: {
      status: "not-ready",
      requirements: [
        { id: "glm-provider-qa", status: "blocked", missingEnv: ["ZAI_API_KEY or GLM_API_KEY"] },
        { id: "managed-postgres-pgvector", status: "blocked", missingEnv: ["DATABASE_URL"] },
        { id: "r2-source-assets", status: "blocked", missingEnv: ["ATLAS_OBJECT_STORAGE_BUCKET"] },
        { id: "deployment-smoke", status: "blocked", missingEnv: ["ATLAS_DEPLOYMENT_URL"] },
        { id: "restore-drill", status: "blocked", missingEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"] }
      ]
    }
  },
  environmentHandoff: {
    status: "needs-operator-input",
    requiredGroups: [
      { id: "provider-keys", status: "missing", missing: ["ZAI_API_KEY or GLM_API_KEY"] },
      { id: "managed-postgres-pgvector", status: "missing", missing: ["DATABASE_URL"] },
      { id: "r2-source-assets", status: "missing", missing: ["ATLAS_OBJECT_STORAGE_BUCKET"] },
      { id: "deployment-urls", status: "missing", missing: ["ATLAS_DEPLOYMENT_URL"] }
    ]
  }
};

const readyBetaReadiness = {
  schemaVersion: "atlas.beta_readiness.v1",
  status: "ready",
  mode: "live",
  localGateSummary: { total: 3, passed: 3, failed: 0 },
  externalGates: {
    status: "ready",
    deepseek: { status: "ready" },
    glm: { status: "ready" },
    production: {
      status: "ready",
      requirements: [
        { id: "managed-postgres-pgvector", status: "pass" },
        { id: "r2-source-assets", status: "pass" },
        { id: "deployment-smoke", status: "pass" },
        { id: "restore-drill", status: "pass" }
      ]
    }
  },
  environmentHandoff: {
    status: "ready-for-live-gates",
    requiredGroups: []
  }
};

describe("remaining work audit", () => {
  it("summarizes local completion and external blockers from beta readiness evidence", () => {
    const report = buildRemainingWorkAuditReport({
      now: () => new Date("2026-07-06T00:00:00.000Z"),
      betaReadiness: preflightBetaReadiness,
      deepseekLiveQa: { status: "ready" },
      modelCalibration: { status: "needs-provider-input" },
      restoreDrill: { status: "not-ready" },
      opsRunbook: {
        status: "needs-operator-input",
        ocrScheduler: {
          dockerCommand: "npm run ops:ocr-scheduler:docker"
        }
      }
    });

    expect(report).toMatchObject({
      schemaVersion: "atlas.remaining_work_audit.v1",
      status: "awaiting-external-input",
      completionReady: false,
      localGateSummary: {
        total: 3,
        passed: 3,
        failed: 0
      }
    });
    expect(report.completedItems.map((item) => item.id)).toEqual(expect.arrayContaining([
      "local-gates",
      "deepseek-live-qa",
      "beta-readiness-preflight",
      "ocr-scheduler-docker"
    ]));
    expect(report.remainingItems.map((item) => item.id)).toEqual([
      "managed-postgres-pgvector",
      "r2-source-assets",
      "deployment-smoke",
      "restore-drill",
      "beta-readiness-live"
    ]);
    expect(JSON.stringify(report)).not.toContain("DATABASE_URL=postgresql://secret");
  });

  it("marks the roadmap ready only when the live beta gate is ready", () => {
    const report = buildRemainingWorkAuditReport({
      betaReadiness: readyBetaReadiness,
      deepseekLiveQa: { status: "ready" },
      modelCalibration: { status: "ready" },
      restoreDrill: { status: "ready" }
    });

    expect(report.status).toBe("ready");
    expect(report.completionReady).toBe(true);
    expect(report.remainingItems).toEqual([]);
  });

  it("formats a concise operator summary", () => {
    const report = buildRemainingWorkAuditReport({ betaReadiness: preflightBetaReadiness });
    const text = formatRemainingWorkAuditReport(report);

    expect(text).toContain("Atlas remaining work audit: awaiting-external-input");
    expect(text).toContain("Completed: local-gates");
    expect(text).toContain("Remaining: managed-postgres-pgvector");
  });

  it("writes a redacted remaining-work audit artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-remaining-work-audit-"));
    try {
      const outputPath = join(root, "remaining-work-audit.json");
      const { report } = await writeRemainingWorkAuditReport({
        outputPath,
        betaReadiness: preflightBetaReadiness,
        now: () => new Date("2026-07-06T00:00:00.000Z")
      });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(report.schemaVersion).toBe("atlas.remaining_work_audit.v1");
      expect(written.status).toBe("awaiting-external-input");
      expect(JSON.stringify(written)).not.toContain("secret");
      expect(JSON.stringify(written)).not.toContain("postgresql://");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("exposes a package command for the roadmap audit", async () => {
    const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

    expect(packageJson.scripts["ops:remaining-work:audit"]).toBe(
      "set -a; [ ! -f ../env ] || . ../env; [ ! -f env ] || . ./env; set +a; node scripts/remaining-work-audit.mjs --json --write-report"
    );
  });
});
