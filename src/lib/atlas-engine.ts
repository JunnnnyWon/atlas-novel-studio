import {
  atlasProject,
  type AtlasProject,
  type CanonFact,
  type Character,
  type EvidenceSpan,
  type EvidenceSource,
  type ReaderComment
} from "./atlas-data";
import { createEvidenceSpans } from "./atlas-evidence";
import { genrePresetById, type GenrePlanningRubricItem, type GenrePreset } from "./atlas-genre-presets";
import { retrieveHybridContext, type HybridRetrievalResult, type RetrievalMethod, type RetrievalTrace } from "./atlas-memory";

export type LongManuscriptSummaryHierarchy = {
  strategy: "long-manuscript";
  sourceCount: number;
  episodeCount: number;
  levels: Array<{
    level: "project" | "source-kind" | "episode-window";
    id: string;
    label: string;
    sourceIds: string[];
    summary: string;
  }>;
};

export type ContextPacket = {
  query: string;
  includedSources: Array<{
    sourceId: string;
    label: string;
    reason: string;
    score: number;
    text: string;
    spans: EvidenceSpan[];
    retrievalMethods: RetrievalMethod[];
  }>;
  retrievalTrace: RetrievalTrace[];
  retrievalPlan: {
    queryType: "fact_lookup" | "relationship_timeline" | "continuity_review" | "style_review" | "planning" | "summary" | "general";
    plannedMethods: RetrievalMethod[];
    uncertaintyPolicy: string;
  };
  contextBudget: {
    maxSources: number;
    includedSourceIds: string[];
    clippedSourceIds: string[];
    priorityRules: string[];
  };
  summaryHierarchy?: LongManuscriptSummaryHierarchy;
  canonFacts: string[];
  citations: Array<{
    sourceId: string;
    sourceSpanId: string;
    label: string;
    summary: string;
    hash: string;
  }>;
  riskNotes: string[];
  confidence: "low" | "medium" | "high";
};

export const sceneTonePresets = ["의심", "후회", "보호", "갈등", "단서", "화해"] as const;
export type SceneTone = typeof sceneTonePresets[number];

export type ReviewIssue = {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  evidence: string;
  recommendation: string;
};

export type ReviewSeverityCounts = Record<ReviewIssue["severity"], number>;

export type ReviewDraftBatchItem = {
  episode?: number;
  title?: string;
  text: string;
};

export type ReviewDraftBatchResult = {
  mode: "batch";
  itemCount: number;
  issueCount: number;
  severityCounts: ReviewSeverityCounts;
  recommendations: string[];
  items: Array<{
    index: number;
    episode?: number;
    title: string;
    draftBytes: number;
    issueCount: number;
    severityCounts: ReviewSeverityCounts;
    issues: ReviewIssue[];
  }>;
};

export type ReaderSignal = {
  comment: ReaderComment;
  category: "오탈자" | "설정 오류" | "전개 반응" | "캐릭터 호감" | "악성 댓글" | "일반 반응";
  actionability: "high" | "medium" | "low" | "hide";
};

export type MarketIntelligence = {
  platformTags: Array<{
    platform: string;
    tags: string[];
    reason: string;
  }>;
  copySuggestions: string[];
  openingHookNotes: string[];
  decisionPolicy: string;
};

export type SceneSimulation = {
  tone: string;
  candidates: Array<{
    speaker: string;
    line: string;
    note: string;
  }>;
  comparisons?: SceneCandidateComparison[];
};

export type SceneCandidateComparison = {
  speaker: string;
  line: string;
  strengths: string[];
  risks: string[];
  genreFit: string;
  canonRisk: "low" | "medium" | "high";
  recommendation: string;
};

export type CanonCandidateAuditTrailEntry = {
  type: "edited" | "merged";
  candidateId: string;
  fromCandidateIds: string[];
  changedFields?: string[];
  sourceSpanIds?: string[];
};

export type CanonCandidate = Omit<CanonFact, "status"> & {
  status: "candidate";
  evidence: string;
  auditTrail?: CanonCandidateAuditTrailEntry[];
};

export type ImportAnalysis = {
  source: EvidenceSource;
  candidates: CanonCandidate[];
};

export type WorkspaceProject = Omit<AtlasProject, "sources" | "canonFacts">;

export type WorkspacePatch = {
  project?: WorkspaceProject;
  sources: EvidenceSource[];
  canonFacts: CanonFact[];
};

export type StoryBible = {
  overview: {
    title: string;
    genre: string;
    logline: string;
    target: string;
    positioning: string;
  };
  characters: AtlasProject["characters"];
  canonByStatus: Record<CanonFact["status"], CanonFact[]>;
  knowledgeRules: CanonFact[];
  relationshipStates: CanonFact[];
  relationshipTimeline: RelationshipTimeline;
  clueFacts: CanonFact[];
  foreshadowing: {
    open: AtlasProject["foreshadowing"];
    callbackDue: AtlasProject["foreshadowing"];
    payoffReady: AtlasProject["foreshadowing"];
  };
  foreshadowingLedger: ForeshadowingLedger;
  genreExpectationReview: GenreExpectationReview;
  planningRubric: GenrePlanningRubricReview;
  sourceLedger: Array<{
    sourceId: string;
    label: string;
    kind: EvidenceSource["kind"];
    tags: string[];
    preview: string;
    canonCount: number;
  }>;
};

export type GenreExpectationIssue = {
  id: string;
  axis: "reader_expectation" | "taboo_turn";
  severity: "info" | "warning" | "critical";
  title: string;
  evidence: string;
  recommendation: string;
};

export type GenreExpectationReview = {
  preset: GenrePreset["label"];
  issues: GenreExpectationIssue[];
  policy: string;
};

export type GenrePlanningRubricReview = {
  preset: GenrePreset["label"];
  items: Array<Omit<GenrePlanningRubricItem, "keywords"> & {
    status: "covered" | "needs-attention";
    evidence: string;
  }>;
  policy: string;
};

export type RelationshipTimelineEntry = {
  participants: string;
  episode: number;
  summary: string;
  axes: {
    trust: number;
    suspicion: number;
    affection: number;
    conflict: number;
    debt: number;
    secret: number;
    powerBalance: number;
  };
  deltaFromPrevious?: Partial<RelationshipTimelineEntry["axes"]>;
  evidenceSourceId: string;
  sourceSpanIds: string[];
};

export type RelationshipAxis = keyof RelationshipTimelineEntry["axes"];

export type RelationshipTimeline = {
  entries: RelationshipTimelineEntry[];
  highlightAxes: RelationshipAxis[];
  warnings: string[];
};

export type ForeshadowingLedgerItem = {
  id: string;
  label: string;
  setup: {
    episode: number;
    sourceId?: string;
  };
  callbacks: Array<{
    episode: number;
    sourceId?: string;
  }>;
  payoff?: {
    episode: number;
    purpose: string;
    sourceId?: string;
  };
  status: "open" | "callback-due" | "payoff-ready";
  risk: "low" | "medium" | "high";
  relatedCharacters: string[];
};

export type ForeshadowingLedger = {
  items: ForeshadowingLedgerItem[];
  genrePolicy: GenrePreset["foreshadowing"];
  warnings: string[];
};

export type ExportPlatformPresetId =
  | "generic-webnovel"
  | "cp-review"
  | "serial-launch"
  | "naver-proposal"
  | "munpia-serial";

export type ExportPlatformPreset = {
  id: ExportPlatformPresetId;
  label: string;
  purpose: string;
  requiredFields: string[];
  checklist: string[];
  sectionOrder: string[];
  spec: {
    channel:
      | "generic-submission"
      | "editorial-cp-review"
      | "serial-launch-readiness"
      | "public-platform-proposal"
      | "open-serial-workflow";
    submissionMode:
      | "submission-package"
      | "editorial-review"
      | "launch-checklist"
      | "proposal-form"
      | "serial-upgrade-support";
    sourceNotes: string[];
    preflightChecks: string[];
    updatePolicy: string;
  };
};

export type ExportPackageOptions = {
  selectedDraft?: string;
  platformPresetId?: ExportPlatformPresetId;
};

export type ExportMarkdownContract = {
  format: "atlas.export.markdown.v1";
  title: string;
  submissionTemplate: {
    id: "default-platform" | "relationship-first" | "mystery-evidence-first" | "worldbuilding-first";
    toneGuide: string;
    sectionOrder: string[];
  };
  platformPreset: ExportPlatformPreset;
  sections: Array<{
    id: string;
    title: string;
    body: string;
    source: "project_metadata" | "episode_beats" | "confirmed_canon_only" | "writer_selected_draft" | "derived_brief";
  }>;
  markdown: string;
};

const STOP_WORDS = new Set(["그리고", "하지만", "있다", "한다", "그는", "나는", "이번", "기준"]);

export function tokenize(value: string): string[] {
  return value
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function sourceText(source: EvidenceSource): string {
  return `${source.label} ${source.text} ${source.tags.join(" ")}`;
}

function contextQueryType(query: string): ContextPacket["retrievalPlan"]["queryType"] {
  if (/관계|감정선|타임라인/.test(query)) return "relationship_timeline";
  if (/초안|검수|모순|오류|충돌/.test(query)) return "continuity_review";
  if (/문체|말투|호칭|대사/.test(query)) return "style_review";
  if (/회차|기획|전개|복선/.test(query)) return "planning";
  if (/요약|시놉시스|제출|전체/.test(query)) return "summary";
  if (query.trim().endsWith("?") || query.trim().endsWith("？")) return "fact_lookup";
  return "general";
}

function buildRetrievalPlan(query: string): ContextPacket["retrievalPlan"] {
  const queryType = contextQueryType(query);
  const plannedMethods: ContextPacket["retrievalPlan"]["plannedMethods"] = ["exact", "vector", "graph"];

  if (queryType === "relationship_timeline" || queryType === "planning" || /회차/.test(query)) {
    plannedMethods.push("timeline");
  }

  if (queryType === "summary" || queryType === "planning") {
    plannedMethods.push("summary");
  }

  return {
    queryType,
    plannedMethods: Array.from(new Set(plannedMethods)),
    uncertaintyPolicy: "근거가 부족하면 자료 부족으로 표시하고, 추정은 canon이 아니라 별도 위험 메모로만 남긴다."
  };
}

function contextPriorityRules(queryType: ContextPacket["retrievalPlan"]["queryType"]): string[] {
  const rules = [
    "source score descending",
    "confirmed canon with sourceSpanIds before unlinked notes",
    "exact and graph evidence before broad semantic matches"
  ];

  if (queryType === "relationship_timeline") {
    rules.push("관계/감정선 질문은 relationship-state canon과 회차 근거를 우선한다.");
  }
  if (queryType === "planning") {
    rules.push("회차 기획 질문은 episode beat, foreshadowing, payoff 근거를 우선한다.");
  }
  if (queryType === "summary") {
    rules.push("요약/제출 질문은 승인 canon과 작품 개요 source를 우선한다.");
    rules.push("장편 원고 요약은 raw 원문보다 압축 summary hierarchy를 우선 포함한다.");
  }

  return rules;
}

function compactList(values: string[], limit = 4): string {
  const compacted = uniqueValues(values).slice(0, limit);
  if (compacted.length === 0) return "미정";
  const suffix = values.length > compacted.length ? ` 외 ${values.length - compacted.length}개` : "";
  return `${compacted.join(", ")}${suffix}`;
}

function sourceKindLabel(kind: EvidenceSource["kind"]): string {
  const labels: Record<EvidenceSource["kind"], string> = {
    synopsis: "시놉시스",
    episode: "회차 원고",
    character: "인물 설정",
    clue: "단서/복선",
    style: "문체 가이드",
    reader: "독자 반응"
  };

  return labels[kind];
}

function episodeNumberFromSource(source: EvidenceSource): number | undefined {
  const value = `${source.id} ${source.label}`;
  const koreanEpisode = value.match(/(\d+)\s*화/);
  if (koreanEpisode) return Number(koreanEpisode[1]);
  const idEpisode = value.match(/episode-(\d+)/);
  return idEpisode ? Number(idEpisode[1]) : undefined;
}

function buildLongManuscriptSummaryHierarchy(project: AtlasProject): LongManuscriptSummaryHierarchy | undefined {
  const isLongManuscript = project.sources.length >= 6 || project.episodeBeats.length >= 6;
  if (!isLongManuscript) return undefined;

  const sourceGroups = project.sources.reduce((groups, source) => {
    const group = groups.get(source.kind) ?? [];
    group.push(source);
    groups.set(source.kind, group);
    return groups;
  }, new Map<EvidenceSource["kind"], EvidenceSource[]>());

  const sourceKindLevels = Array.from(sourceGroups.entries()).map(([kind, sources]) => ({
    level: "source-kind" as const,
    id: `source-kind:${kind}`,
    label: sourceKindLabel(kind),
    sourceIds: sources.map((source) => source.id),
    summary: `${sourceKindLabel(kind)} ${sources.length}개. 대표 자료=${compactList(sources.map((source) => source.label))}. 핵심 태그=${compactList(sources.flatMap((source) => source.tags), 6)}.`
  }));

  const episodeWindowSize = 5;
  const episodeWindowLevels = [];
  for (let index = 0; index < project.episodeBeats.length; index += episodeWindowSize) {
    const beats = project.episodeBeats.slice(index, index + episodeWindowSize);
    const firstEpisode = beats[0]?.episode;
    const lastEpisode = beats.at(-1)?.episode;
    if (firstEpisode === undefined || lastEpisode === undefined) continue;

    const sourceIds = project.sources
      .filter((source) => {
        const episode = episodeNumberFromSource(source);
        return episode !== undefined && episode >= firstEpisode && episode <= lastEpisode;
      })
      .map((source) => source.id);

    episodeWindowLevels.push({
      level: "episode-window" as const,
      id: `episode-window:${firstEpisode}-${lastEpisode}`,
      label: `${firstEpisode}-${lastEpisode}화 구간`,
      sourceIds,
      summary: beats
        .map((beat) => `${beat.episode}화 ${beat.title}: 목표=${beat.goal}; 갈등=${beat.conflict}; 엔딩=${beat.cliffhanger}`)
        .join(" / ")
    });
  }

  return {
    strategy: "long-manuscript",
    sourceCount: project.sources.length,
    episodeCount: project.episodeBeats.length,
    levels: [
      {
        level: "project",
        id: "project:overview",
        label: "작품 전체",
        sourceIds: project.sources.map((source) => source.id),
        summary: `작품명=${project.title}. 장르=${project.genre}. 로그라인=${project.logline}. 타깃=${project.target}. 자료 ${project.sources.length}개와 회차 ${project.episodeBeats.length}개 기준의 압축 요약.`
      },
      ...sourceKindLevels,
      ...episodeWindowLevels
    ]
  };
}

function summaryHierarchyText(hierarchy: LongManuscriptSummaryHierarchy): string {
  return hierarchy.levels
    .map((level) => `[${level.level}] ${level.label}: ${level.summary}`)
    .join("\n");
}

function selectContextSources(
  sources: HybridRetrievalResult["sources"],
  summaryHierarchy?: LongManuscriptSummaryHierarchy
): HybridRetrievalResult["sources"] {
  const sortedSources = sources.slice().sort((a, b) => b.score - a.score);
  if (!summaryHierarchy) return sortedSources.slice(0, 6);

  const pinnedSourceIds = new Set(["summary:manuscript-hierarchy"]);
  const pinned = sortedSources.filter((source) => pinnedSourceIds.has(source.sourceId));
  const unpinned = sortedSources.filter((source) => !pinnedSourceIds.has(source.sourceId));
  return pinned.concat(unpinned).slice(0, 6);
}

function contextTextForSource(source: HybridRetrievalResult["sources"][number], summaryHierarchy?: LongManuscriptSummaryHierarchy): string {
  if (!summaryHierarchy || source.sourceId.startsWith("summary:") || source.text.length <= 600) return source.text;

  const previewLength = 360;
  const omittedLength = Math.max(0, source.text.length - previewLength);
  return `${source.text.slice(0, previewLength).trim()}...\n[context clipped: ${omittedLength} chars omitted; full text remains in the source ledger]`;
}

function syntheticContextSources(
  project: AtlasProject,
  retrievalPlan: ContextPacket["retrievalPlan"],
  summaryHierarchy?: LongManuscriptSummaryHierarchy
): HybridRetrievalResult {
  const sources: HybridRetrievalResult["sources"] = [];
  const trace: HybridRetrievalResult["trace"] = [];

  if (retrievalPlan.plannedMethods.includes("timeline")) {
    const timeline = generateRelationshipTimeline(project);
    const timelineText = timeline.entries.length > 0
      ? timeline.entries
        .map((entry) => (
          `${entry.episode}화 ${entry.participants}: ${entry.summary} / trust=${entry.axes.trust}, suspicion=${entry.axes.suspicion}, conflict=${entry.axes.conflict}, secret=${entry.axes.secret}`
        ))
        .join("\n")
      : "관계/감정 변화 근거가 아직 충분하지 않습니다.";

    sources.push({
      sourceId: "timeline:relationship-emotion",
      label: "관계/감정 타임라인",
      reason: "query requires relationship or episode timeline synthesis",
      score: 22,
      text: timelineText,
      retrievalMethods: ["timeline"]
    });
    trace.push({
      method: "timeline",
      sourceId: "timeline:relationship-emotion",
      score: 22,
      reason: "relationship/emotion timeline expansion"
    });
  }

  if (retrievalPlan.plannedMethods.includes("summary")) {
    if (summaryHierarchy) {
      sources.push({
        sourceId: "summary:manuscript-hierarchy",
        label: "장편 원고 요약 계층",
        reason: "query requires compact long-manuscript hierarchy",
        score: 24,
        text: summaryHierarchyText(summaryHierarchy),
        retrievalMethods: ["summary"]
      });
      trace.push({
        method: "summary",
        sourceId: "summary:manuscript-hierarchy",
        score: 24,
        reason: "long-manuscript hierarchy expansion"
      });
    }

    const episodeSummary = project.episodeBeats.length > 0
      ? project.episodeBeats
        .slice(0, 8)
        .map((beat) => `${beat.episode}화 <${beat.title}>: 목표=${beat.goal} / 갈등=${beat.conflict} / 엔딩=${beat.cliffhanger}`)
        .join("\n")
      : "회차 계획이 아직 충분하지 않습니다.";
    const text = [
      `작품명: ${project.title}`,
      `장르: ${project.genre}`,
      `로그라인: ${project.logline}`,
      `타깃: ${project.target}`,
      "회차 요약:",
      episodeSummary
    ].join("\n");

    sources.push({
      sourceId: "summary:project-brief",
      label: "작품 요약 브리프",
      reason: "query requires project-level synopsis or submission summary",
      score: 20,
      text,
      retrievalMethods: ["summary"]
    });
    trace.push({
      method: "summary",
      sourceId: "summary:project-brief",
      score: 20,
      reason: "project summary expansion"
    });
  }

  return { sources, trace };
}

function stableId(prefix: string, value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return `${prefix}-${hash.toString(36)}`;
}

function uniqueValues(values: Array<string | undefined>): string[] {
  return Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))));
}

function splitSentences(text: string): string[] {
  return text
    .split(/[.!?。？！\n]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

export function importSourceText(input: { label: string; text: string }): ImportAnalysis {
  const label = input.label.trim() || "작가 메모";
  const text = input.text.trim();
  const sourceId = stableId("src-import", `${label}:${text}`);
  const spans = createEvidenceSpans({
    sourceId,
    text,
    rightsStatus: "user_uploaded"
  });
  const source: EvidenceSource = {
    id: sourceId,
    label,
    kind: "synopsis",
    text,
    tags: Array.from(new Set(tokenize(`${label} ${text}`).slice(0, 8))),
    spans
  };

  const candidates = splitSentences(text).flatMap((sentence, index): CanonCandidate[] => {
    const result: CanonCandidate[] = [];
    const sourceSpanIds = spans[index] ? [spans[index].id] : [];

    if (/검은\s*반지/.test(sentence) && /기록실|재단|출입|권한/.test(sentence)) {
      result.push({
        id: stableId("candidate", `${source.id}:ring:${sentence}`),
        subject: "검은 반지",
        predicate: "connects-to",
        object: sentence.includes("재단 기록실") ? "재단 기록실 출입 권한" : "기록실 관련 단서",
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.82,
        tags: ["검은 반지", "복선", "기록실"],
        status: "candidate",
        evidence: sentence
      });
    }

    if (/(강서준|서준)/.test(sentence) && /회귀\s*사실/.test(sentence) && /(모른다|알지\s*못)/.test(sentence)) {
      const episodeLimit = sentence.match(/(\d+)화까지/)?.[1];
      result.push({
        id: stableId("candidate", `${source.id}:knowledge:${sentence}`),
        subject: "강서준",
        predicate: "does-not-know",
        object: episodeLimit ? `${episodeLimit}화까지 회귀 사실` : "회귀 사실",
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.82,
        tags: ["강서준", "회귀", "지식상태"],
        status: "candidate",
        evidence: sentence
      });
    }

    if (/(강서준|서준)/.test(sentence) && /알리바이/.test(sentence) && /(비어|비었|공백|설명하지\s*못|없)/.test(sentence)) {
      const timeGap = sentence.match(/사건\s*당일(?:\s*밤)?\s*\d+시(?:부터|에서|~|-)\s*\d+시까지/)?.[0]
        .replace(/\s+/g, " ");
      result.push({
        id: stableId("candidate", `${source.id}:alibi:${sentence}`),
        subject: "강서준",
        predicate: "has-gap",
        object: `${timeGap ?? "사건 당일"} 알리바이`,
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.8,
        tags: ["강서준", "알리바이", "의심"],
        status: "candidate",
        evidence: sentence
      });
    }

    if (
      /(윤도현과\s*강서준|강서준과\s*윤도현)/.test(sentence) &&
      /관계/.test(sentence) &&
      /보호/.test(sentence) &&
      /의심/.test(sentence) &&
      /(상승|커진|높아|동시에)/.test(sentence)
    ) {
      const episode = sentence.match(/(\d+화)\s*기준/)?.[1];
      result.push({
        id: stableId("candidate", `${source.id}:relationship:${sentence}`),
        subject: "윤도현과 강서준",
        predicate: "relationship-state",
        object: `${episode ? `${episode} 기준 ` : ""}보호와 의심이 동시에 상승`,
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.76,
        tags: ["관계", "감정선", "보호", "의심", "BL"],
        status: "candidate",
        evidence: sentence
      });
    }

    if (/검은\s*반지/.test(sentence) && /회수/.test(sentence)) {
      const episode = sentence.match(/(\d+화)/)?.[1];
      const payoff = sentence.match(/재단\s*기록실\s*출입\s*권한/)?.[0].replace(/\s+/g, " ");
      result.push({
        id: stableId("candidate", `${source.id}:payoff:${sentence}`),
        subject: "검은 반지",
        predicate: "pays-off-in",
        object: `${episode ? `${episode}에서 ` : ""}${payoff ?? "회수 예정 단서"}`,
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.8,
        tags: ["검은 반지", "복선", "회수", "기록실"],
        status: "candidate",
        evidence: sentence
      });
    }

    const characterProfile = sentence.match(/^인물\s+(.+?)은\s+(.+?)(?:이다|다)$/);
    if (characterProfile) {
      const [, subject, object] = characterProfile;
      result.push({
        id: stableId("candidate", `${source.id}:character:${sentence}`),
        subject: subject.trim(),
        predicate: "character-profile",
        object: object.trim(),
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.72,
        tags: uniqueValues(["인물", subject.trim(), ...tokenize(object)]).slice(0, 8),
        status: "candidate",
        evidence: sentence
      });
    }

    const locationProfile = sentence.match(/^장소\s+(.+?)은\s+(.+?)(?:이다|다)$/);
    if (locationProfile) {
      const [, subject, object] = locationProfile;
      result.push({
        id: stableId("candidate", `${source.id}:location:${sentence}`),
        subject: subject.trim(),
        predicate: "location-profile",
        object: object.trim(),
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.72,
        tags: uniqueValues(["장소", subject.trim(), ...tokenize(object)]).slice(0, 8),
        status: "candidate",
        evidence: sentence
      });
    }

    const eventSummary = sentence.match(/^사건\s+(.+?사건)은\s+(.+?)(?:이다|다)$/);
    if (eventSummary) {
      const [, subject, object] = eventSummary;
      result.push({
        id: stableId("candidate", `${source.id}:event:${sentence}`),
        subject: subject.trim(),
        predicate: "event-summary",
        object: object.trim(),
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.72,
        tags: uniqueValues(["사건", subject.trim(), ...tokenize(object)]).slice(0, 8),
        status: "candidate",
        evidence: sentence
      });
    }

    const genreTag = sentence.match(/^장르는\s+(.+?)(?:이다|다)$/);
    if (genreTag) {
      const genre = genreTag[1].trim();
      result.push({
        id: stableId("candidate", `${source.id}:genre:${sentence}`),
        subject: "작품",
        predicate: "has-genre",
        object: genre,
        sourceId: source.id,
        sourceSpanIds,
        confidence: 0.72,
        tags: uniqueValues(["장르", genre, ...tokenize(genre)]).slice(0, 8),
        status: "candidate",
        evidence: sentence
      });
    }

    return result;
  });

  return {
    source,
    candidates
  };
}

export function editCanonCandidate(
  candidate: CanonCandidate,
  edits: Partial<Pick<CanonCandidate, "subject" | "predicate" | "object" | "tags" | "evidence">>
): CanonCandidate {
  const nextSubject = edits.subject?.trim() || candidate.subject;
  const nextPredicate = edits.predicate?.trim() || candidate.predicate;
  const nextObject = edits.object?.trim() || candidate.object;
  const nextEvidence = edits.evidence?.trim() || candidate.evidence;
  const nextTags = edits.tags ? uniqueValues(edits.tags) : candidate.tags;
  const nextId = stableId("candidate-edited", `${candidate.id}:${nextSubject}:${nextPredicate}:${nextObject}:${nextEvidence}:${nextTags.join("|")}`);
  const changedFields = ([
    edits.subject !== undefined && nextSubject !== candidate.subject ? "subject" : undefined,
    edits.predicate !== undefined && nextPredicate !== candidate.predicate ? "predicate" : undefined,
    edits.object !== undefined && nextObject !== candidate.object ? "object" : undefined,
    edits.evidence !== undefined && nextEvidence !== candidate.evidence ? "evidence" : undefined,
    edits.tags !== undefined && nextTags.join("|") !== candidate.tags.join("|") ? "tags" : undefined
  ].filter(Boolean) as string[]);

  return {
    ...candidate,
    id: nextId,
    subject: nextSubject,
    predicate: nextPredicate,
    object: nextObject,
    tags: nextTags.length > 0 ? nextTags : candidate.tags,
    evidence: nextEvidence,
    auditTrail: [
      ...(candidate.auditTrail ?? []),
      {
        type: "edited",
        candidateId: nextId,
        fromCandidateIds: [candidate.id],
        changedFields: changedFields.length > 0 ? changedFields : undefined,
        sourceSpanIds: candidate.sourceSpanIds
      }
    ],
    status: "candidate"
  };
}

export function mergeCanonCandidates(primary: CanonCandidate, secondary: CanonCandidate): CanonCandidate {
  const subject = primary.subject === secondary.subject ? primary.subject : `${primary.subject} / ${secondary.subject}`;
  const predicate = primary.predicate === secondary.predicate ? primary.predicate : `${primary.predicate}+${secondary.predicate}`;
  const object = primary.object === secondary.object ? primary.object : uniqueValues([primary.object, secondary.object]).join(" / ");
  const evidence = uniqueValues([primary.evidence, secondary.evidence]).join("\n");
  const sourceSpanIds = uniqueValues([...(primary.sourceSpanIds ?? []), ...(secondary.sourceSpanIds ?? [])]);
  const tags = uniqueValues([...primary.tags, ...secondary.tags]);
  const confidenceValues = [primary.confidence, secondary.confidence].filter((value): value is number => typeof value === "number");
  const nextId = stableId("candidate-merged", `${primary.id}:${secondary.id}:${subject}:${predicate}:${object}:${evidence}`);

  return {
    ...primary,
    id: nextId,
    subject,
    predicate,
    object,
    sourceSpanIds,
    confidence: confidenceValues.length > 0 ? Math.min(...confidenceValues) : undefined,
    tags,
    auditTrail: [
      ...(primary.auditTrail ?? []),
      ...(secondary.auditTrail ?? []),
      {
        type: "merged",
        candidateId: nextId,
        fromCandidateIds: [primary.id, secondary.id],
        sourceSpanIds
      }
    ],
    status: "candidate",
    evidence
  };
}

export function applyCanonDecision(input: {
  projectPatch: WorkspacePatch;
  candidate: CanonCandidate;
  decision: "approve" | "reject";
}): WorkspacePatch {
  if (input.decision === "reject") {
    return {
      project: input.projectPatch.project,
      sources: input.projectPatch.sources,
      canonFacts: input.projectPatch.canonFacts
    };
  }

  const approvedFact: CanonFact = {
    id: input.candidate.id.replace("candidate", "fact"),
    subject: input.candidate.subject,
    predicate: input.candidate.predicate,
    object: input.candidate.object,
    sourceId: input.candidate.sourceId,
    sourceSpanIds: input.candidate.sourceSpanIds,
    confidence: input.candidate.confidence,
    tags: input.candidate.tags,
    status: "confirmed"
  };

  const existingIds = new Set(input.projectPatch.canonFacts.map((fact) => fact.id));
  return {
    project: input.projectPatch.project,
    sources: input.projectPatch.sources,
    canonFacts: existingIds.has(approvedFact.id)
      ? input.projectPatch.canonFacts
      : input.projectPatch.canonFacts.concat(approvedFact)
  };
}

function isWorkspaceProject(value: unknown): value is WorkspaceProject {
  if (!value || typeof value !== "object") return false;
  const project = value as Partial<WorkspaceProject>;
  return (
    typeof project.title === "string" &&
    typeof project.genre === "string" &&
    typeof project.positioning === "string" &&
    typeof project.logline === "string" &&
    typeof project.target === "string" &&
    Array.isArray(project.characters) &&
    Array.isArray(project.episodeBeats) &&
    Array.isArray(project.foreshadowing) &&
    Array.isArray(project.readerComments)
  );
}

export function hydrateWorkspaceState(serialized: string | null): WorkspacePatch {
  if (!serialized) {
    return { sources: [], canonFacts: [] };
  }

  const parsed = JSON.parse(serialized) as Partial<WorkspacePatch> | null;
  if (!parsed || typeof parsed !== "object") {
    return { sources: [], canonFacts: [] };
  }
  return {
    ...(isWorkspaceProject(parsed.project) ? { project: parsed.project } : {}),
    sources: Array.isArray(parsed.sources) ? parsed.sources : [],
    canonFacts: Array.isArray(parsed.canonFacts) ? parsed.canonFacts : []
  };
}

export function mergeWorkspaceProject(
  patch: WorkspacePatch,
  baseProject: AtlasProject = atlasProject
): AtlasProject {
  if (patch.project) {
    return {
      ...patch.project,
      sources: patch.sources,
      canonFacts: patch.canonFacts
    };
  }

  const sourceMap = new Map<string, EvidenceSource>();
  baseProject.sources.forEach((source) => sourceMap.set(source.id, source));
  patch.sources.forEach((source) => sourceMap.set(source.id, source));

  const factMap = new Map<string, CanonFact>();
  baseProject.canonFacts.forEach((fact) => factMap.set(fact.id, fact));
  patch.canonFacts.forEach((fact) => factMap.set(fact.id, fact));

  return {
    ...baseProject,
    sources: Array.from(sourceMap.values()),
    canonFacts: Array.from(factMap.values())
  };
}

export function generateStoryBible(project: AtlasProject = atlasProject): StoryBible {
  const canonByStatus: StoryBible["canonByStatus"] = {
    confirmed: [],
    planned: [],
    candidate: [],
    needs_revalidation: []
  };
  project.canonFacts.forEach((fact) => {
    canonByStatus[fact.status].push(fact);
  });

  const canonCountBySource = project.canonFacts.reduce((counts, fact) => {
    counts.set(fact.sourceId, (counts.get(fact.sourceId) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());

  return {
    overview: {
      title: project.title,
      genre: project.genre,
      logline: project.logline,
      target: project.target,
      positioning: project.positioning
    },
    characters: project.characters,
    canonByStatus,
    knowledgeRules: project.canonFacts.filter((fact) => fact.predicate === "does-not-know"),
    relationshipStates: project.canonFacts.filter((fact) => fact.predicate === "relationship-state"),
    relationshipTimeline: generateRelationshipTimeline(project),
    clueFacts: project.canonFacts.filter((fact) =>
      ["connects-to", "has-gap", "pays-off-in"].includes(fact.predicate)
    ),
    foreshadowing: {
      open: project.foreshadowing.filter((item) => item.status === "open"),
      callbackDue: project.foreshadowing.filter((item) => item.status === "callback-due"),
      payoffReady: project.foreshadowing.filter((item) => item.status === "payoff-ready")
    },
    foreshadowingLedger: generateForeshadowingLedger(project),
    genreExpectationReview: evaluateGenreExpectations(project),
    planningRubric: evaluateGenrePlanningRubric(project),
    sourceLedger: project.sources.map((source) => ({
      sourceId: source.id,
      label: source.label,
      kind: source.kind,
      tags: source.tags,
      preview: source.text.length > 120 ? `${source.text.slice(0, 117)}...` : source.text,
      canonCount: canonCountBySource.get(source.id) ?? 0
    }))
  };
}

function projectPlanningText(project: AtlasProject) {
  return [
    project.genre,
    project.logline,
    project.target,
    ...project.episodeBeats.flatMap((beat) => [
      beat.title,
      beat.goal,
      beat.conflict,
      beat.reveal,
      beat.emotionalReward,
      beat.cliffhanger
    ])
  ].join("\n");
}

function detectAvoidTurn(avoidTurn: string, text: string): string | undefined {
  if (avoidTurn.includes("무근거 파워업") && /(갑자기|근거 없이|설명 없이).*(최강|각성|강해|이긴|승리)/.test(text)) {
    return "무근거 파워업처럼 보이는 빠른 능력 해결이 감지됨";
  }
  if (avoidTurn.includes("갈등 없이 빠른 화해") && /(갈등 없이|바로 화해|갑자기 화해)/.test(text)) {
    return "갈등 없이 빠른 화해가 감지됨";
  }
  if (avoidTurn.includes("설정 설명 과다") && /(설정 설명|세계관 설명만|장황한 설명)/.test(text)) {
    return "설정 설명 과다 위험이 감지됨";
  }
  if (avoidTurn.includes("우연") && /(우연히|우연으로|마침)/.test(text)) {
    return "핵심 해결이 우연에 의존할 위험이 감지됨";
  }
  if (avoidTurn.includes("수치만") && /(레벨|스탯|수치)/.test(text) && !/(선택|대가|갈등|관계)/.test(text)) {
    return "성장이 수치 보상만으로 보일 위험이 감지됨";
  }
  return undefined;
}

function expectationGap(expectation: string, text: string): string | undefined {
  if (expectation.includes("명확한 목표") && !/(목표|추적|찾|구하|오르|밝히|해결)/.test(text)) {
    return "주인공의 회차 목표가 선명하지 않음";
  }
  if (expectation.includes("성장 보상") && /(갑자기|근거 없이|설명 없이).*(최강|각성|강해|이긴|승리)/.test(text)) {
    return "성장 보상이 과정 없이 빠른 승리로 처리될 위험";
  }
  if (expectation.includes("세계") && !/(비밀|규칙|금기|세계관|왕국|탑|마법)/.test(text)) {
    return "세계관 비밀 또는 규칙의 후킹이 부족함";
  }
  if (expectation.includes("감정") && !/(감정|오해|후회|관계|고백|재회)/.test(text)) {
    return "감정 보상의 근거가 부족함";
  }
  if (expectation.includes("긴장") && !/(긴장|의심|갈등|위험|비밀|대립)/.test(text)) {
    return "장르 긴장을 유지할 장치가 부족함";
  }
  return undefined;
}

export function evaluateGenreExpectations(project: AtlasProject = atlasProject): GenreExpectationReview {
  const preset = genrePresetById(project.genrePresetId ?? "mystery");
  const text = projectPlanningText(project);
  const commonTabooIssues: GenreExpectationIssue[] = /(갑자기|근거 없이|설명 없이).*(최강|각성|강해|이긴|승리)/.test(text)
    ? [{
        id: stableId("genre-taboo", `${preset.id}:무근거 파워업:${text}`),
        axis: "taboo_turn",
        severity: "critical",
        title: "금기 전개 점검: 무근거 파워업",
        evidence: "능력/해결이 사전 근거 없이 즉시 승리로 이어질 위험",
        recommendation: "작가 검토 필요: 능력 규칙, 대가, 실패 단계, 사전 복선을 추가하세요."
      }]
    : [];
  const tabooIssues = preset.avoidTurns.flatMap((avoidTurn): GenreExpectationIssue[] => {
    const evidence = detectAvoidTurn(avoidTurn, text);
    if (!evidence) return [];
    return [{
      id: stableId("genre-taboo", `${preset.id}:${avoidTurn}:${evidence}`),
      axis: "taboo_turn",
      severity: "critical",
      title: `금기 전개 점검: ${avoidTurn}`,
      evidence,
      recommendation: "작가 검토 필요: 해결 과정, 대가, 사전 복선을 추가하거나 해당 전개를 늦추세요."
    }];
  });
  const expectationIssues = preset.readerExpectations.flatMap((expectation): GenreExpectationIssue[] => {
    const evidence = expectationGap(expectation, text);
    if (!evidence) return [];
    return [{
      id: stableId("genre-expectation", `${preset.id}:${expectation}:${evidence}`),
      axis: "reader_expectation",
      severity: "warning",
      title: `독자 기대 점검: ${expectation}`,
      evidence,
      recommendation: "작가 검토 필요: 해당 기대를 충족할 장면 근거 또는 회차 보상을 명시하세요."
    }];
  });

  return {
    preset: preset.label,
    issues: commonTabooIssues.concat(tabooIssues, expectationIssues),
    policy: "장르 검수는 작가 결정을 돕는 참고 신호이며 전개를 자동 변경하지 않습니다."
  };
}

function matchingRubricKeywords(item: GenrePlanningRubricItem, text: string): string[] {
  const normalized = text.toLowerCase();
  return item.keywords.filter((keyword) => normalized.includes(keyword.toLowerCase()));
}

export function evaluateGenrePlanningRubric(project: AtlasProject = atlasProject): GenrePlanningRubricReview {
  const preset = genrePresetById(project.genrePresetId ?? "mystery");
  const text = projectPlanningText(project);

  return {
    preset: preset.label,
    items: preset.planningRubric.map((item) => {
      const matchedKeywords = matchingRubricKeywords(item, text);
      const status = matchedKeywords.length > 0 ? "covered" : "needs-attention";

      return {
        criterion: item.criterion,
        strongSignal: item.strongSignal,
        riskSignal: item.riskSignal,
        revisionPrompt: item.revisionPrompt,
        status,
        evidence: status === "covered"
          ? `감지 키워드: ${matchedKeywords.join(", ")}`
          : "현재 프로젝트 요약에서 직접 근거를 찾지 못했습니다."
      };
    }),
    policy: "기획 rubric은 장르별 검토 관점을 제공하며, 작가 승인 없이 회차나 canon을 변경하지 않습니다."
  };
}

function episodeFromText(value: string): number {
  const explicit = value.match(/(\d+)화/)?.[1];
  return explicit ? Number(explicit) : 0;
}

function clampAxis(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function relationshipAxesFromText(value: string): RelationshipTimelineEntry["axes"] {
  const axes = {
    trust: 45,
    suspicion: 35,
    affection: 35,
    conflict: 35,
    debt: 20,
    secret: 30,
    powerBalance: 50
  };

  if (/신뢰|믿/.test(value)) axes.trust += 20;
  const resolvesSuspicion = /의심\s*없이|불신\s*없이|완전히\s*회복|화해/.test(value);
  if (/의심|불신|용의자/.test(value) && !resolvesSuspicion) {
    axes.suspicion += 30;
    axes.conflict += 20;
    axes.trust -= 15;
  }
  if (/보호|구원|동료/.test(value)) {
    axes.trust += 15;
    axes.affection += 10;
    axes.debt += 10;
  }
  if (/후회|죄책|빚/.test(value)) axes.debt += 25;
  if (/비밀|은폐|숨/.test(value)) {
    axes.secret += 30;
    axes.suspicion += 15;
  }
  if (/회복|화해|완전히/.test(value)) {
    axes.trust += 35;
    axes.suspicion -= resolvesSuspicion ? 35 : 25;
    axes.conflict -= 25;
  }
  if (/권력|상하|명령|통제/.test(value)) axes.powerBalance += 20;

  return {
    trust: clampAxis(axes.trust),
    suspicion: clampAxis(axes.suspicion),
    affection: clampAxis(axes.affection),
    conflict: clampAxis(axes.conflict),
    debt: clampAxis(axes.debt),
    secret: clampAxis(axes.secret),
    powerBalance: clampAxis(axes.powerBalance)
  };
}

function axisDelta(
  current: RelationshipTimelineEntry["axes"],
  previous: RelationshipTimelineEntry["axes"]
): RelationshipTimelineEntry["deltaFromPrevious"] {
  return {
    trust: current.trust - previous.trust,
    suspicion: current.suspicion - previous.suspicion,
    affection: current.affection - previous.affection,
    conflict: current.conflict - previous.conflict,
    debt: current.debt - previous.debt,
    secret: current.secret - previous.secret,
    powerBalance: current.powerBalance - previous.powerBalance
  };
}

function genreRelationshipAxes(project: AtlasProject): RelationshipAxis[] {
  if (project.genrePresetId) {
    if (["romance", "romantasy", "bl", "women-oriented"].includes(project.genrePresetId)) {
      return ["affection", "trust", "suspicion", "secret"];
    }
    if (["fantasy", "modern-fantasy", "game-fantasy"].includes(project.genrePresetId)) {
      return ["trust", "conflict", "debt", "powerBalance"];
    }
    if (project.genrePresetId === "martial-arts") {
      return ["debt", "powerBalance", "trust", "conflict"];
    }
    if (project.genrePresetId === "mystery") {
      return ["suspicion", "secret", "conflict", "trust"];
    }
  }

  const genreSignal = `${project.genrePresetId ?? ""} ${project.genre} ${project.target}`;

  if (/(romance|romantasy|bl|women-oriented|로맨스|로판|BL|비엘|여성향)/.test(genreSignal)) {
    return ["affection", "trust", "suspicion", "secret"];
  }
  if (/(fantasy|modern-fantasy|game-fantasy|판타지|현대판타지|게임판타지|마법|헌터)/.test(genreSignal)) {
    return ["trust", "conflict", "debt", "powerBalance"];
  }
  if (/(martial-arts|무협|강호|문파)/.test(genreSignal)) {
    return ["debt", "powerBalance", "trust", "conflict"];
  }
  if (/(mystery|미스터리|스릴러|추리)/.test(genreSignal)) {
    return ["suspicion", "secret", "conflict", "trust"];
  }

  return ["trust", "suspicion", "conflict"];
}

export function generateRelationshipTimeline(project: AtlasProject = atlasProject): RelationshipTimeline {
  const relationshipFacts = project.canonFacts
    .filter((fact) => fact.status === "confirmed" && fact.predicate === "relationship-state")
    .map((fact) => {
      const axes = relationshipAxesFromText(`${fact.subject} ${fact.object} ${fact.tags.join(" ")}`);
      return {
        participants: fact.subject,
        episode: episodeFromText(fact.object),
        summary: fact.object,
        axes,
        evidenceSourceId: fact.sourceId,
        sourceSpanIds: fact.sourceSpanIds ?? []
      } satisfies RelationshipTimelineEntry;
    })
    .sort((a, b) => a.participants.localeCompare(b.participants) || a.episode - b.episode);

  const warnings: string[] = [];
  const previousByParticipants = new Map<string, RelationshipTimelineEntry>();
  const entries = relationshipFacts.map((entry) => {
    const previous = previousByParticipants.get(entry.participants);
    const deltaFromPrevious = previous ? axisDelta(entry.axes, previous.axes) : undefined;
    previousByParticipants.set(entry.participants, entry);

    if (
      previous &&
      entry.episode > previous.episode &&
      (
        Math.abs(entry.axes.trust - previous.axes.trust) >= 35 ||
        Math.abs(entry.axes.suspicion - previous.axes.suspicion) >= 35 ||
        Math.abs(entry.axes.conflict - previous.axes.conflict) >= 35
      )
    ) {
      warnings.push(`${entry.participants} ${previous.episode}화-${entry.episode}화 사이 관계 변화가 급격합니다. 중간 근거 장면을 추가하거나 canon을 재검토하세요.`);
    }

    return {
      ...entry,
      ...(deltaFromPrevious ? { deltaFromPrevious } : {})
    };
  });

  return {
    entries,
    highlightAxes: genreRelationshipAxes(project),
    warnings
  };
}

function firstEpisodeMention(value: string): number {
  return Number(value.match(/(\d+)화/)?.[1] ?? 0);
}

function payoffEpisode(value: string): number {
  const matches = Array.from(value.matchAll(/(\d+)화/g));
  const last = matches.at(-1)?.[1];
  return last ? Number(last) : 0;
}

function relatedCharactersForText(project: AtlasProject, value: string): string[] {
  return project.characters
    .filter((character) => value.includes(character.name))
    .map((character) => character.name);
}

function clueRisk(input: {
  setupEpisode: number;
  payoffEpisode?: number;
  status: ForeshadowingLedgerItem["status"];
  maxSetupToPayoffEpisodes?: number;
}): ForeshadowingLedgerItem["risk"] {
  if (!input.payoffEpisode) return input.status === "open" ? "medium" : "low";
  const gap = input.payoffEpisode - input.setupEpisode;
  const highThreshold = input.maxSetupToPayoffEpisodes ?? 8;
  const mediumThreshold = Math.max(3, highThreshold - 3);
  if (gap > highThreshold) return "high";
  if (gap >= mediumThreshold || input.status === "callback-due") return "medium";
  return "low";
}

export function generateForeshadowingLedger(project: AtlasProject = atlasProject): ForeshadowingLedger {
  const genrePolicy = genrePresetById(project.genrePresetId ?? "mystery").foreshadowing;
  const sourcesById = new Map(project.sources.map((source) => [source.id, source]));
  const items = new Map<string, ForeshadowingLedgerItem>();

  project.foreshadowing.forEach((item) => {
    const payoffEp = payoffEpisode(item.payoffTarget);
    const risk = clueRisk({
      setupEpisode: item.setupEpisode,
      payoffEpisode: payoffEp,
      status: item.status,
      maxSetupToPayoffEpisodes: genrePolicy.maxSetupToPayoffEpisodes
    });
    items.set(item.label, {
      id: item.id,
      label: item.label,
      setup: { episode: item.setupEpisode },
      callbacks: item.callbackEpisode ? [{ episode: item.callbackEpisode }] : [],
      ...(payoffEp ? { payoff: { episode: payoffEp, purpose: item.payoffTarget } } : {}),
      status: item.status,
      risk,
      relatedCharacters: relatedCharactersForText(project, `${item.label} ${item.payoffTarget}`)
    });
  });

  project.canonFacts
    .filter((fact) => ["connects-to", "pays-off", "pays-off-in", "setup-for"].includes(fact.predicate))
    .forEach((fact) => {
      const source = sourcesById.get(fact.sourceId);
      const text = `${fact.subject} ${fact.object} ${source?.text ?? ""}`;
      const setupEpisode = firstEpisodeMention(source?.text ?? fact.object) || 1;
      const payoffEp = payoffEpisode(fact.object) || payoffEpisode(source?.text ?? "");
      const existing = items.get(fact.subject);
      const status: ForeshadowingLedgerItem["status"] = fact.predicate === "pays-off-in" ? "payoff-ready" : "open";
      const risk = clueRisk({
        setupEpisode: existing?.setup.episode ?? setupEpisode,
        payoffEpisode: existing?.payoff?.episode ?? payoffEp,
        status: existing?.status ?? status,
        maxSetupToPayoffEpisodes: genrePolicy.maxSetupToPayoffEpisodes
      });

      items.set(fact.subject, {
        id: existing?.id ?? fact.id,
        label: fact.subject,
        setup: existing?.setup ?? { episode: setupEpisode, sourceId: fact.sourceId },
        callbacks: existing?.callbacks ?? [],
        ...(existing?.payoff
          ? { payoff: existing.payoff }
          : payoffEp
            ? { payoff: { episode: payoffEp, purpose: fact.object, sourceId: fact.sourceId } }
            : {}),
        status: existing?.status ?? status,
        risk,
        relatedCharacters: Array.from(new Set((existing?.relatedCharacters ?? []).concat(relatedCharactersForText(project, text))))
      });
    });

  const ledgerItems = Array.from(items.values()).sort((a, b) => a.setup.episode - b.setup.episode || a.label.localeCompare(b.label));
  const warnings = ledgerItems.flatMap((item) => {
    if (item.risk === "high") {
      return [`${item.label}의 설치(${item.setup.episode}화)와 회수(${item.payoff?.episode ?? "미정"}화) 간격이 너무 늦습니다. ${project.genre} 기준 최대 ${genrePolicy.maxSetupToPayoffEpisodes}화 이내 회수 또는 ${genrePolicy.recommendedCallbackEveryEpisodes}화마다 callback을 추가하세요.`];
    }
    if (!item.payoff && item.status === "open") {
      return [`${item.label}의 payoff 목표가 아직 부족합니다.`];
    }
    return [];
  });

  return {
    items: ledgerItems,
    genrePolicy,
    warnings
  };
}

function sourceFingerprint(source: EvidenceSource): string {
  const spanHash = (source.spans ?? []).map((span) => `${span.id}:${span.hash}`).join("|");
  return `${source.text}\n${spanHash}`;
}

export function markCanonForSourceRevalidation(
  previous: WorkspacePatch,
  next: WorkspacePatch
): WorkspacePatch {
  const previousSources = new Map(previous.sources.map((source) => [source.id, sourceFingerprint(source)]));
  const changedSourceIds = new Set(
    next.sources
      .filter((source) => {
        const previousFingerprint = previousSources.get(source.id);
        return previousFingerprint !== undefined && previousFingerprint !== sourceFingerprint(source);
      })
      .map((source) => source.id)
  );

  if (changedSourceIds.size === 0) return next;

  return {
    project: next.project,
    sources: next.sources,
    canonFacts: next.canonFacts.map((fact) => (
      changedSourceIds.has(fact.sourceId) && fact.status !== "candidate"
        ? { ...fact, status: "needs_revalidation" as const }
        : fact
    ))
  };
}

export function scoreSource(query: string, source: EvidenceSource): number {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return 0;

  const haystack = sourceText(source);
  return queryTokens.reduce((score, token) => {
    const exact = haystack.includes(token) ? 2 : 0;
    const tagHit = source.tags.some((tag) => tag.includes(token) || token.includes(tag)) ? 3 : 0;
    return score + exact + tagHit;
  }, 0);
}

export function buildContextPacket(
  query: string,
  project: AtlasProject = atlasProject,
  retrievalOverride?: HybridRetrievalResult
): ContextPacket {
  const retrievalPlan = buildRetrievalPlan(query);
  const baseRetrieval = retrievalOverride ?? retrieveHybridContext(query, project);
  const summaryHierarchy = retrievalPlan.plannedMethods.includes("summary")
    ? buildLongManuscriptSummaryHierarchy(project)
    : undefined;
  const expansion = syntheticContextSources(project, retrievalPlan, summaryHierarchy);
  const retrieval: HybridRetrievalResult = {
    sources: selectContextSources(baseRetrieval.sources.concat(expansion.sources), summaryHierarchy),
    trace: baseRetrieval.trace.concat(expansion.trace)
  };
  const includedSources = retrieval.sources.map((source) => ({
    sourceId: source.sourceId,
    label: source.label,
    reason: source.reason,
    score: source.score,
    text: contextTextForSource(source, summaryHierarchy),
    spans: project.sources.find((projectSource) => projectSource.id === source.sourceId)?.spans ?? [],
    retrievalMethods: source.retrievalMethods
  }));

  const selectedSourceIds = new Set(includedSources.map((source) => source.sourceId));
  const clippedSourceIds = Array.from(new Set(retrieval.trace.map((trace) => trace.sourceId)))
    .filter((sourceId) => !selectedSourceIds.has(sourceId));
  const matchingFacts = project.canonFacts
    .filter((fact) => selectedSourceIds.has(fact.sourceId) || fact.tags.some((tag) => query.includes(tag)));
  const canonFacts = matchingFacts
    .map((fact) => `${fact.subject} ${fact.predicate} ${fact.object} (${fact.status})`);
  const spanIdsFromFacts = new Set(matchingFacts.flatMap((fact) => fact.sourceSpanIds ?? []));
  const citations = includedSources.flatMap((source) => {
    const selectedSpans = spanIdsFromFacts.size > 0
      ? source.spans.filter((span) => spanIdsFromFacts.has(span.id))
      : source.spans;

    return selectedSpans.map((span) => ({
      sourceId: source.sourceId,
      sourceSpanId: span.id,
      label: source.label,
      summary: span.summary,
      hash: span.hash
    }));
  });

  const riskNotes = [];
  if (query.includes("회귀") && !query.includes("누가")) {
    riskNotes.push("회귀 지식은 인물별 지식 상태를 함께 확인해야 합니다.");
  }
  if (
    (query.includes("서준") || query.includes("강서준")) &&
    project.characters.some((character) => character.name.includes("서준"))
  ) {
    riskNotes.push("강서준 관련 답변은 다정함과 은폐가 동시에 존재한다는 관계 축을 유지해야 합니다.");
  }
  if (includedSources.length === 0) {
    riskNotes.push("자료 부족: 직접 매칭되는 근거가 부족합니다. 작가 승인 canon을 추가해야 합니다.");
  }

  const confidence = includedSources.length >= 3 ? "high" : includedSources.length >= 1 ? "medium" : "low";

  return {
    query,
    includedSources,
    retrievalTrace: retrieval.trace,
    retrievalPlan,
    contextBudget: {
      maxSources: 6,
      includedSourceIds: Array.from(selectedSourceIds),
      clippedSourceIds,
      priorityRules: contextPriorityRules(retrievalPlan.queryType)
    },
    ...(summaryHierarchy ? { summaryHierarchy } : {}),
    canonFacts,
    citations,
    riskNotes,
    confidence
  };
}

export function generatePlanningBoard(project: AtlasProject = atlasProject) {
  const hasGeneratedProject = project.title !== atlasProject.title || project.episodeBeats.length > 0;
  const genreTags = Array.from(new Set(project.genre.split(/[,\s/]+/).filter((tag) => tag.length > 1))).slice(0, 8);
  const foreshadowingLedger = generateForeshadowingLedger(project);
  const foreshadowingActions = foreshadowingLedger.items
    .filter((item) => item.risk !== "low" || item.status !== "payoff-ready")
    .map((item) => {
      const suggestedEpisode = item.payoff
        ? Math.floor((item.setup.episode + item.payoff.episode) / 2)
        : item.callbacks.at(-1)?.episode ?? item.setup.episode + 2;
      const warning = foreshadowingLedger.warnings.find((entry) => entry.includes(item.label));
      const action = item.risk === "high"
        ? `${item.label}는 회수 전 중간 callback을 추가하세요.`
        : item.status === "open"
          ? `${item.label}의 payoff 목적을 명확히 승인하세요.`
          : `${item.label}의 재노출 위치와 회수 강도를 점검하세요.`;

      return {
        label: item.label,
        status: item.status,
        risk: item.risk,
        suggestedEpisode,
        action,
        evidence: warning ?? `${item.label}: ${item.setup.episode}화 설치, ${item.payoff?.episode ?? "회수 미정"}화 회수`
      };
    });

  return {
    logline: project.logline,
    genreTags: genreTags.length > 0 ? genreTags : ["장르 미정", "기획 전"],
    foreshadowingActions,
    excludedCommonTurns: hasGeneratedProject
      ? [
          "첫 화에서 모든 비밀을 설명하는 전개",
          "핵심 갈등이 근거 없이 갑자기 해결되는 전개",
          "독자에게만 보이는 단서를 작중 인물이 근거 없이 알아채는 전개"
        ]
      : [
          "주제 생성 전 특정 장르나 데모 작품을 기본값처럼 고정하는 전개",
          "작가가 승인하지 않은 canon을 시스템이 자동 확정하는 전개"
        ],
    firstTenEpisodeFocus: project.episodeBeats
  };
}

type VoiceSignal = {
  label: string;
  pattern: RegExp;
};

type SpeakerDialogue = {
  speaker: Character;
  text: string;
};

function characterAliases(character: Character): string[] {
  return uniqueValues([
    character.name,
    character.name.replace(/^./, "")
  ]);
}

function voiceSignalsForCharacter(character: Character): VoiceSignal[] {
  const anchors = character.voiceAnchors.join(" ");
  const signals: VoiceSignal[] = [];

  if (/존댓말/.test(anchors)) {
    signals.push({ label: "존댓말", pattern: /(습니다|습니까|하세요|세요|하겠습니다|괜찮습니다)/ });
  }
  if (/반문|질문/.test(anchors)) {
    signals.push({ label: "반문", pattern: /\?/ });
  }
  if (/다정|보호|구원/.test(anchors)) {
    signals.push({ label: "보호적 다정함", pattern: /(괜찮|혼자|걱정|지켜|두지 않)/ });
  }
  if (/비껴|은폐|숨기는/.test(anchors)) {
    signals.push({ label: "핵심 회피", pattern: /(제가 처리|말할 수 없|괜찮습니다|아닙니다)/ });
  }
  if (/건조한 단문|단문/.test(anchors)) {
    signals.push({ label: "건조한 단문", pattern: /^.{1,18}[.!?。？！]?$/ });
  }

  return signals;
}

function extractSpeakerDialogues(draft: string, project: AtlasProject): SpeakerDialogue[] {
  return draft
    .split(/\n+/)
    .map((line) => line.trim())
    .flatMap((line) => {
      const match = line.match(/^(.{1,16}?)\s*[:：]\s*[“"]?(.+?)[”"]?$/);
      if (!match) return [];

      const [, speakerLabel, dialogue] = match;
      const speaker = project.characters.find((character) =>
        characterAliases(character).some((alias) => alias === speakerLabel.trim())
      );
      return speaker && dialogue ? [{ speaker, text: dialogue.trim() }] : [];
    });
}

function detectVoiceDrift(draft: string, project: AtlasProject): ReviewIssue[] {
  const dialogues = extractSpeakerDialogues(draft, project);
  if (dialogues.length === 0) return [];

  const issues: ReviewIssue[] = [];
  dialogues.forEach((dialogue) => {
    const ownSignalLabels = new Set(voiceSignalsForCharacter(dialogue.speaker).map((signal) => signal.label));
    const drift = project.characters
      .filter((character) => character.id !== dialogue.speaker.id)
      .flatMap((character) => (
        voiceSignalsForCharacter(character)
          .filter((signal) => !ownSignalLabels.has(signal.label) && signal.pattern.test(dialogue.text))
          .map((signal) => ({ character, signal }))
      ))[0];

    if (!drift) return;

    issues.push({
      id: "voice-drift",
      severity: "warning",
      title: "캐릭터 말투 혼선",
      evidence: `${dialogue.speaker.name} 대사에 ${drift.character.name}의 voice anchor(${drift.signal.label})가 섞여 있습니다.`,
      recommendation: `${dialogue.speaker.name}의 voiceAnchors를 기준으로 호칭, 문장 종결, 질문 방식, 감정 노출 방식을 다시 분리하세요.`
    });
  });

  return issues;
}

export function reviewDraft(draft: string, project: AtlasProject = atlasProject): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const compact = draft.replace(/\s+/g, " ");

  const hasDemoKnowledgeRule = project.canonFacts.some((fact) =>
    fact.subject.includes("강서준") && fact.object.includes("회귀 사실") && fact.predicate === "does-not-know"
  );

  if (hasDemoKnowledgeRule && /서준.*회귀.*알|회귀.*서준.*알/.test(compact)) {
    issues.push({
      id: "knowledge-leak",
      severity: "critical",
      title: "인물 지식 상태 오류",
      evidence: "1-5화 기준 강서준은 윤도현의 회귀 사실을 알지 못합니다.",
      recommendation: "서준은 도현의 변화를 의심하는 수준으로만 반응하게 수정하세요."
    });
  }

  project.canonFacts
    .filter((fact) => fact.status === "confirmed" && fact.predicate === "does-not-know")
    .forEach((fact) => {
      const subjectAliases = Array.from(new Set([
        fact.subject,
        fact.subject.replace(/^강/, ""),
        fact.subject.replace(/^윤/, ""),
        fact.subject.replace(/^한/, "")
      ].filter((alias) => alias.length > 1)));
      const objectCore = fact.object.replace(/^\d+화까지\s*/, "");
      const mentionsSubject = subjectAliases.some((alias) => compact.includes(alias));
      const mentionsObject = compact.includes(objectCore) || objectCore.split(/\s+/).filter(Boolean).every((token) => compact.includes(token));
      const claimsKnowledge = /알고|알았다|안다|알게|눈치챘|파악/.test(compact);

      if (mentionsSubject && mentionsObject && claimsKnowledge && !issues.some((issue) => issue.id === "knowledge-leak" && issue.evidence.includes(objectCore))) {
        issues.push({
          id: "knowledge-leak",
          severity: "critical",
          title: "인물 지식 상태 오류",
          evidence: `${fact.subject}은/는 현재 canon 기준 ${fact.object}을/를 알지 못합니다.`,
          recommendation: "해당 인물이 사실을 아는 장면으로 쓰려면 먼저 reveal 회차와 근거 canon을 승인하세요."
        });
      }
    });

  const repeatedCold = (draft.match(/차갑게/g) ?? []).length;
  if (repeatedCold >= 2) {
    issues.push({
      id: "style-repeat",
      severity: "warning",
      title: "반복 표현",
      evidence: "`차갑게`가 같은 장면에서 반복됩니다.",
      recommendation: "시선, 침묵, 호칭 변화처럼 행동 기반 표현으로 일부 교체하세요."
    });
  }

  detectVoiceDrift(draft, project).forEach((issue) => {
    if (!issues.some((existing) => existing.id === issue.id && existing.evidence === issue.evidence)) {
      issues.push(issue);
    }
  });

  const hasBlackRingCanon = project.canonFacts.some((fact) =>
    fact.subject.includes("검은 반지") || fact.object.includes("검은 반지") || fact.tags.includes("검은 반지")
  ) || project.foreshadowing.some((item) => item.label.includes("검은 반지"));

  if (hasBlackRingCanon && draft.includes("검은 반지")) {
    issues.push({
      id: "foreshadowing",
      severity: "info",
      title: "복선 회수 후보",
      evidence: "검은 반지는 8화 기록실 출입 권한으로 회수될 planned canon입니다.",
      recommendation: "이번 장면에서는 의미를 완전히 설명하지 말고 물성 또는 위치만 강조하세요."
    });
  }

  if (draft.length > 360 && !/[“"']/.test(draft)) {
    issues.push({
      id: "pacing-dialogue",
      severity: "warning",
      title: "장면 속도 저하 가능성",
      evidence: "긴 설명문이 이어지지만 대사 표식이 없습니다.",
      recommendation: "핵심 정보 하나는 대사나 행동으로 전환해 긴장감을 유지하세요."
    });
  }

  if (/퀘스트|레벨|스탯|호감도/.test(draft)) {
    issues.push({
      id: "game-language",
      severity: "warning",
      title: "게임식 용어 노출",
      evidence: "아틀라스의 최종 UX 원칙은 작가 중심 언어를 사용합니다.",
      recommendation: "작업 현황, 관계 변화, 감정선, 검토 필요 같은 용어로 바꾸세요."
    });
  }

  const hasDemoRelationshipAxis = project.characters.some((character) =>
    ["서준", "강서준", "도현", "윤도현"].some((name) => character.name.includes(name))
  );
  if (hasDemoRelationshipAxis && !draft.includes("서준") && !draft.includes("강서준")) {
    issues.push({
      id: "relationship-focus",
      severity: "info",
      title: "핵심 관계 축 약화",
      evidence: `${project.title}의 초반 긴장은 도현과 서준의 의심/보호 축에 의존합니다.`,
      recommendation: "장면 목적이 추리라면 서준과 연결되는 감정 또는 단서를 하나 남기세요."
    });
  }

  return issues;
}

function emptySeverityCounts(): ReviewSeverityCounts {
  return {
    info: 0,
    warning: 0,
    critical: 0
  };
}

function countIssueSeverities(issues: ReviewIssue[]): ReviewSeverityCounts {
  return issues.reduce((counts, issue) => {
    counts[issue.severity] += 1;
    return counts;
  }, emptySeverityCounts());
}

export function reviewDraftBatch(
  drafts: ReviewDraftBatchItem[],
  project: AtlasProject = atlasProject
): ReviewDraftBatchResult {
  const items = drafts.map((draft, index) => {
    const issues = reviewDraft(draft.text, project);
    return {
      index,
      ...(draft.episode !== undefined ? { episode: draft.episode } : {}),
      title: draft.title?.trim() || `${index + 1}번째 원고`,
      draftBytes: new TextEncoder().encode(draft.text).length,
      issueCount: issues.length,
      severityCounts: countIssueSeverities(issues),
      issues
    };
  });
  const severityCounts = items.reduce((counts, item) => {
    counts.info += item.severityCounts.info;
    counts.warning += item.severityCounts.warning;
    counts.critical += item.severityCounts.critical;
    return counts;
  }, emptySeverityCounts());
  const issueCount = severityCounts.info + severityCounts.warning + severityCounts.critical;
  const recommendations = [
    severityCounts.critical > 0 ? `critical ${severityCounts.critical}건: canon/지식 상태 충돌 회차를 먼저 수정하세요.` : undefined,
    severityCounts.warning > 0 ? `warning ${severityCounts.warning}건: 반복 표현, 속도, 장면 언어를 회차별로 정리하세요.` : undefined,
    severityCounts.info > 0 ? `info ${severityCounts.info}건: 복선과 관계 축 메모를 다음 회차 계획에 반영하세요.` : undefined
  ].filter((value): value is string => Boolean(value));

  return {
    mode: "batch",
    itemCount: items.length,
    issueCount,
    severityCounts,
    recommendations,
    items
  };
}

export function classifyReaderComment(comment: ReaderComment): ReaderSignal {
  const text = comment.text;
  if (/망해라|이딴|꺼져|죽어|쓰레기/.test(text)) {
    return { comment, category: "악성 댓글", actionability: "hide" };
  }
  if (/오탈자|맞춤법|기룩실|오타/.test(text)) {
    return { comment, category: "오탈자", actionability: "high" };
  }
  if (/설정|모순|갑자기|이해가 안/.test(text)) {
    return { comment, category: "설정 오류", actionability: "high" };
  }
  if (/느려|지루|빠르|전개/.test(text)) {
    return { comment, category: "전개 반응", actionability: "medium" };
  }
  if (/좋아요|좋겠|사랑|말투|케미/.test(text)) {
    return { comment, category: "캐릭터 호감", actionability: "medium" };
  }
  return { comment, category: "일반 반응", actionability: "low" };
}

export function analyzeReaderSignals(project: AtlasProject = atlasProject): ReaderSignal[] {
  return project.readerComments.map(classifyReaderComment);
}

export function analyzeMarketIntelligence(project: AtlasProject = atlasProject): MarketIntelligence {
  const preset = genrePresetById(project.genrePresetId ?? "mystery");
  const firstBeat = project.episodeBeats[0];
  const defaultTags = preset.defaultTags.slice(0, 5);

  return {
    platformTags: [
      {
        platform: "범용 웹소설 플랫폼",
        tags: defaultTags,
        reason: `${preset.label} preset의 독자 기대와 planning focus 기준`
      }
    ],
    copySuggestions: [
      `${project.title}: ${project.logline}`,
      `${preset.readerExpectations[0] ?? "독자 기대"}를 전면에 둔 소개 카피`
    ],
    openingHookNotes: firstBeat
      ? [
          `1화 ${firstBeat.title}: ${firstBeat.goal}`,
          `도입부 cliffhanger: ${firstBeat.cliffhanger}`
        ]
      : ["1화 도입부 목표와 cliffhanger를 입력하면 플랫폼 반응 검토가 쉬워집니다."],
    decisionPolicy: "독자/시장 반응은 참고 자료이며, 창작 방향을 자동 결정하지 않는다."
  };
}

export function simulateScene(tone: SceneTone, project: AtlasProject = atlasProject): SceneSimulation {
  const protagonist = project.characters[0]?.name ?? "주인공";
  const counterpart = project.characters[1]?.name ?? "상대 인물";

  const lines = {
    의심: [
      {
        speaker: protagonist,
        line: "그 장면에서 빠진 단서가 하나 있습니다. 왜 그 부분만 기록하지 않았나요?",
        note: "직접 고발이 아니라 빈틈을 확인하는 질문입니다."
      },
      {
        speaker: counterpart,
        line: "말하지 않은 것과 거짓말한 것은 다릅니다.",
        note: "상대가 숨기는 정보의 범위를 열어 둡니다."
      }
    ],
    후회: [
      {
        speaker: counterpart,
        line: "그때 바로 말했어야 했습니다. 늦게 숨긴 진실은 변명이 되지 않으니까요.",
        note: "후회의 이유를 확정하지 않고 감정선을 남깁니다."
      },
      {
        speaker: protagonist,
        line: "사과보다 먼저 필요한 건, 제가 무엇을 믿어도 되는지입니다.",
        note: "관계 회복보다 검증 욕구를 먼저 둡니다."
      }
    ],
    보호: [
      {
        speaker: protagonist,
        line: "비켜요. 이번엔 제가 직접 확인해야 해요.",
        note: "주도성을 유지합니다."
      },
      {
        speaker: counterpart,
        line: "확인해도 됩니다. 대신 문은 제가 먼저 열겠습니다.",
        note: "보호가 통제처럼 보이는 양면성을 만듭니다."
      }
    ],
    갈등: [
      {
        speaker: protagonist,
        line: "막을수록, 제가 틀렸다는 증거처럼 보여요.",
        note: "갈등 톤: 보호와 통제의 경계를 정면으로 드러냅니다."
      },
      {
        speaker: counterpart,
        line: "틀렸다고 말하는 게 아닙니다. 지금 들어가면 당신만 다칩니다.",
        note: "갈등 톤: 충돌을 유지하되 상대의 목적을 단순 악역화하지 않습니다."
      }
    ],
    단서: [
      {
        speaker: protagonist,
        line: "이 문장, 앞 장면의 기록과 한 글자만 다릅니다.",
        note: "단서 톤: 이전 근거와 현재 증거를 연결합니다."
      },
      {
        speaker: counterpart,
        line: "그 차이를 알아본 사람은 아직 많지 않을 겁니다.",
        note: "단서 톤: 정보 공개량을 제한하면서 다음 조사 목표를 만듭니다."
      }
    ],
    화해: [
      {
        speaker: protagonist,
        line: "믿겠다는 뜻은 아니에요. 그래도 이번 문은 같이 열어요.",
        note: "화해 톤: 완전한 신뢰가 아니라 다음 장면을 위한 임시 동맹입니다."
      },
      {
        speaker: counterpart,
        line: "그 정도면 충분합니다. 오늘은 제가 앞서지 않겠습니다.",
        note: "화해 톤: 관계 회복을 과잉 확정하지 않고 행동 변화로 보여줍니다."
      }
    ]
  } satisfies Record<SceneTone, SceneSimulation["candidates"]>;

  const simulation = {
    tone,
    candidates: lines[tone]
  };

  return {
    ...simulation,
    comparisons: compareSceneCandidates(simulation, project)
  };
}

export function compareSceneCandidates(
  simulation: Pick<SceneSimulation, "tone" | "candidates">,
  project: AtlasProject = atlasProject
): SceneCandidateComparison[] {
  const preset = genrePresetById(project.genrePresetId ?? "mystery");
  return simulation.candidates.map((candidate) => {
    const strengths = [
      candidate.line.includes("?") ? "장면의 갈등 질문이 선명함" : "감정 반응이 직접 드러남",
      candidate.note.includes("진실") || candidate.note.includes("은폐")
        ? "정보 비대칭을 유지함"
        : "캐릭터 행동 의도가 읽힘"
    ];
    const risks = [
      "비정본 장면 후보이므로 작가 선택 전 canon 또는 원고에 반영하지 않음",
      candidate.note.includes("회귀") ? "시점별 지식 상태를 다시 확인해야 함" : "기존 회차 톤과 말투 일치 여부 확인 필요"
    ];

    return {
      speaker: candidate.speaker,
      line: candidate.line,
      strengths,
      risks,
      genreFit: `${preset.label}: ${preset.planningFocus[0] ?? "장르 기대치"} 기준 검토`,
      canonRisk: risks.some((risk) => risk.includes("지식 상태")) ? "medium" : "low",
      recommendation: "선택 전 검토 후 초안에만 반영하고, canon 후보 전환은 별도 승인으로 처리"
    };
  });
}

export function sceneCandidateToDraft(
  currentDraft: string,
  candidate: SceneSimulation["candidates"][number]
): string {
  const selectedLine = `${candidate.speaker}: ${candidate.line}`;
  return [currentDraft.trim(), selectedLine]
    .filter(Boolean)
    .join("\n\n");
}

export function sceneCandidateToCanonCandidate(
  candidate: SceneSimulation["candidates"][number],
  input: { tone: string }
): ImportAnalysis {
  const sourceId = stableId("scene-source", `${input.tone}:${candidate.speaker}:${candidate.line}`);
  const sourceText = [
    `선택 장면 톤: ${input.tone}`,
    `${candidate.speaker}: ${candidate.line}`,
    `작가 검토 메모: ${candidate.note}`
  ].join("\n");
  const spans = createEvidenceSpans({
    sourceId,
    text: sourceText,
    rightsStatus: "private_project"
  });

  return {
    source: {
      id: sourceId,
      label: `선택 장면 후보: ${candidate.speaker}`,
      kind: "episode",
      text: sourceText,
      tags: ["scene-candidate", input.tone, candidate.speaker],
      spans
    },
    candidates: [{
      id: stableId("candidate-scene", `${sourceId}:${candidate.speaker}:${candidate.line}`),
      subject: candidate.speaker,
      predicate: "scene-candidate",
      object: candidate.line,
      status: "candidate",
      sourceId,
      sourceSpanIds: spans.map((span) => span.id),
      confidence: 0.64,
      tags: ["scene-candidate", input.tone],
      evidence: candidate.note
    }]
  };
}

function buildGenreEmphasis(project: AtlasProject): string[] {
  const genreSignal = `${project.genre} ${project.target}`;
  const confirmedFacts = project.canonFacts.filter((fact) => fact.status === "confirmed");
  const worldRules = confirmedFacts.filter((fact) => (
    /(판타지|무협|SF|세계관|마법|왕국|제국|시스템|헌터)/.test(genreSignal) ||
    /(세계관|규칙|마법|세력|왕국|금서|시스템)/.test(`${fact.tags.join(" ")} ${fact.predicate} ${fact.object}`)
  ));
  const relationshipStates = confirmedFacts.filter((fact) => (
    fact.predicate === "relationship-state" ||
    /(로맨스|BL|GL|여성향|관계|감정선|오해|후회)/.test(`${genreSignal} ${fact.tags.join(" ")} ${fact.object}`)
  ));
  const mysteryHooks = confirmedFacts.filter((fact) => (
    /(미스터리|스릴러|추리|복수|사건|단서|알리바이|흑막)/.test(`${genreSignal} ${fact.tags.join(" ")} ${fact.object}`)
  ));
  const lines: string[] = [];

  if (worldRules.length > 0 || /(판타지|무협|SF|세계관|마법|왕국|제국|시스템|헌터)/.test(genreSignal)) {
    lines.push("세계관 규칙");
    lines.push(...(worldRules.length > 0
      ? worldRules.slice(0, 4).map((fact) => `- ${fact.subject} ${fact.predicate} ${fact.object}`)
      : ["- 주요 규칙과 금기를 회차별로 한 번에 하나씩 노출합니다."]));
  }

  if (relationshipStates.length > 0 || /(로맨스|BL|GL|여성향|관계|감정선|오해|후회)/.test(genreSignal)) {
    lines.push("관계 감정선");
    lines.push(...(relationshipStates.length > 0
      ? relationshipStates.slice(0, 4).map((fact) => `- ${fact.subject} ${fact.predicate} ${fact.object}`)
      : ["- 관계 변화는 사건 해결보다 한 박자 늦게 감정 보상으로 회수합니다."]));
  }

  if (mysteryHooks.length > 0 || /(미스터리|스릴러|추리|복수|사건|단서|알리바이|흑막)/.test(genreSignal)) {
    lines.push("사건/단서 설계");
    lines.push(...(mysteryHooks.length > 0
      ? mysteryHooks.slice(0, 4).map((fact) => `- ${fact.subject} ${fact.predicate} ${fact.object}`)
      : ["- 단서는 독자에게 먼저 보이되 인물이 해석할 근거는 늦게 제공합니다."]));
  }

  return lines.length > 0 ? lines : ["핵심 장르 약속", "- 타깃 독자가 기대하는 보상 장면과 회차 훅을 분리해 관리합니다."];
}

function markdownFromSections(title: string, sections: ExportMarkdownContract["sections"]): string {
  return [
    `# ${title}`,
    "",
    ...sections.flatMap((section) => [
      `## ${section.title}`,
      section.body,
      ""
    ])
  ].join("\n").trim();
}

function submissionTemplateForProject(project: AtlasProject): ExportMarkdownContract["submissionTemplate"] {
  const genreSignal = `${project.genrePresetId ?? ""} ${project.genre} ${project.target}`;

  if (/(mystery|미스터리|스릴러|추리|단서|알리바이)/.test(genreSignal)) {
    return {
      id: "mystery-evidence-first",
      toneGuide: "단서 공개 순서와 확정 canon을 먼저 보여주고, 반전은 근거 중심 문체로 요약한다.",
      sectionOrder: [
        "metadata",
        "logline",
        "genre_emphasis",
        "synopsis",
        "approved_canon",
        "characters",
        "episode_plan",
        "world_settings",
        "sample_manuscript",
        "intent",
        "ip_brief"
      ]
    };
  }

  if (/(fantasy|modern-fantasy|game-fantasy|판타지|무협|세계관|마법|시스템|강호)/.test(genreSignal)) {
    return {
      id: "worldbuilding-first",
      toneGuide: "세계관 규칙, 세력 구도, 성장/탐험 목표를 먼저 제시하고 회차 훅으로 연결한다.",
      sectionOrder: [
        "metadata",
        "logline",
        "world_settings",
        "genre_emphasis",
        "characters",
        "synopsis",
        "episode_plan",
        "approved_canon",
        "sample_manuscript",
        "intent",
        "ip_brief"
      ]
    };
  }

  if (/(romance|romantasy|bl|women-oriented|로맨스|로판|BL|비엘|여성향|감정선)/.test(genreSignal)) {
    return {
      id: "relationship-first",
      toneGuide: "인물 관계와 감정 변화의 설득력을 먼저 보여주고 사건/설정은 관계 선택의 근거로 배치한다.",
      sectionOrder: [
        "metadata",
        "logline",
        "characters",
        "genre_emphasis",
        "synopsis",
        "episode_plan",
        "sample_manuscript",
        "approved_canon",
        "world_settings",
        "intent",
        "ip_brief"
      ]
    };
  }

  return {
    id: "default-platform",
    toneGuide: "로그라인, 기획 의도, 시놉시스, 회차 구성 순서로 플랫폼 검토자가 빠르게 읽게 한다.",
    sectionOrder: [
      "metadata",
      "logline",
      "intent",
      "synopsis",
      "world_settings",
      "genre_emphasis",
      "characters",
      "episode_plan",
      "approved_canon",
      "sample_manuscript",
      "ip_brief"
    ]
  };
}

export const exportPlatformPresets: ExportPlatformPreset[] = [
  {
    id: "generic-webnovel",
    label: "범용 웹소설 제출",
    purpose: "웹소설 플랫폼 또는 공모전 검토자가 작품의 핵심 매력과 연재 가능성을 빠르게 확인하게 한다.",
    requiredFields: [
      "로그라인",
      "기획 의도",
      "시놉시스",
      "인물표",
      "초반 회차 계획",
      "샘플 원고"
    ],
    checklist: [
      "장르 약속과 1화 hook이 한 화면에서 읽히는가",
      "미승인 canon이나 임시 아이디어가 제출본에 섞이지 않았는가",
      "샘플 원고가 현재 작가 선택본과 일치하는가"
    ],
    sectionOrder: [
      "metadata",
      "logline",
      "platform_requirements",
      "intent",
      "synopsis",
      "characters",
      "episode_plan",
      "sample_manuscript"
    ],
    spec: {
      channel: "generic-submission",
      submissionMode: "submission-package",
      sourceNotes: [
        "플랫폼/공모전마다 양식이 달라질 수 있으므로 제출 전 최신 공지와 모집 요강을 확인한다.",
        "Atlas는 승인 canon과 작가 선택 원고만 제출본에 포함한다."
      ],
      preflightChecks: [
        "작품명, 장르, 로그라인, 시놉시스가 같은 방향을 가리킨다.",
        "샘플 원고가 현재 제출하려는 버전과 일치한다."
      ],
      updatePolicy: "범용 preset은 특정 플랫폼 규칙을 고정하지 않고, 제출 직전 최신 양식에 맞춰 조정한다."
    }
  },
  {
    id: "cp-review",
    label: "CP 검토용",
    purpose: "CP 검토 단계에서 IP 확장성, 확정 canon, 회차 설계의 안정성을 먼저 판단하게 한다.",
    requiredFields: [
      "작품 기본 정보",
      "로그라인",
      "시놉시스",
      "확정 canon",
      "인물표",
      "초반 회차 계획",
      "샘플 원고",
      "IP 확장 브리프"
    ],
    checklist: [
      "CP 검토자가 확정 canon과 미승인 후보를 혼동하지 않는가",
      "IP 확장 브리프가 장르 매력과 연결되는가",
      "샘플 원고가 검토용 톤과 핵심 hook을 보여주는가"
    ],
    sectionOrder: [
      "metadata",
      "logline",
      "platform_requirements",
      "synopsis",
      "approved_canon",
      "characters",
      "episode_plan",
      "world_settings",
      "sample_manuscript",
      "ip_brief",
      "intent",
      "genre_emphasis"
    ],
    spec: {
      channel: "editorial-cp-review",
      submissionMode: "editorial-review",
      sourceNotes: [
        "CP 검토용 자료는 작품 판매 가능성, IP 확장성, 장기 연재 안정성을 빠르게 판단할 수 있어야 한다.",
        "확정 canon과 미승인 아이디어를 분리해 편집자가 리스크를 오해하지 않게 한다."
      ],
      preflightChecks: [
        "확정 canon, 회차 계획, 샘플 원고의 설정이 서로 충돌하지 않는다.",
        "IP 확장 브리프가 장르 hook과 연결된다."
      ],
      updatePolicy: "CP별 요구 항목은 계약/투고처마다 다르므로, 이 preset은 편집 검토 공통 패키지로만 사용한다."
    }
  },
  {
    id: "serial-launch",
    label: "연재 런칭용",
    purpose: "연재 런칭 전 1화 훅, 초반 회차 리듬, 독자 보상 구조를 우선 점검한다.",
    requiredFields: [
      "1화 훅",
      "샘플 원고",
      "초반 회차 계획",
      "장르별 강조",
      "독자 보상 메모",
      "연재 운영 리스크"
    ],
    checklist: [
      "연재 런칭 첫 화면에서 1화 훅이 명확한가",
      "2~5화 회차 보상이 장르 기대와 연결되는가",
      "장기 복선과 초반 독자 보상이 충돌하지 않는가"
    ],
    sectionOrder: [
      "metadata",
      "logline",
      "platform_requirements",
      "sample_manuscript",
      "episode_plan",
      "genre_emphasis",
      "characters",
      "synopsis",
      "approved_canon",
      "world_settings",
      "intent",
      "ip_brief"
    ],
    spec: {
      channel: "serial-launch-readiness",
      submissionMode: "launch-checklist",
      sourceNotes: [
        "연재 런칭용 자료는 1화 hook, 초반 회차 보상, 장기 복선 리스크를 먼저 검토한다.",
        "독자 반응 신호는 창작 방향을 자동 결정하지 않고 작가 판단 보조로만 사용한다."
      ],
      preflightChecks: [
        "1화 hook과 2~5화 보상이 장르 기대와 연결된다.",
        "초반에 공개하지 않을 비밀과 회수할 복선이 구분되어 있다."
      ],
      updatePolicy: "런칭 전 플랫폼 운영 정책과 연재 주기를 확인하고, Atlas 패키지는 내부 launch review로 사용한다."
    }
  },
  {
    id: "naver-proposal",
    label: "공개 플랫폼 제안형",
    purpose: "작품 제안/투고 폼에 필요한 작가 정보, 작품 정보, 시놉시스 양식, 샘플 원고를 빠르게 정리한다.",
    requiredFields: [
      "작가 정보",
      "작품 정보",
      "로그라인",
      "시놉시스 양식",
      "인물표",
      "샘플 원고",
      "확정 canon 근거"
    ],
    checklist: [
      "공개 플랫폼 제안 폼에 옮길 수 있게 작품 정보가 짧게 정리되어 있는가",
      "시놉시스 양식에 들어갈 결말/반전/핵심 갈등이 누락되지 않았는가",
      "샘플 원고와 시놉시스의 장르 약속이 일치하는가"
    ],
    sectionOrder: [
      "metadata",
      "platform_requirements",
      "logline",
      "synopsis",
      "characters",
      "episode_plan",
      "sample_manuscript",
      "approved_canon",
      "genre_emphasis",
      "world_settings",
      "intent",
      "ip_brief"
    ],
    spec: {
      channel: "public-platform-proposal",
      submissionMode: "proposal-form",
      sourceNotes: [
        "네이버웹소설 작품제안 공지는 투고 방법 선택 후 작가 정보와 작품 정보를 등록하고, 첨부된 시놉시스 양식을 정리해 업로드하는 흐름을 안내한다.",
        "시놉시스 양식과 샘플 원고 요구량은 공지/모집 시점마다 달라질 수 있으므로 제출 직전 원문 공지를 확인한다."
      ],
      preflightChecks: [
        "작가 정보와 작품 정보가 제출 폼에 옮길 수 있는 수준으로 분리되어 있다.",
        "시놉시스 양식에 결말, 핵심 반전, 주요 인물 관계, 장르 hook이 포함되어 있다.",
        "샘플 원고가 작가가 선택한 최신 draft다."
      ],
      updatePolicy: "공개 플랫폼 제안 preset은 2026-07-06 기준 공개 공지 패턴을 반영하되, 제출 전 최신 공지 확인을 필수로 둔다."
    }
  },
  {
    id: "munpia-serial",
    label: "오픈 연재/승급형",
    purpose: "무료/오픈 연재 후 승급, 작품명 변경, 유료화 신청처럼 작가지원 workflow에 필요한 상태 점검 자료를 준비한다.",
    requiredFields: [
      "작품 기본 정보",
      "프로필/작품 선택 메모",
      "연재 회차 계획",
      "초반 회차 hook",
      "독자 보상 구조",
      "승급/유료화 리스크"
    ],
    checklist: [
      "오픈 연재용 작품 정보와 회차 계획이 분리되어 있는가",
      "연재 승급 또는 유료화 신청 전 프로필과 작품 선택 기준을 확인했는가",
      "초반 회차의 독자 보상과 장기 연재 리스크가 정리되어 있는가"
    ],
    sectionOrder: [
      "metadata",
      "logline",
      "platform_requirements",
      "episode_plan",
      "sample_manuscript",
      "genre_emphasis",
      "approved_canon",
      "characters",
      "synopsis",
      "world_settings",
      "intent",
      "ip_brief"
    ],
    spec: {
      channel: "open-serial-workflow",
      submissionMode: "serial-upgrade-support",
      sourceNotes: [
        "문피아 2025-02-20 공지는 내서재 > 서재관리 > 작가지원 메뉴에서 연재 승급, 작품명 변경, 나 혼자서 유료화 신청을 간단한 양식 제출로 처리할 수 있다고 안내한다.",
        "작가지원 메뉴는 프로필과 작품을 선택하고 조건 충족 여부를 확인하는 workflow를 전제로 한다."
      ],
      preflightChecks: [
        "프로필과 작품 선택 기준이 제출/신청 단계에서 혼동되지 않는다.",
        "연재 승급 또는 유료화 신청 전 필요한 회차 계획과 독자 보상 구조가 정리되어 있다.",
        "작품명 변경이나 유료화 신청에 영향을 줄 수 있는 미승인 canon이 제출본에 포함되지 않는다."
      ],
      updatePolicy: "오픈 연재/승급 preset은 작가지원 workflow 점검용이며, 실제 조건은 플랫폼의 최신 작가 등급 안내와 FAQ를 확인한다."
    }
  }
];

export function isExportPlatformPresetId(value: unknown): value is ExportPlatformPresetId {
  return typeof value === "string" && exportPlatformPresets.some((preset) => preset.id === value);
}

function platformPresetForExport(id: ExportPackageOptions["platformPresetId"]): ExportPlatformPreset {
  return exportPlatformPresets.find((preset) => preset.id === id) ?? exportPlatformPresets[0]!;
}

function orderExportSections(
  sections: ExportMarkdownContract["sections"],
  order: string[]
): ExportMarkdownContract["sections"] {
  const rank = new Map(order.map((id, index) => [id, index]));
  return sections
    .slice()
    .sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
}

function mergeSectionOrders(genreOrder: string[], platformOrder: string[]): string[] {
  const merged: string[] = [];
  [...platformOrder, ...genreOrder].forEach((id) => {
    if (!merged.includes(id)) merged.push(id);
  });
  return merged;
}

function appendPlatformRequirementsToGenreOrder(genreOrder: string[]): string[] {
  const order = genreOrder.slice();
  if (!order.includes("platform_requirements")) {
    const loglineIndex = order.indexOf("logline");
    order.splice(loglineIndex >= 0 ? loglineIndex + 1 : order.length, 0, "platform_requirements");
  }
  return order;
}

export function generateExportMarkdownContract(
  project: AtlasProject = atlasProject,
  options: ExportPackageOptions = {}
): ExportMarkdownContract {
  const characterSheet = project.characters
    .map((character) => `- ${character.name}: ${character.role}. ${character.publicProfile}`)
    .join("\n");

  const episodePlan = project.episodeBeats
    .map(
      (beat) =>
        `${beat.episode}화 <${beat.title}>: 목표=${beat.goal} / 갈등=${beat.conflict} / 엔딩=${beat.cliffhanger}`
    )
    .join("\n");

  const confirmedCanon = project.canonFacts
    .filter((fact) => fact.status === "confirmed")
    .map((fact) => `- ${fact.subject} ${fact.predicate} ${fact.object}`)
    .join("\n");
  const synopsis = project.episodeBeats
    .slice(0, 5)
    .map((beat) => `${beat.episode}화에서는 ${beat.goal} ${beat.reveal}`)
    .join(" ");
  const worldSettings = project.sources
    .filter((source) => source.kind !== "reader")
    .slice(0, 5)
    .map((source) => `- ${source.label}: ${source.text}`)
    .join("\n");
  const sampleBeat = project.episodeBeats[0];
  const protagonist = project.characters[0]?.name ?? "주인공";
  const fallbackSampleManuscript = sampleBeat
    ? `${protagonist}은 ${sampleBeat.title}의 첫 장면에서 ${sampleBeat.conflict} ${sampleBeat.cliffhanger}`
    : `${protagonist}은 작품의 첫 장면에서 아직 설명되지 않은 단서를 마주한다.`;
  const sampleManuscript = options.selectedDraft?.trim() || fallbackSampleManuscript;
  const ipBrief = project.genre.includes("BL") || project.genre.includes("로맨스")
    ? [
        "- 관계 변화와 정보 비대칭을 활용한 웹툰식 컷 전환",
        "- 핵심 소품과 장소를 중심으로 한 미장센",
        "- 감정선과 사건 단서를 함께 밀어내는 숏폼/웹툰 후킹"
      ]
    : [
        "- 세계관 규칙과 핵심 장소를 시각화하기 쉬운 웹툰/게임형 미장센",
        "- 주인공 목표, 세력 구도, 핵심 단서를 활용한 시즌형 확장",
        "- 장르 태그와 회차 cliffhanger를 기반으로 한 플랫폼 카피 확장"
      ];
  const genreEmphasis = buildGenreEmphasis(project);
  const submissionTemplate = submissionTemplateForProject(project);
  const platformPreset = platformPresetForExport(options.platformPresetId);
  const sections: ExportMarkdownContract["sections"] = [
    {
      id: "metadata",
      title: "작품 기본 정보",
      body: [
        `작품명: ${project.title}`,
        `장르: ${project.genre}`,
        `타깃 독자: ${project.target}`
      ].join("\n"),
      source: "project_metadata"
    },
    {
      id: "logline",
      title: "로그라인",
      body: project.logline,
      source: "project_metadata"
    },
    {
      id: "platform_requirements",
      title: "플랫폼 제출 체크리스트",
      body: [
        `${platformPreset.label} preset`,
        `목적: ${platformPreset.purpose}`,
        "",
        "필수 제출 항목",
        ...platformPreset.requiredFields.map((field) => `- ${field}`),
        "",
        "세부 제출 규격",
        `- 채널: ${platformPreset.spec.channel}`,
        `- 진행 방식: ${platformPreset.spec.submissionMode}`,
        `- 업데이트 정책: ${platformPreset.spec.updatePolicy}`,
        "",
        "근거/운영 메모",
        ...platformPreset.spec.sourceNotes.map((note) => `- ${note}`),
        "",
        "사전 점검",
        ...platformPreset.spec.preflightChecks.map((check) => `- ${check}`),
        "",
        "검수 메모",
        ...platformPreset.checklist.map((item) => `- ${item}`)
      ].join("\n"),
      source: "derived_brief"
    },
    {
      id: "intent",
      title: "기획 의도",
      body: project.positioning,
      source: "project_metadata"
    },
    {
      id: "synopsis",
      title: "시놉시스",
      body: synopsis || project.logline,
      source: "episode_beats"
    },
    {
      id: "world_settings",
      title: "세계관/설정",
      body: worldSettings || "- 승인된 설정 source가 아직 부족합니다.",
      source: "derived_brief"
    },
    {
      id: "genre_emphasis",
      title: "장르별 강조",
      body: genreEmphasis.join("\n"),
      source: "confirmed_canon_only"
    },
    {
      id: "characters",
      title: "인물표",
      body: characterSheet,
      source: "project_metadata"
    },
    {
      id: "episode_plan",
      title: "초반 회차 계획",
      body: episodePlan,
      source: "episode_beats"
    },
    {
      id: "approved_canon",
      title: "확정 canon",
      body: confirmedCanon || "- 아직 승인된 canon이 없습니다.",
      source: "confirmed_canon_only"
    },
    {
      id: "sample_manuscript",
      title: "샘플 원고",
      body: sampleManuscript,
      source: options.selectedDraft?.trim() ? "writer_selected_draft" : "derived_brief"
    },
    {
      id: "ip_brief",
      title: "IP 확장 브리프",
      body: ["IP 확장 포인트", ...ipBrief].join("\n"),
      source: "derived_brief"
    }
  ];
  const orderedSections = orderExportSections(
    sections,
    options.platformPresetId
      ? mergeSectionOrders(submissionTemplate.sectionOrder, platformPreset.sectionOrder)
      : appendPlatformRequirementsToGenreOrder(submissionTemplate.sectionOrder)
  );

  return {
    format: "atlas.export.markdown.v1",
    title: project.title,
    submissionTemplate,
    platformPreset,
    sections: orderedSections,
    markdown: markdownFromSections(project.title, orderedSections)
  };
}

export function generateExportPackage(
  project: AtlasProject = atlasProject,
  options: ExportPackageOptions = {}
): string {
  return generateExportMarkdownContract(project, options).markdown;
}
