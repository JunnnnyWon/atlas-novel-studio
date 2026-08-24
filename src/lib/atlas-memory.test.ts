import { describe, expect, it } from "vitest";
import type { AtlasProject } from "./atlas-data";
import { buildContextPacket } from "./atlas-engine";
import {
  buildCanonGraph,
  retrieveHybridContext
} from "./atlas-memory";

const graphProject: AtlasProject = {
  title: "테스트 작품",
  genre: "여성향 BL 미스터리",
  positioning: "memory fabric test",
  logline: "푸른 만년필과 지하 금고의 연결을 검증한다.",
  target: "관계와 단서 추적 독자",
  characters: [],
  sources: [
    {
      id: "src-blue-pen",
      label: "푸른 만년필 단서",
      kind: "clue",
      text: "푸른 만년필은 재단 서고 출입 기록의 위조 흔적과 연결된다.",
      tags: ["푸른 만년필", "재단 서고", "위조"]
    },
    {
      id: "src-vault",
      label: "지하 금고 단서",
      kind: "clue",
      text: "지하 금고에는 회귀 전 CCTV 원본이 보관된다.",
      tags: ["지하 금고", "CCTV", "증거"]
    },
    {
      id: "src-voice",
      label: "대사 문체 기준",
      kind: "style",
      text: "두 주인공의 대사는 서로 섞이지 않아야 하며 호칭 변화로 감정을 드러낸다.",
      tags: ["대사", "문체", "호칭"]
    }
  ],
  canonFacts: [
    {
      id: "fact-blue-pen",
      subject: "푸른 만년필",
      predicate: "connects-to",
      object: "재단 서고",
      status: "confirmed",
      sourceId: "src-blue-pen",
      tags: ["푸른 만년필", "재단 서고"]
    },
    {
      id: "fact-vault",
      subject: "재단 서고",
      predicate: "hides",
      object: "지하 금고",
      status: "confirmed",
      sourceId: "src-vault",
      tags: ["재단 서고", "지하 금고"]
    }
  ],
  episodeBeats: [],
  foreshadowing: [],
  readerComments: []
};

describe("atlas memory fabric", () => {
  it("builds a canon graph that links facts through shared entities", () => {
    const graph = buildCanonGraph(graphProject);

    expect(graph.nodes).toContain("푸른 만년필");
    expect(graph.nodes).toContain("재단 서고");
    expect(graph.neighbors.get("푸른 만년필")).toContain("재단 서고");
    expect(graph.neighbors.get("재단 서고")).toContain("지하 금고");
  });

  it("classifies canon graph edges by narrative role for relationship, event, location, object, secret, and knowledge state", () => {
    const project: AtlasProject = {
      ...graphProject,
      canonFacts: [
        {
          id: "fact-relationship",
          subject: "주인공과 동료",
          predicate: "relationship-state",
          object: "5화 기준 신뢰보다 의심이 커진다",
          status: "confirmed",
          sourceId: "src-blue-pen",
          tags: ["관계", "의심"]
        },
        {
          id: "fact-event",
          subject: "붉은 달 사건",
          predicate: "caused-by",
          object: "왕국 금기 공개",
          status: "confirmed",
          sourceId: "src-vault",
          tags: ["사건", "원인"]
        },
        {
          id: "fact-location",
          subject: "은빛 도서관",
          predicate: "located-in",
          object: "왕궁 지하",
          status: "confirmed",
          sourceId: "src-vault",
          tags: ["장소"]
        },
        {
          id: "fact-object",
          subject: "낡은 열쇠",
          predicate: "owned-by",
          object: "아린",
          status: "confirmed",
          sourceId: "src-blue-pen",
          tags: ["소유물"]
        },
        {
          id: "fact-secret",
          subject: "아린",
          predicate: "hides-secret",
          object: "금서고 이름",
          status: "confirmed",
          sourceId: "src-vault",
          tags: ["비밀"]
        },
        {
          id: "fact-knowledge",
          subject: "동료",
          predicate: "does-not-know",
          object: "아린의 계약",
          status: "confirmed",
          sourceId: "src-voice",
          tags: ["지식상태"]
        }
      ]
    };

    const graph = buildCanonGraph(project);

    expect(graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "relationship", factId: "fact-relationship" }),
      expect.objectContaining({ type: "event", factId: "fact-event" }),
      expect.objectContaining({ type: "location", factId: "fact-location" }),
      expect.objectContaining({ type: "object", factId: "fact-object" }),
      expect.objectContaining({ type: "secret", factId: "fact-secret" }),
      expect.objectContaining({ type: "knowledge_state", factId: "fact-knowledge" })
    ]));
  });

  it("retrieves direct evidence and graph-expanded evidence in one hybrid pass", () => {
    const result = retrieveHybridContext("푸른 만년필이 숨긴 장소는?", graphProject);

    const direct = result.sources.find((source) => source.sourceId === "src-blue-pen");
    const graphExpanded = result.sources.find((source) => source.sourceId === "src-vault");

    expect(direct?.retrievalMethods).toContain("exact");
    expect(graphExpanded?.retrievalMethods).toContain("graph");
    expect(graphExpanded?.reason).toContain("푸른 만년필 -> 재단 서고 -> 지하 금고");
  });

  it("keeps vector-style retrieval as a separate diagnostic method", () => {
    const result = retrieveHybridContext("인물 말투와 호칭이 흔들리는지 확인", graphProject);
    const style = result.sources.find((source) => source.sourceId === "src-voice");

    expect(style?.retrievalMethods).toContain("vector");
    expect(style?.reason).toContain("semantic");
  });

  it("exposes retrieval methods in context packets", () => {
    const packet = buildContextPacket("푸른 만년필이 숨긴 장소는?", graphProject);
    const graphExpanded = packet.includedSources.find((source) => source.sourceId === "src-vault");

    expect(graphExpanded?.retrievalMethods).toContain("graph");
    expect(packet.retrievalTrace.some((trace) => trace.method === "graph")).toBe(true);
  });

  it("adds a query-aware retrieval plan and uncertainty policy to context packets", () => {
    const relationshipPacket = buildContextPacket("5화 관계 감정선이 급격히 바뀌었는가?", graphProject);
    const lowEvidencePacket = buildContextPacket("qqq zzz yyy", graphProject);

    expect(relationshipPacket.retrievalPlan).toMatchObject({
      queryType: "relationship_timeline",
      plannedMethods: expect.arrayContaining(["exact", "vector", "graph", "timeline"])
    });
    expect(relationshipPacket.contextBudget.priorityRules).toEqual(
      expect.arrayContaining([
        expect.stringContaining("관계")
      ])
    );
    expect(lowEvidencePacket.confidence).toBe("low");
    expect(lowEvidencePacket.retrievalPlan.uncertaintyPolicy).toContain("추정");
    expect(lowEvidencePacket.riskNotes).toEqual(expect.arrayContaining([
      expect.stringContaining("자료 부족")
    ]));
  });

  it("expands context packets with timeline and summary sources when the query needs them", () => {
    const project: AtlasProject = {
      ...graphProject,
      episodeBeats: [
        {
          episode: 1,
          title: "첫 단서",
          goal: "푸른 만년필을 발견한다.",
          conflict: "재단 서고 접근 권한이 없다.",
          cliffhanger: "만년필 안에서 금고 번호가 나온다."
        }
      ],
      canonFacts: graphProject.canonFacts.concat({
        id: "fact-emotion",
        subject: "주인공과 조력자",
        predicate: "relationship-state",
        object: "1화 기준 신뢰보다 의심이 크다",
        status: "confirmed",
        sourceId: "src-blue-pen",
        tags: ["관계", "의심"]
      })
    };

    const relationshipPacket = buildContextPacket("1화 관계 감정선 변화 요약", project);
    const summaryPacket = buildContextPacket("작품 전체 시놉시스와 회차 요약", project);

    expect(relationshipPacket.includedSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: "timeline:relationship-emotion",
          retrievalMethods: ["timeline"]
        })
      ])
    );
    expect(relationshipPacket.retrievalTrace).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: "timeline", sourceId: "timeline:relationship-emotion" })
      ])
    );
    expect(summaryPacket.includedSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: "summary:project-brief",
          retrievalMethods: ["summary"]
        })
      ])
    );
  });

  it("records context budget clipping when retrieval returns more sources than the packet includes", () => {
    const crowdedProject: AtlasProject = {
      ...graphProject,
      sources: Array.from({ length: 8 }, (_, index) => ({
        id: `src-magic-${index + 1}`,
        label: `마법 규칙 ${index + 1}`,
        kind: "synopsis" as const,
        text: `마법 규칙 ${index + 1}은 왕국의 금기를 설명한다.`,
        tags: ["마법", "규칙", `rule-${index + 1}`]
      })),
      canonFacts: []
    };

    const packet = buildContextPacket("마법 규칙", crowdedProject);

    expect(packet.includedSources).toHaveLength(6);
    expect(packet.contextBudget.maxSources).toBe(6);
    expect(packet.contextBudget.clippedSourceIds).toHaveLength(2);
    expect(packet.contextBudget.priorityRules).toEqual(
      expect.arrayContaining([
        expect.stringContaining("source score")
      ])
    );
  });

  it("builds a compact long-manuscript summary hierarchy without copying full source text", () => {
    const longParagraph = "비밀 기록실의 원문 문단 ".repeat(80);
    const project: AtlasProject = {
      ...graphProject,
      sources: Array.from({ length: 7 }, (_, index) => ({
        id: `src-episode-${index + 1}`,
        label: `${index + 1}화 원고`,
        kind: "episode" as const,
        text: `${index + 1}화 ${longParagraph}`,
        tags: ["장편", "원고", index < 3 ? "1막" : "2막"]
      })).concat({
        id: "src-style-guide",
        label: "문체 가이드",
        kind: "style" as const,
        text: "문장은 짧고 긴장감 있게 유지한다.",
        tags: ["문체", "대사"]
      }),
      episodeBeats: Array.from({ length: 9 }, (_, index) => ({
        episode: index + 1,
        title: `${index + 1}화`,
        goal: `${index + 1}화 목표`,
        conflict: `${index + 1}화 갈등`,
        reveal: `${index + 1}화 공개 정보`,
        emotionalReward: `${index + 1}화 감정 보상`,
        cliffhanger: `${index + 1}화 엔딩`
      }))
    };

    const packet = buildContextPacket("전체 장편 원고 요약과 회차별 구조를 알려줘", project);

    expect(packet.summaryHierarchy).toMatchObject({
      strategy: "long-manuscript",
      sourceCount: 8,
      episodeCount: 9
    });
    expect(packet.summaryHierarchy?.levels.map((level) => level.level)).toEqual(
      expect.arrayContaining(["project", "source-kind", "episode-window"])
    );
    expect(packet.summaryHierarchy?.levels.find((level) => level.id === "source-kind:episode")).toMatchObject({
      sourceIds: [
        "src-episode-1",
        "src-episode-2",
        "src-episode-3",
        "src-episode-4",
        "src-episode-5",
        "src-episode-6",
        "src-episode-7"
      ]
    });
    expect(packet.includedSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: "summary:manuscript-hierarchy",
          retrievalMethods: ["summary"]
        })
      ])
    );
    expect(JSON.stringify(packet.summaryHierarchy)).not.toContain(longParagraph);
    expect(JSON.stringify(packet.includedSources)).not.toContain(longParagraph);
  });
});
