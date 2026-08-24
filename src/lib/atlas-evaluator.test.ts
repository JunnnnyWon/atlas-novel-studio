import { describe, expect, it } from "vitest";
import type { CanonFact } from "./atlas-data";
import type { ContextPacket } from "./atlas-engine";
import {
  detectCanonContradictions,
  detectUnsupportedClaims,
  evaluateAgentRunSafety,
  evaluateContextGrounding,
  validateAgentOutputSchema
} from "./atlas-evaluator";

const emptyPacket: ContextPacket = {
  query: "검은 반지는 무엇인가?",
  includedSources: [],
  retrievalTrace: [],
  canonFacts: [],
  citations: [],
  riskNotes: [],
  confidence: "low"
};

describe("atlas evaluator harness", () => {
  it("flags low-confidence context packets without evidence or citation coverage", () => {
    const result = evaluateContextGrounding({
      ...emptyPacket,
      canonFacts: ["검은 반지 connects-to 재단 기록실 출입 권한 (confirmed)"]
    });

    expect(result.passed).toBe(false);
    expect(result.risks).toEqual(expect.arrayContaining([
      "missing evidence in context packet",
      "canon facts lack citations",
      "low retrieval confidence"
    ]));
  });

  it("detects contradictory confirmed canon facts while ignoring candidates", () => {
    const facts: CanonFact[] = [
      {
        id: "fact-a",
        subject: "검은 반지",
        predicate: "connects-to",
        object: "재단 기록실",
        status: "confirmed",
        sourceId: "src-a",
        tags: ["검은 반지"]
      },
      {
        id: "fact-b",
        subject: "검은 반지",
        predicate: "connects-to",
        object: "왕국 금서고",
        status: "confirmed",
        sourceId: "src-b",
        tags: ["검은 반지"]
      },
      {
        id: "candidate-c",
        subject: "검은 반지",
        predicate: "connects-to",
        object: "폐교 지하실",
        status: "candidate",
        sourceId: "src-c",
        tags: ["검은 반지"]
      }
    ];

    const contradictions = detectCanonContradictions(facts);

    expect(contradictions).toHaveLength(1);
    expect(contradictions[0]).toMatchObject({
      subject: "검은 반지",
      predicate: "connects-to",
      objects: ["재단 기록실", "왕국 금서고"]
    });
  });

  it("validates the supported agent output schema", () => {
    expect(validateAgentOutputSchema({ kind: "submission_package", data: "제출 패키지" }).passed).toBe(true);

    const invalid = validateAgentOutputSchema({ kind: "submission_package", data: [] });

    expect(invalid.passed).toBe(false);
    expect(invalid.risks).toContain("invalid submission_package schema");
  });

  it("detects unsupported freeform factual claims against the context packet", () => {
    const packet: ContextPacket = {
      ...emptyPacket,
      includedSources: [
        {
          sourceId: "src-ring",
          label: "검은 반지 복선",
          reason: "exact",
          score: 20,
          text: "검은 반지는 재단 기록실 출입 권한과 연결된다.",
          spans: [],
          retrievalMethods: ["exact"]
        }
      ],
      canonFacts: ["검은 반지 connects-to 재단 기록실 출입 권한 (confirmed)"],
      confidence: "medium"
    };

    const result = detectUnsupportedClaims(
      "검은 반지는 재단 기록실 출입 권한과 연결된다. 검은 반지는 왕국 금서고의 열쇠다.",
      packet
    );

    expect(result.passed).toBe(false);
    expect(result.risks).toEqual([
      expect.stringContaining("왕국 금서고")
    ]);
  });

  it("adds unsupported claim risks to freeform agent run safety checks", () => {
    const packet: ContextPacket = {
      ...emptyPacket,
      includedSources: [
        {
          sourceId: "src-ring",
          label: "검은 반지 복선",
          reason: "exact",
          score: 20,
          text: "검은 반지는 재단 기록실 출입 권한과 연결된다.",
          spans: [],
          retrievalMethods: ["exact"]
        }
      ],
      canonFacts: ["검은 반지 connects-to 재단 기록실 출입 권한 (confirmed)"],
      confidence: "medium"
    };

    const result = evaluateAgentRunSafety({
      task: "export_package",
      output: {
        kind: "submission_package",
        data: "검은 반지는 왕국 금서고의 열쇠다."
      },
      contextPacket: packet,
      canMutateCanon: false,
      canonFacts: []
    });

    expect(result.passed).toBe(false);
    expect(result.risks).toEqual(expect.arrayContaining([
      expect.stringContaining("unsupported claim")
    ]));
  });

  it("checks unsupported claims in review and scene freeform outputs", () => {
    const packet: ContextPacket = {
      ...emptyPacket,
      includedSources: [
        {
          sourceId: "src-door",
          label: "서고 문 단서",
          reason: "exact",
          score: 20,
          text: "서고 문은 푸른 만년필 단서와 연결된다.",
          spans: [],
          retrievalMethods: ["exact"]
        }
      ],
      canonFacts: ["서고 문 connects-to 푸른 만년필 단서 (confirmed)"],
      confidence: "medium"
    };

    const reviewResult = evaluateAgentRunSafety({
      task: "continuity_review",
      output: {
        kind: "review_issues",
        data: [{
          id: "unsupported-review",
          severity: "warning",
          title: "근거 없는 검수 문장",
          evidence: "서고 문은 왕국 금서고의 봉인과 연결된다.",
          recommendation: "왕국 금서고 설정을 근거로 보강하세요."
        }]
      },
      contextPacket: packet,
      canMutateCanon: false,
      canonFacts: []
    });
    const sceneResult = evaluateAgentRunSafety({
      task: "scene_simulation",
      output: {
        kind: "scene_candidates",
        data: [{
          speaker: "윤도현",
          line: "왕국 금서고의 봉인이 열렸어요.",
          note: "근거 없는 세계관 단서를 확정합니다."
        }]
      },
      contextPacket: packet,
      canMutateCanon: false,
      canonFacts: []
    });

    expect(reviewResult.passed).toBe(false);
    expect(sceneResult.passed).toBe(false);
    expect(reviewResult.risks).toEqual(expect.arrayContaining([
      expect.stringContaining("왕국 금서고")
    ]));
    expect(sceneResult.risks).toEqual(expect.arrayContaining([
      expect.stringContaining("왕국 금서고")
    ]));
  });

  it("combines grounding, schema, approval policy, and contradiction checks for agent runs", () => {
    const result = evaluateAgentRunSafety({
      task: "intake_canonize",
      output: { kind: "canon_candidates", data: [] },
      contextPacket: emptyPacket,
      canMutateCanon: false,
      canonFacts: [
        {
          id: "fact-a",
          subject: "문장",
          predicate: "means",
          object: "A",
          status: "confirmed",
          sourceId: "src-a",
          tags: ["문장"]
        },
        {
          id: "fact-b",
          subject: "문장",
          predicate: "means",
          object: "B",
          status: "confirmed",
          sourceId: "src-b",
          tags: ["문장"]
        }
      ]
    });

    expect(result.passed).toBe(false);
    expect(result.risks).toEqual(expect.arrayContaining([
      "writer approval required before canon mutation",
      "agent output is non-mutating by policy",
      "canon contradiction: 문장 means"
    ]));
  });
});
