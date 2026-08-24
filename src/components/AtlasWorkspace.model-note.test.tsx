import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AtlasWorkspace, ContextSection, DraftSection, ExportSection, HomeSection, ImportSection, ModelNotePanel, ReaderSection, SceneSection, StoryBibleSection, isLegacyDemoWorkspaceScope } from "./AtlasWorkspace";
import type { AgentApiResponse } from "@/lib/atlas-agent-harness";
import type { AtlasProject } from "@/lib/atlas-data";
import {
  analyzeMarketIntelligence,
  analyzeReaderSignals,
  editCanonCandidate,
  generateStoryBible,
  importSourceText,
  mergeCanonCandidates,
  mergeWorkspaceProject,
  simulateScene,
  type ContextPacket,
  type ReviewDraftBatchResult
} from "@/lib/atlas-engine";

describe("ModelNotePanel", () => {
  it("renders sanitized provider output metadata for writer-visible agent notes", () => {
    const modelNote: NonNullable<AgentApiResponse["modelNote"]> = {
      provider: "glm",
      model: "glm-5.2",
      usedFallback: false,
      text: "회귀 사실은 아직 강서준에게 공개하지 않는 편이 긴장 유지에 유리합니다."
    };

    const html = renderToStaticMarkup(createElement(ModelNotePanel, { modelNote }));

    expect(html).toContain("AI 모델 메모");
    expect(html).toContain("glm/glm-5.2");
    expect(html).toContain(modelNote.text);
    expect(html).not.toContain("fallback");
  });

  it("marks fallback model notes without exposing prompt internals", () => {
    const html = renderToStaticMarkup(
      createElement(ModelNotePanel, {
        modelNote: {
          provider: "deepseek",
          model: "deepseek-v4-flash",
          usedFallback: true,
          text: "검토 결과는 작가 승인 전까지 canon에 반영되지 않습니다."
        }
      })
    );

    expect(html).toContain("deepseek/deepseek-v4-flash");
    expect(html).toContain("fallback");
    expect(html).not.toContain("promptMessages");
    expect(html).not.toContain("apiKeyEnv");
  });
});

describe("AtlasWorkspace access operations", () => {
  it("renders billing operations and candidate review workflow in the access tab", () => {
    const TestableWorkspace = AtlasWorkspace as React.ComponentType<Record<string, unknown>>;
    const html = renderToStaticMarkup(
      createElement(TestableWorkspace, {
        initialActiveTab: "access",
        initialOpsSummary: {
          workspace: { tenantId: "writer-a", workspaceId: "novel-1" },
          billing: {
            period: "rolling",
            ledgerKind: "postgres",
            costCapUsd: 2,
            totalCostUsd: 0.06,
            remainingBudgetUsd: 1.94,
            utilizationPct: 3,
            fallbackRatePct: 50,
            failedAttemptCount: 1,
            invoiceReady: true,
            paymentLedger: {
              schemaVersion: "atlas.payment_ledger.v1",
              currency: "USD",
              totalUsd: 0.06,
              invoiceReady: true,
              lineItems: [
                {
                  provider: "glm",
                  model: "glm-5.2",
                  quantity: 1,
                  amountUsd: 0.04
                }
              ]
            },
            providerLines: [
              {
                provider: "glm",
                model: "glm-5.2",
                runCount: 1,
                totalCostUsd: 0.04,
                averageCostUsd: 0.04,
                averageLatencyMs: 1000
              }
            ],
            policy: {
              rawPromptsStored: false,
              rawManuscriptStored: false,
              externalPaymentLedger: true
            }
          },
          audit: { totalEvents: 2, byType: { "canon.reviewed": 1 }, byActor: { writer: 1 } },
          policy: { redacted: true, manuscriptTextStored: false, promptTextStored: false }
        },
        initialCandidateReviews: [
          {
            at: "2026-07-06T00:00:00.000Z",
            candidateId: "candidate-ring",
            decision: "ready_for_owner",
            reviewerRole: "writer",
            commentLength: 12
          }
        ]
      })
    );

    expect(html).toContain("운영 비용 대시보드");
    expect(html).toContain("월간 비용 cap");
    expect(html).toContain("$2.00");
    expect(html).toContain("provider별 비용");
    expect(html).toContain("glm / glm-5.2");
    expect(html).toContain("정산 export atlas.payment_ledger.v1");
    expect(html).toContain("line item 1개");
    expect(html).toContain("후보 리뷰 워크플로");
    expect(html).toContain("candidate-ring");
    expect(html).toContain("owner 승인 대기");
    expect(html).not.toContain("promptMessages");
  });
});

describe("HomeSection", () => {
  const generatedProject: AtlasProject = {
    title: "계약서가 사라진 밤",
    genre: "여성향 BL 계약 미스터리",
    positioning: "개인 작가용 주제 기반 자동 기획 데모",
    logline: "이혼 계약을 끝내려던 밤 사라진 계약서 때문에 두 남자는 서로를 의심한다.",
    target: "정보 비대칭과 후회 서사를 선호하는 여성향 BL 독자",
    characters: [
      {
        id: "c-1",
        name: "한이현",
        role: "계약을 끝내려는 주인공",
        publicProfile: "계약 관계를 정리하려 하지만 사라진 문서 때문에 다시 얽힌다.",
        secret: "계약서 마지막 조항을 기억한다.",
        voiceAnchors: ["짧은 문장", "눌러 말하는 분노"],
        relationshipAxes: ["의심", "후회"]
      },
      {
        id: "c-2",
        name: "서재운",
        role: "계약서를 숨긴 듯한 상대",
        publicProfile: "다정하지만 핵심 질문에는 답하지 않는다.",
        secret: "계약서가 사라진 이유를 일부 알고 있다.",
        voiceAnchors: ["낮은 존댓말", "우회하는 대답"],
        relationshipAxes: ["보호", "은폐"]
      }
    ],
    canonFacts: [],
    sources: [],
    episodeBeats: [],
    foreshadowing: [
      {
        id: "clue-contract",
        label: "사라진 계약서",
        setupEpisode: 1,
        payoffTarget: "5화에서 마지막 조항으로 회수",
        status: "open"
      }
    ],
    readerComments: []
  };

  it("detects the old demo workspace scope so browser storage can migrate to the generic starter", () => {
    expect(isLegacyDemoWorkspaceScope({ tenantId: "demo", workspaceId: "before-death" })).toBe(true);
    expect(isLegacyDemoWorkspaceScope({ tenantId: "writer-local", workspaceId: "new-project" })).toBe(false);
    expect(isLegacyDemoWorkspaceScope({ tenantId: "demo", workspaceId: "new-project" })).toBe(false);
  });

  it("renders the default workspace as a genre-general blank starter, not the demo novel", () => {
    const html = renderToStaticMarkup(createElement(AtlasWorkspace));

    expect(html).toContain("새 작품");
    expect(html).toContain("주제 한 줄로 시작");
    expect(html).toContain("AI 프로젝트 생성");
    expect(html).toContain("writer-local");
    expect(html).toContain("new-project");
    expect(html).not.toContain("죽기 전에, 너를 의심해야 했다.");
    expect(html).not.toContain("윤도현");
    expect(html).not.toContain("강서준");
    expect(html).not.toContain("검은 반지");
    expect(html).not.toContain("before-death");
    expect(html).not.toContain("데모 작품");
  });

  it("renders a writer-first one-line project start panel for generated projects", () => {
    const html = renderToStaticMarkup(
      createElement(HomeSection, {
        authMode: "open",
        betaTokenInput: "",
        hasBetaToken: false,
        onLoadWorkspace: async () => undefined,
        onLogoutSession: async () => undefined,
        onProjectTopicChange: () => undefined,
        onSaveBetaToken: () => undefined,
        onSaveWorkspace: async () => undefined,
        onSaveWorkspaceScope: () => undefined,
        onStartProject: async () => undefined,
        onTenantChange: () => undefined,
        onTokenChange: () => undefined,
        onWorkspaceChange: () => undefined,
        project: generatedProject,
        projectTopic: "계약 결혼을 끝내려던 밤 사라진 계약서 때문에 서로를 의심하는 BL",
        syncMessage: "서버 저장소와 아직 동기화하지 않았습니다.",
        tenantInput: "demo",
        workspaceInput: "before-death",
        workspacePatch: {
          project: {
            title: generatedProject.title,
            genre: generatedProject.genre,
            positioning: generatedProject.positioning,
            logline: generatedProject.logline,
            target: generatedProject.target,
            characters: generatedProject.characters,
            episodeBeats: generatedProject.episodeBeats,
            foreshadowing: generatedProject.foreshadowing,
            readerComments: generatedProject.readerComments
          },
          sources: [],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("주제 한 줄로 시작");
    expect(html).toContain("AI 프로젝트 생성");
    expect(html).toContain("계약서가 사라진 밤");
    expect(html).toContain("여성향 BL 계약 미스터리");
    expect(html).toContain("계약 결혼을 끝내려던 밤");
    expect(html).not.toContain("죽기 전에, 너를 의심해야 했다.");
  });

  it("uses a genre-general project topic placeholder", () => {
    const html = renderToStaticMarkup(
      createElement(HomeSection, {
        authMode: "open",
        betaTokenInput: "",
        hasBetaToken: false,
        onLoadWorkspace: async () => undefined,
        onLogoutSession: async () => undefined,
        onProjectTopicChange: () => undefined,
        onSaveBetaToken: () => undefined,
        onSaveWorkspace: async () => undefined,
        onSaveWorkspaceScope: () => undefined,
        onStartProject: async () => undefined,
        onTenantChange: () => undefined,
        onTokenChange: () => undefined,
        onWorkspaceChange: () => undefined,
        project: generatedProject,
        projectTopic: "",
        syncMessage: "서버 저장소와 아직 동기화하지 않았습니다.",
        tenantInput: "demo",
        workspaceInput: "before-death",
        workspacePatch: {
          project: {
            title: generatedProject.title,
            genre: generatedProject.genre,
            positioning: generatedProject.positioning,
            logline: generatedProject.logline,
            target: generatedProject.target,
            characters: generatedProject.characters,
            episodeBeats: generatedProject.episodeBeats,
            foreshadowing: generatedProject.foreshadowing,
            readerComments: generatedProject.readerComments
          },
          sources: [],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("예: 탑을 오르는 마법사가");
    expect(html).not.toContain("placeholder=&quot;예: 계약 결혼을 끝내려던 밤");
  });
});

describe("ImportSection", () => {
  it("shows source span and confidence metadata for approval candidates", () => {
    const analysis = importSourceText({
      label: "작가 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });

    const html = renderToStaticMarkup(
      createElement(ImportSection, {
        analysis,
        importLabel: "작가 메모",
        importText: "검은 반지는 재단 기록실 출입 권한이다.",
        onAnalyze: () => undefined,
        onApproveAllCandidates: async () => undefined,
        onDecide: async () => undefined,
        onMergeCandidates: () => undefined,
        onUpdateCandidate: () => undefined,
        onLabelChange: () => undefined,
        onTextChange: () => undefined,
        onUploadFile: async () => undefined,
        workspacePatch: {
          sources: [analysis.source],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("근거 span");
    expect(html).toContain(analysis.source.spans?.[0]?.id);
    expect(html).toContain("신뢰도");
    expect(html).toContain("82%");
  });

  it("renders candidate edit fields and merge controls before approval", () => {
    const first = importSourceText({
      label: "작가 메모 A",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const second = importSourceText({
      label: "작가 메모 B",
      text: "검은 반지는 8화에서 재단 기록실 출입 권한으로 회수된다."
    });
    const analysis = {
      source: first.source,
      candidates: [first.candidates[0]!, second.candidates[0]!]
    };

    const html = renderToStaticMarkup(
      createElement(ImportSection, {
        analysis,
        importLabel: "작가 메모",
        importText: "검은 반지는 재단 기록실 출입 권한이다.",
        onAnalyze: () => undefined,
        onApproveAllCandidates: async () => undefined,
        onDecide: async () => undefined,
        onMergeCandidates: () => undefined,
        onUpdateCandidate: () => undefined,
        onLabelChange: () => undefined,
        onTextChange: () => undefined,
        onUploadFile: async () => undefined,
        workspacePatch: {
          sources: [analysis.source],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("후보 수정");
    expect(html).toContain("subject");
    expect(html).toContain("object");
    expect(html).toContain("선택 후보 병합");
  });

  it("renders candidate edit and merge diff history before approval", () => {
    const first = importSourceText({
      label: "작가 메모 A",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const second = importSourceText({
      label: "작가 메모 B",
      text: "검은 반지는 8화에서 재단 기록실 출입 권한으로 회수된다."
    });
    const edited = editCanonCandidate(first.candidates[0]!, {
      object: "재단 기록실 B동 출입 권한"
    });
    const merged = mergeCanonCandidates(edited, second.candidates[0]!);

    const html = renderToStaticMarkup(
      createElement(ImportSection, {
        analysis: {
          source: first.source,
          candidates: [merged]
        },
        importLabel: "작가 메모",
        importText: "검은 반지는 재단 기록실 출입 권한이다.",
        onAnalyze: () => undefined,
        onApproveAllCandidates: async () => undefined,
        onDecide: async () => undefined,
        onMergeCandidates: () => undefined,
        onUpdateCandidate: () => undefined,
        onLabelChange: () => undefined,
        onTextChange: () => undefined,
        onUploadFile: async () => undefined,
        workspacePatch: {
          sources: [first.source, second.source],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("변경 이력");
    expect(html).toContain("edited");
    expect(html).toContain("merged");
    expect(html).toContain("object");
    expect(html).toContain(first.candidates[0]?.id);
    expect(html).toContain(second.candidates[0]?.id);
  });

  it("renders a bulk approval action while preserving per-candidate evidence metadata", () => {
    const analysis = importSourceText({
      label: "판타지 설정 메모",
      text:
        "인물 아린은 기억을 잃은 마법사다. 장소 은빛 도서관은 마법 계약이 보관되는 곳이다."
    });

    const html = renderToStaticMarkup(
      createElement(ImportSection, {
        analysis,
        importLabel: "판타지 설정 메모",
        importText: analysis.source.text,
        onAnalyze: () => undefined,
        onApproveAllCandidates: async () => undefined,
        onDecide: async () => undefined,
        onMergeCandidates: () => undefined,
        onUpdateCandidate: () => undefined,
        onLabelChange: () => undefined,
        onTextChange: () => undefined,
        onUploadFile: async () => undefined,
        workspacePatch: {
          sources: [analysis.source],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("전체 후보 승인");
    expect(html).toContain("신뢰도 72%");
    expect(html).toContain(analysis.source.spans?.[0]?.id);
    expect(html).toContain(analysis.source.spans?.[1]?.id);
  });

  it("uses genre-general empty candidate guidance instead of demo-only examples", () => {
    const analysis = importSourceText({
      label: "자유 메모",
      text: "오늘은 문장 분위기만 짧게 적는다."
    });

    const html = renderToStaticMarkup(
      createElement(ImportSection, {
        analysis,
        importLabel: "자유 메모",
        importText: analysis.source.text,
        onAnalyze: () => undefined,
        onApproveAllCandidates: async () => undefined,
        onDecide: async () => undefined,
        onMergeCandidates: () => undefined,
        onUpdateCandidate: () => undefined,
        onLabelChange: () => undefined,
        onTextChange: () => undefined,
        onUploadFile: async () => undefined,
        workspacePatch: {
          sources: [analysis.source],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("인물/장소/사건/관계/복선/장르");
    expect(html).not.toContain("검은 반지");
    expect(html).not.toContain("강서준");
  });

  it("renders a browser panel for Character Card and Lorebook import into the approval queue", () => {
    const html = renderToStaticMarkup(
      createElement(ImportSection, {
        analysis: null,
        importLabel: "외부 카드",
        importText: "",
        interopText: "{\"spec\":\"chara_card_v2\"}",
        interopMessage: "외부 자료는 승인 전 canon이 아닙니다.",
        onAnalyze: () => undefined,
        onApproveAllCandidates: async () => undefined,
        onDecide: async () => undefined,
        onImportCharacterCard: () => undefined,
        onImportLorebook: () => undefined,
        onInteropTextChange: () => undefined,
        onMergeCandidates: () => undefined,
        onUpdateCandidate: () => undefined,
        onLabelChange: () => undefined,
        onTextChange: () => undefined,
        onUploadFile: async () => undefined,
        workspacePatch: {
          sources: [],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("Character Card / Lorebook Import");
    expect(html).toContain("RisuAI");
    expect(html).toContain("SillyTavern");
    expect(html).toContain("Character Card 후보로 가져오기");
    expect(html).toContain("Lorebook 후보로 가져오기");
    expect(html).toContain("승인 전 canon이 아닙니다.");
    expect(html).toContain("외부 자료는 승인 전 canon이 아닙니다.");
  });

  it("filters approval candidates by changed edit or merge history", () => {
    const changedSource = importSourceText({
      label: "변경 후보 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const unchangedSource = importSourceText({
      label: "일반 후보 메모",
      text: "인물 아린은 기억을 잃은 마법사다."
    });
    const changedCandidate = editCanonCandidate(changedSource.candidates[0]!, {
      object: "재단 기록실 B동 출입 권한"
    });
    const FilterableImportSection = ImportSection as React.ComponentType<Record<string, unknown>>;

    const html = renderToStaticMarkup(
      createElement(FilterableImportSection, {
        analysis: {
          source: changedSource.source,
          candidates: [changedCandidate, unchangedSource.candidates[0]!]
        },
        candidateFilter: "changed",
        importLabel: "작가 메모",
        importText: changedSource.source.text,
        onAnalyze: () => undefined,
        onApproveAllCandidates: async () => undefined,
        onDecide: async () => undefined,
        onMergeCandidates: () => undefined,
        onUpdateCandidate: () => undefined,
        onLabelChange: () => undefined,
        onTextChange: () => undefined,
        onUploadFile: async () => undefined,
        workspacePatch: {
          sources: [changedSource.source, unchangedSource.source],
          canonFacts: []
        }
      })
    );

    expect(html).toContain("후보 필터");
    expect(html).toContain("변경 이력 있음");
    expect(html).toContain("검은 반지");
    expect(html).not.toContain("아린");
  });
});

describe("ContextSection", () => {
  it("renders a writer-readable context packet inspector instead of only raw JSON", () => {
    const packet: ContextPacket = {
      query: "검은 반지 회수 가능성",
      includedSources: [
        {
          sourceId: "src-ring",
          label: "7화 반지 복선",
          reason: "질문 키워드 exact hit + graph neighbor",
          score: 31,
          text: "검은 반지는 재단 기록실 출입 권한과 연결된다.",
          spans: [{
            id: "span-ring-1",
            sourceId: "src-ring",
            startOffset: 0,
            endOffset: 27,
            text: "검은 반지는 재단 기록실 출입 권한",
            hash: "hash-ring",
            summary: "반지가 기록실 권한과 연결됨",
            rightsStatus: "user_uploaded"
          }],
          retrievalMethods: ["exact", "graph", "summary"]
        }
      ],
      retrievalTrace: [
        {
          method: "exact",
          sourceId: "src-ring",
          score: 12,
          reason: "검은 반지 exact match"
        },
        {
          method: "graph",
          sourceId: "src-ring",
          score: 9,
          reason: "반지 -> 재단 기록실 edge"
        }
      ],
      retrievalPlan: {
        queryType: "continuity_review",
        plannedMethods: ["exact", "vector", "graph", "summary"],
        uncertaintyPolicy: "근거가 부족하면 canon 확정을 제안하지 않는다."
      },
      contextBudget: {
        maxSources: 6,
        includedSourceIds: ["src-ring"],
        clippedSourceIds: ["src-old-draft"],
        priorityRules: ["confirmed canon 우선", "최근 회차 우선"]
      },
      canonFacts: ["검은 반지 connects-to 재단 기록실 출입 권한 (confirmed)"],
      citations: [{
        sourceId: "src-ring",
        sourceSpanId: "span-ring-1",
        label: "7화 반지 복선",
        summary: "반지가 기록실 권한과 연결됨",
        hash: "hash-ring"
      }],
      riskNotes: ["초안의 금서고 설정은 아직 canon이 아님"],
      confidence: "high"
    };

    const html = renderToStaticMarkup(
      createElement(ContextSection, {
        packet,
        query: "검은 반지 회수 가능성",
        onQueryChange: () => undefined,
        onSearch: () => undefined
      })
    );

    expect(html).toContain("Context Packet Inspector");
    expect(html).toContain("검색 계획");
    expect(html).toContain("continuity_review");
    expect(html).toContain("exact");
    expect(html).toContain("vector");
    expect(html).toContain("graph");
    expect(html).toContain("summary");
    expect(html).toContain("근거 소스");
    expect(html).toContain("7화 반지 복선");
    expect(html).toContain("span-ring-1");
    expect(html).toContain("원문 span drill-down");
    expect(html).toContain("offset 0-27");
    expect(html).toContain("검은 반지는 재단 기록실 출입 권한");
    expect(html).toContain("rights user_uploaded");
    expect(html).toContain("Canon Facts");
    expect(html).toContain("컨텍스트 예산");
    expect(html).toContain("src-old-draft");
    expect(html).toContain("리스크");
    expect(html).toContain("초안의 금서고 설정은 아직 canon이 아님");
    expect(html).toContain("Prompt Stack / Raw JSON");
  });

  it("separates prompt instruction and style constraints from source context", () => {
    const packet: ContextPacket = {
      query: "문체 기준",
      includedSources: [
        {
          sourceId: "src-style",
          label: "문체 기준",
          reason: "style retrieval",
          score: 18,
          text: "문장은 짧고 긴장감 있게 유지한다. 대사는 서로 섞이지 않아야 한다.",
          spans: [],
          retrievalMethods: ["vector"]
        }
      ],
      retrievalTrace: [],
      retrievalPlan: {
        queryType: "style_review",
        plannedMethods: ["vector", "summary"],
        uncertaintyPolicy: "스타일 근거가 없으면 문체 단정을 피한다."
      },
      contextBudget: {
        maxSources: 6,
        includedSourceIds: ["src-style"],
        clippedSourceIds: [],
        priorityRules: ["style source 우선"]
      },
      canonFacts: [],
      citations: [],
      riskNotes: [],
      confidence: "medium"
    };

    const html = renderToStaticMarkup(
      createElement(ContextSection, {
        packet,
        query: "문체 기준",
        onQueryChange: () => undefined,
        onSearch: () => undefined
      })
    );

    expect(html).toContain("Prompt Components");
    expect(html).toContain("Instruction");
    expect(html).toContain("근거 기반 답변");
    expect(html).toContain("Style Constraint");
    expect(html).toContain("문체 기준: 문장은 짧고 긴장감 있게 유지한다.");
  });

  it("filters visible context sources by retrieval method", () => {
    const packet: ContextPacket = {
      query: "자료 필터",
      includedSources: [
        {
          sourceId: "src-vector",
          label: "Vector Source",
          reason: "semantic match",
          score: 21,
          text: "벡터 검색으로 찾은 자료",
          spans: [],
          retrievalMethods: ["vector"]
        },
        {
          sourceId: "src-exact",
          label: "Exact Only Source",
          reason: "exact match",
          score: 11,
          text: "정확 일치로만 찾은 자료",
          spans: [],
          retrievalMethods: ["exact"]
        }
      ],
      retrievalTrace: [],
      retrievalPlan: {
        queryType: "general",
        plannedMethods: ["exact", "vector"],
        uncertaintyPolicy: "필터는 근거 표시만 좁힌다."
      },
      contextBudget: {
        maxSources: 6,
        includedSourceIds: ["src-vector", "src-exact"],
        clippedSourceIds: [],
        priorityRules: ["필터링 전 원본 패킷 보존"]
      },
      canonFacts: [],
      citations: [],
      riskNotes: [],
      confidence: "medium"
    };
    const FilterableContextSection = ContextSection as React.ComponentType<Record<string, unknown>>;

    const html = renderToStaticMarkup(
      createElement(FilterableContextSection, {
        packet,
        query: "자료 필터",
        sourceFilter: "vector",
        onQueryChange: () => undefined,
        onSearch: () => undefined
      })
    );
    const sourceListHtml = html.slice(html.indexOf("context-source-list"), html.indexOf("json-panel"));

    expect(html).toContain("근거 필터");
    expect(html).toContain("vector");
    expect(sourceListHtml).toContain("Vector Source");
    expect(sourceListHtml).not.toContain("Exact Only Source");
  });
});

describe("SceneSection", () => {
  it("renders candidate comparison as writer review notes instead of swipe UX", () => {
    const html = renderToStaticMarkup(
      createElement(SceneSection, {
        simulation: simulateScene("의심"),
        onSendToCanonCandidate: () => undefined,
        onSendToDraft: () => undefined,
        onSimulate: () => undefined
      })
    );

    expect(html).toContain("후보 비교");
    expect(html).toContain("갈등 장면");
    expect(html).toContain("단서 장면");
    expect(html).toContain("화해 장면");
    expect(html).toContain("장점");
    expect(html).toContain("장르 적합성");
    expect(html).toContain("canon 위험");
    expect(html).toContain("선택 전 검토");
    expect(html).toContain("선택 후보만 초안으로 보내기");
    expect(html).toContain("선택 후보만 canon 후보로 보내기");
    expect(html).not.toContain("swipe");
  });
});

describe("DraftSection", () => {
  it("renders episode-sized batch review results for long manuscripts", () => {
    const batchResult: ReviewDraftBatchResult = {
      mode: "batch",
      itemCount: 2,
      issueCount: 2,
      severityCounts: {
        critical: 1,
        warning: 1,
        info: 0
      },
      recommendations: [
        "critical 1건: canon/지식 상태 충돌 회차를 먼저 수정하세요.",
        "warning 1건: 반복 표현, 속도, 장면 언어를 회차별로 정리하세요."
      ],
      items: [
        {
          index: 0,
          episode: 1,
          title: "도입",
          draftBytes: 120,
          issueCount: 1,
          severityCounts: { critical: 1, warning: 0, info: 0 },
          issues: [{
            id: "knowledge-leak",
            severity: "critical",
            title: "인물 지식 상태 오류",
            evidence: "서준은 현재 canon 기준 회귀 사실을 알지 못합니다.",
            recommendation: "먼저 reveal 회차와 근거 canon을 승인하세요."
          }]
        },
        {
          index: 1,
          episode: 2,
          title: "반복 표현",
          draftBytes: 80,
          issueCount: 1,
          severityCounts: { critical: 0, warning: 1, info: 0 },
          issues: [{
            id: "style-repeat",
            severity: "warning",
            title: "반복 표현",
            evidence: "`차갑게`가 반복됩니다.",
            recommendation: "행동 기반 표현으로 일부 교체하세요."
          }]
        }
      ]
    };

    const html = renderToStaticMarkup(
      createElement(DraftSection, {
        draft: "단일 초안",
        issues: [],
        batchDraftsText: "1화 도입\n서준은 회귀 사실을 알고 있었다.",
        batchResult,
        onBatchDraftsChange: () => undefined,
        onBatchReview: () => undefined,
        onChange: () => undefined,
        onReview: () => undefined
      })
    );

    expect(html).toContain("회차별 batch 검수");
    expect(html).toContain("critical 1");
    expect(html).toContain("1화 도입");
    expect(html).toContain("canon/지식 상태 충돌 회차");
    expect(html).toContain("반복 표현");
  });
});

describe("ExportSection", () => {
  it("renders platform-specific submission preset choices", () => {
    const html = renderToStaticMarkup(
      createElement(ExportSection, {
        exportPackage: "# 제출 패키지",
        platformPresetId: "generic-webnovel",
        onPlatformPresetChange: () => undefined,
        onRefresh: () => undefined
      })
    );

    expect(html).toContain("제출 양식 preset");
    expect(html).toContain("범용 웹소설 제출");
    expect(html).toContain("CP 검토용");
    expect(html).toContain("연재 런칭용");
    expect(html).toContain("공개 플랫폼 제안형");
    expect(html).toContain("오픈 연재/승급형");
  });
});

describe("ReaderSection", () => {
  it("renders market intelligence as reference signals, not automatic creative direction", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderSection, {
        onRefresh: () => undefined,
        signals: analyzeReaderSignals(),
        marketSignals: analyzeMarketIntelligence()
      })
    );

    expect(html).toContain("시장/플랫폼 참고");
    expect(html).toContain("추천 태그");
    expect(html).toContain("카피 후보");
    expect(html).toContain("도입부 메모");
    expect(html).toContain("자동 결정하지 않는다");
  });
});

describe("StoryBibleSection", () => {
  it("renders genre expectation and taboo-turn review notes", () => {
    const bible = generateStoryBible(
      mergeWorkspaceProject({
        project: {
          title: "탑의 마지막 마법사",
          genre: "판타지",
          genrePresetId: "fantasy",
          positioning: "판타지 검수 테스트",
          logline: "마법사가 탑의 금기를 추적한다.",
          target: "성장 보상과 세계관 비밀을 기대하는 독자",
          characters: [],
          episodeBeats: [{
            episode: 1,
            title: "탑의 문",
            goal: "탑에 들어간다.",
            conflict: "경비병이 막는다.",
            reveal: "주인공은 갑자기 근거 없이 최강 마법을 각성해 모두를 이긴다.",
            emotionalReward: "빠른 승리",
            cliffhanger: "탑이 열린다."
          }],
          foreshadowing: [],
          readerComments: []
        },
        sources: [],
        canonFacts: []
      })
    );

    const html = renderToStaticMarkup(createElement(StoryBibleSection, { bible }));

    expect(html).toContain("장르 기대/금기 검수");
    expect(html).toContain("무근거 파워업");
    expect(html).toContain("성장 보상");
    expect(html).toContain("작가 검토 필요");
  });

  it("renders the relationship timeline as evidence-backed notes instead of game meters", () => {
    const bible = generateStoryBible(
      mergeWorkspaceProject({
        sources: [
          {
            id: "src-party",
            label: "5화 동료 균열",
            kind: "episode",
            text: "5화 기준 주인공과 동료의 관계는 신뢰보다 의심이 커진다.",
            tags: ["5화", "관계", "신뢰", "의심"]
          },
          {
            id: "src-party-jump",
            label: "6화 급격한 화해",
            kind: "episode",
            text: "6화 기준 주인공과 동료의 관계는 의심 없이 완전히 회복된다.",
            tags: ["6화", "관계", "화해"]
          }
        ],
        canonFacts: [
          {
            id: "fact-party-5",
            subject: "주인공과 동료",
            predicate: "relationship-state",
            object: "5화 기준 신뢰보다 의심이 커진다",
            status: "confirmed",
            sourceId: "src-party",
            tags: ["관계", "신뢰", "의심"]
          },
          {
            id: "fact-party-6",
            subject: "주인공과 동료",
            predicate: "relationship-state",
            object: "6화 기준 의심 없이 완전히 회복된다",
            status: "confirmed",
            sourceId: "src-party-jump",
            tags: ["관계", "화해"]
          }
        ]
      })
    );

    const html = renderToStaticMarkup(createElement(StoryBibleSection, { bible }));

    expect(html).toContain("관계 변화 타임라인");
    expect(html).toContain("주인공과 동료");
    expect(html).toContain("신뢰");
    expect(html).toContain("의심");
    expect(html).toContain("급격");
    expect(html).not.toContain("호감도");
  });

  it("renders genre-specific relationship highlight axes", () => {
    const bible = generateStoryBible({
      ...mergeWorkspaceProject({
        sources: [
          {
            id: "src-party",
            label: "5화 동료 균열",
            kind: "episode",
            text: "5화 기준 주인공과 동료의 관계는 신뢰보다 의심이 커진다.",
            tags: ["5화", "관계", "신뢰", "의심"]
          }
        ],
        canonFacts: [
          {
            id: "fact-party-5",
            subject: "주인공과 동료",
            predicate: "relationship-state",
            object: "5화 기준 동료 신뢰와 갈등이 동시에 커진다",
            status: "confirmed",
            sourceId: "src-party",
            tags: ["관계", "동료", "갈등"]
          }
        ]
      }),
      genre: "판타지",
      genrePresetId: "fantasy"
    });

    const html = renderToStaticMarkup(createElement(StoryBibleSection, { bible }));

    expect(html).toContain("장르별 강조 축");
    expect(html).toContain("trust");
    expect(html).toContain("conflict");
    expect(html).toContain("debt");
  });

  it("renders foreshadowing ledger risk and payoff information", () => {
    const bible = generateStoryBible(
      mergeWorkspaceProject({
        sources: [
          {
            id: "src-clue",
            label: "복선 메모",
            kind: "clue",
            text: "2화에서 낡은 열쇠를 설치하고 12화에서 금서고 출입 권한으로 회수한다.",
            tags: ["낡은 열쇠", "복선", "금서고"]
          }
        ],
        canonFacts: [
          {
            id: "fact-key",
            subject: "낡은 열쇠",
            predicate: "pays-off-in",
            object: "12화에서 금서고 출입 권한으로 회수",
            status: "confirmed",
            sourceId: "src-clue",
            tags: ["낡은 열쇠", "복선", "금서고"]
          }
        ]
      })
    );

    const html = renderToStaticMarkup(createElement(StoryBibleSection, { bible }));

    expect(html).toContain("복선 Ledger");
    expect(html).toContain("낡은 열쇠");
    expect(html).toContain("risk high");
    expect(html).toContain("12화");
    expect(html).toContain("복선 기준");
    expect(html).toContain("최대 4화");
    expect(html).toContain("너무 늦");
  });

  it("filters source evidence ledger by source kind", () => {
    const bible = generateStoryBible(
      mergeWorkspaceProject({
        sources: [
          {
            id: "src-clue-filter",
            label: "단서 필터 메모",
            kind: "clue",
            text: "낡은 열쇠는 3화에서 다시 보인다.",
            tags: ["단서", "열쇠"]
          },
          {
            id: "src-episode-filter",
            label: "회차 필터 메모",
            kind: "episode",
            text: "4화는 추격전으로 끝난다.",
            tags: ["회차", "추격"]
          }
        ],
        canonFacts: []
      })
    );
    const FilterableStoryBibleSection = StoryBibleSection as React.ComponentType<Record<string, unknown>>;

    const html = renderToStaticMarkup(
      createElement(FilterableStoryBibleSection, {
        bible,
        sourceKindFilter: "clue"
      })
    );

    expect(html).toContain("Source kind filter");
    expect(html).toContain("단서 필터 메모");
    expect(html).not.toContain("회차 필터 메모");
  });
});
