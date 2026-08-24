import type { ContextPacket } from "./atlas-engine";
import { detectUnsupportedClaims } from "./atlas-evaluator";
import { estimateModelCostUsd, type ModelRunResult } from "./atlas-model-router";

type QualityRegressionCase =
  | {
      id: "grounded-export-claim" | "unsupported-export-claim";
      kind: "grounding";
      text: string;
      contextPacket: ContextPacket;
    }
  | {
      id: "fallback-cost-budget";
      kind: "cost";
      model: string;
      usage: NonNullable<ModelRunResult["usage"]>;
    };

export type QualityRegressionCaseResult = {
  id: QualityRegressionCase["id"];
  passed: boolean;
  risks: string[];
  estimatedCostUsd: number;
};

export type QualityRegressionReport = {
  cases: QualityRegressionCaseResult[];
  failedCaseIds: QualityRegressionCase["id"][];
  totalEstimatedCostUsd: number;
  maxEstimatedCostUsd: number;
};

const benchmarkContextPacket: ContextPacket = {
  query: "검은 반지와 재단 기록실",
  includedSources: [{
    sourceId: "benchmark-ring-source",
    label: "검은 반지 복선",
    reason: "quality regression benchmark evidence",
    score: 24,
    text: "검은 반지는 재단 기록실 출입 권한과 연결된다.",
    spans: [],
    retrievalMethods: ["exact"]
  }],
  retrievalTrace: [],
  retrievalPlan: {
    queryType: "fact_lookup",
    plannedMethods: ["exact"],
    uncertaintyPolicy: "품질 회귀 테스트는 고정 근거만 사용한다."
  },
  contextBudget: {
    maxSources: 4,
    includedSourceIds: ["benchmark-ring-source"],
    clippedSourceIds: [],
    priorityRules: ["근거 문장과 정합되는 주장만 통과"]
  },
  canonFacts: ["검은 반지 connects-to 재단 기록실 출입 권한 (confirmed)"],
  citations: [],
  riskNotes: [],
  confidence: "medium"
};

export const ATLAS_QUALITY_REGRESSION_SET: QualityRegressionCase[] = [
  {
    id: "grounded-export-claim",
    kind: "grounding",
    text: "검은 반지는 재단 기록실 출입 권한과 연결된다.",
    contextPacket: benchmarkContextPacket
  },
  {
    id: "unsupported-export-claim",
    kind: "grounding",
    text: "검은 반지는 왕국 금서고의 열쇠다.",
    contextPacket: benchmarkContextPacket
  },
  {
    id: "fallback-cost-budget",
    kind: "cost",
    model: "deepseek-v4-flash",
    usage: {
      promptTokens: 500,
      completionTokens: 200
    }
  }
];

function evaluateRegressionCase(caseItem: QualityRegressionCase, maxEstimatedCostUsd: number): QualityRegressionCaseResult {
  if (caseItem.kind === "cost") {
    const estimatedCostUsd = estimateModelCostUsd(caseItem.model, caseItem.usage);
    return {
      id: caseItem.id,
      passed: estimatedCostUsd <= maxEstimatedCostUsd,
      risks: estimatedCostUsd > maxEstimatedCostUsd ? [`cost budget exceeded: ${estimatedCostUsd}`] : [],
      estimatedCostUsd
    };
  }

  const grounding = detectUnsupportedClaims(caseItem.text, caseItem.contextPacket);
  return {
    id: caseItem.id,
    passed: grounding.passed,
    risks: grounding.risks,
    estimatedCostUsd: 0
  };
}

export function runQualityRegressionSet(maxEstimatedCostUsd = 0.00015): QualityRegressionReport {
  const cases = ATLAS_QUALITY_REGRESSION_SET.map((caseItem) => evaluateRegressionCase(caseItem, maxEstimatedCostUsd));
  const totalEstimatedCostUsd = Number(
    cases.reduce((sum, caseResult) => sum + caseResult.estimatedCostUsd, 0).toFixed(8)
  );

  return {
    cases,
    failedCaseIds: cases.filter((caseResult) => !caseResult.passed).map((caseResult) => caseResult.id),
    totalEstimatedCostUsd,
    maxEstimatedCostUsd
  };
}
