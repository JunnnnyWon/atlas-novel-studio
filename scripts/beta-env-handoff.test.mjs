import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildBetaEnvHandoffReport,
  formatBetaEnvHandoffReport,
  writeBetaEnvHandoffReport
} from "./beta-env-handoff.mjs";

describe("beta env handoff", () => {
  it("builds a redacted handoff for remaining live beta inputs", () => {
    const report = buildBetaEnvHandoffReport({
      env: {
        DEEPSEEK_API_KEY: "deepseek-secret",
        DATABASE_URL: "postgresql://writer:db-secret@db.example.com/atlas",
        ATLAS_RETRIEVAL_MODE: "postgres",
        ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
        ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
        ATLAS_OBJECT_STORAGE_ENDPOINT: "https://account.r2.cloudflarestorage.com",
        CLOUDFLARE_R2_ACCESS_KEY_ID: "r2-key",
        CLOUDFLARE_R2_SECRET_ACCESS_KEY: "r2-secret",
        ATLAS_DEPLOYMENT_URL: "https://atlas.example.com",
        ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas-restore.example.com",
        ATLAS_PAYMENT_LEDGER_WEBHOOK_URL: "https://billing.example.com/atlas",
        ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN: "billing-secret"
      },
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });
    const serialized = JSON.stringify(report);

    expect(report).toMatchObject({
      schemaVersion: "atlas.beta_env_handoff.v1",
      generatedAt: "2026-07-06T00:00:00.000Z",
      status: "ready-for-live-gates",
      requiredGroups: [
        { id: "provider-keys", status: "configured" },
        { id: "managed-postgres-pgvector", status: "configured" },
        { id: "r2-source-assets", status: "configured" },
        { id: "deployment-urls", status: "configured" }
      ],
      optionalGroups: [
        { id: "ocr-worker-ops", status: "missing" },
        { id: "payment-ledger-webhook", status: "configured" }
      ]
    });
    expect(report.nextCommands.map((item) => item.command)).toEqual([
      "npm run qa:deepseek:evidence",
      "npm run db:migrate:managed:plan",
      "npm run db:migrate:managed",
      "npm run ops:restore-drill",
      "npm run qa:production:evidence",
      "npm run qa:beta:evidence"
    ]);
    expect(report.envTemplate).not.toContain("ZAI_API_KEY");
    expect(report.envTemplate).toContain("DATABASE_URL=\"postgresql://...\"");
    expect(serialized).not.toContain("deepseek-secret");
    expect(serialized).not.toContain("db-secret");
    expect(serialized).not.toContain("r2-secret");
    expect(serialized).not.toContain("billing-secret");
    expect(serialized).not.toContain("postgresql://writer");
  });

  it("marks handoff ready when required groups are configured", () => {
    const report = buildBetaEnvHandoffReport({
      env: {
        DEEPSEEK_API_KEY: "deepseek-secret",
        ZAI_API_KEY: "zai-secret",
        DATABASE_URL: "postgresql://writer:db-secret@db.example.com/atlas",
        ATLAS_RETRIEVAL_MODE: "postgres",
        ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
        ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
        ATLAS_OBJECT_STORAGE_ENDPOINT: "https://account.r2.cloudflarestorage.com",
        AWS_ACCESS_KEY_ID: "r2-key",
        AWS_SECRET_ACCESS_KEY: "r2-secret",
        ATLAS_E2E_BASE_URL: "https://atlas.example.com",
        ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas-restore.example.com"
      }
    });

    expect(report.status).toBe("ready-for-live-gates");
    expect(report.requiredGroups.every((group) => group.status === "configured")).toBe(true);
  });

  it("formats an operator summary without values", () => {
    const text = formatBetaEnvHandoffReport(buildBetaEnvHandoffReport({
      env: {
        GLM_API_KEY: "glm-secret"
      }
    }));

    expect(text).toContain("Atlas beta env handoff:");
    expect(text).toContain("provider-keys: missing");
    expect(text).not.toContain("glm-secret");
  });

  it("writes a redacted handoff artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-env-handoff-"));
    try {
      const outputPath = join(root, "beta-env-handoff.json");
      const result = await writeBetaEnvHandoffReport({
        env: {
          ZAI_API_KEY: "zai-secret"
        },
        outputPath,
        now: () => new Date("2026-07-06T00:00:00.000Z")
      });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(result.outputPath).toBe(outputPath);
      expect(written.schemaVersion).toBe("atlas.beta_env_handoff.v1");
      expect(JSON.stringify(written)).not.toContain("zai-secret");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
