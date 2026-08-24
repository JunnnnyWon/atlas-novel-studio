import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildProductionGateEvidence,
  buildAtlasHeaders,
  evaluateProductionGateEnv,
  redactProductionGateReport,
  runLiveProductionGate,
  verifyManagedInfrastructure,
  writeProductionGateEvidence
} from "./production-gate.mjs";

const completeEnv = {
  DEEPSEEK_API_KEY: "deepseek-secret-value",
  DATABASE_URL: "postgresql://writer:secret@db.example.com/atlas",
  ATLAS_RETRIEVAL_MODE: "postgres",
  ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
  ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
  ATLAS_OBJECT_STORAGE_ENDPOINT: "https://account.r2.cloudflarestorage.com",
  AWS_ACCESS_KEY_ID: "r2-key",
  AWS_SECRET_ACCESS_KEY: "r2-secret",
  ATLAS_E2E_BASE_URL: "https://atlas.example.com",
  ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas-restore.example.com"
};

describe("production gate script", () => {
  it("reports remaining blockers without leaking secret values", () => {
    const report = evaluateProductionGateEnv({
      DEEPSEEK_API_KEY: "deepseek-secret-value"
    });
    const redacted = redactProductionGateReport(report);
    const serialized = JSON.stringify(redacted);

    expect(report.status).toBe("not-ready");
    expect(report.requirements.filter((item) => item.status !== "pass").map((item) => item.id)).toEqual([
      "managed-postgres-pgvector",
      "r2-source-assets",
      "deployment-smoke",
      "restore-drill"
    ]);
    expect(serialized).not.toContain("deepseek-secret-value");
  });

  it("marks the preflight ready when every external requirement is configured", () => {
    const report = evaluateProductionGateEnv(completeEnv);

    expect(report.status).toBe("ready");
    expect(report.requirements.every((item) => item.status === "pass")).toBe(true);
  });

  it("requires an HTTPS R2/S3 endpoint for source asset storage", () => {
    const { ATLAS_OBJECT_STORAGE_ENDPOINT: _endpoint, ...envWithoutEndpoint } = completeEnv;
    const report = evaluateProductionGateEnv(envWithoutEndpoint);
    const r2 = report.requirements.find((item) => item.id === "r2-source-assets");

    expect(report.status).toBe("not-ready");
    expect(r2).toMatchObject({
      status: "blocked",
      missingEnv: ["ATLAS_OBJECT_STORAGE_ENDPOINT"]
    });
  });

  it("blocks restore drill when it points at the production deployment URL", () => {
    const report = evaluateProductionGateEnv({
      ...completeEnv,
      ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas.example.com/"
    });
    const restore = report.requirements.find((item) => item.id === "restore-drill");

    expect(report.status).toBe("not-ready");
    expect(restore).toMatchObject({
      status: "blocked",
      invalidEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"],
      message: "Restore-drill URL must be a distinct HTTPS deployment from production"
    });
  });

  it("builds tenant, workspace, and beta auth headers without exposing the token", () => {
    const headers = buildAtlasHeaders({
      ATLAS_E2E_TENANT: "Writer A",
      ATLAS_E2E_WORKSPACE: "Novel 1",
      ATLAS_BETA_ACCESS_TOKEN: "beta-secret"
    });

    expect(headers).toMatchObject({
      "Content-Type": "application/json",
      "X-Atlas-Tenant": "Writer A",
      "X-Atlas-Workspace": "Novel 1",
      Authorization: "Bearer beta-secret"
    });
  });

  it("verifies live deployment, DeepSeek agent routes, smoke, and restore URL when endpoints are available", async () => {
    const calls = [];
    const fetcher = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method ?? "GET", body: init.body });
      if (String(url).endsWith("/api/ready")) {
        return Response.json({ status: "ready" });
      }
      if (String(url).endsWith("/api/import")) {
        return Response.json({
          asset: {
            storageKind: "s3",
            key: "tenants/production-gate/workspaces/gate/sources/source-1.txt",
            bytes: 123,
            sha256: "a".repeat(64)
          }
        });
      }
      if (String(url).endsWith("/api/audit")) {
        return Response.json({
          events: [{
            type: "source.imported",
            payload: {
              asset: {
                storageKind: "s3",
                key: "tenants/production-gate/workspaces/gate/sources/source-1.txt"
              }
            }
          }]
        });
      }
      if (String(url).endsWith("/api/context")) {
        return Response.json({
          query: "프로덕션 게이트 원문 단서",
          includedSources: [{
            sourceId: "src-imported-gate",
            label: "Production gate source asset smoke",
            reason: "pgvector semantic match",
            retrievalMethods: ["exact", "vector"]
          }],
          retrievalTrace: [{
            method: "vector",
            sourceId: "src-imported-gate",
            score: 87,
            reason: "pgvector semantic match"
          }]
        });
      }
      if (String(url).endsWith("/api/ops")) {
        return Response.json({
          usage: {
            runCount: 2,
            totalCostUsd: 0.002,
            providers: [{
              provider: "deepseek",
              model: "deepseek-v4-pro",
              runCount: 2,
              totalCostUsd: 0.002
            }]
          },
          billing: {
            totalCostUsd: 0.002,
            fallbackRatePct: 0,
            failedAttemptCount: 0,
            policy: {
              rawPromptsStored: false,
              rawManuscriptStored: false,
              externalPaymentLedger: true
            },
            paymentLedger: {
              schemaVersion: "atlas.payment_ledger.v1",
              currency: "USD",
              totalUsd: 0.002,
              invoiceReady: true,
              lineItems: [{
                provider: "deepseek",
                model: "deepseek-v4-pro",
                quantity: 2,
                amountUsd: 0.002
              }]
            },
            providerLines: [{
              provider: "deepseek",
              model: "deepseek-v4-pro",
              runCount: 2,
              totalCostUsd: 0.002
            }]
          },
          policy: {
            redacted: true,
            manuscriptTextStored: false,
            promptTextStored: false
          }
        });
      }
      if (String(url).endsWith("/api/workspace") && init.method === "DELETE") {
        return Response.json({
          ok: true,
          workspace: {
            tenantId: "production-gate",
            workspaceId: "gate-123"
          },
          deletion: {
            workspace: "deleted",
            audit: "deleted",
            usage: "deleted"
          }
        });
      }
      return Response.json({
        modelRun: {
          provider: "deepseek",
          model: "deepseek-v4-pro",
          usedFallback: false,
          telemetry: {
            latencyMs: 1234,
            estimatedCostUsd: 0.001
          }
        }
      });
    };
    const commands = [];
    const runCommand = async (command, args, options) => {
      commands.push({ command, args, baseUrl: options.env.ATLAS_E2E_BASE_URL });
      return { stdout: "[done]", stderr: "" };
    };
    const query = async (sql) => {
      if (sql.includes("pg_extension")) return { rows: [{ extname: "vector" }] };
      return {
        rows: [{
          atlas_workspaces: "atlas_workspaces",
          atlas_source_index: "atlas_source_index",
          atlas_source_vectors: "atlas_source_vectors",
          atlas_usage_events: "atlas_usage_events"
        }]
      };
    };
    const s3Commands = [];
    const s3Send = async (command) => {
      s3Commands.push(command.constructor.name);
      return {};
    };

    const result = await runLiveProductionGate({
      env: {
        ...completeEnv,
        ATLAS_E2E_WORKSPACE: "gate-123"
      },
      fetcher,
      runCommand,
      query,
      s3Send
    });

    expect(result.status).toBe("ready");
    expect(result.requirements.find((item) => item.id === "managed-postgres-pgvector")?.evidence).toMatchObject({
      pgvector: "enabled",
      tables: ["atlas_workspaces", "atlas_source_index", "atlas_source_vectors", "atlas_usage_events"]
    });
    expect(result.requirements.find((item) => item.id === "r2-source-assets")?.evidence).toMatchObject({
      bucket: "atlas-sources",
      putDelete: "passed",
      deployedImport: {
        storageKind: "s3",
        auditRedacted: true
      }
    });
    expect(JSON.stringify(result)).not.toContain("프로덕션 게이트 원문");
    expect(result.requirements.find((item) => item.id === "deployment-smoke")?.evidence).toMatchObject({
      contextRetrieval: {
        status: "passed",
        sourceCount: 1,
        pgvectorEvidence: true
      },
      workspaceDelete: "passed",
      opsSummary: {
        redacted: true,
        totalCostUsd: 0.002,
        providerLines: [{
          provider: "deepseek",
          model: "deepseek-v4-pro",
          runCount: 2
        }],
        paymentLedger: {
          schemaVersion: "atlas.payment_ledger.v1",
          currency: "USD",
          invoiceReady: true,
          lineItemCount: 1
        }
      }
    });
    expect(s3Commands).toEqual(["PutObjectCommand", "DeleteObjectCommand"]);
    expect(calls.map((call) => call.url)).toEqual([
      "https://atlas.example.com/api/ready",
      "https://atlas.example.com/api/import",
      "https://atlas.example.com/api/audit",
      "https://atlas.example.com/api/context",
      "https://atlas.example.com/api/agent",
      "https://atlas.example.com/api/agent",
      "https://atlas.example.com/api/ops",
      "https://atlas.example.com/api/workspace",
      "https://atlas-restore.example.com/api/ready"
    ]);
    expect(commands.map((command) => command.baseUrl)).toEqual([
      "https://atlas.example.com",
      "https://atlas-restore.example.com"
    ]);
  });

  it("verifies managed Postgres pgvector tables and R2 put-delete directly", async () => {
    const queried = [];
    const query = async (sql) => {
      queried.push(sql);
      if (sql.includes("pg_extension")) return { rows: [{ extname: "vector" }] };
      return {
        rows: [{
          atlas_workspaces: "atlas_workspaces",
          atlas_source_index: "atlas_source_index",
          atlas_source_vectors: "atlas_source_vectors",
          atlas_usage_events: "atlas_usage_events"
        }]
      };
    };
    const s3Commands = [];
    const s3Send = async (command) => {
      s3Commands.push(command.constructor.name);
      return {};
    };

    const result = await verifyManagedInfrastructure({
      env: completeEnv,
      query,
      s3Send,
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });

    expect(result.postgres).toMatchObject({
      pgvector: "enabled",
      tables: ["atlas_workspaces", "atlas_source_index", "atlas_source_vectors", "atlas_usage_events"]
    });
    expect(result.r2).toMatchObject({
      bucket: "atlas-sources",
      key: "production-gate/2026-07-06T00-00-00-000Z.txt",
      putDelete: "passed"
    });
    expect(queried).toHaveLength(2);
    expect(s3Commands).toEqual(["PutObjectCommand", "DeleteObjectCommand"]);
  });

  it("writes a redacted production gate evidence artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-production-gate-"));
    try {
      const outputPath = join(root, "evidence", "production-gate.json");
      const report = {
        status: "ready",
        mode: "live",
        requirements: [
          {
            id: "managed-postgres-pgvector",
            status: "pass",
            message: "Neon/PostgreSQL + pgvector configuration is required for managed retrieval",
            evidence: {
              pgvector: "enabled",
              tables: ["atlas_workspaces", "atlas_source_vectors"]
            }
          },
          {
            id: "deployment-smoke",
            status: "pass",
            message: "HTTPS deployment URL is required for /api/ready and E2E smoke",
            evidence: {
              contextRetrieval: {
                status: "passed",
                sourceCount: 1,
                pgvectorEvidence: true
              },
              opsSummary: {
                redacted: true,
                paymentLedger: {
                  schemaVersion: "atlas.payment_ledger.v1"
                }
              }
            }
          }
        ],
        secretProbe: "zai-secret",
        rawProbe: "프로덕션 게이트 원문 redaction 검증 문자열"
      };

      const evidence = buildProductionGateEvidence(report, {
        generatedAt: () => new Date("2026-07-06T00:01:00.000Z")
      });
      await writeProductionGateEvidence(report, {
        outputPath,
        generatedAt: () => new Date("2026-07-06T00:01:00.000Z")
      });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(evidence).toMatchObject({
        schemaVersion: "atlas.production_gate.v1",
        generatedAt: "2026-07-06T00:01:00.000Z",
        status: "ready",
        mode: "live",
        auditTelemetry: {
          eventType: "production.gate",
          status: "ready",
          passedRequirementCount: 2,
          blockedRequirementCount: 0
        }
      });
      expect(evidence.requirements.map((item) => item.id)).toEqual([
        "managed-postgres-pgvector",
        "deployment-smoke"
      ]);
      expect(written.requirements[1].evidence.contextRetrieval.pgvectorEvidence).toBe(true);
      expect(JSON.stringify(written)).not.toContain("zai-secret");
      expect(JSON.stringify(written)).not.toContain("프로덕션 게이트 원문");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
