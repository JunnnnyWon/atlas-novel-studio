import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildBetaReadinessEvidence,
  buildBetaReadinessReport,
  redactBetaReadinessReport,
  resolveBetaReadinessCliOptions,
  sanitizeLocalGateEnv,
  summarizeCommandResult,
  writeBetaReadinessEvidence
} from "./beta-readiness-report.mjs";

const commandPass = { command: "npm test", status: "pass", exitCode: 0, stdout: "Tests 324 passed", stderr: "" };

describe("beta readiness report", () => {
  it("combines local gates and external blockers without leaking secrets", async () => {
    const commands = [];
    const report = await buildBetaReadinessReport({
      env: {
        DEEPSEEK_API_KEY: "deepseek-secret",
        ZAI_API_KEY: "glm-secret"
      },
      now: () => new Date("2026-07-06T00:00:00.000Z"),
      runCommand: async (command, args) => {
        commands.push([command, ...args].join(" "));
        return { stdout: "ok", stderr: "" };
      }
    });

    const redacted = redactBetaReadinessReport(report);
    const serialized = JSON.stringify(redacted);

    expect(report.status).toBe("not-ready");
    expect(report.localGates.every((gate) => gate.status === "pass")).toBe(true);
    expect(report.externalGates.status).toBe("not-ready");
    expect(report.nextActions.map((action) => action.id)).toEqual([
      "managed-postgres-pgvector",
      "r2-source-assets",
      "deployment-smoke",
      "restore-drill"
    ]);
    expect(report.nextActions.find((action) => action.id === "managed-postgres-pgvector")?.action)
      .toContain("npm run db:migrate:managed");
    expect(commands).toEqual(["npm test", "npm run lint", "npm run build"]);
    expect(serialized).not.toContain("deepseek-secret");
    expect(serialized).not.toContain("glm-secret");
  });

  it("runs local gates sequentially to avoid build artifact races", async () => {
    const started = [];
    const finished = [];
    let activeCommands = 0;
    let maxActiveCommands = 0;

    await buildBetaReadinessReport({
      env: {},
      runCommand: async (command, args) => {
        const label = [command, ...args].join(" ");
        started.push(label);
        activeCommands += 1;
        maxActiveCommands = Math.max(maxActiveCommands, activeCommands);

        await new Promise((resolve) => setTimeout(resolve, 0));

        activeCommands -= 1;
        finished.push(label);
        return { stdout: "ok", stderr: "" };
      }
    });

    expect(started).toEqual(["npm test", "npm run lint", "npm run build"]);
    expect(finished).toEqual(["npm test", "npm run lint", "npm run build"]);
    expect(maxActiveCommands).toBe(1);
  });

  it("includes a redacted beta environment handoff in readiness reports and evidence", async () => {
    const report = await buildBetaReadinessReport({
      env: {
        DEEPSEEK_API_KEY: "deepseek-secret",
        ZAI_API_KEY: "glm-secret"
      },
      runCommand: async () => ({ stdout: "ok", stderr: "" }),
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });
    const redacted = redactBetaReadinessReport(report);
    const evidence = buildBetaReadinessEvidence(report, {
      generatedAt: () => new Date("2026-07-06T00:01:00.000Z")
    });
    const serialized = JSON.stringify({ redacted, evidence });

    expect(report.environmentHandoff).toMatchObject({
      schemaVersion: "atlas.beta_env_handoff.v1",
      status: "needs-operator-input"
    });
    expect(report.environmentHandoff.requiredGroups.map((group) => group.id)).toEqual([
      "provider-keys",
      "managed-postgres-pgvector",
      "r2-source-assets",
      "deployment-urls"
    ]);
    expect(evidence.environmentHandoff.status).toBe("needs-operator-input");
    expect(evidence.evidenceManifest.components).toContainEqual({
      id: "beta-env-handoff",
      schemaVersion: "atlas.beta_env_handoff.v1",
      path: "docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json"
    });
    expect(serialized).not.toContain("deepseek-secret");
    expect(serialized).not.toContain("glm-secret");
  });

  it("requires DeepSeek live QA for beta readiness", async () => {
    const report = await buildBetaReadinessReport({
      runCommand: async () => ({ stdout: "ok", stderr: "" }),
      runDeepSeekQa: async () => ({
        status: "not-ready",
        mode: "preflight",
        requirements: [{
          id: "deepseek-provider-key",
          status: "blocked",
          message: "DEEPSEEK_API_KEY is required for direct DeepSeek provider QA",
          missingEnv: ["DEEPSEEK_API_KEY"]
        }]
      }),
      runProductionGate: async () => ({ status: "ready", mode: "live", requirements: [] })
    });

    expect(report.status).toBe("not-ready");
    expect(report.externalGates.deepseek.status).toBe("not-ready");
    expect(report.nextActions.find((action) => action.id === "deepseek-provider-qa")?.action)
      .toContain("npm run qa:deepseek:evidence");
  });

  it("marks beta readiness ready only when local, DeepSeek, and production gates are ready", async () => {
    const report = await buildBetaReadinessReport({
      env: {
        ZAI_API_KEY: "glm-secret",
        DATABASE_URL: "postgresql://writer:secret@db.example.com/atlas",
        ATLAS_RETRIEVAL_MODE: "postgres",
        ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
        ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
        ATLAS_OBJECT_STORAGE_ENDPOINT: "https://account.r2.cloudflarestorage.com",
        AWS_ACCESS_KEY_ID: "r2-key",
        AWS_SECRET_ACCESS_KEY: "r2-secret",
        ATLAS_E2E_BASE_URL: "https://atlas.example.com",
        ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas-restore.example.com"
      },
      runCommand: async () => ({ stdout: "ok", stderr: "" }),
      runDeepSeekQa: async () => ({ status: "ready", mode: "live", checks: [] }),
      runProductionGate: async () => ({ status: "ready", mode: "live", requirements: [] })
    });

    expect(report.status).toBe("ready");
    expect(report.nextActions).toEqual([]);
  });

  it("runs local gates with provider and infrastructure env stripped", async () => {
    const localEnvs = [];

    await buildBetaReadinessReport({
      env: {
        DEEPSEEK_API_KEY: "deepseek-secret",
        ZAI_API_KEY: "glm-secret",
        DATABASE_URL: "postgresql://writer:secret@db.example.com/atlas",
        ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
        PATH: "/usr/bin"
      },
      runCommand: async (_command, _args, options) => {
        localEnvs.push(options.env);
        return { stdout: "ok", stderr: "" };
      }
    });

    expect(localEnvs).toHaveLength(3);
    expect(localEnvs[0]).toMatchObject({ PATH: "/usr/bin" });
    expect(localEnvs[0]).not.toHaveProperty("DEEPSEEK_API_KEY");
    expect(localEnvs[0]).not.toHaveProperty("ZAI_API_KEY");
    expect(localEnvs[0]).not.toHaveProperty("DATABASE_URL");
    expect(localEnvs[0]).not.toHaveProperty("ATLAS_OBJECT_STORAGE_BUCKET");
  });

  it("sanitizes local gate env without mutating the input", () => {
    const env = {
      DEEPSEEK_API_KEY: "deepseek-secret",
      AWS_SECRET_ACCESS_KEY: "r2-secret",
      PATH: "/usr/bin"
    };

    expect(sanitizeLocalGateEnv(env)).toEqual({ PATH: "/usr/bin" });
    expect(env).toHaveProperty("DEEPSEEK_API_KEY");
  });

  it("turns a failed local command into a failed local gate summary", () => {
    const summary = summarizeCommandResult("npm run build", {
      exitCode: 1,
      stdout: "Creating build",
      stderr: "Type error: broken"
    });

    expect(summary).toEqual({
      id: "npm-run-build",
      command: "npm run build",
      status: "fail",
      exitCode: 1,
      evidence: "Type error: broken"
    });
  });

  it("keeps passing command evidence concise", () => {
    expect(summarizeCommandResult("npm test", commandPass)).toEqual({
      id: "npm-test",
      command: "npm test",
      status: "pass",
      exitCode: 0,
      evidence: "Tests 324 passed"
    });
  });

  it("keeps the tail of long command output so final summaries remain visible", () => {
    const summary = summarizeCommandResult("npm test", {
      exitCode: 0,
      stdout: `${"setup ".repeat(80)}Test Files 62 passed (62) Tests 328 passed (328)`,
      stderr: ""
    });

    expect(summary.evidence).toContain("Tests 328 passed");
    expect(summary.evidence).not.toContain("setup setup setup setup setup");
  });

  it("writes a redacted beta readiness evidence artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-beta-readiness-"));
    try {
      const outputPath = join(root, "evidence", "beta-readiness.json");
      const report = {
        status: "ready",
        mode: "live",
        generatedAt: "2026-07-06T00:00:00.000Z",
        productScope: "genre-general web novel creation workspace",
        demoScope: "BL/women-oriented content is an example project only, not the service boundary",
        localGates: [
          {
            id: "npm-test",
            command: "npm test",
            status: "pass",
            exitCode: 0,
            evidence: "Test Files 64 passed (64) Tests 348 passed (348)"
          }
        ],
        externalGates: {
          status: "ready",
          deepseek: {
            status: "ready",
            mode: "live",
            checks: [{
              task: "project_genesis",
              status: "pass",
              evidence: {
                provider: "deepseek",
                model: "deepseek-v4-flash",
                usedFallback: false
              }
            }]
          },
          production: {
            status: "ready",
            mode: "live",
            requirements: [{
              id: "deployment-smoke",
              status: "pass",
              message: "deployment smoke",
              evidence: {
                contextRetrieval: {
                  pgvectorEvidence: true
                }
              }
            }]
          }
        },
        nextActions: [],
        secretProbe: "deepseek-secret",
        rawProbe: "원문 전문"
      };

      const evidence = buildBetaReadinessEvidence(report, {
        generatedAt: () => new Date("2026-07-06T00:01:00.000Z")
      });
      await writeBetaReadinessEvidence(report, {
        outputPath,
        generatedAt: () => new Date("2026-07-06T00:01:00.000Z")
      });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(evidence).toMatchObject({
        schemaVersion: "atlas.beta_readiness.v1",
        generatedAt: "2026-07-06T00:01:00.000Z",
        status: "ready",
        mode: "live",
        localGateSummary: {
          total: 1,
          passed: 1,
          failed: 0
        },
        auditTelemetry: {
          eventType: "beta.readiness",
          status: "ready",
          externalStatus: "ready",
          nextActionCount: 0
        }
      });
      expect(evidence.evidenceManifest.components).toEqual([
        {
          id: "beta-env-handoff",
          schemaVersion: "atlas.beta_env_handoff.v1",
          path: "docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json"
        },
        {
          id: "deepseek-live-qa",
          schemaVersion: "atlas.deepseek_live_qa.v1",
          path: "docs/superpowers/specs/assets/qa/deepseek-live-qa-latest.json"
        },
        {
          id: "production-gate",
          schemaVersion: "atlas.production_gate.v1",
          path: "docs/superpowers/specs/assets/qa/production-gate-latest.json"
        }
      ]);
      expect(written.externalGates.deepseek.status).toBe("ready");
      expect(written.evidenceManifest.self.schemaVersion).toBe("atlas.beta_readiness.v1");
      expect(written.externalGates.production.requirements[0].evidence.contextRetrieval.pgvectorEvidence).toBe(true);
      expect(JSON.stringify(written)).not.toContain("deepseek-secret");
      expect(JSON.stringify(written)).not.toContain("원문 전문");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("writes component evidence artifacts when requested", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-beta-readiness-components-"));
    try {
      const outputPath = join(root, "beta-readiness.json");
      const componentEvidence = [
        {
          id: "beta-env-handoff",
          schemaVersion: "atlas.beta_env_handoff.v1",
          path: join(root, "beta-env-handoff.json")
        },
        {
          id: "deepseek-live-qa",
          schemaVersion: "atlas.deepseek_live_qa.v1",
          path: join(root, "deepseek-live-qa.json")
        },
        {
          id: "production-gate",
          schemaVersion: "atlas.production_gate.v1",
          path: join(root, "production-gate.json")
        }
      ];
      const report = {
        status: "ready",
        mode: "live",
        generatedAt: "2026-07-06T00:00:00.000Z",
        productScope: "genre-general web novel creation workspace",
        demoScope: "BL/women-oriented content is an example project only, not the service boundary",
        localGates: [],
        externalGates: {
          status: "ready",
          deepseek: {
            status: "ready",
            mode: "live",
            provider: "deepseek",
            checkedAt: "2026-07-06T00:00:01.000Z",
            checks: [{
              task: "project_genesis",
              status: "pass",
              evidence: {
                provider: "deepseek",
                model: "deepseek-v4-flash",
                usedFallback: false,
                latencyMs: 1100,
                estimatedCostUsd: 0.00003,
                contentLength: 120
              }
            }]
          },
          production: {
            status: "ready",
            mode: "live",
            requirements: [{
              id: "deployment-smoke",
              status: "pass",
              message: "deployment smoke passed",
              evidence: {
                ready: true
              }
            }]
          }
        },
        nextActions: []
      };

      await writeBetaReadinessEvidence(report, {
        outputPath,
        generatedAt: () => new Date("2026-07-06T00:01:00.000Z"),
        componentEvidence,
        writeComponents: true
      });

      const beta = JSON.parse(await readFile(outputPath, "utf8"));
      const envHandoff = JSON.parse(await readFile(componentEvidence[0].path, "utf8"));
      const deepseek = JSON.parse(await readFile(componentEvidence[1].path, "utf8"));
      const production = JSON.parse(await readFile(componentEvidence[2].path, "utf8"));

      expect(beta.evidenceManifest.components).toEqual(componentEvidence);
      expect(envHandoff.schemaVersion).toBe("atlas.beta_env_handoff.v1");
      expect(deepseek.schemaVersion).toBe("atlas.deepseek_live_qa.v1");
      expect(deepseek.auditTelemetry.eventType).toBe("deepseek.live_qa");
      expect(production.schemaVersion).toBe("atlas.production_gate.v1");
      expect(production.auditTelemetry.eventType).toBe("production.gate");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("exposes a preflight evidence script that writes beta readiness artifacts without live gates", async () => {
    const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

    expect(packageJson.scripts["qa:beta:preflight:evidence"]).toBe(
      "set -a; [ ! -f ../env ] || . ../env; [ ! -f env ] || . ./env; set +a; node scripts/beta-readiness-report.mjs --json --allow-incomplete --write-evidence --skip-component-evidence"
    );
  });

  it("does not overwrite component evidence artifacts for preflight evidence unless explicitly requested", () => {
    expect(resolveBetaReadinessCliOptions([
      "--json",
      "--allow-incomplete",
      "--write-evidence",
      "--skip-component-evidence"
    ])).toMatchObject({
      json: true,
      live: false,
      allowIncomplete: true,
      writeComponents: false
    });
    expect(resolveBetaReadinessCliOptions(["--live", "--json", "--write-evidence"])).toMatchObject({
      json: true,
      live: true,
      writeComponents: true
    });
  });
});
