import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRestoreDrillEvidence,
  evaluateRestoreDrillEnv,
  runLiveRestoreDrill,
  writeRestoreDrillEvidence
} from "./restore-drill.mjs";

const completeEnv = {
  ATLAS_E2E_BASE_URL: "https://atlas.example.com",
  ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas-restore.example.com",
  ATLAS_BETA_ACCESS_TOKEN: "beta-secret"
};

describe("restore drill", () => {
  it("reports missing restore inputs without leaking secrets", () => {
    const report = evaluateRestoreDrillEnv({
      ATLAS_BETA_ACCESS_TOKEN: "beta-secret"
    });
    const serialized = JSON.stringify(report);

    expect(report).toMatchObject({
      schemaVersion: "atlas.restore_drill.v1",
      status: "not-ready",
      mode: "preflight",
      requirements: [
        {
          id: "production-url",
          status: "blocked",
          missingEnv: ["ATLAS_E2E_BASE_URL or ATLAS_DEPLOYMENT_URL"]
        },
        {
          id: "restore-url",
          status: "blocked",
          missingEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"]
        }
      ]
    });
    expect(serialized).not.toContain("beta-secret");
  });

  it("blocks restore URL when it matches production after normalization", () => {
    const report = evaluateRestoreDrillEnv({
      ATLAS_E2E_BASE_URL: "https://atlas.example.com/",
      ATLAS_RESTORE_DRILL_BASE_URL: "https://atlas.example.com"
    });

    expect(report.status).toBe("not-ready");
    expect(report.requirements.find((item) => item.id === "restore-distinct")).toMatchObject({
      status: "blocked",
      invalidEnv: ["ATLAS_RESTORE_DRILL_BASE_URL"]
    });
  });

  it("runs restore /api/ready and E2E smoke against the restore deployment", async () => {
    const fetched = [];
    const commands = [];
    const report = await runLiveRestoreDrill({
      env: completeEnv,
      now: () => new Date("2026-07-06T00:00:00.000Z"),
      fetcher: async (url) => {
        fetched.push(String(url));
        return Response.json({ status: "ready" });
      },
      runCommand: async (command, args, options) => {
        commands.push({
          command,
          args,
          baseUrl: options.env.ATLAS_E2E_BASE_URL,
          betaToken: options.env.ATLAS_BETA_ACCESS_TOKEN
        });
        return { stdout: "[done] atlas owner E2E smoke passed", stderr: "" };
      }
    });

    expect(report).toMatchObject({
      schemaVersion: "atlas.restore_drill.v1",
      status: "ready",
      mode: "live",
      generatedAt: "2026-07-06T00:00:00.000Z",
      productionUrl: "https://atlas.example.com",
      restoreUrl: "https://atlas-restore.example.com",
      checks: [
        {
          id: "restore-ready",
          status: "pass",
          evidence: { readyStatus: "ready" }
        },
        {
          id: "restore-e2e-smoke",
          status: "pass",
          evidence: { command: "npm run e2e:smoke" }
        }
      ]
    });
    expect(fetched).toEqual(["https://atlas-restore.example.com/api/ready"]);
    expect(commands).toEqual([{
      command: "npm",
      args: ["run", "e2e:smoke"],
      baseUrl: "https://atlas-restore.example.com",
      betaToken: "beta-secret"
    }]);
    expect(JSON.stringify(buildRestoreDrillEvidence(report))).not.toContain("beta-secret");
  });

  it("writes a redacted restore drill evidence artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-restore-drill-"));
    try {
      const outputPath = join(root, "restore-drill.json");
      const report = {
        schemaVersion: "atlas.restore_drill.v1",
        status: "ready",
        mode: "live",
        generatedAt: "2026-07-06T00:00:00.000Z",
        productionUrl: "https://atlas.example.com",
        restoreUrl: "https://atlas-restore.example.com",
        checks: [],
        secretProbe: "beta-secret",
        rawProbe: "raw manuscript text"
      };

      const result = await writeRestoreDrillEvidence(report, { outputPath });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(result.outputPath).toBe(outputPath);
      expect(written.schemaVersion).toBe("atlas.restore_drill.v1");
      expect(JSON.stringify(written)).not.toContain("beta-secret");
      expect(JSON.stringify(written)).not.toContain("raw manuscript text");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
