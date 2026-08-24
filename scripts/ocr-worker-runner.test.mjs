import { describe, expect, it } from "vitest";
import {
  buildOcrWorkerRunnerConfig,
  formatOcrWorkerRunnerReport,
  runOcrWorkerCycle
} from "./ocr-worker-runner.mjs";

describe("OCR worker runner", () => {
  it("polls ingestion ops, runs worker while slots are available, and stops when drained", async () => {
    const calls = [];
    const responses = [
      {
        ops: {
          scheduler: {
            shouldRun: true,
            runnable: 1,
            availableSlots: 1
          },
          alerting: {
            status: "ok",
            alerts: []
          }
        }
      },
      {
        status: "succeeded",
        job: {
          id: "ocr-1",
          status: "succeeded"
        }
      },
      {
        ops: {
          scheduler: {
            shouldRun: false,
            runnable: 0,
            availableSlots: 1
          },
          alerting: {
            status: "ok",
            alerts: []
          }
        }
      }
    ];
    const fetcher = async (url, init = {}) => {
      calls.push({
        url: String(url),
        method: init.method ?? "GET",
        headers: init.headers
      });
      return Response.json(responses.shift());
    };

    const report = await runOcrWorkerCycle({
      baseUrl: "https://atlas.example.com/",
      tenantId: "Writer A",
      workspaceId: "Novel 1",
      betaToken: "beta-secret",
      maxCycles: 3,
      fetcher
    });

    expect(report).toMatchObject({
      status: "drained",
      workerRuns: 1,
      finalOps: {
        scheduler: {
          runnable: 0,
          shouldRun: false
        }
      }
    });
    expect(calls.map((call) => [call.method, call.url])).toEqual([
      ["GET", "https://atlas.example.com/api/ingestion/jobs"],
      ["POST", "https://atlas.example.com/api/ingestion/worker"],
      ["GET", "https://atlas.example.com/api/ingestion/jobs"]
    ]);
    expect(calls.every((call) => call.headers["X-Atlas-Tenant"] === "Writer A")).toBe(true);
    expect(calls.every((call) => call.headers["X-Atlas-Workspace"] === "Novel 1")).toBe(true);
    expect(calls.every((call) => call.headers.Authorization === "Bearer beta-secret")).toBe(true);
  });

  it("sends redacted OCR alerts to a webhook without starting work when scheduler is blocked", async () => {
    const calls = [];
    const alertCalls = [];
    const fetcher = async (url, init = {}) => {
      if (String(url) === "https://hooks.example.com/atlas-ocr") {
        alertCalls.push(JSON.parse(init.body));
        return Response.json({ ok: true });
      }
      calls.push({ url: String(url), method: init.method ?? "GET" });
      return Response.json({
        ops: {
          scheduler: {
            shouldRun: false,
            runnable: 2,
            availableSlots: 0
          },
          alerting: {
            status: "attention",
            alerts: [{
              id: "dead-ocr-jobs",
              severity: "critical",
              message: "OCR jobs reached dead state",
              jobIds: ["dead-1"]
            }]
          }
        },
        jobs: [{
          id: "dead-1",
          rawAssetPath: "/tmp/private.bin",
          lastError: "tesseract failed"
        }]
      });
    };

    const report = await runOcrWorkerCycle({
      baseUrl: "https://atlas.example.com",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      alertWebhookUrl: "https://hooks.example.com/atlas-ocr",
      fetcher
    });

    expect(report.status).toBe("busy");
    expect(report.workerRuns).toBe(0);
    expect(calls).toEqual([{
      url: "https://atlas.example.com/api/ingestion/jobs",
      method: "GET"
    }]);
    expect(alertCalls).toHaveLength(1);
    expect(alertCalls[0]).toMatchObject({
      eventType: "atlas.ocr_ingestion.alert",
      status: "attention",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      alerts: [{
        id: "dead-ocr-jobs",
        severity: "critical",
        jobIds: ["dead-1"]
      }]
    });
    expect(JSON.stringify(alertCalls[0])).not.toContain("rawAssetPath");
    expect(JSON.stringify(alertCalls[0])).not.toContain("/tmp/private.bin");
  });

  it("builds config from env and CLI args without leaking secrets", () => {
    const config = buildOcrWorkerRunnerConfig({
      env: {
        ATLAS_DEPLOYMENT_URL: "https://atlas.example.com",
        ATLAS_E2E_TENANT: "writer-a",
        ATLAS_E2E_WORKSPACE: "novel-1",
        ATLAS_BETA_ACCESS_TOKEN: "beta-secret",
        ATLAS_OCR_ALERT_WEBHOOK_URL: "https://hooks.example.com/atlas-ocr"
      },
      args: ["--max-cycles=5", "--json"]
    });

    expect(config).toMatchObject({
      baseUrl: "https://atlas.example.com",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      betaToken: "beta-secret",
      alertWebhookUrl: "https://hooks.example.com/atlas-ocr",
      maxCycles: 5,
      json: true
    });
    expect(JSON.stringify(config)).toContain("beta-secret");
  });

  it("prints throughput tuning guidance in the text report", () => {
    const text = formatOcrWorkerRunnerReport({
      status: "max-cycles-reached",
      workerRuns: 1,
      finalOps: {
        scheduler: {
          runnable: 6,
          availableSlots: 0
        },
        throughput: {
          runnableBacklog: 6,
          targetDrainCycles: 3,
          estimatedDrainCycles: 6,
          recommendedConcurrency: 2,
          recommendation: "increase-concurrency"
        },
        alerting: {
          status: "ok",
          alerts: []
        }
      }
    });

    expect(text).toContain("Estimated drain cycles: 6");
    expect(text).toContain("Recommended concurrency: 2");
    expect(text).toContain("Throughput recommendation: increase-concurrency");
  });
});
