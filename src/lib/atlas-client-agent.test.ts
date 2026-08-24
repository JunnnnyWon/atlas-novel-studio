import { describe, expect, it } from "vitest";
import { runAtlasClientAgent } from "./atlas-client-agent";

describe("atlas client agent API", () => {
  it("posts agent tasks with beta and workspace headers", async () => {
    const calls: Array<{ input: string; init?: RequestInit }> = [];
    const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ input: input.toString(), init });
      return new Response(
        JSON.stringify({
          task: "context_qa",
          agent: "context_builder_agent",
          canMutateCanon: false,
          contextPacket: {
            query: "강서준은 회귀 사실을 아는가?",
            includedSources: [],
            retrievalTrace: [],
            canonFacts: [],
            riskNotes: [],
            confidence: "low"
          },
          modelRun: {
            provider: "local",
            model: "atlas-local-deterministic",
            usedFallback: true,
            route: {
              task: "global_planning",
              primary: { provider: "glm", model: "glm-5.2" },
              fallback: { provider: "deepseek", model: "deepseek-v4-pro" }
            }
          },
          output: {
            kind: "context_packet",
            data: {
              query: "강서준은 회귀 사실을 아는가?",
              includedSources: [],
              retrievalTrace: [],
              canonFacts: [],
              riskNotes: [],
              confidence: "low"
            }
          },
          evaluator: { passed: false, risks: ["missing evidence in context packet"] }
        })
      );
    };

    const result = await runAtlasClientAgent({
      task: "context_qa",
      writerInput: "강서준은 회귀 사실을 아는가?",
      betaToken: "beta-key",
      tenantId: "Writer A",
      workspaceId: "Novel 1",
      fetcher
    });

    expect(result.agent).toBe("context_builder_agent");
    expect(calls).toHaveLength(1);
    expect(calls[0].input).toBe("/api/agent");
    expect(calls[0].init).toMatchObject({ method: "POST" });
    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("Authorization")).toBe("Bearer beta-key");
    expect(headers.get("X-Atlas-Tenant")).toBe("Writer A");
    expect(headers.get("X-Atlas-Workspace")).toBe("Novel 1");
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({
      task: "context_qa",
      writerInput: "강서준은 회귀 사실을 아는가?"
    });
  });

  it("posts writer-selected drafts for export package agents", async () => {
    const calls: Array<{ init?: RequestInit }> = [];
    await runAtlasClientAgent({
      task: "export_package",
      writerInput: "제출 패키지 생성",
      selectedDraft: "작가가 선택한 제출 샘플 원고",
      fetcher: async (_input, init) => {
        calls.push({ init });
        return new Response(
          JSON.stringify({
            task: "export_package",
            agent: "export_agent",
            canMutateCanon: false,
            contextPacket: {
              query: "제출 패키지 생성",
              includedSources: [],
              retrievalTrace: [],
              canonFacts: [],
              riskNotes: [],
              confidence: "low"
            },
            modelRun: {
              provider: "local",
              model: "atlas-local-deterministic",
              usedFallback: true,
              route: {
                task: "export_package",
                primary: { provider: "deepseek", model: "deepseek-v4-flash" },
                fallback: { provider: "glm", model: "glm-5.2" }
              }
            },
            output: {
              kind: "submission_package",
              data: "# 제출 패키지"
            },
            evaluator: { passed: true, risks: [] }
          })
        );
      }
    });

    expect(JSON.parse(calls[0].init?.body as string)).toMatchObject({
      task: "export_package",
      writerInput: "제출 패키지 생성",
      selectedDraft: "작가가 선택한 제출 샘플 원고"
    });
  });

  it("throws readable errors from failed agent responses", async () => {
    await expect(
      runAtlasClientAgent({
        task: "continuity_review",
        writerInput: "원고",
        fetcher: async () =>
          new Response(JSON.stringify({ reason: "missing project membership" }), {
            status: 403
          })
      })
    ).rejects.toThrow("AI 에이전트 실행 실패: missing project membership");
  });
});
