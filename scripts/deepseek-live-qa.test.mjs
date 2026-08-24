import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDeepSeekLiveQaEvidence,
  evaluateDeepSeekLiveQaEnv,
  redactDeepSeekLiveQaReport,
  runDeepSeekLiveQa,
  writeDeepSeekLiveQaEvidence
} from "./deepseek-live-qa.mjs";

describe("DeepSeek live QA script", () => {
  it("reports a redacted blocker when no DeepSeek key is configured", () => {
    const report = evaluateDeepSeekLiveQaEnv({
      ZAI_API_KEY: "glm-secret"
    });
    const redacted = redactDeepSeekLiveQaReport(report);

    expect(report.status).toBe("not-ready");
    expect(report.requirements).toEqual([
      {
        id: "deepseek-provider-key",
        status: "blocked",
        message: "DEEPSEEK_API_KEY is required for direct DeepSeek provider QA",
        missingEnv: ["DEEPSEEK_API_KEY"]
      }
    ]);
    expect(JSON.stringify(redacted)).not.toContain("glm-secret");
  });

  it("runs flash and reasoning probes against DeepSeek without falling back", async () => {
    const calls = [];
    const fetcher = async (url, init = {}) => {
      calls.push({
        url: String(url),
        auth: init.headers.Authorization,
        body: JSON.parse(init.body)
      });
      return Response.json({
        choices: [{ message: { content: "DeepSeek provider probe response" } }],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 20
        }
      });
    };

    const report = await runDeepSeekLiveQa({
      env: {
        DEEPSEEK_API_KEY: "deepseek-secret",
        ATLAS_MODEL_REQUEST_TIMEOUT_MS: "1000"
      },
      fetcher,
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });

    expect(report.status).toBe("ready");
    expect(report.provider).toBe("deepseek");
    expect(report.checks.map((check) => check.task)).toEqual([
      "global_planning",
      "project_genesis",
      "extraction",
      "reader_signal",
      "scene_generation",
      "continuity_audit",
      "export_package"
    ]);
    expect(report.checks.map((check) => check.evidence.model)).toEqual([
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "deepseek-v4-flash",
      "deepseek-v4-flash",
      "deepseek-v4-flash",
      "deepseek-v4-pro",
      "deepseek-v4-pro"
    ]);
    expect(report.checks.every((check) => check.status === "pass")).toBe(true);
    expect(report.checks.every((check) => check.evidence.provider === "deepseek")).toBe(true);
    expect(report.checks.every((check) => check.evidence.usedFallback === false)).toBe(true);
    expect(calls).toHaveLength(7);
    expect(calls.every((call) => call.url === "https://api.deepseek.com/chat/completions")).toBe(true);
    expect(calls.every((call) => call.auth === "Bearer deepseek-secret")).toBe(true);
    expect(calls[1].body).toMatchObject({
      model: "deepseek-v4-flash",
      thinking: { type: "disabled" },
      response_format: { type: "json_object" }
    });
    expect(calls[1].body.reasoning_effort).toBeUndefined();
    expect(calls[2].body).toMatchObject({
      model: "deepseek-v4-flash",
      thinking: { type: "disabled" }
    });
    expect(calls[2].body.reasoning_effort).toBeUndefined();
    expect(calls[0].body).toMatchObject({
      model: "deepseek-v4-pro",
      thinking: { type: "enabled" },
      reasoning_effort: "high"
    });
    expect(JSON.stringify(redactDeepSeekLiveQaReport(report))).not.toContain("deepseek-secret");
  });

  it("writes a redacted DeepSeek QA evidence artifact with audit telemetry", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-deepseek-qa-"));
    try {
      const outputPath = join(root, "evidence", "deepseek-live-qa.json");
      const report = await runDeepSeekLiveQa({
        env: {
          DEEPSEEK_API_KEY: "deepseek-secret",
          ATLAS_MODEL_REQUEST_TIMEOUT_MS: "1000"
        },
        fetcher: async () => Response.json({
          choices: [{ message: { content: "DeepSeek provider probe response with raw creative text" } }],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 20
          }
        }),
        now: () => new Date("2026-07-06T00:00:00.000Z")
      });

      const evidence = buildDeepSeekLiveQaEvidence(report);
      await writeDeepSeekLiveQaEvidence(report, {
        outputPath,
        generatedAt: () => new Date("2026-07-06T00:01:00.000Z")
      });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(evidence).toMatchObject({
        schemaVersion: "atlas.deepseek_live_qa.v1",
        status: "ready",
        provider: "deepseek",
        auditTelemetry: {
          eventType: "deepseek.live_qa",
          provider: "deepseek",
          taskCount: 7,
          passedTaskCount: 7,
          fallbackUsed: false
        }
      });
      expect(evidence.auditTelemetry.totalEstimatedCostUsd).toBeGreaterThan(0);
      expect(evidence.checks.map((check) => check.task)).toEqual([
        "global_planning",
        "project_genesis",
        "extraction",
        "reader_signal",
        "scene_generation",
        "continuity_audit",
        "export_package"
      ]);
      expect(evidence.checks.every((check) => check.usedFallback === false)).toBe(true);
      expect(written.generatedAt).toBe("2026-07-06T00:01:00.000Z");
      expect(written.checks.every((check) => typeof check.contentLength === "number")).toBe(true);
      expect(JSON.stringify(written)).not.toContain("deepseek-secret");
      expect(JSON.stringify(written)).not.toContain("raw creative text");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
