import { describe, expect, it } from "vitest";
import {
  analyzeReaderSignals,
  analyzeMarketIntelligence,
  applyCanonDecision,
  buildContextPacket,
  compareSceneCandidates,
  editCanonCandidate,
  generateExportPackage,
  generateExportMarkdownContract,
  generateForeshadowingLedger,
  generatePlanningBoard,
  generateRelationshipTimeline,
  evaluateGenreExpectations,
  generateStoryBible,
  hydrateWorkspaceState,
  importSourceText,
  mergeCanonCandidates,
  mergeWorkspaceProject,
  reviewDraft,
  reviewDraftBatch,
  sceneCandidateToCanonCandidate,
  sceneCandidateToDraft,
  simulateScene
} from "./atlas-engine";
import { atlasProject, type AtlasProject } from "./atlas-data";

function regressionProject(): AtlasProject {
  return {
    title: "관계 미스터리 회귀 테스트",
    genre: "여성향 BL 회귀 로맨스 스릴러",
    genrePresetId: "bl",
    positioning: "연속성/관계/복선 회귀 테스트 fixture",
    logline: "회귀한 주인공이 자신을 죽였을지도 모르는 상대의 진실을 추적한다.",
    target: "의심, 후회, 정보 비대칭, 복선 회수를 선호하는 독자",
    characters: [
      {
        id: "c-dohyun",
        name: "윤도현",
        role: "회귀한 주인공",
        publicProfile: "한 달 전으로 돌아와 사건을 다시 조사한다.",
        secret: "회귀 전 죽음의 순간을 기억한다.",
        voiceAnchors: ["짧은 독백", "의심을 숨기는 평정", "감정이 새는 반문"],
        relationshipAxes: ["의심", "후회"]
      },
      {
        id: "c-seojun",
        name: "강서준",
        role: "의심받는 상대",
        publicProfile: "다정하지만 핵심 질문에는 답하지 않는다.",
        secret: "주인공을 보호하기 위해 일부 진실을 숨긴다.",
        voiceAnchors: ["낮은 존댓말", "감정을 눌러 말하는 다정함", "핵심을 비껴가는 대답"],
        relationshipAxes: ["보호", "은폐"]
      }
    ],
    canonFacts: [
      {
        id: "f-knowledge",
        subject: "강서준",
        predicate: "does-not-know",
        object: "1-5화 기준 윤도현의 회귀 사실",
        status: "confirmed",
        sourceId: "src-knowledge",
        tags: ["지식상태", "회귀", "정보비대칭"]
      },
      {
        id: "f-ring",
        subject: "검은 반지",
        predicate: "connects-to",
        object: "재단 기록실 출입 권한",
        status: "planned",
        sourceId: "src-ring",
        tags: ["검은 반지", "복선", "기록실"]
      }
    ],
    sources: [
      {
        id: "src-knowledge",
        label: "지식 상태 규칙",
        kind: "clue",
        text: "1-5화 기준 회귀 사실을 명확히 아는 인물은 윤도현뿐이다. 강서준은 도현의 행동 변화를 의심하지만 회귀 사실은 알지 못한다.",
        tags: ["지식상태", "회귀", "정보비대칭"]
      },
      {
        id: "src-ring",
        label: "검은 반지 복선",
        kind: "clue",
        text: "검은 반지는 재단 기록실 출입 권한과 연결된다. 8화 전에는 완전한 의미가 공개되지 않는다.",
        tags: ["검은 반지", "복선", "기록실"]
      }
    ],
    episodeBeats: [
      {
        episode: 1,
        title: "첫 번째 의심",
        goal: "회귀 사실과 생존 목표를 인식한다.",
        conflict: "믿었던 상대를 이전처럼 대할 수 없다.",
        reveal: "사건까지 남은 시간은 한 달이다.",
        emotionalReward: "공포와 결심을 동시에 제공한다.",
        cliffhanger: "상대가 사건 당일과 같은 말을 건넨다."
      }
    ],
    foreshadowing: [
      {
        id: "clue-ring",
        label: "검은 반지",
        setupEpisode: 2,
        callbackEpisode: 3,
        payoffTarget: "8화에서 재단 기록실 출입 권한으로 회수",
        status: "callback-due"
      }
    ],
    readerComments: [
      {
        id: "r-typo",
        episode: 3,
        text: "오탈자 있어요. 기록실이 기룩실로 되어 있습니다."
      },
      {
        id: "r-toxic",
        episode: 4,
        text: "이딴 전개면 망해라 같은 말은 작가에게 보여줄 필요 없는 악성 반응입니다."
      }
    ]
  };
}

describe("atlas local engine", () => {
  it("builds a context packet with evidence for regression questions", () => {
    const packet = buildContextPacket("회귀 사실을 누가 알고 있는가?", regressionProject());

    expect(packet.confidence).not.toBe("low");
    expect(packet.includedSources.some((source) => source.text.includes("회귀 사실"))).toBe(true);
    expect(packet.canonFacts.some((fact) => fact.includes("회귀"))).toBe(true);
  });

  it("detects a knowledge leak when Seojun knows regression too early", () => {
    const issues = reviewDraft("서준은 도현이 회귀한 걸 알고 있었다. 그는 차갑게 차갑게 웃었다.", regressionProject());

    expect(issues.some((issue) => issue.id === "knowledge-leak")).toBe(true);
    expect(issues.some((issue) => issue.id === "style-repeat")).toBe(true);
  });

  it("flags dialogue voice drift when a speaker uses another character's voice anchors", () => {
    const issues = reviewDraft([
      "도현: \"괜찮습니다. 제가 처리하겠습니다.\"",
      "서준: \"왜 이렇게 흔들려?\""
    ].join("\n"), regressionProject());

    const voiceIssue = issues.find((issue) => issue.id === "voice-drift");
    expect(voiceIssue).toMatchObject({
      severity: "warning",
      title: "캐릭터 말투 혼선"
    });
    expect(voiceIssue?.evidence).toContain("도현");
    expect(voiceIssue?.evidence).toContain("강서준");
  });

  it("reviews long manuscripts as episode-sized batches with aggregate severity counts", () => {
    const result = reviewDraftBatch([
      { episode: 1, title: "도입", text: "서준은 도현이 회귀한 걸 알고 있었다." },
      { episode: 2, title: "문체 반복", text: "그는 차갑게 차갑게 웃었다." }
    ], regressionProject());

    expect(result.mode).toBe("batch");
    expect(result.itemCount).toBe(2);
    expect(result.issueCount).toBeGreaterThanOrEqual(2);
    expect(result.severityCounts.critical).toBeGreaterThan(0);
    expect(result.severityCounts.warning).toBeGreaterThan(0);
    expect(result.items[0]).toMatchObject({
      episode: 1,
      title: "도입",
      issueCount: expect.any(Number)
    });
    expect(result.items[0]?.issues.some((issue) => issue.id === "knowledge-leak")).toBe(true);
    expect(result.items[1]?.issues.some((issue) => issue.id === "style-repeat")).toBe(true);
    expect(result.recommendations).toEqual(
      expect.arrayContaining([
        expect.stringContaining("critical"),
        expect.stringContaining("warning")
      ])
    );
  });

  it("classifies actionable reader signals and hides toxic comments", () => {
    const signals = analyzeReaderSignals(regressionProject());

    expect(signals.some((signal) => signal.category === "오탈자" && signal.actionability === "high")).toBe(true);
    expect(signals.some((signal) => signal.category === "악성 댓글" && signal.actionability === "hide")).toBe(true);
  });

  it("builds market intelligence from genre tags, copy, and opening hook notes without auto-deciding direction", () => {
    const project = mergeWorkspaceProject({
      project: {
        title: "은빛 도서관의 마지막 마법사",
        genre: "판타지 미스터리",
        genrePresetId: "fantasy",
        positioning: "범용 장르 프로젝트",
        logline: "기억을 잃은 마법사가 사라진 스승의 일지를 발견하며 왕국의 금기를 추적한다.",
        target: "세계관 비밀과 성장 보상을 원하는 판타지 독자",
        characters: [],
        episodeBeats: [{
          episode: 1,
          title: "사라진 일지",
          goal: "스승의 일지를 발견하고 금기를 암시한다.",
          conflict: "마법사 길드는 일지의 존재를 부정한다.",
          reveal: "일지 첫 장에 주인공의 이름이 적혀 있다.",
          emotionalReward: "상실감과 탐구 욕망을 동시에 건다.",
          cliffhanger: "도서관 문이 스스로 잠긴다."
        }],
        foreshadowing: [],
        readerComments: []
      },
      sources: [],
      canonFacts: []
    });

    const signals = analyzeMarketIntelligence(project);

    expect(signals.platformTags[0]?.tags).toEqual(expect.arrayContaining(["판타지", "세계관", "마법"]));
    expect(signals.copySuggestions[0]).toContain("기억을 잃은 마법사");
    expect(signals.openingHookNotes[0]).toContain("1화");
    expect(signals.decisionPolicy).toContain("자동 결정하지 않는다");
  });

  it("flags genre-specific reader expectation and taboo-turn risks", () => {
    const project = mergeWorkspaceProject({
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
    });

    const review = evaluateGenreExpectations(project);

    expect(review.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          axis: "taboo_turn",
          title: expect.stringContaining("무근거 파워업")
        }),
        expect.objectContaining({
          axis: "reader_expectation",
          title: expect.stringContaining("성장 보상")
        })
      ])
    );
  });

  it("compares scene candidates by writer-facing strengths, genre fit, and canon risk", () => {
    const simulation = simulateScene("의심", atlasProject);
    const comparisons = compareSceneCandidates(simulation, atlasProject);

    expect(comparisons).toHaveLength(simulation.candidates.length);
    expect(comparisons[0]).toEqual(
      expect.objectContaining({
        speaker: simulation.candidates[0]?.speaker,
        genreFit: expect.stringContaining("미스터리"),
        canonRisk: "low",
        recommendation: expect.stringContaining("선택 전 검토")
      })
    );
    expect(comparisons[0]?.strengths.length).toBeGreaterThan(0);
    expect(comparisons[0]?.risks).toEqual(expect.arrayContaining([expect.stringContaining("비정본")]));
  });

  it("supports expanded genre-neutral scene tone presets", () => {
    for (const tone of ["갈등", "단서", "화해"] as const) {
      const simulation = simulateScene(tone, atlasProject);

      expect(simulation.tone).toBe(tone);
      expect(simulation.candidates).toHaveLength(2);
      expect(simulation.comparisons).toHaveLength(2);
      expect(simulation.candidates.map((candidate) => candidate.note).join(" ")).toContain(tone);
    }
  });

  it("sends only the selected scene candidate to draft text or canon candidate queue", () => {
    const simulation = simulateScene("의심", atlasProject);
    const selected = simulation.candidates[0]!;
    const skipped = simulation.candidates[1]!;

    const draft = sceneCandidateToDraft("기존 초안", selected);
    const analysis = sceneCandidateToCanonCandidate(selected, { tone: simulation.tone });

    expect(draft).toContain("기존 초안");
    expect(draft).toContain(selected.line);
    expect(draft).not.toContain(skipped.line);
    expect(analysis.candidates).toHaveLength(1);
    expect(analysis.candidates[0]).toMatchObject({
      subject: selected.speaker,
      predicate: "scene-candidate",
      object: selected.line,
      status: "candidate"
    });
    expect(analysis.source.text).toContain(selected.line);
    expect(analysis.source.text).not.toContain(skipped.line);
  });

  it("generates a submission package from approved project data", () => {
    const packet = generateExportPackage(regressionProject());

    expect(packet).toContain("관계 미스터리 회귀 테스트");
    expect(packet).toContain("인물표");
    expect(packet).toContain("초반 회차 계획");
    expect(packet).toContain("IP 확장 포인트");
  });

  it("includes approved workspace canon in the submission package", () => {
    const project = mergeWorkspaceProject({
      sources: [
        {
          id: "src-blue-pen",
          label: "푸른 만년필 단서",
          kind: "clue",
          text: "푸른 만년필은 재단 서고 출입 기록의 위조 흔적과 연결된다.",
          tags: ["푸른 만년필", "재단 서고", "위조"]
        }
      ],
      canonFacts: [
        {
          id: "fact-blue-pen",
          subject: "푸른 만년필",
          predicate: "connects-to",
          object: "재단 서고 출입 기록 위조",
          status: "confirmed",
          sourceId: "src-blue-pen",
          tags: ["푸른 만년필", "위조"]
        }
      ]
    });

    const packet = generateExportPackage(project);

    expect(packet).toContain("확정 canon");
    expect(packet).toContain("푸른 만년필 connects-to 재단 서고 출입 기록 위조");
  });

  it("generates a platform-ready submission package without unapproved canon", () => {
    const project = mergeWorkspaceProject({
      sources: [
        {
          id: "src-secret-door",
          label: "비밀 문 설정",
          kind: "clue",
          text: "비밀 문은 왕국 금서고로 이어지지만 12화 전에는 공개하지 않는다.",
          tags: ["비밀 문", "금서고", "복선"]
        }
      ],
      canonFacts: [
        {
          id: "fact-secret-door",
          subject: "비밀 문",
          predicate: "connects-to",
          object: "왕국 금서고",
          status: "confirmed",
          sourceId: "src-secret-door",
          tags: ["비밀 문", "금서고"]
        },
        {
          id: "candidate-hidden-king",
          subject: "왕",
          predicate: "is",
          object: "최종 흑막",
          status: "candidate",
          sourceId: "src-secret-door",
          tags: ["반전"]
        }
      ]
    });

    const packet = generateExportPackage(project);

    expect(packet).toContain("기획 의도");
    expect(packet).toContain("시놉시스");
    expect(packet).toContain("세계관/설정");
    expect(packet).toContain("샘플 원고");
    expect(packet).toContain("IP 확장 브리프");
    expect(packet).toContain("비밀 문 connects-to 왕국 금서고");
    expect(packet).not.toContain("최종 흑막");
  });

  it("adapts export-package emphasis to the selected genre instead of hardcoding BL", () => {
    const fantasyPacket = generateExportPackage({
      ...atlasProject,
      title: "금서고의 마법사",
      genre: "정통 판타지",
      target: "세계관 규칙과 성장 서사를 선호하는 판타지 독자",
      sources: [
        {
          id: "src-magic-rule",
          label: "마법 규칙",
          kind: "synopsis",
          text: "마법사는 금서고의 이름을 직접 말하면 기억 일부를 잃는다.",
          tags: ["마법", "금서고", "규칙"]
        }
      ],
      canonFacts: [
        {
          id: "fact-magic-rule",
          subject: "금서고",
          predicate: "obeys-rule",
          object: "이름을 직접 말하면 기억 일부를 잃는다",
          status: "confirmed",
          sourceId: "src-magic-rule",
          tags: ["세계관", "마법", "규칙"]
        }
      ]
    });
    const romancePacket = generateExportPackage({
      ...atlasProject,
      title: "다시 쓰는 고백",
      genre: "현대 로맨스",
      target: "감정선과 관계 변화를 선호하는 로맨스 독자",
      canonFacts: [
        {
          id: "fact-relationship-romance",
          subject: "주인공과 상대",
          predicate: "relationship-state",
          object: "5화 기준 신뢰보다 오해가 앞선다",
          status: "confirmed",
          sourceId: "src-ep-5",
          tags: ["관계", "감정선", "오해"]
        }
      ]
    });

    expect(fantasyPacket).toContain("장르별 강조");
    expect(fantasyPacket).toContain("세계관 규칙");
    expect(fantasyPacket).toContain("금서고 obeys-rule 이름을 직접 말하면 기억 일부를 잃는다");
    expect(romancePacket).toContain("관계 감정선");
    expect(romancePacket).not.toContain("BL 전용");
  });

  it("uses only the writer-selected draft in export packages", () => {
    const packet = generateExportPackage(atlasProject, {
      selectedDraft: "선택된 원고: 아린은 은빛 도서관의 잠긴 문 앞에서 멈췄다."
    });

    expect(packet).toContain("샘플 원고");
    expect(packet).toContain("선택된 원고: 아린은 은빛 도서관의 잠긴 문 앞에서 멈췄다.");
    expect(packet).not.toContain("첫 장면에서");
  });

  it("builds a markdown contract for document conversion", () => {
    const contract = generateExportMarkdownContract(regressionProject(), {
      selectedDraft: "작가 선택 초안 본문"
    });

    expect(contract.format).toBe("atlas.export.markdown.v1");
    expect(contract.sections).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "logline", title: "로그라인" }),
      expect.objectContaining({ id: "sample_manuscript", title: "샘플 원고", body: "작가 선택 초안 본문" }),
      expect.objectContaining({ id: "approved_canon", source: "confirmed_canon_only" })
    ]));
    expect(contract.markdown).toContain("# 관계 미스터리 회귀 테스트");
    expect(contract.markdown).toContain("## 샘플 원고");
    expect(contract.markdown).toContain("작가 선택 초안 본문");
  });

  it("orders export sections with a genre-specific submission template", () => {
    const mysteryContract = generateExportMarkdownContract({
      ...atlasProject,
      genre: "미스터리/스릴러",
      genrePresetId: "mystery"
    });
    const fantasyContract = generateExportMarkdownContract({
      ...atlasProject,
      genre: "판타지",
      genrePresetId: "fantasy"
    });
    const mysteryOrder = mysteryContract.sections.map((section) => section.id);
    const fantasyOrder = fantasyContract.sections.map((section) => section.id);

    expect(mysteryContract.submissionTemplate).toMatchObject({
      id: "mystery-evidence-first",
      toneGuide: expect.stringContaining("단서")
    });
    expect(mysteryOrder.indexOf("genre_emphasis")).toBeLessThan(mysteryOrder.indexOf("synopsis"));
    expect(mysteryOrder.indexOf("approved_canon")).toBeLessThan(mysteryOrder.indexOf("episode_plan"));
    expect(fantasyContract.submissionTemplate).toMatchObject({
      id: "worldbuilding-first",
      toneGuide: expect.stringContaining("세계관")
    });
    expect(fantasyOrder.indexOf("world_settings")).toBeLessThan(fantasyOrder.indexOf("characters"));
  });

  it("adds platform-specific submission requirements for CP review packages", () => {
    const contract = generateExportMarkdownContract(atlasProject, {
      selectedDraft: "작가 선택 원고",
      platformPresetId: "cp-review"
    });
    const platformSection = contract.sections.find((section) => section.id === "platform_requirements");

    expect(contract.platformPreset).toMatchObject({
      id: "cp-review",
      label: "CP 검토용"
    });
    expect(platformSection).toMatchObject({
      title: "플랫폼 제출 체크리스트",
      source: "derived_brief"
    });
    expect(platformSection?.body).toContain("CP 검토");
    expect(platformSection?.body).toContain("확정 canon");
    expect(platformSection?.body).toContain("샘플 원고");
    expect(contract.markdown).toContain("## 플랫폼 제출 체크리스트");
    expect(contract.markdown).toContain("CP 검토");
  });

  it("includes advanced genre planning rubric in the story bible", () => {
    const bible = generateStoryBible({
      ...atlasProject,
      genre: "미스터리/스릴러",
      genrePresetId: "mystery",
      logline: "계약서 실종과 알리바이 공백을 추적하며 진범을 찾는다."
    });

    expect(bible.planningRubric).toMatchObject({
      preset: "미스터리/스릴러"
    });
    expect(bible.planningRubric.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          criterion: "공정한 단서 설계",
          status: "covered"
        }),
        expect.objectContaining({
          criterion: "용의자 동기와 알리바이",
          revisionPrompt: expect.stringContaining("알리바이")
        })
      ])
    );
  });

  it("adds richer platform submission specs for public proposal and open serial workflows", () => {
    const proposal = generateExportMarkdownContract(atlasProject, {
      platformPresetId: "naver-proposal"
    });
    const serial = generateExportMarkdownContract(atlasProject, {
      platformPresetId: "munpia-serial"
    });
    const proposalSection = proposal.sections.find((section) => section.id === "platform_requirements");
    const serialSection = serial.sections.find((section) => section.id === "platform_requirements");

    expect(proposal.platformPreset.spec).toMatchObject({
      channel: "public-platform-proposal",
      submissionMode: "proposal-form"
    });
    expect(proposal.platformPreset.spec.sourceNotes).toEqual(
      expect.arrayContaining([
        expect.stringContaining("작가 정보"),
        expect.stringContaining("시놉시스 양식")
      ])
    );
    expect(proposalSection?.body).toContain("공개 플랫폼 제안");
    expect(proposalSection?.body).toContain("사전 점검");
    expect(proposalSection?.body).toContain("시놉시스 양식");

    expect(serial.platformPreset.spec).toMatchObject({
      channel: "open-serial-workflow",
      submissionMode: "serial-upgrade-support"
    });
    expect(serial.platformPreset.spec.preflightChecks).toEqual(
      expect.arrayContaining([
        expect.stringContaining("프로필과 작품"),
        expect.stringContaining("승급")
      ])
    );
    expect(serialSection?.body).toContain("오픈 연재/승급형");
    expect(serialSection?.body).toContain("작가지원");
  });

  it("builds a story bible from characters, approved canon, foreshadowing, and source evidence", () => {
    const project = mergeWorkspaceProject({
      sources: [
        {
          id: "src-window",
          label: "7화 창가 메모",
          kind: "episode",
          text: "7화에서 강서준은 윤도현에게 창가 쪽 단서를 보여주지만 회귀 사실은 아직 알지 못한다.",
          tags: ["7화", "강서준", "윤도현", "창가"]
        }
      ],
      canonFacts: [
        {
          id: "fact-window-relationship",
          subject: "윤도현과 강서준",
          predicate: "relationship-state",
          object: "7화 기준 의심보다 보호가 한 단계 앞선다",
          status: "confirmed",
          sourceId: "src-window",
          tags: ["관계", "감정선", "보호"]
        }
      ]
    });

    const bible = generateStoryBible(mergeWorkspaceProject({
      sources: project.sources,
      canonFacts: project.canonFacts
    }, regressionProject()));

    expect(bible.overview.title).toBe("관계 미스터리 회귀 테스트");
    expect(bible.characters.map((character) => character.name)).toEqual(["윤도현", "강서준"]);
    expect(bible.knowledgeRules.some((fact) => fact.subject === "강서준")).toBe(true);
    expect(bible.relationshipStates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subject: "윤도현과 강서준",
          object: "7화 기준 의심보다 보호가 한 단계 앞선다"
        })
      ])
    );
    expect(bible.foreshadowing.callbackDue.map((item) => item.label)).toContain("검은 반지");
    expect(bible.canonByStatus.confirmed.some((fact) => fact.sourceId === "src-window")).toBe(true);
    expect(bible.sourceLedger).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: "src-window",
          label: "7화 창가 메모",
          canonCount: 1
        })
      ])
    );
  });

  it("builds a genre-neutral relationship and emotion timeline with evidence and warnings", () => {
    const project = mergeWorkspaceProject({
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
    });

    const timeline = generateRelationshipTimeline(project);

    expect(timeline.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          participants: "주인공과 동료",
          episode: 5,
          axes: expect.objectContaining({
            trust: expect.any(Number),
            suspicion: expect.any(Number),
            conflict: expect.any(Number)
          }),
          evidenceSourceId: "src-party"
        })
      ])
    );
    expect(timeline.warnings.some((warning) => warning.includes("급격"))).toBe(true);
  });

  it("highlights different relationship axes by genre preset", () => {
    const fantasyTimeline = generateRelationshipTimeline({
      ...atlasProject,
      genre: "판타지",
      genrePresetId: "fantasy",
      canonFacts: [
        {
          id: "fact-party-trust",
          subject: "주인공과 동료",
          predicate: "relationship-state",
          object: "5화 기준 동료 신뢰와 갈등이 동시에 커진다",
          status: "confirmed",
          sourceId: "src-party",
          tags: ["관계", "동료", "갈등"]
        }
      ]
    });
    const romanceTimeline = generateRelationshipTimeline({
      ...atlasProject,
      genre: "현대 로맨스",
      genrePresetId: "romance",
      canonFacts: [
        {
          id: "fact-romance",
          subject: "주인공과 상대",
          predicate: "relationship-state",
          object: "4화 기준 오해와 끌림이 동시에 커진다",
          status: "confirmed",
          sourceId: "src-romance",
          tags: ["관계", "감정선", "오해"]
        }
      ]
    });

    expect(fantasyTimeline.highlightAxes).toEqual(expect.arrayContaining(["trust", "conflict", "debt"]));
    expect(romanceTimeline.highlightAxes).toEqual(expect.arrayContaining(["affection", "trust", "suspicion"]));
    expect(fantasyTimeline.highlightAxes).not.toEqual(romanceTimeline.highlightAxes);
  });

  it("builds a foreshadowing ledger with setup, callback, payoff, risk, and related characters", () => {
    const project = mergeWorkspaceProject({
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
    });

    const ledger = generateForeshadowingLedger(project);

    expect(ledger.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "낡은 열쇠",
          setup: expect.objectContaining({ episode: 2 }),
          payoff: expect.objectContaining({ episode: 12 }),
          risk: "high",
          relatedCharacters: expect.any(Array)
        })
      ])
    );
    expect(ledger.warnings.some((warning) => warning.includes("너무 늦"))).toBe(true);
  });

  it("uses genre foreshadowing timing presets when warning about delayed payoff", () => {
    const project = mergeWorkspaceProject({
      project: {
        ...atlasProject,
        genre: "미스터리/스릴러",
        genrePresetId: "mystery"
      },
      sources: [
        {
          id: "src-mystery-clue",
          label: "미스터리 단서",
          kind: "clue",
          text: "1화에 낡은 열쇠가 등장하고 6화에서 비밀문 열쇠로 회수된다.",
          tags: ["낡은 열쇠", "복선"]
        }
      ],
      canonFacts: [
        {
          id: "fact-mystery-clue",
          subject: "낡은 열쇠",
          predicate: "pays-off",
          object: "6화에서 비밀문 열쇠로 회수",
          status: "confirmed",
          sourceId: "src-mystery-clue",
          tags: ["낡은 열쇠", "복선", "미스터리"]
        }
      ]
    });

    const ledger = generateForeshadowingLedger(project);

    expect(ledger.genrePolicy).toMatchObject({
      density: "high",
      maxSetupToPayoffEpisodes: 4
    });
    expect(ledger.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("미스터리/스릴러 기준")
      ])
    );
  });

  it("connects foreshadowing ledger risks to planning-board actions", () => {
    const project = mergeWorkspaceProject({
      sources: [
        {
          id: "src-key-plan",
          label: "장기 복선 메모",
          kind: "clue",
          text: "2화에서 낡은 열쇠를 설치하고 12화에서 금서고 출입 권한으로 회수한다.",
          tags: ["낡은 열쇠", "복선", "금서고"]
        }
      ],
      canonFacts: [
        {
          id: "fact-key-plan",
          subject: "낡은 열쇠",
          predicate: "pays-off-in",
          object: "12화에서 금서고 출입 권한으로 회수",
          status: "confirmed",
          sourceId: "src-key-plan",
          tags: ["낡은 열쇠", "복선", "금서고"]
        }
      ]
    });

    const planning = generatePlanningBoard(project);

    expect(planning.foreshadowingActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "낡은 열쇠",
          risk: "high",
          suggestedEpisode: 7,
          action: expect.stringContaining("중간 callback")
        })
      ])
    );
  });

  it("extracts canon candidates from imported writer notes", () => {
    const analysis = importSourceText({
      label: "작가 추가 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다. 강서준은 6화까지 회귀 사실을 모른다."
    });

    expect(analysis.source.label).toBe("작가 추가 메모");
    expect(analysis.candidates).toHaveLength(2);
    expect(analysis.candidates[0]?.status).toBe("candidate");
    expect(analysis.candidates.some((candidate) => candidate.subject === "검은 반지")).toBe(true);
    expect(analysis.candidates.some((candidate) => candidate.subject === "강서준")).toBe(true);
  });

  it("extracts generic character, place, event, and genre-tag candidates for non-demo projects", () => {
    const analysis = importSourceText({
      label: "판타지 설정 메모",
      text:
        "인물 아린은 기억을 잃은 마법사다. 장소 은빛 도서관은 마법 계약이 보관되는 곳이다. 사건 붉은 달 사건은 왕국의 금기를 공개한 참사다. 장르는 정통 판타지 미스터리다."
    });

    expect(analysis.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subject: "아린",
          predicate: "character-profile",
          object: "기억을 잃은 마법사",
          tags: expect.arrayContaining(["인물"])
        }),
        expect.objectContaining({
          subject: "은빛 도서관",
          predicate: "location-profile",
          object: "마법 계약이 보관되는 곳",
          tags: expect.arrayContaining(["장소"])
        }),
        expect.objectContaining({
          subject: "붉은 달 사건",
          predicate: "event-summary",
          object: "왕국의 금기를 공개한 참사",
          tags: expect.arrayContaining(["사건"])
        }),
        expect.objectContaining({
          subject: "작품",
          predicate: "has-genre",
          object: "정통 판타지 미스터리",
          tags: expect.arrayContaining(["장르", "정통 판타지 미스터리"])
        })
      ])
    );
    expect(analysis.candidates.every((candidate) => candidate.status === "candidate")).toBe(true);
    expect(analysis.candidates.every((candidate) => (candidate.sourceSpanIds ?? []).length === 1)).toBe(true);
  });

  it("edits canon candidates before approval while preserving evidence provenance", () => {
    const analysis = importSourceText({
      label: "작가 추가 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });

    const edited = editCanonCandidate(analysis.candidates[0]!, {
      object: "재단 기록실 B동 출입 권한",
      tags: ["검은 반지", "기록실", "B동"]
    });

    expect(edited).toMatchObject({
      status: "candidate",
      object: "재단 기록실 B동 출입 권한",
      tags: ["검은 반지", "기록실", "B동"]
    });
    expect(edited.sourceSpanIds).toEqual(analysis.candidates[0]?.sourceSpanIds);
    expect(edited.id).toContain("edited");
    expect(edited.auditTrail).toEqual([
      expect.objectContaining({
        type: "edited",
        fromCandidateIds: [analysis.candidates[0]!.id]
      })
    ]);
    expect(JSON.stringify(edited.auditTrail)).not.toContain("재단 기록실 출입 권한이다");
  });

  it("merges duplicate canon candidates before approval", () => {
    const first = importSourceText({
      label: "검은 반지 메모 A",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    }).candidates[0]!;
    const second = importSourceText({
      label: "검은 반지 메모 B",
      text: "검은 반지는 8화에서 재단 기록실 출입 권한으로 회수된다."
    }).candidates[0]!;

    const merged = mergeCanonCandidates(first, second);

    expect(merged.subject).toBe("검은 반지");
    expect(merged.status).toBe("candidate");
    expect(merged.evidence).toContain(first.evidence);
    expect(merged.evidence).toContain(second.evidence);
    expect(merged.sourceSpanIds).toEqual(expect.arrayContaining([
      ...(first.sourceSpanIds ?? []),
      ...(second.sourceSpanIds ?? [])
    ]));
    expect(merged.tags).toEqual(expect.arrayContaining(["검은 반지", "복선"]));
    expect(merged.auditTrail).toEqual([
      expect.objectContaining({
        type: "merged",
        fromCandidateIds: [first.id, second.id]
      })
    ]);
    expect(JSON.stringify(merged.auditTrail)).not.toContain("재단 기록실 출입 권한이다");
  });

  it("creates addressable source spans and links imported candidates to evidence spans", () => {
    const analysis = importSourceText({
      label: "작가 추가 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다. 강서준은 6화까지 회귀 사실을 모른다."
    });

    expect(analysis.source.spans).toHaveLength(2);
    expect(analysis.source.spans?.[0]).toMatchObject({
      sourceId: analysis.source.id,
      startOffset: 0,
      rightsStatus: "user_uploaded"
    });
    expect(analysis.source.spans?.[0]?.hash).toMatch(/^sha256:/);
    expect(analysis.candidates[0]?.sourceSpanIds).toEqual([analysis.source.spans?.[0]?.id]);
    expect(analysis.candidates[1]?.sourceSpanIds).toEqual([analysis.source.spans?.[1]?.id]);
  });

  it("extracts alibi, relationship-state, and payoff canon candidates from episode notes", () => {
    const analysis = importSourceText({
      label: "4-8화 플롯 메모",
      text:
        "강서준은 사건 당일 밤 11시부터 12시까지 알리바이가 비어 있다. 4화 기준 윤도현과 강서준의 관계는 보호와 의심이 동시에 상승한다. 검은 반지는 8화에서 재단 기록실 출입 권한으로 회수된다."
    });

    expect(analysis.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subject: "강서준",
          predicate: "has-gap",
          object: "사건 당일 밤 11시부터 12시까지 알리바이"
        }),
        expect.objectContaining({
          subject: "윤도현과 강서준",
          predicate: "relationship-state",
          object: "4화 기준 보호와 의심이 동시에 상승"
        }),
        expect.objectContaining({
          subject: "검은 반지",
          predicate: "pays-off-in",
          object: "8화에서 재단 기록실 출입 권한"
        })
      ])
    );
    expect(analysis.candidates.every((candidate) => candidate.status === "candidate")).toBe(true);
  });

  it("approves imported canon candidates into the project memory", () => {
    const analysis = importSourceText({
      label: "작가 추가 메모",
      text: "강서준은 6화까지 회귀 사실을 모른다."
    });

    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();

    const updated = applyCanonDecision({
      projectPatch: {
        sources: [analysis.source],
        canonFacts: []
      },
      candidate: candidate!,
      decision: "approve"
    });

    expect(updated.canonFacts).toHaveLength(1);
    expect(updated.canonFacts[0]?.status).toBe("confirmed");
    expect(updated.canonFacts[0]?.sourceId).toBe(analysis.source.id);
  });

  it("hydrates workspace state with approved imported canon and source text", () => {
    const analysis = importSourceText({
      label: "작가 추가 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const updated = applyCanonDecision({
      projectPatch: {
        sources: [analysis.source],
        canonFacts: []
      },
      candidate: analysis.candidates[0]!,
      decision: "approve"
    });

    const hydrated = hydrateWorkspaceState(JSON.stringify(updated));

    expect(hydrated.sources[0]?.label).toBe("작가 추가 메모");
    expect(hydrated.canonFacts[0]?.subject).toBe("검은 반지");
  });

  it("uses approved imported canon in later context packet searches", () => {
    const analysis = importSourceText({
      label: "작가 추가 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const patch = applyCanonDecision({
      projectPatch: {
        sources: [analysis.source],
        canonFacts: []
      },
      candidate: analysis.candidates[0]!,
      decision: "approve"
    });

    const merged = mergeWorkspaceProject(patch);
    const packet = buildContextPacket("검은 반지는 무엇인가?", merged);

    expect(packet.includedSources.some((source) => source.label === "작가 추가 메모")).toBe(true);
    expect(packet.canonFacts.some((fact) => fact.includes("재단 기록실 출입 권한"))).toBe(true);
    expect(packet.citations.some((citation) => citation.sourceId === analysis.source.id)).toBe(true);
    expect(packet.citations[0]?.sourceSpanId).toBe(analysis.source.spans?.[0]?.id);
  });

  it("hydrates a generated workspace project as the active project instead of the demo default", () => {
    const patch = hydrateWorkspaceState(JSON.stringify({
      project: {
        title: "피 묻은 계약서의 밤",
        genre: "여성향 BL 계약 로맨스 미스터리",
        positioning: "주제 한 줄에서 자동 생성된 새 작품",
        logline: "계약 결혼을 끝내려던 밤, 사라진 계약서가 두 사람의 거짓말을 드러낸다.",
        target: "계약 관계, 미스터리, 후회와 재접근을 선호하는 여성향 BL 독자",
        characters: [
          {
            id: "c-min",
            name: "서이민",
            role: "계약을 끝내려는 주인공",
            publicProfile: "차갑게 계약 관계를 정리하려 하지만 사라진 계약서 때문에 진실을 추적한다.",
            secret: "계약서 마지막 조항을 이미 알고 있다.",
            voiceAnchors: ["절제된 존댓말", "짧은 반문"],
            relationshipAxes: ["불신", "후회", "재접근"]
          }
        ],
        episodeBeats: [
          {
            episode: 1,
            title: "사라진 계약서",
            goal: "계약서 실종과 관계 파국을 동시에 제시한다.",
            conflict: "이민은 상대를 의심하지만 증거를 잃었다.",
            reveal: "계약서 마지막 장만 찢겨 있다.",
            emotionalReward: "관계의 균열과 미스터리 훅을 동시에 제공한다.",
            cliffhanger: "상대가 찢긴 마지막 장을 들고 나타난다."
          }
        ],
        foreshadowing: [
          {
            id: "clue-contract",
            label: "찢긴 계약서 마지막 장",
            setupEpisode: 1,
            payoffTarget: "7화에서 두 사람 모두 숨긴 조항으로 회수",
            status: "open"
          }
        ],
        readerComments: []
      },
      sources: [
        {
          id: "src-generated-topic",
          label: "초기 주제",
          kind: "synopsis",
          text: "계약 결혼을 끝내려던 밤 사라진 계약서가 두 사람의 비밀을 드러낸다.",
          tags: ["계약", "미스터리", "BL"]
        }
      ],
      canonFacts: [
        {
          id: "fact-generated-contract",
          subject: "찢긴 계약서 마지막 장",
          predicate: "setup-for",
          object: "7화의 숨겨진 조항 공개",
          status: "planned",
          sourceId: "src-generated-topic",
          tags: ["계약서", "복선"]
        }
      ]
    }));

    const project = mergeWorkspaceProject(patch);
    const bible = generateStoryBible(project);
    const planning = generatePlanningBoard(project);

    expect(project.title).toBe("피 묻은 계약서의 밤");
    expect(project.characters.map((character) => character.name)).toEqual(["서이민"]);
    expect(project.sources.map((source) => source.id)).toEqual(["src-generated-topic"]);
    expect(bible.overview.genre).toBe("여성향 BL 계약 로맨스 미스터리");
    expect(bible.foreshadowing.open.map((item) => item.label)).toEqual(["찢긴 계약서 마지막 장"]);
    expect(planning.firstTenEpisodeFocus[0]?.title).toBe("사라진 계약서");
  });
});
