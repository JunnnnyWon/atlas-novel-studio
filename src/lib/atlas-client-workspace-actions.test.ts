import { describe, expect, it } from "vitest";
import {
  runExportPackageClientAction,
  runReaderSignalClientAction,
  startProjectClientAction
} from "./atlas-client-workspace-actions";

function agentResponse(output: unknown) {
  return new Response(
    JSON.stringify({
      task: "reader_signal",
      agent: "reader_signal_agent",
      canMutateCanon: false,
      contextPacket: {
        query: "독자 반응",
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
          task: "reader_signal",
          primary: { provider: "deepseek", model: "deepseek-v4-flash" },
          fallback: { provider: "glm", model: "glm-5.2" }
        }
      },
      output,
      modelNote: {
        provider: "glm",
        model: "glm-5.2",
        usedFallback: false,
        text: "서버 모델 메모"
      },
      evaluator: { passed: true, risks: ["agent output is non-mutating by policy"] }
    })
  );
}

describe("atlas client workspace actions", () => {
  it("starts a project through the project start API with workspace headers", async () => {
    const calls: Array<{ input: string; tenant?: string | null; workspace?: string | null }> = [];
    const result = await startProjectClientAction({
      topic: "계약 결혼을 끝내려던 밤 사라진 계약서 때문에 서로를 의심하는 여성향 BL 미스터리",
      tenantId: "Writer A",
      workspaceId: "Novel 1",
      fetcher: async (input, init) => {
        const headers = new Headers(init?.headers);
        calls.push({
          input: input.toString(),
          tenant: headers.get("X-Atlas-Tenant"),
          workspace: headers.get("X-Atlas-Workspace")
        });
        return new Response(JSON.stringify({
          patch: {
            project: {
              title: "계약서가 사라진 밤",
              genre: "여성향 BL 미스터리",
              positioning: "주제 입력에서 생성",
              logline: "계약서가 사라진 밤 두 사람이 서로를 의심한다.",
              target: "여성향 BL 독자",
              characters: [],
              episodeBeats: [],
              foreshadowing: [],
              readerComments: []
            },
            sources: [],
            canonFacts: []
          },
          source: "provider",
          warnings: [],
          modelRun: {
            provider: "deepseek",
            model: "deepseek-v4-flash",
            usedFallback: false
          }
        }));
      }
    });

    expect(calls).toEqual([{ input: "/api/project/start", tenant: "Writer A", workspace: "Novel 1" }]);
    expect(result.usedServer).toBe(true);
    expect(result.patch.project?.title).toBe("계약서가 사라진 밤");
    expect(result.message).toContain("프로젝트 생성 완료");
  });

  it("falls back to local project genesis when the project start API fails", async () => {
    const result = await startProjectClientAction({
      topic: "온실에서 죽고 하루 전으로 회귀한 BL 미스터리",
      fetcher: async () => new Response(JSON.stringify({ reason: "offline" }), { status: 503 })
    });

    expect(result.usedServer).toBe(false);
    expect(result.patch.project?.title).toContain("온실");
    expect(result.message).toContain("로컬 프로젝트 생성으로 대체");
  });

  it("loads reader signals through the audited agent path", async () => {
    const calls: string[] = [];
    const result = await runReaderSignalClientAction({
      fetcher: async (input) => {
        calls.push(input.toString());
        return agentResponse({
          kind: "reader_signals",
          data: [
            {
              comment: { id: "r-server", episode: 4, text: "서버 독자 반응" },
              category: "전개 반응",
              actionability: "high"
            }
          ]
        });
      }
    });

    expect(calls).toEqual(["/api/agent"]);
    expect(result.usedServer).toBe(true);
    expect(result.signals[0]).toMatchObject({
      category: "전개 반응",
      actionability: "high"
    });
    expect(result.modelNote?.text).toBe("서버 모델 메모");
    expect(result.message).toContain("독자 반응 에이전트 완료");
  });

  it("falls back to local reader signals when the agent call fails", async () => {
    const result = await runReaderSignalClientAction({
      project: {
        title: "독자 반응 테스트 작품",
        genre: "미스터리",
        positioning: "독자 반응 테스트 fixture",
        logline: "푸른 만년필 단서를 추적하는 미스터리",
        target: "단서 회수를 기대하는 독자",
        characters: [],
        canonFacts: [],
        sources: [],
        episodeBeats: [],
        foreshadowing: [],
        readerComments: [
          {
            id: "r-typo",
            episode: 3,
            text: "오탈자 있어요. 서고가 서고오로 되어 있습니다."
          }
        ]
      },
      fetcher: async () => new Response(JSON.stringify({ reason: "offline" }), { status: 503 })
    });

    expect(result.usedServer).toBe(false);
    expect(result.signals.length).toBeGreaterThan(0);
    expect(result.message).toContain("로컬 독자 반응으로 대체");
  });

  it("loads export packages through the audited agent path", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const result = await runExportPackageClientAction({
      selectedDraft: "작가 선택 원고: 서버로 보내야 하는 본문",
      fetcher: async (_input, init) => {
        requests.push(JSON.parse(init?.body as string));
        return agentResponse({
          kind: "submission_package",
          data: "# 서버 제출 패키지"
        });
      }
    });

    expect(result.usedServer).toBe(true);
    expect(requests[0]).toMatchObject({
      selectedDraft: "작가 선택 원고: 서버로 보내야 하는 본문"
    });
    expect(result.exportPackage).toBe("# 서버 제출 패키지");
    expect(result.modelNote?.text).toBe("서버 모델 메모");
    expect(result.message).toContain("제출 패키지 에이전트 완료");
  });

  it("falls back to the local export package when the agent call fails", async () => {
    const result = await runExportPackageClientAction({
      selectedDraft: "작가 선택 원고: 로컬 패키지에 들어가야 하는 본문",
      fetcher: async () => new Response(JSON.stringify({ reason: "offline" }), { status: 503 })
    });

    expect(result.usedServer).toBe(false);
    expect(result.exportPackage).toContain("새 작품");
    expect(result.exportPackage).toContain("작가 선택 원고: 로컬 패키지에 들어가야 하는 본문");
    expect(result.exportPackage).not.toContain("첫 장면에서");
    expect(result.message).toContain("로컬 제출 패키지로 대체");
  });
});
