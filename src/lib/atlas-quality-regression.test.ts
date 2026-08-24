import { describe, expect, it } from "vitest";
import {
  ATLAS_QUALITY_REGRESSION_SET,
  runQualityRegressionSet
} from "./atlas-quality-regression";

describe("atlas quality regression set", () => {
  it("keeps a deterministic benchmark set for quality and cost gates", () => {
    expect(ATLAS_QUALITY_REGRESSION_SET.map((caseItem) => caseItem.id)).toEqual([
      "grounded-export-claim",
      "unsupported-export-claim",
      "fallback-cost-budget"
    ]);
  });

  it("flags unsupported claims and records estimated model cost", () => {
    const report = runQualityRegressionSet();

    expect(report.cases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "grounded-export-claim",
          passed: true
        }),
        expect.objectContaining({
          id: "unsupported-export-claim",
          passed: false,
          risks: expect.arrayContaining([
            expect.stringContaining("unsupported claim")
          ])
        }),
        expect.objectContaining({
          id: "fallback-cost-budget",
          passed: true,
          estimatedCostUsd: expect.any(Number)
        })
      ])
    );
    expect(report.totalEstimatedCostUsd).toBeLessThanOrEqual(report.maxEstimatedCostUsd);
    expect(report.failedCaseIds).toEqual(["unsupported-export-claim"]);
  });
});
