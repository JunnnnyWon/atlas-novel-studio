import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  buildOcrSchedulerDaemonConfig,
  formatOcrSchedulerDaemonReport,
  runOcrSchedulerDaemon
} from "./ocr-scheduler-daemon.mjs";

describe("OCR scheduler daemon", () => {
  it("runs OCR worker cycles on a bounded interval without leaking tokens", async () => {
    const sleeps = [];
    const calls = [];
    const report = await runOcrSchedulerDaemon({
      env: {
        ATLAS_OCR_SCHEDULER_INTERVAL_MS: "25",
        ATLAS_OCR_SCHEDULER_MAX_TICKS: "2",
        ATLAS_BETA_ACCESS_TOKEN: "beta-secret"
      },
      args: [],
      now: (() => {
        let value = 0;
        return () => {
          value += 1;
          return new Date(`2026-07-06T00:00:0${value}.000Z`);
        };
      })(),
      sleep: async (ms) => sleeps.push(ms),
      runCycle: async (config) => {
        calls.push(config);
        return {
          status: calls.length === 1 ? "drained" : "busy",
          workerRuns: calls.length,
          finalOps: {
            scheduler: {
              runnable: calls.length,
              availableSlots: 1
            }
          }
        };
      }
    });

    expect(report).toMatchObject({
      schemaVersion: "atlas.ocr_scheduler_daemon.v1",
      status: "stopped",
      intervalMs: 25,
      maxTicks: 2,
      tickCount: 2,
      ticks: [
        { sequence: 1, status: "drained", workerRuns: 1 },
        { sequence: 2, status: "busy", workerRuns: 2 }
      ]
    });
    expect(sleeps).toEqual([25]);
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(report)).not.toContain("beta-secret");
  });

  it("builds config from env and CLI args", () => {
    const config = buildOcrSchedulerDaemonConfig({
      env: {
        ATLAS_OCR_SCHEDULER_INTERVAL_MS: "60000",
        ATLAS_OCR_SCHEDULER_MAX_TICKS: "12"
      },
      args: ["--interval-ms=1000", "--max-ticks=3", "--json"]
    });

    expect(config).toMatchObject({
      intervalMs: 1000,
      maxTicks: 3,
      json: true
    });
  });

  it("redacts thrown error messages in reports", async () => {
    const report = await runOcrSchedulerDaemon({
      env: {
        ATLAS_OCR_SCHEDULER_MAX_TICKS: "1",
        ATLAS_BETA_ACCESS_TOKEN: "beta-secret"
      },
      sleep: async () => undefined,
      runCycle: async () => {
        throw new Error("worker failed with beta-secret and raw manuscript text");
      }
    });
    const text = formatOcrSchedulerDaemonReport(report);

    expect(report.status).toBe("attention");
    expect(report.ticks[0]).toMatchObject({
      status: "error",
      error: "worker failed with [redacted-secret] and [redacted-text]"
    });
    expect(text).toContain("Atlas OCR scheduler daemon: attention");
    expect(text).not.toContain("beta-secret");
    expect(text).not.toContain("raw manuscript text");
  });

  it("exposes a Docker/local scheduler service for ops wiring", async () => {
    const compose = await readFile(new URL("../docker-compose.yml", import.meta.url), "utf8");
    const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

    expect(compose).toContain("atlas-ocr-scheduler:");
    expect(compose).toContain("profiles:");
    expect(compose).toContain("ops");
    expect(compose).toContain("ATLAS_OCR_WORKER_BASE_URL");
    expect(compose).toContain("http://host.docker.internal:3000");
    expect(compose).toContain("npm run ocr:scheduler:run -- --json");
    expect(compose).not.toContain("$${");
    expect(packageJson.scripts["ops:ocr-scheduler:docker"]).toBe("docker compose --profile ops up atlas-ocr-scheduler");
  });
});
