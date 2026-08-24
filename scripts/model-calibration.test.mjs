import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildModelCalibrationReport,
  formatModelCalibrationReport,
  writeModelCalibrationEvidence
} from "./model-calibration.mjs";

const completeEnv = {
  DEEPSEEK_API_KEY: "deepseek-secret-value"
};

describe("model calibration report", () => {
  it("builds a redacted evaluator calibration matrix for continuity, voice, and export quality", () => {
    const report = buildModelCalibrationReport({
      env: completeEnv,
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });
    const serialized = JSON.stringify(report);

    expect(report).toMatchObject({
      schemaVersion: "atlas.model_calibration.v1",
      generatedAt: "2026-07-06T00:00:00.000Z",
      status: "ready-for-live-calibration",
      calibrationSummary: {
        caseCount: 5,
        falsePositiveCount: 0,
        falseNegativeCount: 0,
        passed: true
      },
      providerReadiness: {
        deepseek: {
          status: "ready"
        }
      }
    });
    expect(report.cases.map((item) => item.id)).toEqual([
      "grounded-export-claim",
      "unsupported-export-claim",
      "voice-drift-detected",
      "continuity-knowledge-leak",
      "clean-continuity-review"
    ]);
    expect(serialized).not.toContain("deepseek-secret-value");
    expect(serialized).not.toContain("zai-secret-value");
  });

  it("accepts DeepSeek as the sole provider while keeping deterministic calibration usable", () => {
    const report = buildModelCalibrationReport({
      env: {
        DEEPSEEK_API_KEY: "deepseek-secret-value"
      },
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });

    expect(report.status).toBe("ready-for-live-calibration");
    expect(report.calibrationSummary.passed).toBe(true);
    expect(report.providerReadiness.glm).toBeUndefined();
  });

  it("counts false positives and false negatives from observed evaluator results", () => {
    const report = buildModelCalibrationReport({
      env: completeEnv,
      observations: {
        "grounded-export-claim": true,
        "unsupported-export-claim": false
      },
      now: () => new Date("2026-07-06T00:00:00.000Z")
    });

    expect(report.status).toBe("calibration-attention");
    expect(report.calibrationSummary).toMatchObject({
      falsePositiveCount: 1,
      falseNegativeCount: 1,
      passed: false
    });
    expect(report.cases.find((item) => item.id === "grounded-export-claim")).toMatchObject({
      outcome: "false-positive"
    });
    expect(report.cases.find((item) => item.id === "unsupported-export-claim")).toMatchObject({
      outcome: "false-negative"
    });
  });

  it("formats a short operator-facing report", () => {
    const text = formatModelCalibrationReport(buildModelCalibrationReport({
      env: completeEnv,
      now: () => new Date("2026-07-06T00:00:00.000Z")
    }));

    expect(text).toContain("Atlas model calibration: ready-for-live-calibration");
    expect(text).toContain("False positives: 0");
    expect(text).toContain("False negatives: 0");
    expect(text).toContain("DeepSeek: ready");
    expect(text).not.toContain("zai-secret-value");
  });

  it("writes a redacted model calibration evidence artifact", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-model-calibration-"));
    try {
      const outputPath = join(root, "model-calibration.json");
      const result = await writeModelCalibrationEvidence({
        env: completeEnv,
        outputPath,
        now: () => new Date("2026-07-06T00:00:00.000Z")
      });
      const written = JSON.parse(await readFile(outputPath, "utf8"));

      expect(result.outputPath).toBe(outputPath);
      expect(written.schemaVersion).toBe("atlas.model_calibration.v1");
      expect(written.calibrationSummary.passed).toBe(true);
      expect(JSON.stringify(written)).not.toContain("deepseek-secret-value");
      expect(JSON.stringify(written)).not.toContain("zai-secret-value");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
