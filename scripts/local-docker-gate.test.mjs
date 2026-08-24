import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  buildLocalDockerGateEvidence,
  defaultLocalDockerEnv,
  evaluateLocalDockerGateEnv,
  formatLocalDockerGateReport,
  runLiveLocalDockerGate
} from "./local-docker-gate.mjs";

describe("local Docker gate", () => {
  it("treats Docker Postgres, Docker MinIO, localhost service, and local fallback as a ready local preflight", () => {
    const report = evaluateLocalDockerGateEnv(defaultLocalDockerEnv());

    expect(report.status).toBe("ready");
    expect(report.mode).toBe("preflight");
    expect(report.requirements.map((item) => item.id)).toEqual([
      "docker-postgres-pgvector",
      "docker-minio-source-assets",
      "localhost-service-smoke",
      "local-model-provider"
    ]);
    expect(report.requirements.every((item) => item.status === "pass")).toBe(true);
  });

  it("keeps production HTTPS rules separate from the local MinIO endpoint", () => {
    const report = evaluateLocalDockerGateEnv(defaultLocalDockerEnv({
      ATLAS_OBJECT_STORAGE_ENDPOINT: "http://localhost:9000"
    }));
    const minio = report.requirements.find((item) => item.id === "docker-minio-source-assets");

    expect(report.status).toBe("ready");
    expect(minio).toMatchObject({
      status: "pass",
      evidence: {
        endpointHost: "localhost",
        bucket: "atlas-sources"
      }
    });
  });

  it("runs injected live checks for local infra and owner flow without requiring provider keys", async () => {
    const commands = [];
    let fetchAttempts = 0;
    const fetcher = async (url) => {
      fetchAttempts += 1;
      expect(String(url)).toBe("http://localhost:3000/api/health");
      if (fetchAttempts === 1) {
        throw new Error("service warming up");
      }
      return Response.json({ ok: true, status: "ok" });
    };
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

    const result = await runLiveLocalDockerGate({
      env: defaultLocalDockerEnv(),
      fetcher,
      runCommand,
      query,
      s3Send,
      healthRetryDelayMs: 0
    });

    expect(result.status).toBe("ready");
    expect(s3Commands).toEqual(["PutObjectCommand", "DeleteObjectCommand"]);
    expect(commands).toEqual([{
      command: "npm",
      args: ["run", "e2e:smoke"],
      baseUrl: "http://localhost:3000"
    }]);
    expect(fetchAttempts).toBe(2);
    expect(result.requirements.find((item) => item.id === "docker-postgres-pgvector")?.evidence).toMatchObject({
      pgvector: "enabled",
      tables: ["atlas_workspaces", "atlas_source_index", "atlas_source_vectors", "atlas_usage_events"]
    });
    expect(result.requirements.find((item) => item.id === "localhost-service-smoke")?.evidence).toMatchObject({
      health: "ok",
      e2eSmoke: "passed"
    });
  });

  it("writes redaction-safe evidence without raw URLs or secrets", () => {
    const report = evaluateLocalDockerGateEnv(defaultLocalDockerEnv({
      DATABASE_URL: "postgresql://atlas:atlas-local-secret@localhost:54329/atlas",
      AWS_SECRET_ACCESS_KEY: "atlas-local-secret"
    }));
    const evidence = buildLocalDockerGateEvidence(report, {
      generatedAt: () => new Date("2026-07-06T00:00:00.000Z")
    });
    const serialized = JSON.stringify(evidence);

    expect(evidence.schemaVersion).toBe("atlas.local_docker_gate.v1");
    expect(evidence.status).toBe("ready");
    expect(serialized).not.toContain("postgresql://");
    expect(serialized).not.toContain("atlas-local-secret");
  });

  it("formats a concise local operator report", () => {
    const text = formatLocalDockerGateReport(evaluateLocalDockerGateEnv(defaultLocalDockerEnv()));

    expect(text).toContain("Atlas local Docker gate: ready");
    expect(text).toContain("PASS docker-postgres-pgvector");
    expect(text).toContain("PASS localhost-service-smoke");
  });

  it("exposes package scripts and compose services for full local Docker execution", async () => {
    const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    const compose = await readFile(new URL("../docker-compose.yml", import.meta.url), "utf8");

    expect(packageJson.scripts["docker:local:up"]).toBe("set -a; [ ! -f ../env ] || . ../env; [ ! -f env ] || . ./env; set +a; docker compose --profile local up -d --build atlas-app");
    expect(packageJson.scripts["qa:local:docker"]).toBe("set -a; [ ! -f ../env ] || . ../env; [ ! -f env ] || . ./env; set +a; node scripts/local-docker-gate.mjs --live --json --write-evidence");
    expect(compose).toContain("atlas-app:");
    expect(compose).toContain("atlas-migrate:");
    expect(compose).toContain("atlas-minio:");
    expect(compose).toContain("atlas-minio-init:");
  });
});
