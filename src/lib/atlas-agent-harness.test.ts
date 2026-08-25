import { describe, expect, it } from "vitest";
import { buildAgentApiResponse, buildAgentAuditPayload, runAtlasAgent } from "./atlas-agent-harness";

describe("atlas agent harness", () => {
  it("runs continuity review through a role-separated agent with evidence and evaluator result", async () => {
    const result = await runAtlasAgent({
      task: "continuity_review",
      writerInput: "서준은 도현이 회귀한 걸 알고 있었다.",
      project: {
        title: "관계 미스터리 회귀 테스트",
        genre: "여성향 BL 회귀 로맨스 스릴러",
        positioning: "연속성 테스트 fixture",
        logline: "회귀한 주인공이 상대의 진실을 추적한다.",
        target: "정보 비대칭을 선호하는 독자",
        characters: [],
        canonFacts: [
          {
            id: "f-knowledge",
            subject: "강서준",
            predicate: "does-not-know",
            object: "1-5화 기준 윤도현의 회귀 사실",
            status: "confirmed",
            sourceId: "src-knowledge",
            tags: ["지식상태", "회귀"]
          }
        ],
        sources: [
          {
            id: "src-knowledge",
            label: "지식 상태 규칙",
            kind: "clue",
            text: "1-5화 기준 윤도현의 회귀 사실을 아는 인물은 윤도현뿐이다. 강서준은 아직 회귀 사실을 모른다.",
            tags: ["지식상태", "회귀", "강서준"]
          }
        ],
        episodeBeats: [],
        foreshadowing: [],
        readerComments: []
      },
      env: {}
    });

    expect(result.agent).toBe("continuity_review_agent");
    expect(result.canMutateCanon).toBe(false);
    expect(result.modelRun.route.primary.provider).toBe("gemini");
    expect(result.modelRun.route.primary.model).toBe("gemini-3.1-pro-preview");
    expect(result.output.kind).toBe("review_issues");
    expect(result.output.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "knowledge-leak" })
      ])
    );
    expect(result.contextPacket.includedSources.length).toBeGreaterThan(0);
    expect(result.evaluator.passed).toBe(true);
  });

  it("keeps intake canonization non-mutating and returns candidates for writer approval", async () => {
    const result = await runAtlasAgent({
      task: "intake_canonize",
      writerInput: "검은 반지는 재단 기록실 출입 권한이다.",
      label: "작가 메모",
      env: {}
    });

    expect(result.agent).toBe("intake_canonizer_agent");
    expect(result.canMutateCanon).toBe(false);
    expect(result.output.kind).toBe("canon_candidates");
    expect(result.output.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ subject: "검은 반지", status: "candidate" })
      ])
    );
    expect(result.evaluator.risks).toContain("writer approval required before canon mutation");
  });

  it("routes exploratory scene simulation to DeepSeek Flash with local fallback", async () => {
    const result = await runAtlasAgent({
      task: "scene_simulation",
      writerInput: "보호 장면",
      tone: "보호",
      env: {}
    });

    expect(result.agent).toBe("scene_simulation_agent");
    expect(result.modelRun.route.primary).toMatchObject({ provider: "gemini", model: "gemini-3.6-flash" });
    expect(result.output.kind).toBe("scene_candidates");
    expect(result.modelRun.provider).toBe("local");
  });

  it("uses the writer-selected draft when building export packages", async () => {
    const result = await runAtlasAgent({
      task: "export_package",
      writerInput: "제출 패키지 생성",
      selectedDraft: "작가 선택 원고: 문이 닫히기 직전, 주인공은 오래된 예언서를 숨겼다.",
      env: {}
    });

    expect(result.output.kind).toBe("submission_package");
    expect(result.output.data).toContain("작가 선택 원고");
    expect(result.output.data).not.toContain("첫 장면에서");
  });

  it("builds rich redacted audit metadata for provider-backed agent runs", async () => {
    const result = await runAtlasAgent({
      task: "scene_simulation",
      writerInput: "서준이 도현을 보호하는 장면. 원문 노출 금지",
      tone: "보호",
      env: { DEEPSEEK_API_KEY: "deepseek-key" },
      fetcher: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "provider scene output" } }],
            usage: { prompt_tokens: 33, completion_tokens: 12 }
          })
        ),
      contextPacket: {
        query: "보호 장면",
        includedSources: [
          {
            sourceId: "src-secret",
            label: "비밀 원문",
            reason: "exact",
            score: 99,
            text: "원문 노출 금지",
            retrievalMethods: ["exact", "graph"]
          }
        ],
        retrievalTrace: [
          {
            method: "exact",
            sourceId: "src-secret",
            score: 99,
            reason: "exact"
          }
        ],
        canonFacts: ["강서준 protects 윤도현"],
        riskNotes: ["원문 기반 위험 노트"],
        confidence: "high"
      }
    });

    const payload = buildAgentAuditPayload(result);

    expect(payload).toMatchObject({
      task: "scene_simulation",
      agent: "scene_simulation_agent",
      provider: "deepseek",
      model: "deepseek-v4-flash",
      usedFallback: false,
      modelTask: "scene_generation",
      routePrimary: { provider: "gemini", model: "gemini-3.6-flash" },
      routeFallback: { provider: "deepseek", model: "deepseek-v4-pro" },
      outputKind: "scene_candidates",
      evidenceCount: 1,
      contextConfidence: "high",
      retrievalMethods: ["exact", "graph"],
      evaluatorPassed: true,
      riskCount: 1,
      usage: { promptTokens: 33, completionTokens: 12 }
    });
    expect(payload.latencyMs).toEqual(expect.any(Number));
    expect(payload.estimatedCostUsd).toEqual(expect.any(Number));
    expect(payload.attemptCount).toBeGreaterThanOrEqual(1);
    expect(payload.failedAttemptCount).toBe(0);
    expect(JSON.stringify(payload)).not.toContain("원문 노출 금지");
    expect(JSON.stringify(payload)).not.toContain("provider scene output");
    expect(JSON.stringify(payload)).not.toContain("deepseek-key");
  });

  it("builds client-safe agent API responses without prompts or provider internals", async () => {
    const result = await runAtlasAgent({
      task: "scene_simulation",
      writerInput: "서준이 도현을 보호하는 장면",
      tone: "보호",
      env: { DEEPSEEK_API_KEY: "deepseek-key" },
      fetcher: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "provider scene output\n\n".repeat(80) } }],
            usage: { prompt_tokens: 20, completion_tokens: 7 }
          })
        )
    });

    const response = buildAgentApiResponse(result);

    expect(response.modelRun).toMatchObject({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      usedFallback: false,
      route: {
        task: "scene_generation",
        primary: { provider: "gemini", model: "gemini-3.6-flash" },
        fallback: { provider: "deepseek", model: "deepseek-v4-pro" }
      },
      usage: { promptTokens: 20, completionTokens: 7 }
    });
    expect(response.modelNote).toMatchObject({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      usedFallback: false
    });
    expect(response.modelNote.text).toContain("provider scene output");
    expect(response.modelNote.text.length).toBeLessThanOrEqual(600);
    expect("promptMessages" in response).toBe(false);
    expect("content" in response.modelRun).toBe(false);
    expect("endpoint" in response.modelRun.route.primary).toBe(false);
    expect("apiKeyEnv" in response.modelRun.route.primary).toBe(false);
    expect(JSON.stringify(response)).not.toContain("Context packet:");
    expect(JSON.stringify(response)).not.toContain("Writer input:");
    expect(JSON.stringify(response)).not.toContain("deepseek-key");
  });
});
