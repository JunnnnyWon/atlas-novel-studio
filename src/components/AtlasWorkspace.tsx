"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { AtlasProject, CanonFact, EvidenceSource } from "@/lib/atlas-data";
import { runAtlasClientAgent } from "@/lib/atlas-client-agent";
import type { AgentApiResponse } from "@/lib/atlas-agent-harness";
import {
  importLorebookEntriesToCanonCandidates,
  parseExternalLorebookEntries,
  parseCharacterCardV2
} from "@/lib/atlas-lorebook-interop";
import {
  runExportPackageClientAction,
  runReaderSignalClientAction,
  startProjectClientAction
} from "@/lib/atlas-client-workspace-actions";
import {
  atlasBetaTokenStorageKey,
  atlasTenantStorageKey,
  atlasWorkspaceStorageKey,
  normalizeAtlasBetaToken,
  normalizeAtlasWorkspaceScope,
  withAtlasClientAuth
} from "@/lib/atlas-client-auth";
import {
  analyzeReaderSignals,
  analyzeMarketIntelligence,
  applyCanonDecision,
  buildContextPacket,
  compareSceneCandidates,
  editCanonCandidate,
  exportPlatformPresets,
  generateExportPackage,
  generatePlanningBoard,
  generateStoryBible,
  hydrateWorkspaceState,
  importSourceText,
  mergeCanonCandidates,
  mergeWorkspaceProject,
  reviewDraft,
  reviewDraftBatch,
  sceneCandidateToCanonCandidate,
  sceneCandidateToDraft,
  sceneTonePresets,
  simulateScene,
  type CanonCandidate,
  type ContextPacket,
  type ExportPlatformPresetId,
  type ImportAnalysis,
  type MarketIntelligence,
  type ReaderSignal,
  type ReviewDraftBatchItem,
  type ReviewDraftBatchResult,
  type ReviewIssue,
  type SceneTone,
  type SceneSimulation,
  type StoryBible,
  type WorkspacePatch
} from "@/lib/atlas-engine";

type Tab = "home" | "bible" | "import" | "planning" | "draft" | "scene" | "reader" | "export" | "context" | "access";
type MembershipRole = "viewer" | "writer" | "owner";
type ReviewDecision = "needs_changes" | "ready_for_owner" | "owner_approved_for_queue";
type ModelNote = AgentApiResponse["modelNote"];
type StorySourceKindFilter = "all" | EvidenceSource["kind"];
type ImportCandidateFilter = "all" | "high-confidence" | "changed" | "with-spans";
type ContextSourceFilter = "all" | ContextPacket["includedSources"][number]["retrievalMethods"][number];
type WorkspaceMembership = {
  tenantId: string;
  workspaceId: string;
  userId: string;
  email?: string;
  role: MembershipRole;
};
type CandidateReview = {
  at: string;
  candidateId: string;
  decision: ReviewDecision;
  reviewerRole: MembershipRole;
  commentLength: number;
};
type OpsSummary = {
  workspace: {
    tenantId: string;
    workspaceId: string;
  };
  billing?: {
    period: string;
    ledgerKind: "file" | "postgres" | "memory";
    costCapUsd?: number;
    totalCostUsd: number;
    remainingBudgetUsd?: number;
    utilizationPct: number;
    fallbackRatePct: number;
    failedAttemptCount: number;
    invoiceReady: boolean;
    paymentLedger?: {
      schemaVersion: string;
      currency: string;
      totalUsd: number;
      invoiceReady: boolean;
      lineItems: Array<{
        provider: string;
        model: string;
        quantity: number;
        amountUsd: number;
      }>;
    };
    providerLines: Array<{
      provider: string;
      model: string;
      runCount: number;
      totalCostUsd: number;
      averageCostUsd: number;
      averageLatencyMs?: number;
    }>;
    policy: {
      rawPromptsStored: boolean;
      rawManuscriptStored: boolean;
      externalPaymentLedger: boolean;
    };
  };
  audit?: {
    totalEvents: number;
    byType: Record<string, number>;
    byActor: Record<string, number>;
  };
  policy?: {
    redacted: boolean;
    manuscriptTextStored: boolean;
    promptTextStored: boolean;
  };
};
type AtlasWorkspaceProps = {
  initialActiveTab?: Tab;
  initialOpsSummary?: OpsSummary;
  initialCandidateReviews?: CandidateReview[];
};

const tabs: Array<{ id: Tab; label: string; kicker: string }> = [
  { id: "home", label: "작품 홈", kicker: "현황" },
  { id: "bible", label: "스토리 바이블", kicker: "기억" },
  { id: "import", label: "자료 입력", kicker: "승인" },
  { id: "planning", label: "회차 설계", kicker: "기획" },
  { id: "draft", label: "초안 검수", kicker: "퇴고" },
  { id: "scene", label: "장면 실험", kicker: "비정본" },
  { id: "reader", label: "독자 반응", kicker: "필터" },
  { id: "export", label: "제출 패키지", kicker: "정리" },
  { id: "context", label: "근거 패킷", kicker: "기억" },
  { id: "access", label: "접근 관리", kicker: "운영" }
];

const defaultTenantId = "writer-local";
const defaultWorkspaceId = "new-project";
const starterDraft =
  "주인공은 아직 이름 붙이지 않은 단서를 노트에 적었다. 상대 인물은 알고 있는 것을 숨긴 사람처럼 한 박자 늦게 대답했다. 이 장면의 목적은 독자가 따라갈 수 있는 의심과 궁금증을 만드는 것이다.";
const starterBatchDrafts =
  `1화 도입\n${starterDraft}\n\n2화 관계 변화\n주인공은 같은 단서를 다시 확인하지만, 이번에는 상대 인물의 침묵을 함께 기록한다.`;
const starterProjectTopic =
  "탑을 오르는 마법사가 사라진 스승의 일지를 발견하며 왕국의 금기를 추적하는 판타지";
const starterContextQuery = "현재 작품에서 가장 중요한 미확정 설정은 무엇인가?";
const storageKey = "atlas-service-workspace-v1";
type AuthMode = "unknown" | "open" | "beta-token" | "signed-token" | "session";
const knownAuthModes = new Set<AuthMode>(["open", "beta-token", "signed-token", "session"]);

export function isLegacyDemoWorkspaceScope(input: { tenantId?: string | null; workspaceId?: string | null }) {
  return input.tenantId === "demo" && input.workspaceId === "before-death";
}

function parseBatchDraftInput(value: string): ReviewDraftBatchItem[] {
  return value
    .split(/\n{2,}/)
    .map((block, index) => {
      const lines = block.split(/\n/).map((line) => line.trim()).filter(Boolean);
      if (lines.length === 0) return undefined;

      const header = lines[0] ?? "";
      const episodeMatch = header.match(/^(\d+)\s*화\s*(.*)$/);
      const episode = episodeMatch ? Number(episodeMatch[1]) : undefined;
      const title = episodeMatch ? episodeMatch[2]?.trim() || `${episode}화` : header || `${index + 1}번째 원고`;
      const textLines = episodeMatch ? lines.slice(1) : lines;
      const text = textLines.join("\n").trim();

      if (!text) return undefined;
      const item: ReviewDraftBatchItem = { title, text };
      if (episode !== undefined) item.episode = episode;
      return item;
    })
    .filter((item): item is ReviewDraftBatchItem => Boolean(item));
}

export function AtlasWorkspace({
  initialActiveTab = "home",
  initialOpsSummary,
  initialCandidateReviews = []
}: AtlasWorkspaceProps = {}) {
  const [activeTab, setActiveTab] = useState<Tab>(initialActiveTab);
  const [query, setQuery] = useState(starterContextQuery);
  const [packet, setPacket] = useState<ContextPacket>(() => buildContextPacket(starterContextQuery));
  const [modelNote, setModelNote] = useState<ModelNote>();
  const [draft, setDraft] = useState(starterDraft);
  const [issues, setIssues] = useState<ReviewIssue[]>(() => reviewDraft(starterDraft));
  const [batchDraftsText, setBatchDraftsText] = useState(starterBatchDrafts);
  const [batchResult, setBatchResult] = useState<ReviewDraftBatchResult>(() => reviewDraftBatch(parseBatchDraftInput(starterBatchDrafts)));
  const [simulation, setSimulation] = useState<SceneSimulation>(() => simulateScene("의심"));
  const [readerSignals, setReaderSignals] = useState<ReaderSignal[]>(() => analyzeReaderSignals());
  const [exportPlatformPresetId, setExportPlatformPresetId] = useState<ExportPlatformPresetId>("generic-webnovel");
  const [exportPackageText, setExportPackageText] = useState(() => generateExportPackage());
  const [workspacePatch, setWorkspacePatch] = useState<WorkspacePatch>({ sources: [], canonFacts: [] });
  const [storageLoaded, setStorageLoaded] = useState(false);
  const [syncMessage, setSyncMessage] = useState("서버 저장소와 아직 동기화하지 않았습니다.");
  const [authMode, setAuthMode] = useState<AuthMode>("unknown");
  const [betaToken, setBetaToken] = useState("");
  const [betaTokenInput, setBetaTokenInput] = useState("");
  const [tenantId, setTenantId] = useState(defaultTenantId);
  const [workspaceId, setWorkspaceId] = useState(defaultWorkspaceId);
  const [tenantInput, setTenantInput] = useState(defaultTenantId);
  const [workspaceInput, setWorkspaceInput] = useState(defaultWorkspaceId);
  const [importLabel, setImportLabel] = useState("작가 추가 메모");
  const [importText, setImportText] = useState("인물 아린은 기억을 잃은 마법사다. 장소 은빛 도서관은 마법 계약이 보관되는 곳이다.");
  const [importAnalysis, setImportAnalysis] = useState<ImportAnalysis | null>(null);
  const [importCandidateFilter, setImportCandidateFilter] = useState<ImportCandidateFilter>("all");
  const [interopText, setInteropText] = useState("");
  const [interopMessage, setInteropMessage] = useState("외부 Character Card/Lorebook은 승인 전 canon이 아닙니다.");
  const [projectTopic, setProjectTopic] = useState(starterProjectTopic);
  const [memberships, setMemberships] = useState<WorkspaceMembership[]>([]);
  const [membershipMessage, setMembershipMessage] = useState("접근자 목록을 아직 불러오지 않았습니다.");
  const [memberUserId, setMemberUserId] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<MembershipRole>("writer");
  const [opsSummary, setOpsSummary] = useState<OpsSummary | undefined>(initialOpsSummary);
  const [opsMessage, setOpsMessage] = useState(initialOpsSummary ? "운영 요약을 불러왔습니다." : "운영 요약을 아직 불러오지 않았습니다.");
  const [candidateReviews, setCandidateReviews] = useState<CandidateReview[]>(initialCandidateReviews);
  const [storySourceKindFilter, setStorySourceKindFilter] = useState<StorySourceKindFilter>("all");
  const [contextSourceFilter, setContextSourceFilter] = useState<ContextSourceFilter>("all");
  const [reviewCandidateId, setReviewCandidateId] = useState("");
  const [reviewDecision, setReviewDecision] = useState<ReviewDecision>("ready_for_owner");
  const [reviewerRole, setReviewerRole] = useState<MembershipRole>("writer");
  const [reviewComment, setReviewComment] = useState("");
  const [reviewMessage, setReviewMessage] = useState(initialCandidateReviews.length ? "후보 리뷰 이력을 불러왔습니다." : "후보 리뷰 이력을 아직 불러오지 않았습니다.");
  const project = useMemo(() => mergeWorkspaceProject(workspacePatch), [workspacePatch]);
  const storyBible = generateStoryBible(project);
  const planning = generatePlanningBoard(project);
  const marketSignals = analyzeMarketIntelligence(project);

  useEffect(() => {
    const storedTenantId = window.localStorage.getItem(atlasTenantStorageKey);
    const storedWorkspaceId = window.localStorage.getItem(atlasWorkspaceStorageKey);
    const hasLegacyDemoScope = isLegacyDemoWorkspaceScope({
      tenantId: storedTenantId,
      workspaceId: storedWorkspaceId
    });
    if (hasLegacyDemoScope) {
      window.localStorage.removeItem(storageKey);
      window.localStorage.removeItem(atlasTenantStorageKey);
      window.localStorage.removeItem(atlasWorkspaceStorageKey);
    }

    setWorkspacePatch(hydrateWorkspaceState(hasLegacyDemoScope ? null : window.localStorage.getItem(storageKey)));
    const storedBetaToken = normalizeAtlasBetaToken(window.localStorage.getItem(atlasBetaTokenStorageKey));
    const storedScope = normalizeAtlasWorkspaceScope({
      tenantId: hasLegacyDemoScope ? defaultTenantId : storedTenantId ?? defaultTenantId,
      workspaceId: hasLegacyDemoScope ? defaultWorkspaceId : storedWorkspaceId ?? defaultWorkspaceId
    });
    setBetaToken(storedBetaToken);
    setBetaTokenInput(storedBetaToken);
    setTenantId(storedScope.tenantId || defaultTenantId);
    setWorkspaceId(storedScope.workspaceId || defaultWorkspaceId);
    setTenantInput(storedScope.tenantId || defaultTenantId);
    setWorkspaceInput(storedScope.workspaceId || defaultWorkspaceId);
    setStorageLoaded(true);

    void fetch("/api/health")
      .then((response) => response.json())
      .then((payload: { authMode?: AuthMode }) => {
        setAuthMode(payload.authMode && knownAuthModes.has(payload.authMode) ? payload.authMode : "unknown");
      })
      .catch(() => {
        setAuthMode("unknown");
      });
  }, []);

  useEffect(() => {
    if (storageLoaded) {
      window.localStorage.setItem(storageKey, JSON.stringify(workspacePatch));
    }
  }, [storageLoaded, workspacePatch]);

  useEffect(() => {
    setReaderSignals(analyzeReaderSignals(project));
    setExportPackageText(generateExportPackage(project, {
      selectedDraft: draft,
      platformPresetId: exportPlatformPresetId
    }));
  }, [project, draft, exportPlatformPresetId]);

  async function runContextSearch() {
    setActiveTab("context");
    setSyncMessage("컨텍스트 에이전트를 실행하는 중입니다.");

    try {
      const result = await runAtlasClientAgent({
        task: "context_qa",
        writerInput: query,
        betaToken,
        tenantId,
        workspaceId
      });
      setPacket(result.output.kind === "context_packet" ? result.output.data : result.contextPacket);
      setModelNote(result.modelNote);
      setSyncMessage(`컨텍스트 에이전트 완료: ${result.modelRun.provider}/${result.modelRun.model}, 근거 ${result.contextPacket.includedSources.length}개`);
    } catch (error) {
      setPacket(buildContextPacket(query, project));
      setModelNote(undefined);
      setSyncMessage(error instanceof Error ? `${error.message} 로컬 컨텍스트로 대체했습니다.` : "컨텍스트 에이전트 실행 실패. 로컬 컨텍스트로 대체했습니다.");
    }

    setActiveTab("context");
  }

  async function runDraftReview() {
    setSyncMessage("연속성 검토 에이전트를 실행하는 중입니다.");

    try {
      const result = await runAtlasClientAgent({
        task: "continuity_review",
        writerInput: draft,
        betaToken,
        tenantId,
        workspaceId
      });
      if (result.output.kind === "review_issues") {
        setIssues(result.output.data);
      }
      setPacket(result.contextPacket);
      setModelNote(result.modelNote);
      setSyncMessage(`검토 에이전트 완료: ${result.modelRun.provider}/${result.modelRun.model}, 위험 ${result.evaluator.risks.length}개`);
    } catch (error) {
      const nextIssues = reviewDraft(draft, project);
      setIssues(nextIssues);
      setPacket(buildContextPacket(draft.slice(0, 120), project));
      setModelNote(undefined);
      setSyncMessage(error instanceof Error ? `${error.message} 로컬 검수로 대체했습니다.` : "검토 에이전트 실행 실패. 로컬 검수로 대체했습니다.");
    }
  }

  async function runBatchDraftReview() {
    const drafts = parseBatchDraftInput(batchDraftsText);
    if (drafts.length === 0) {
      const emptyResult = reviewDraftBatch([], project);
      setBatchResult(emptyResult);
      setSyncMessage("회차별 batch 검수에 사용할 원고 블록이 없습니다.");
      return;
    }

    setSyncMessage("회차별 batch 검수를 실행하는 중입니다.");

    try {
      const response = await apiFetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ drafts })
      });
      if (!response.ok) {
        throw new Error("서버 batch 검수에 실패했습니다.");
      }
      const payload = (await response.json()) as { batch?: ReviewDraftBatchResult };
      if (!payload.batch) {
        throw new Error("서버 batch 검수 응답 형식이 올바르지 않습니다.");
      }
      setBatchResult(payload.batch);
      setSyncMessage(`회차별 batch 검수 완료: ${payload.batch.itemCount}개 회차, 이슈 ${payload.batch.issueCount}건`);
    } catch (error) {
      const fallback = reviewDraftBatch(drafts, project);
      setBatchResult(fallback);
      setSyncMessage(error instanceof Error ? `${error.message} 로컬 batch 검수로 대체했습니다.` : "서버 batch 검수 실패. 로컬 batch 검수로 대체했습니다.");
    }
  }

  async function runSimulation(tone: SceneTone) {
    setSyncMessage(`${tone} 장면 에이전트를 실행하는 중입니다.`);

    try {
      const result = await runAtlasClientAgent({
        task: "scene_simulation",
        writerInput: `${tone} 장면에서 현재 작품의 핵심 인물 관계 상태`,
        tone,
        betaToken,
        tenantId,
        workspaceId
      });
      if (result.output.kind === "scene_candidates") {
        setSimulation({
          tone,
          candidates: result.output.data,
          comparisons: compareSceneCandidates({ tone, candidates: result.output.data }, project)
        });
      }
      setPacket(result.contextPacket);
      setModelNote(result.modelNote);
      setSyncMessage(`장면 에이전트 완료: ${result.modelRun.provider}/${result.modelRun.model}, 정본 변경 없음`);
    } catch (error) {
      setSimulation(simulateScene(tone, project));
      setPacket(buildContextPacket(`${tone} 장면에서 현재 작품의 핵심 인물 관계 상태`, project));
      setModelNote(undefined);
      setSyncMessage(error instanceof Error ? `${error.message} 로컬 장면 실험으로 대체했습니다.` : "장면 에이전트 실행 실패. 로컬 장면 실험으로 대체했습니다.");
    }
  }

  function sendSceneCandidateToDraft(candidate: SceneSimulation["candidates"][number]) {
    setDraft((current) => sceneCandidateToDraft(current, candidate));
    setActiveTab("draft");
    setSyncMessage("선택 후보 1개를 초안으로 보냈습니다. canon에는 반영하지 않았습니다.");
  }

  function sendSceneCandidateToCanonCandidate(candidate: SceneSimulation["candidates"][number]) {
    const analysis = sceneCandidateToCanonCandidate(candidate, { tone: simulation.tone });
    setImportAnalysis(analysis);
    setImportLabel(analysis.source.label);
    setImportText(analysis.source.text);
    setActiveTab("import");
    setSyncMessage("선택 후보 1개를 canon 후보 queue로 보냈습니다. 승인 전까지 정본이 아닙니다.");
  }

  async function runReaderSignalRefresh() {
    setSyncMessage("독자 반응 에이전트를 실행하는 중입니다.");
    const result = await runReaderSignalClientAction({
      project,
      betaToken,
      tenantId,
      workspaceId
    });
    setReaderSignals(result.signals);
    setPacket(result.packet);
    setModelNote(result.modelNote);
    setSyncMessage(result.message);
  }

  async function runExportPackageRefresh() {
    setSyncMessage("제출 패키지 에이전트를 실행하는 중입니다.");
    const result = await runExportPackageClientAction({
      project,
      selectedDraft: draft,
      platformPresetId: exportPlatformPresetId,
      betaToken,
      tenantId,
      workspaceId
    });
    setExportPackageText(result.exportPackage);
    setPacket(result.packet);
    setModelNote(result.modelNote);
    setSyncMessage(result.message);
  }

  async function startProjectFromTopic() {
    const topic = projectTopic.trim();
    if (!topic) {
      setSyncMessage("작품 주제를 한 줄 이상 입력해야 합니다.");
      return;
    }

    setSyncMessage("주제 기반 프로젝트를 생성하고 작품 기억을 구성하는 중입니다.");
    const result = await startProjectClientAction({
      topic,
      betaToken,
      tenantId,
      workspaceId
    });
    const nextProject = mergeWorkspaceProject(result.patch);
    const nextDraft = buildStarterDraftForProject(nextProject);

    setWorkspacePatch(result.patch);
    setDraft(nextDraft);
    setIssues(reviewDraft(nextDraft, nextProject));
    setSimulation(simulateScene("의심", nextProject));
    setReaderSignals(analyzeReaderSignals(nextProject));
    setExportPackageText(generateExportPackage(nextProject, {
      selectedDraft: nextDraft,
      platformPresetId: exportPlatformPresetId
    }));
    setPacket(buildContextPacket(topic, nextProject));
    setImportAnalysis(null);
    setModelNote(undefined);
    setSyncMessage(result.message);
    setActiveTab("bible");
  }

  async function runImport() {
    setSyncMessage("자료를 분석하고 서버 source store에 저장하는 중입니다.");

    try {
      const response = await apiFetch("/api/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          label: importLabel,
          text: importText,
          persist: true
        })
      });

      if (!response.ok) {
        throw new Error("서버 자료 입력에 실패했습니다.");
      }

      const analysis = hydrateImportAnalysis(await response.json());
      setImportAnalysis(analysis);
      setWorkspacePatch((current) => ({
        sources: current.sources.some((source) => source.id === analysis.source.id)
          ? current.sources
          : current.sources.concat(analysis.source),
        canonFacts: current.canonFacts
      }));
      setSyncMessage(`자료 저장 완료: canon 후보 ${analysis.candidates.length}개`);
    } catch (error) {
      const fallback = importSourceText({ label: importLabel, text: importText });
      setImportAnalysis(fallback);
      setSyncMessage(error instanceof Error ? `${error.message} 로컬 후보만 표시합니다.` : "서버 자료 입력에 실패했습니다. 로컬 후보만 표시합니다.");
    }
  }

  function candidateFromFact(fact: CanonFact, evidence = `${fact.subject} ${fact.predicate} ${fact.object}`): CanonCandidate {
    return {
      ...fact,
      status: "candidate",
      evidence,
      confidence: fact.confidence ?? 0.52
    };
  }

  function importCharacterCardInterop() {
    try {
      const parsed = parseCharacterCardV2(interopText);
      const lorebook = importLorebookEntriesToCanonCandidates({
        sourceLabel: parsed.source.label,
        entries: parsed.lorebookEntries
      });
      const characterCandidate: CanonCandidate = {
        id: `${parsed.character.id}-candidate`,
        subject: parsed.character.name,
        predicate: "external-character-card",
        object: parsed.character.publicProfile,
        status: "candidate",
        sourceId: parsed.source.id,
        evidence: parsed.source.text,
        confidence: 0.5,
        tags: parsed.source.tags
      };
      const source = parsed.lorebookEntries.length > 0 ? lorebook.source : parsed.source;
      const candidates = [
        characterCandidate,
        ...lorebook.candidates.map((candidate) => candidateFromFact(candidate, candidate.object))
      ];

      setImportAnalysis({ source, candidates });
      setImportLabel(source.label);
      setImportText(source.text);
      setInteropMessage(parsed.warnings.concat(lorebook.warnings).join(" "));
      setActiveTab("import");
    } catch (error) {
      setInteropMessage(error instanceof Error ? `Character Card import 실패: ${error.message}` : "Character Card import에 실패했습니다.");
    }
  }

  function importLorebookInterop() {
    try {
      const lorebook = importLorebookEntriesToCanonCandidates({
        sourceLabel: "External Lorebook Import",
        entries: parseExternalLorebookEntries(interopText)
      });
      setImportAnalysis({
        source: lorebook.source,
        candidates: lorebook.candidates.map((candidate) => candidateFromFact(candidate, candidate.object))
      });
      setImportLabel(lorebook.source.label);
      setImportText(lorebook.source.text);
      setInteropMessage(lorebook.warnings.join(" "));
      setActiveTab("import");
    } catch (error) {
      setInteropMessage(error instanceof Error ? `Lorebook import 실패: ${error.message}` : "Lorebook import에 실패했습니다.");
    }
  }

  function apiFetch(input: RequestInfo | URL, init?: RequestInit) {
    return fetch(input, withAtlasClientAuth(init, betaToken, { tenantId, workspaceId }));
  }

  async function apiFailureMessage(response: Response, fallback: string) {
    const payload = (await response.json().catch(() => ({}))) as { reason?: string; error?: string };
    return payload.reason ? `${fallback}: ${payload.reason}` : fallback;
  }

  function saveBetaToken() {
    const normalized = normalizeAtlasBetaToken(betaTokenInput);
    setBetaToken(normalized);
    setBetaTokenInput(normalized);

    if (normalized) {
      window.localStorage.setItem(atlasBetaTokenStorageKey, normalized);
      setSyncMessage("베타 접근 토큰을 이 브라우저에 저장했습니다.");
      return;
    }

    window.localStorage.removeItem(atlasBetaTokenStorageKey);
    setSyncMessage("베타 접근 토큰을 이 브라우저에서 제거했습니다.");
  }

  function saveWorkspaceScope() {
    const normalizedScope = normalizeAtlasWorkspaceScope({
      tenantId: tenantInput,
      workspaceId: workspaceInput
    });
    const nextTenantId = normalizedScope.tenantId || defaultTenantId;
    const nextWorkspaceId = normalizedScope.workspaceId || defaultWorkspaceId;

    setTenantId(nextTenantId);
    setWorkspaceId(nextWorkspaceId);
    setTenantInput(nextTenantId);
    setWorkspaceInput(nextWorkspaceId);
    window.localStorage.setItem(atlasTenantStorageKey, nextTenantId);
    window.localStorage.setItem(atlasWorkspaceStorageKey, nextWorkspaceId);
    setSyncMessage(`서버 workspace 범위를 ${nextTenantId}/${nextWorkspaceId}로 설정했습니다.`);
  }

  async function uploadImportFile(file: File | null) {
    if (!file) return;

    const formData = new FormData();
    formData.set("file", file);
    formData.set("label", importLabel.trim() || file.name);
    formData.set("persist", "true");
    setSyncMessage("업로드 파일에서 canon 후보를 추출하는 중입니다.");

    try {
      const response = await apiFetch("/api/upload", {
        method: "POST",
        body: formData
      });

      if (!response.ok) {
        throw new Error("파일 업로드 분석에 실패했습니다.");
      }

      const analysis = hydrateImportAnalysis(await response.json());
      setImportLabel(analysis.source.label);
      setImportText(analysis.source.text);
      setImportAnalysis(analysis);
      setWorkspacePatch((current) => ({
        sources: current.sources.some((source) => source.id === analysis.source.id)
          ? current.sources
          : current.sources.concat(analysis.source),
        canonFacts: current.canonFacts
      }));
      setSyncMessage(`업로드 분석 완료: canon 후보 ${analysis.candidates.length}개`);
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : "파일 업로드 분석에 실패했습니다.");
    }
  }

  async function loadServerWorkspace() {
    setSyncMessage("서버 workspace를 불러오는 중입니다.");

    try {
      const response = await apiFetch("/api/workspace");
      if (!response.ok) {
        throw new Error("서버 workspace를 불러오지 못했습니다.");
      }

      const patch = hydrateWorkspaceState(JSON.stringify(await response.json()));
      setWorkspacePatch(patch);
      setPacket(buildContextPacket(query, mergeWorkspaceProject(patch)));
      setModelNote(undefined);
      setSyncMessage(`서버 workspace 불러오기 완료: 추가 canon ${patch.canonFacts.length}개`);
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : "서버 workspace를 불러오지 못했습니다.");
    }
  }

  async function saveServerWorkspace() {
    setSyncMessage("현재 workspace를 서버에 저장하는 중입니다.");

    try {
      const response = await apiFetch("/api/workspace", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(workspacePatch)
      });

      if (!response.ok) {
        throw new Error("서버 workspace 저장에 실패했습니다.");
      }

      const patch = hydrateWorkspaceState(JSON.stringify(await response.json()));
      setWorkspacePatch(patch);
      setSyncMessage(`서버 저장 완료: source ${patch.sources.length}개, 추가 canon ${patch.canonFacts.length}개`);
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : "서버 workspace 저장에 실패했습니다.");
    }
  }

  async function loadMemberships() {
    setMembershipMessage("현재 작품 접근자 목록을 불러오는 중입니다.");

    try {
      const response = await apiFetch("/api/memberships");
      if (!response.ok) {
        throw new Error(await apiFailureMessage(response, "접근자 목록을 불러오지 못했습니다"));
      }

      const payload = (await response.json()) as { memberships?: WorkspaceMembership[] };
      const nextMemberships = Array.isArray(payload.memberships) ? payload.memberships : [];
      setMemberships(nextMemberships);
      setMembershipMessage(`접근자 ${nextMemberships.length}명을 불러왔습니다.`);
    } catch (error) {
      setMembershipMessage(error instanceof Error ? error.message : "접근자 목록을 불러오지 못했습니다.");
    }
  }

  async function loadOpsSummary() {
    setOpsMessage("운영 비용과 audit 요약을 불러오는 중입니다.");

    try {
      const response = await apiFetch("/api/ops");
      if (!response.ok) {
        throw new Error(await apiFailureMessage(response, "운영 요약을 불러오지 못했습니다"));
      }

      const payload = (await response.json()) as OpsSummary;
      setOpsSummary(payload);
      setOpsMessage("운영 요약을 불러왔습니다.");
    } catch (error) {
      setOpsMessage(error instanceof Error ? error.message : "운영 요약을 불러오지 못했습니다.");
    }
  }

  async function loadCandidateReviews() {
    setReviewMessage("후보 리뷰 이력을 불러오는 중입니다.");

    try {
      const response = await apiFetch("/api/canon/review");
      if (!response.ok) {
        throw new Error(await apiFailureMessage(response, "후보 리뷰 이력을 불러오지 못했습니다"));
      }

      const payload = (await response.json()) as { reviews?: CandidateReview[] };
      const reviews = Array.isArray(payload.reviews) ? payload.reviews : [];
      setCandidateReviews(reviews);
      setReviewMessage(`후보 리뷰 ${reviews.length}건을 불러왔습니다.`);
    } catch (error) {
      setReviewMessage(error instanceof Error ? error.message : "후보 리뷰 이력을 불러오지 못했습니다.");
    }
  }

  async function submitCandidateReview() {
    const candidateId = reviewCandidateId.trim();
    if (!candidateId) {
      setReviewMessage("리뷰할 후보 ID를 입력해야 합니다.");
      return;
    }

    setReviewMessage("후보 리뷰 결정을 저장하는 중입니다.");

    try {
      const response = await apiFetch("/api/canon/review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          candidateId,
          decision: reviewDecision,
          reviewerRole,
          comment: reviewComment
        })
      });
      if (!response.ok) {
        throw new Error(await apiFailureMessage(response, "후보 리뷰 저장에 실패했습니다"));
      }

      const payload = (await response.json()) as { review?: CandidateReview };
      if (payload.review) {
        setCandidateReviews((current) => [{
          ...payload.review!,
          at: new Date().toISOString()
        }].concat(current));
      }
      setReviewCandidateId("");
      setReviewComment("");
      setReviewMessage("후보 리뷰 결정을 저장했습니다. canon은 직접 변경하지 않았습니다.");
    } catch (error) {
      setReviewMessage(error instanceof Error ? error.message : "후보 리뷰 저장에 실패했습니다.");
    }
  }

  async function saveMembership() {
    const userId = memberUserId.trim();
    if (!userId) {
      setMembershipMessage("사용자 ID를 입력해야 합니다.");
      return;
    }

    setMembershipMessage("작품 접근 권한을 저장하는 중입니다.");

    try {
      const response = await apiFetch("/api/memberships", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          userId,
          email: memberEmail.trim(),
          role: memberRole
        })
      });

      if (!response.ok) {
        throw new Error(await apiFailureMessage(response, "접근 권한 저장에 실패했습니다"));
      }

      setMemberUserId("");
      setMemberEmail("");
      await loadMemberships();
    } catch (error) {
      setMembershipMessage(error instanceof Error ? error.message : "접근 권한 저장에 실패했습니다.");
    }
  }

  async function deleteMembership(userId: string) {
    setMembershipMessage(`${userId} 접근 권한을 제거하는 중입니다.`);

    try {
      const response = await apiFetch(`/api/memberships?userId=${encodeURIComponent(userId)}`, {
        method: "DELETE"
      });

      if (!response.ok) {
        throw new Error(await apiFailureMessage(response, "접근 권한 삭제에 실패했습니다"));
      }

      await loadMemberships();
    } catch (error) {
      setMembershipMessage(error instanceof Error ? error.message : "접근 권한 삭제에 실패했습니다.");
    }
  }

  async function logoutSession() {
    setSyncMessage("세션을 종료하는 중입니다.");

    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { reason?: string };
        throw new Error(payload.reason ? `세션 종료 실패: ${payload.reason}` : "세션 종료에 실패했습니다.");
      }

      setSyncMessage("세션을 종료했습니다. 다시 접근하려면 OIDC 로그인이 필요합니다.");
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : "세션 종료에 실패했습니다.");
    }
  }

  function updateImportCandidate(
    candidateId: string,
    edits: Partial<Pick<CanonCandidate, "subject" | "predicate" | "object">>
  ) {
    setImportAnalysis((current) => current
      ? {
        ...current,
        candidates: current.candidates.map((candidate) => (
          candidate.id === candidateId ? editCanonCandidate(candidate, edits) : candidate
        ))
      }
      : current);
  }

  function mergeImportCandidates(primaryId: string, secondaryId: string) {
    setImportAnalysis((current) => {
      if (!current) return current;

      const primary = current.candidates.find((candidate) => candidate.id === primaryId);
      const secondary = current.candidates.find((candidate) => candidate.id === secondaryId);
      if (!primary || !secondary || primary.id === secondary.id) return current;

      const merged = mergeCanonCandidates(primary, secondary);
      return {
        ...current,
        candidates: [merged].concat(current.candidates.filter((candidate) => (
          candidate.id !== primary.id && candidate.id !== secondary.id
        )))
      };
    });
    setSyncMessage("중복 canon 후보를 병합했습니다. 승인 전 내용을 다시 확인하세요.");
  }

  async function approveAllCandidates() {
    if (!importAnalysis || importAnalysis.candidates.length === 0) return;

    const localBase = {
      sources: workspacePatch.sources.some((source) => source.id === importAnalysis.source.id)
        ? workspacePatch.sources
        : workspacePatch.sources.concat(importAnalysis.source),
      canonFacts: workspacePatch.canonFacts
    };
    const localPatch = importAnalysis.candidates.reduce((patch, candidate) => (
      applyCanonDecision({
        projectPatch: patch,
        candidate,
        decision: "approve"
      })
    ), localBase);

    setWorkspacePatch(localPatch);
    setPacket(buildContextPacket(importAnalysis.source.label, mergeWorkspaceProject(localPatch)));
    setModelNote(undefined);
    setSyncMessage(`로컬 workspace에 후보 ${importAnalysis.candidates.length}개를 승인 canon으로 반영했습니다.`);

    try {
      let persistedPatch: WorkspacePatch | undefined;
      for (const candidate of importAnalysis.candidates) {
        const response = await apiFetch("/api/canon", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            source: importAnalysis.source,
            candidate,
            decision: "approve",
            persist: true
          })
        });

        if (!response.ok) {
          throw new Error("서버 canon 일괄 저장에 실패했습니다.");
        }

        persistedPatch = hydrateWorkspaceState(JSON.stringify(await response.json()));
      }

      if (persistedPatch) {
        setWorkspacePatch(persistedPatch);
        setPacket(buildContextPacket(importAnalysis.source.label, mergeWorkspaceProject(persistedPatch)));
      }
      setModelNote(undefined);
      setSyncMessage(`서버 workspace에 후보 ${importAnalysis.candidates.length}개를 승인 canon으로 저장했습니다.`);
    } catch (error) {
      setSyncMessage(error instanceof Error ? `${error.message} 로컬 반영은 유지됩니다.` : "서버 canon 일괄 저장에 실패했습니다. 로컬 반영은 유지됩니다.");
    }
  }

  async function decideCandidate(candidate: CanonCandidate, decision: "approve" | "reject") {
    if (!importAnalysis) return;

    const localBase = {
      sources: workspacePatch.sources.some((source) => source.id === importAnalysis.source.id)
        ? workspacePatch.sources
        : workspacePatch.sources.concat(importAnalysis.source),
      canonFacts: workspacePatch.canonFacts
    };
    const localPatch = applyCanonDecision({
      projectPatch: localBase,
      candidate,
      decision
    });

    setWorkspacePatch(localPatch);
    setPacket(buildContextPacket(candidate.subject, mergeWorkspaceProject(localPatch)));
    setModelNote(undefined);
    setSyncMessage(decision === "approve" ? "로컬 workspace에 승인 canon을 반영했습니다." : "로컬 workspace에 보류 결정을 반영했습니다.");

    try {
      const response = await apiFetch("/api/canon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          source: importAnalysis.source,
          candidate,
          decision,
          persist: true
        })
      });

      if (!response.ok) {
        throw new Error("서버 canon 저장에 실패했습니다.");
      }

      const persistedPatch = hydrateWorkspaceState(JSON.stringify(await response.json()));
      setWorkspacePatch(persistedPatch);
      setPacket(buildContextPacket(candidate.subject, mergeWorkspaceProject(persistedPatch)));
      setModelNote(undefined);
      setSyncMessage(decision === "approve" ? "서버 workspace에 승인 canon을 저장했습니다." : "서버 workspace에 결정을 저장했습니다.");
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : "서버 canon 저장에 실패했습니다. 로컬 반영은 유지됩니다.");
    }
  }

  function hydrateImportAnalysis(value: unknown): ImportAnalysis {
    const parsed = value as Partial<ImportAnalysis>;
    return {
      source: parsed.source ?? importSourceText({ label: importLabel, text: importText }).source,
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : []
    };
  }

  function switchTab(tab: Tab) {
    setActiveTab(tab);
    if (tab === "context") {
      setPacket(buildContextPacket(query, project));
      setModelNote(undefined);
    }
    if (tab === "access") {
      void loadMemberships();
      void loadOpsSummary();
      void loadCandidateReviews();
    }
  }

  return (
    <main className="atlas-shell">
      <section className="hero-panel">
        <div>
          <p className="eyebrow">Narrative Context OS</p>
          <h1>아틀라스</h1>
          <p className="hero-copy">
            장편 웹소설의 설정, 관계, 감정선, 복선, 회차 계획을 근거 기반으로 기억하고 검토하는 작가용 워크스페이스.
          </p>
        </div>
        <div className="hero-meta">
          <span>{workspacePatch.project ? "생성 작품" : "새 프로젝트"}</span>
          <strong>{project.title}</strong>
          <small>{project.genre}</small>
        </div>
      </section>

      <section className="workspace-grid">
        <nav className="side-nav" aria-label="Atlas modules">
          {tabs.map((tab) => (
            <button
              className={activeTab === tab.id ? "nav-item active" : "nav-item"}
              key={tab.id}
              onClick={() => switchTab(tab.id)}
              type="button"
            >
              <span>{tab.kicker}</span>
              {tab.label}
            </button>
          ))}
        </nav>

        <section className="work-surface">
          {activeTab === "home" ? (
            <HomeSection
              authMode={authMode}
              betaTokenInput={betaTokenInput}
              hasBetaToken={Boolean(betaToken)}
              onLoadWorkspace={loadServerWorkspace}
              onLogoutSession={logoutSession}
              onProjectTopicChange={setProjectTopic}
              onSaveBetaToken={saveBetaToken}
              onSaveWorkspaceScope={saveWorkspaceScope}
              onSaveWorkspace={saveServerWorkspace}
              onStartProject={startProjectFromTopic}
              onTenantChange={setTenantInput}
              onTokenChange={setBetaTokenInput}
              onWorkspaceChange={setWorkspaceInput}
              project={project}
              projectTopic={projectTopic}
              syncMessage={syncMessage}
              tenantInput={tenantInput}
              workspaceInput={workspaceInput}
              workspacePatch={workspacePatch}
            />
          ) : null}

          {activeTab === "import" ? (
            <ImportSection
              analysis={importAnalysis}
              candidateFilter={importCandidateFilter}
              importLabel={importLabel}
              importText={importText}
              interopMessage={interopMessage}
              interopText={interopText}
              onAnalyze={() => void runImport()}
              onApproveAllCandidates={approveAllCandidates}
              onDecide={decideCandidate}
              onImportCharacterCard={importCharacterCardInterop}
              onImportLorebook={importLorebookInterop}
              onInteropTextChange={setInteropText}
              onLabelChange={setImportLabel}
              onCandidateFilterChange={setImportCandidateFilter}
              onMergeCandidates={mergeImportCandidates}
              onTextChange={setImportText}
              onUpdateCandidate={updateImportCandidate}
              onUploadFile={uploadImportFile}
              workspacePatch={workspacePatch}
            />
          ) : null}

          {activeTab === "bible" ? (
            <StoryBibleSection
              bible={storyBible}
              sourceKindFilter={storySourceKindFilter}
              onSourceKindFilterChange={setStorySourceKindFilter}
            />
          ) : null}

          {activeTab === "planning" ? (
            <PlanningSection planning={planning} />
          ) : null}

          {activeTab === "draft" ? (
            <DraftSection
              batchDraftsText={batchDraftsText}
              batchResult={batchResult}
              draft={draft}
              issues={issues}
              onBatchDraftsChange={setBatchDraftsText}
              onBatchReview={() => void runBatchDraftReview()}
              onChange={setDraft}
              onReview={() => void runDraftReview()}
            />
          ) : null}

          {activeTab === "scene" ? (
            <SceneSection
              simulation={simulation}
              onSendToCanonCandidate={sendSceneCandidateToCanonCandidate}
              onSendToDraft={sendSceneCandidateToDraft}
              onSimulate={runSimulation}
            />
          ) : null}

          {activeTab === "reader" ? (
            <ReaderSection
              marketSignals={marketSignals}
              onRefresh={() => void runReaderSignalRefresh()}
              signals={readerSignals}
            />
          ) : null}

          {activeTab === "export" ? (
            <ExportSection
              exportPackage={exportPackageText}
              platformPresetId={exportPlatformPresetId}
              onPlatformPresetChange={setExportPlatformPresetId}
              onRefresh={() => void runExportPackageRefresh()}
            />
          ) : null}

          {activeTab === "context" ? (
            <ContextSection
              packet={packet}
              query={query}
              sourceFilter={contextSourceFilter}
              onSourceFilterChange={setContextSourceFilter}
              onQueryChange={setQuery}
              onSearch={() => void runContextSearch()}
            />
          ) : null}

          {activeTab === "access" ? (
            <AccessSection
              candidateReviews={candidateReviews}
              memberships={memberships}
              message={membershipMessage}
              onDelete={deleteMembership}
              onEmailChange={setMemberEmail}
              onLoad={loadMemberships}
              onLoadOpsSummary={loadOpsSummary}
              onLoadReviews={loadCandidateReviews}
              onReviewCandidateIdChange={setReviewCandidateId}
              onReviewCommentChange={setReviewComment}
              onReviewDecisionChange={setReviewDecision}
              onReviewerRoleChange={setReviewerRole}
              onRoleChange={setMemberRole}
              onSave={saveMembership}
              onSubmitReview={submitCandidateReview}
              onUserIdChange={setMemberUserId}
              opsMessage={opsMessage}
              opsSummary={opsSummary}
              reviewCandidateId={reviewCandidateId}
              reviewComment={reviewComment}
              reviewDecision={reviewDecision}
              reviewMessage={reviewMessage}
              reviewerRole={reviewerRole}
              role={memberRole}
              tenantId={tenantId}
              userEmail={memberEmail}
              userId={memberUserId}
              workspaceId={workspaceId}
            />
          ) : null}
        </section>

        <aside className="evidence-panel">
          <p className="eyebrow">AI가 참고한 자료</p>
          <h2>Context Packet</h2>
          <p className="muted">모든 답변은 모델 기억이 아니라 검색된 근거와 canon fact를 기준으로 생성됩니다.</p>
          <div className={`confidence confidence-${packet.confidence}`}>신뢰도 {packet.confidence}</div>
          <ModelNotePanel modelNote={modelNote} />
          <div className="evidence-list">
            {packet.includedSources.length > 0 ? (
              packet.includedSources.map((source) => (
                <article key={source.sourceId} className="evidence-card">
                  <strong>{source.label}</strong>
                  <span>{source.reason}</span>
                  <p>{source.text}</p>
                </article>
              ))
            ) : (
              <article className="evidence-card">
                <strong>근거 부족</strong>
                <span>작가 승인 canon 추가 필요</span>
                <p>질문과 직접 연결되는 source span을 찾지 못했습니다.</p>
              </article>
            )}
          </div>
        </aside>
      </section>
    </main>
  );
}

export function ModelNotePanel({ modelNote }: { modelNote?: ModelNote }) {
  if (!modelNote) {
    return null;
  }

  return (
    <article className="model-note-card">
      <span>{modelNote.provider}/{modelNote.model}{modelNote.usedFallback ? " fallback" : ""}</span>
      <strong>AI 모델 메모</strong>
      <p>{modelNote.text}</p>
    </article>
  );
}

function AccessSection({
  candidateReviews,
  memberships,
  message,
  onDelete,
  onEmailChange,
  onLoad,
  onLoadOpsSummary,
  onLoadReviews,
  onReviewCandidateIdChange,
  onReviewCommentChange,
  onReviewDecisionChange,
  onReviewerRoleChange,
  onRoleChange,
  onSave,
  onSubmitReview,
  onUserIdChange,
  opsMessage,
  opsSummary,
  reviewCandidateId,
  reviewComment,
  reviewDecision,
  reviewMessage,
  reviewerRole,
  role,
  tenantId,
  userEmail,
  userId,
  workspaceId
}: {
  candidateReviews: CandidateReview[];
  memberships: WorkspaceMembership[];
  message: string;
  onDelete: (userId: string) => Promise<void>;
  onEmailChange: (value: string) => void;
  onLoad: () => Promise<void>;
  onLoadOpsSummary: () => Promise<void>;
  onLoadReviews: () => Promise<void>;
  onReviewCandidateIdChange: (value: string) => void;
  onReviewCommentChange: (value: string) => void;
  onReviewDecisionChange: (value: ReviewDecision) => void;
  onReviewerRoleChange: (value: MembershipRole) => void;
  onRoleChange: (value: MembershipRole) => void;
  onSave: () => Promise<void>;
  onSubmitReview: () => Promise<void>;
  onUserIdChange: (value: string) => void;
  opsMessage: string;
  opsSummary?: OpsSummary;
  reviewCandidateId: string;
  reviewComment: string;
  reviewDecision: ReviewDecision;
  reviewMessage: string;
  reviewerRole: MembershipRole;
  role: MembershipRole;
  tenantId: string;
  userEmail: string;
  userId: string;
  workspaceId: string;
}) {
  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Project Access</p>
        <h2>작품 접근 관리</h2>
        <p>
          OIDC 로그인 후 세션에 들어갈 작품 권한을 관리합니다. 현재 작품 owner만 접근자를 추가하거나 삭제할 수 있습니다.
        </p>
      </div>

      <article className="panel-card">
        <h3>현재 작품 범위</h3>
        <p>{tenantId}/{workspaceId}</p>
        <p className="muted">{message}</p>
        <div className="button-row">
          <button onClick={() => void onLoad()} type="button">목록 새로고침</button>
        </div>
      </article>

      <OpsDashboard
        message={opsMessage}
        onLoad={onLoadOpsSummary}
        summary={opsSummary}
      />

      <CandidateReviewWorkflow
        candidateId={reviewCandidateId}
        comment={reviewComment}
        decision={reviewDecision}
        message={reviewMessage}
        onCandidateIdChange={onReviewCandidateIdChange}
        onCommentChange={onReviewCommentChange}
        onDecisionChange={onReviewDecisionChange}
        onLoad={onLoadReviews}
        onReviewerRoleChange={onReviewerRoleChange}
        onSubmit={onSubmitReview}
        reviewerRole={reviewerRole}
        reviews={candidateReviews}
      />

      <div className="access-form">
        <label>
          사용자 ID
          <input
            onChange={(event) => onUserIdChange(event.target.value)}
            placeholder="OIDC sub 또는 내부 사용자 ID"
            value={userId}
          />
        </label>
        <label>
          이메일
          <input
            onChange={(event) => onEmailChange(event.target.value)}
            placeholder="writer@example.com"
            value={userEmail}
          />
        </label>
        <label>
          역할
          <select
            onChange={(event) => onRoleChange(event.target.value as MembershipRole)}
            value={role}
          >
            <option value="viewer">viewer: 조회/검토</option>
            <option value="writer">writer: 원고/자료 저장</option>
            <option value="owner">owner: 접근자 관리</option>
          </select>
        </label>
        <div className="button-row">
          <button className="primary-action" onClick={() => void onSave()} type="button">접근 권한 저장</button>
        </div>
      </div>

      <div className="membership-list">
        {memberships.length > 0 ? (
          memberships.map((membership) => (
            <article className="membership-card" key={`${membership.tenantId}-${membership.workspaceId}-${membership.userId}`}>
              <div>
                <span>{membership.role}</span>
                <h3>{membership.userId}</h3>
                <p>{membership.email ?? "이메일 미등록"}</p>
              </div>
              <button onClick={() => void onDelete(membership.userId)} type="button">삭제</button>
            </article>
          ))
        ) : (
          <article className="panel-card">
            <h3>등록된 접근자 없음</h3>
            <p>OIDC 사용자를 이 작품에 연결하면 다음 로그인부터 세션 권한에 반영됩니다.</p>
          </article>
        )}
      </div>
    </div>
  );
}

function formatUsd(value?: number) {
  return typeof value === "number" ? `$${value.toFixed(2)}` : "미설정";
}

function reviewDecisionLabel(decision: ReviewDecision) {
  if (decision === "needs_changes") return "수정 요청";
  if (decision === "ready_for_owner") return "owner 승인 대기";
  return "owner 승인 완료";
}

function OpsDashboard({
  message,
  onLoad,
  summary
}: {
  message: string;
  onLoad: () => Promise<void>;
  summary?: OpsSummary;
}) {
  const billing = summary?.billing;

  return (
    <article className="panel-card">
      <h3>운영 비용 대시보드</h3>
      <p className="muted">{message}</p>
      <div className="button-row">
        <button onClick={() => void onLoad()} type="button">운영 요약 새로고침</button>
      </div>
      {billing ? (
        <>
          <div className="metric-grid">
            <Metric label="월간 비용 cap" value={formatUsd(billing.costCapUsd)} />
            <Metric label="누적 비용" value={formatUsd(billing.totalCostUsd)} />
            <Metric label="남은 예산" value={formatUsd(billing.remainingBudgetUsd)} />
            <Metric label="fallback 비율" value={`${billing.fallbackRatePct}%`} />
          </div>
          <div className="bible-subsection">
            <strong>provider별 비용</strong>
            <ul className="clean-list">
              {billing.providerLines.map((line) => (
                <li key={`${line.provider}-${line.model}`}>
                  {line.provider} / {line.model}: {line.runCount}회, 총 {formatUsd(line.totalCostUsd)}, 평균 {formatUsd(line.averageCostUsd)}
                  {line.averageLatencyMs ? `, 평균 ${line.averageLatencyMs}ms` : ""}
                </li>
              ))}
            </ul>
          </div>
          <p className="muted">
            ledger {billing.ledgerKind} / 사용률 {billing.utilizationPct}% / 실패 시도 {billing.failedAttemptCount}회 /
            raw prompt 저장 {billing.policy.rawPromptsStored ? "있음" : "없음"} / 원문 저장 {billing.policy.rawManuscriptStored ? "있음" : "없음"}
          </p>
          {billing.paymentLedger ? (
            <p className="muted">
              정산 export {billing.paymentLedger.schemaVersion} / {billing.paymentLedger.currency} {formatUsd(billing.paymentLedger.totalUsd)}
              {" "} / line item {billing.paymentLedger.lineItems.length}개 / invoice {billing.paymentLedger.invoiceReady ? "ready" : "pending"}
            </p>
          ) : null}
        </>
      ) : (
        <p>운영 요약을 불러오면 모델 비용, fallback, audit redaction 상태가 표시됩니다.</p>
      )}
    </article>
  );
}

function CandidateReviewWorkflow({
  candidateId,
  comment,
  decision,
  message,
  onCandidateIdChange,
  onCommentChange,
  onDecisionChange,
  onLoad,
  onReviewerRoleChange,
  onSubmit,
  reviewerRole,
  reviews
}: {
  candidateId: string;
  comment: string;
  decision: ReviewDecision;
  message: string;
  onCandidateIdChange: (value: string) => void;
  onCommentChange: (value: string) => void;
  onDecisionChange: (value: ReviewDecision) => void;
  onLoad: () => Promise<void>;
  onReviewerRoleChange: (value: MembershipRole) => void;
  onSubmit: () => Promise<void>;
  reviewerRole: MembershipRole;
  reviews: CandidateReview[];
}) {
  return (
    <article className="panel-card">
      <h3>후보 리뷰 워크플로</h3>
      <p>
        다중 작업자가 canon 후보에 검토 의견을 남깁니다. 이 결정은 audit에만 기록되며 canon 승인/거절은 별도 승인 버튼으로만 진행됩니다.
      </p>
      <p className="muted">{message}</p>
      <div className="access-form">
        <label>
          후보 ID
          <input
            onChange={(event) => onCandidateIdChange(event.target.value)}
            placeholder="candidate-ring"
            value={candidateId}
          />
        </label>
        <label>
          리뷰 결정
          <select
            onChange={(event) => onDecisionChange(event.target.value as ReviewDecision)}
            value={decision}
          >
            <option value="needs_changes">수정 요청</option>
            <option value="ready_for_owner">owner 승인 대기</option>
            <option value="owner_approved_for_queue">owner 승인 완료</option>
          </select>
        </label>
        <label>
          리뷰어 역할
          <select
            onChange={(event) => onReviewerRoleChange(event.target.value as MembershipRole)}
            value={reviewerRole}
          >
            <option value="viewer">viewer</option>
            <option value="writer">writer</option>
            <option value="owner">owner</option>
          </select>
        </label>
        <label>
          검토 메모
          <textarea
            onChange={(event) => onCommentChange(event.target.value)}
            placeholder="원문 전문이 아니라 검토 요약만 입력"
            value={comment}
          />
        </label>
        <div className="button-row">
          <button onClick={() => void onLoad()} type="button">리뷰 이력 새로고침</button>
          <button className="primary-action" onClick={() => void onSubmit()} type="button">후보 리뷰 저장</button>
        </div>
      </div>

      <div className="membership-list">
        {reviews.length > 0 ? reviews.map((review) => (
          <article className="membership-card" key={`${review.candidateId}-${review.at}`}>
            <div>
              <span>{review.reviewerRole} / {reviewDecisionLabel(review.decision)}</span>
              <h3>{review.candidateId}</h3>
              <p>{new Date(review.at).toLocaleString()} / comment length {review.commentLength}</p>
            </div>
          </article>
        )) : (
          <article className="panel-card">
            <h3>후보 리뷰 없음</h3>
            <p>승인 전 후보에 대한 검토 요청, owner 승인 대기, 변경 요청 이력이 여기에 표시됩니다.</p>
          </article>
        )}
      </div>
    </article>
  );
}

const storySourceKindFilterOptions: Array<{ value: StorySourceKindFilter; label: string }> = [
  { value: "all", label: "전체 source" },
  { value: "synopsis", label: "시놉시스" },
  { value: "episode", label: "회차" },
  { value: "character", label: "인물" },
  { value: "clue", label: "단서/복선" },
  { value: "style", label: "문체" },
  { value: "reader", label: "독자 반응" }
];

export function StoryBibleSection({
  bible,
  sourceKindFilter = "all",
  onSourceKindFilterChange
}: {
  bible: StoryBible;
  sourceKindFilter?: StorySourceKindFilter;
  onSourceKindFilterChange?: (value: StorySourceKindFilter) => void;
}) {
  const filteredSourceLedger = sourceKindFilter === "all"
    ? bible.sourceLedger
    : bible.sourceLedger.filter((source) => source.kind === sourceKindFilter);

  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Story Bible</p>
        <h2>작품 기억 원장</h2>
        <p>
          승인된 canon, 인물 정보, 지식 상태, 관계 감정선, 복선, 원문 근거를 한 화면에서 검토합니다.
          이 화면은 AI 제안이 아니라 현재 작품 기억의 읽기 전용 기준표입니다.
        </p>
      </div>

      <article className="panel-card">
        <h3>{bible.overview.title}</h3>
        <p>{bible.overview.logline}</p>
        <div className="tag-row">
          <span>{bible.overview.genre}</span>
          <span>{bible.overview.target}</span>
        </div>
      </article>

      <div className="story-bible-grid">
        <article className="panel-card">
          <h3>장르 기대/금기 검수</h3>
          <p>{bible.genreExpectationReview.preset} 프리셋 기준</p>
          {bible.genreExpectationReview.issues.length > 0 ? (
            <div className="bible-list">
              {bible.genreExpectationReview.issues.map((issue) => (
                <section key={issue.id} className="bible-entry">
                  <span>{issue.axis} / {issue.severity}</span>
                  <h4>{issue.title}</h4>
                  <p>{issue.evidence}</p>
                  <small>{issue.recommendation}</small>
                </section>
              ))}
            </div>
          ) : (
            <p>현재 장르 프리셋 기준 주요 금기 전개 위험이 없습니다.</p>
          )}
          <small>{bible.genreExpectationReview.policy}</small>
        </article>

        <article className="panel-card">
          <h3>장르 기획 Rubric</h3>
          <p>{bible.planningRubric.preset} 프리셋 기준</p>
          <div className="bible-list">
            {bible.planningRubric.items.map((item) => (
              <section key={item.criterion} className="bible-entry">
                <span>{item.status}</span>
                <h4>{item.criterion}</h4>
                <p>{item.strongSignal}</p>
                <small>{item.evidence} / 보강 질문: {item.revisionPrompt}</small>
              </section>
            ))}
          </div>
          <small>{bible.planningRubric.policy}</small>
        </article>

        <article className="panel-card">
          <h3>인물과 목소리</h3>
          <div className="bible-list">
            {bible.characters.map((character) => (
              <section key={character.id} className="bible-entry">
                <span>{character.role}</span>
                <h4>{character.name}</h4>
                <p>{character.publicProfile}</p>
                <small>말투 기준: {character.voiceAnchors.join(" / ")}</small>
              </section>
            ))}
          </div>
        </article>

        <article className="panel-card">
          <h3>지식 상태</h3>
          <CanonList facts={bible.knowledgeRules} empty="아직 명시된 지식 상태 canon이 없습니다." />
        </article>

        <article className="panel-card">
          <h3>관계 감정선</h3>
          <div className="tag-row">
            <span>장르별 강조 축</span>
            {bible.relationshipTimeline.highlightAxes.map((axis) => (
              <span key={axis}>{axis}</span>
            ))}
          </div>
          <CanonList facts={bible.relationshipStates} empty="아직 승인된 관계 상태 canon이 없습니다." />
          <div className="bible-subsection">
            <strong>관계 변화 타임라인</strong>
            {bible.relationshipTimeline.entries.length > 0 ? (
              <ul className="clean-list">
                {bible.relationshipTimeline.entries.map((entry) => (
                  <li key={`${entry.participants}-${entry.episode}-${entry.evidenceSourceId}`}>
                    {entry.episode || "?"}화 {entry.participants}: {entry.summary}
                    {" "}신뢰 {entry.axes.trust} / 의심 {entry.axes.suspicion} / 갈등 {entry.axes.conflict}
                  </li>
                ))}
              </ul>
            ) : (
              <p>아직 회차별 관계 변화 canon이 없습니다.</p>
            )}
            {bible.relationshipTimeline.warnings.length > 0 ? (
              <ul className="clean-list">
                {bible.relationshipTimeline.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </article>

        <article className="panel-card">
          <h3>단서와 복선</h3>
          <CanonList facts={bible.clueFacts} empty="아직 승인된 단서 canon이 없습니다." />
          <div className="bible-subsection">
            <strong>복선 Ledger</strong>
            <p>
              복선 기준: 밀도 {bible.foreshadowingLedger.genrePolicy.density} / 설치-회수 최대{" "}
              {bible.foreshadowingLedger.genrePolicy.maxSetupToPayoffEpisodes}화 / callback 권장{" "}
              {bible.foreshadowingLedger.genrePolicy.recommendedCallbackEveryEpisodes}화마다
            </p>
            <ul className="clean-list">
              {bible.foreshadowingLedger.items.map((item) => (
                <li key={item.id}>
                  {item.label}: setup {item.setup.episode}화
                  {item.payoff ? ` / payoff ${item.payoff.episode}화` : " / payoff 미정"}
                  {" "}/ risk {item.risk}
                </li>
              ))}
            </ul>
            {bible.foreshadowingLedger.warnings.length > 0 ? (
              <ul className="clean-list">
                {bible.foreshadowingLedger.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="bible-subsection">
            <strong>회수 대기</strong>
            <ul className="clean-list">
              {bible.foreshadowing.callbackDue.concat(bible.foreshadowing.open).map((item) => (
                <li key={item.id}>{item.label}: {item.payoffTarget}</li>
              ))}
            </ul>
          </div>
        </article>
      </div>

      <article className="panel-card">
        <h3>Source Evidence Ledger</h3>
        <div className="filter-bar">
          <label className="inline-control">
            Source kind filter
            <select
              value={sourceKindFilter}
              onChange={(event) => onSourceKindFilterChange?.(event.currentTarget.value as StorySourceKindFilter)}
            >
              {storySourceKindFilterOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <span>{filteredSourceLedger.length}/{bible.sourceLedger.length} sources</span>
        </div>
        <div className="source-ledger">
          {filteredSourceLedger.map((source) => (
            <section key={source.sourceId} className="bible-entry">
              <span>{source.kind} / canon {source.canonCount}</span>
              <h4>{source.label}</h4>
              <p>{source.preview}</p>
              <small>{source.tags.join(" / ")}</small>
            </section>
          ))}
        </div>
      </article>

      <article className="panel-card">
        <h3>Canon Status</h3>
        <div className="metric-grid">
          <Metric label="confirmed" value={bible.canonByStatus.confirmed.length.toString()} />
          <Metric label="planned" value={bible.canonByStatus.planned.length.toString()} />
          <Metric label="candidate" value={bible.canonByStatus.candidate.length.toString()} />
          <Metric label="sources" value={filteredSourceLedger.length.toString()} />
        </div>
      </article>
    </div>
  );
}

function CanonList({ facts, empty }: { facts: StoryBible["canonByStatus"]["confirmed"]; empty: string }) {
  if (facts.length === 0) {
    return <p>{empty}</p>;
  }

  return (
    <ul className="clean-list">
      {facts.map((fact) => (
        <li key={fact.id}>
          {fact.subject} / {fact.predicate} / {fact.object}
        </li>
      ))}
    </ul>
  );
}

export function HomeSection({
  authMode,
  betaTokenInput,
  hasBetaToken,
  onLoadWorkspace,
  onLogoutSession,
  onProjectTopicChange,
  onSaveBetaToken,
  onSaveWorkspaceScope,
  onSaveWorkspace,
  onStartProject,
  onTenantChange,
  onTokenChange,
  onWorkspaceChange,
  project,
  projectTopic,
  syncMessage,
  tenantInput,
  workspaceInput,
  workspacePatch
}: {
  authMode: AuthMode;
  betaTokenInput: string;
  hasBetaToken: boolean;
  onLoadWorkspace: () => Promise<void>;
  onLogoutSession: () => Promise<void>;
  onProjectTopicChange: (value: string) => void;
  onSaveBetaToken: () => void;
  onSaveWorkspaceScope: () => void;
  onSaveWorkspace: () => Promise<void>;
  onStartProject: () => Promise<void>;
  onTenantChange: (value: string) => void;
  onTokenChange: (value: string) => void;
  onWorkspaceChange: (value: string) => void;
  project: AtlasProject;
  projectTopic: string;
  syncMessage: string;
  tenantInput: string;
  workspaceInput: string;
  workspacePatch: WorkspacePatch;
}) {
  const openClues = project.foreshadowing.filter((item) => item.status !== "payoff-ready").length;

  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Project Home</p>
        <h2>{project.title}</h2>
        <p>{project.logline}</p>
        <div className="tag-row">
          <span>{project.genre}</span>
          <span>{project.target}</span>
        </div>
      </div>

      <article className="panel-card">
        <h3>주제 한 줄로 시작</h3>
        <p>
          작품의 핵심 상황만 자연어로 입력하면 AI가 시놉시스, 인물, canon, source, 회차 설계,
          복선 목록을 하나의 작가용 워크스페이스로 구성합니다.
        </p>
        <label>
          작품 주제
          <textarea
            onChange={(event) => onProjectTopicChange(event.target.value)}
            placeholder="예: 탑을 오르는 마법사가 사라진 스승의 일지를 발견하며 왕국의 금기를 추적하는 판타지"
            value={projectTopic}
          />
        </label>
        <div className="button-row">
          <button className="primary-action" onClick={() => void onStartProject()} type="button">
            AI 프로젝트 생성
          </button>
        </div>
      </article>

      <div className="metric-grid">
        <Metric label="작품 canon" value={project.canonFacts.length.toString()} />
        <Metric label="추가 canon" value={workspacePatch.canonFacts.length.toString()} />
        <Metric label="주요 인물" value={project.characters.length.toString()} />
        <Metric label="열린 복선" value={openClues.toString()} />
      </div>

      <div className="two-column">
        <article className="panel-card">
          <h3>오늘의 검토 기준</h3>
          <p>
            먼저 한 줄 주제로 작품을 생성한 뒤, 장르 기대, 인물 목표, 지식 상태,
            복선 회수 기준을 작가가 승인한 canon으로 고정하세요.
          </p>
        </article>
        <article className="panel-card">
          <h3>서비스 범위</h3>
          <p>
            현재 MVP는 서버 에이전트 기반 초안 검수, 장면 실험, 근거 질의, 독자 반응 정리,
            제출 패키지 생성을 우선 사용하고 서버 연결 실패 시 로컬 엔진으로 대체합니다.
          </p>
        </article>
        <article className="panel-card">
          <h3>서버 workspace</h3>
          <p>{syncMessage}</p>
          <label>
            작가/팀 ID
            <input
              onChange={(event) => onTenantChange(event.target.value)}
              placeholder="writer-a"
              value={tenantInput}
            />
          </label>
          <label>
            작품 ID
            <input
              onChange={(event) => onWorkspaceChange(event.target.value)}
              placeholder="new-project"
              value={workspaceInput}
            />
          </label>
          <div className="button-row">
            <button onClick={onSaveWorkspaceScope} type="button">범위 저장</button>
            <button onClick={() => void onLoadWorkspace()} type="button">서버 불러오기</button>
            <button onClick={() => void onSaveWorkspace()} type="button">서버 저장</button>
          </div>
        </article>
        <article className="panel-card">
          <h3>접근 인증</h3>
          <p>
            현재 서버 인증 모드: {authMode}. {authMode === "session"
              ? "OIDC 로그인 후 세션 쿠키로 접근합니다."
              : hasBetaToken
                ? "이 브라우저에 베타 토큰이 저장되어 있습니다."
                : "저장된 베타 토큰이 없습니다."}
          </p>
          <label>
            베타 토큰
            <input
              autoComplete="off"
              onChange={(event) => onTokenChange(event.target.value)}
              placeholder="ATLAS_BETA_ACCESS_TOKEN"
              type="password"
              value={betaTokenInput}
            />
          </label>
          <div className="button-row">
            <button onClick={onSaveBetaToken} type="button">토큰 저장</button>
            {authMode === "session" ? (
              <button onClick={() => void onLogoutSession()} type="button">세션 로그아웃</button>
            ) : null}
          </div>
        </article>
      </div>
    </div>
  );
}

function buildStarterDraftForProject(project: AtlasProject) {
  const protagonist = project.characters[0]?.name ?? "주인공";
  const counterpart = project.characters[1]?.name ?? "상대";
  const clue = project.foreshadowing[0]?.label ?? "사라진 단서";

  return `${protagonist}은 ${clue}가 사라진 자리를 오래 바라봤다. ${counterpart}은 알고 있는 것을 숨긴 사람처럼 한 박자 늦게 이름을 불렀다. 믿고 싶다는 마음과 의심해야 한다는 판단이 같은 문장 안에서 부딪혔다.`;
}

function formatConfidence(confidence?: number) {
  return typeof confidence === "number" ? `${Math.round(confidence * 100)}%` : "미측정";
}

function CandidateDiffHistory({ candidate }: { candidate: CanonCandidate }) {
  const trail = candidate.auditTrail ?? [];
  if (trail.length === 0) return null;

  return (
    <div className="candidate-diff">
      <strong>변경 이력</strong>
      <ul className="clean-list">
        {trail.map((entry, index) => (
          <li key={`${entry.candidateId}-${entry.type}-${index}`}>
            {entry.type}: from {entry.fromCandidateIds.join(", ")}
            {entry.changedFields?.length ? ` / fields ${entry.changedFields.join(", ")}` : ""}
            {entry.sourceSpanIds?.length ? ` / spans ${entry.sourceSpanIds.join(", ")}` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

const importCandidateFilterOptions: Array<{ value: ImportCandidateFilter; label: string }> = [
  { value: "all", label: "전체 후보" },
  { value: "high-confidence", label: "신뢰도 80% 이상" },
  { value: "changed", label: "변경 이력 있음" },
  { value: "with-spans", label: "근거 span 있음" }
];

function candidateMatchesFilter(candidate: CanonCandidate, filter: ImportCandidateFilter) {
  if (filter === "high-confidence") return (candidate.confidence ?? 0) >= 0.8;
  if (filter === "changed") return (candidate.auditTrail ?? []).length > 0;
  if (filter === "with-spans") return (candidate.sourceSpanIds ?? []).length > 0;
  return true;
}

export function ImportSection({
  analysis,
  candidateFilter = "all",
  importLabel,
  importText,
  interopMessage,
  interopText,
  onAnalyze,
  onApproveAllCandidates,
  onDecide,
  onImportCharacterCard,
  onImportLorebook,
  onCandidateFilterChange,
  onInteropTextChange,
  onLabelChange,
  onMergeCandidates,
  onTextChange,
  onUpdateCandidate,
  onUploadFile,
  workspacePatch
}: {
  analysis: ImportAnalysis | null;
  candidateFilter?: ImportCandidateFilter;
  importLabel: string;
  importText: string;
  interopMessage?: string;
  interopText?: string;
  onAnalyze: () => void;
  onApproveAllCandidates: () => Promise<void>;
  onDecide: (candidate: CanonCandidate, decision: "approve" | "reject") => Promise<void>;
  onImportCharacterCard?: () => void;
  onImportLorebook?: () => void;
  onCandidateFilterChange?: (value: ImportCandidateFilter) => void;
  onInteropTextChange?: (value: string) => void;
  onLabelChange: (value: string) => void;
  onMergeCandidates: (primaryId: string, secondaryId: string) => void;
  onTextChange: (value: string) => void;
  onUpdateCandidate: (
    candidateId: string,
    edits: Partial<Pick<CanonCandidate, "subject" | "predicate" | "object">>
  ) => void;
  onUploadFile: (file: File | null) => Promise<void>;
  workspacePatch: WorkspacePatch;
}) {
  const filteredCandidates = analysis?.candidates.filter((candidate) => (
    candidateMatchesFilter(candidate, candidateFilter)
  )) ?? [];

  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Import To Canon Queue</p>
        <h2>자료 입력과 승인</h2>
        <p>작가 메모를 넣으면 canon 후보를 추출합니다. 승인한 항목만 작품 기억과 근거 검색에 반영됩니다.</p>
      </div>

      <div className="import-form">
        <label>
          자료 이름
          <input value={importLabel} onChange={(event) => onLabelChange(event.target.value)} />
        </label>
        <label>
          작가 메모
          <textarea value={importText} onChange={(event) => onTextChange(event.target.value)} />
        </label>
        <label>
          텍스트 파일 업로드
          <input
            accept=".txt,.md,.docx,.pdf,.hwpx,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(event) => void onUploadFile(event.currentTarget.files?.[0] ?? null)}
            type="file"
          />
        </label>
        <div className="button-row">
          <button className="primary-action" onClick={onAnalyze} type="button">후보 추출</button>
        </div>
      </div>

      <article className="panel-card">
        <h3>Character Card / Lorebook Import</h3>
        <p>
          RisuAI, SillyTavern, Character Card V2, lorebook JSON을 붙여넣어 작가 승인 queue로 변환합니다.
          외부 자료는 승인 전 canon이 아닙니다.
        </p>
        <label>
          외부 카드 또는 lorebook JSON
          <textarea
            onChange={(event) => onInteropTextChange?.(event.target.value)}
            placeholder="{ &quot;spec&quot;: &quot;chara_card_v2&quot;, &quot;data&quot;: { ... } }"
            value={interopText ?? ""}
          />
        </label>
        <div className="button-row">
          <button onClick={onImportCharacterCard} type="button">Character Card 후보로 가져오기</button>
          <button onClick={onImportLorebook} type="button">Lorebook 후보로 가져오기</button>
        </div>
        <p className="muted">{interopMessage ?? "외부 자료는 승인 전 canon이 아닙니다."}</p>
      </article>

      {analysis ? (
        <div className="candidate-list">
          <article className="panel-card">
            <h3>추출 source</h3>
            <p>{analysis.source.text}</p>
            <div className="filter-bar">
              <label className="inline-control">
                후보 필터
                <select
                  value={candidateFilter}
                  onChange={(event) => onCandidateFilterChange?.(event.currentTarget.value as ImportCandidateFilter)}
                >
                  {importCandidateFilterOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <span>{filteredCandidates.length}/{analysis.candidates.length} candidates</span>
            </div>
            {analysis.candidates.length > 0 ? (
              <div className="button-row">
                <button className="primary-action" onClick={() => void onApproveAllCandidates()} type="button">
                  전체 후보 승인
                </button>
              </div>
            ) : null}
            {filteredCandidates.length > 1 ? (
              <div className="button-row">
                <button
                  onClick={() => onMergeCandidates(filteredCandidates[0]!.id, filteredCandidates[1]!.id)}
                  type="button"
                >
                  선택 후보 병합
                </button>
              </div>
            ) : null}
          </article>
          {filteredCandidates.length > 0 ? (
            filteredCandidates.map((candidate) => (
              <article className="candidate-card" key={candidate.id}>
                <span>canon candidate</span>
                <h3>{candidate.subject}</h3>
                <p>{candidate.predicate} / {candidate.object}</p>
                <small>{candidate.evidence}</small>
                <div className="candidate-edit">
                  <strong>후보 수정</strong>
                  <label>
                    subject
                    <input
                      onChange={(event) => onUpdateCandidate(candidate.id, { subject: event.target.value })}
                      value={candidate.subject}
                    />
                  </label>
                  <label>
                    predicate
                    <input
                      onChange={(event) => onUpdateCandidate(candidate.id, { predicate: event.target.value })}
                      value={candidate.predicate}
                    />
                  </label>
                  <label>
                    object
                    <input
                      onChange={(event) => onUpdateCandidate(candidate.id, { object: event.target.value })}
                      value={candidate.object}
                    />
                  </label>
                </div>
                <CandidateDiffHistory candidate={candidate} />
                <div className="tag-row">
                  <span>신뢰도 {formatConfidence(candidate.confidence)}</span>
                  {(candidate.sourceSpanIds ?? []).map((sourceSpanId) => (
                    <span key={sourceSpanId}>근거 span {sourceSpanId}</span>
                  ))}
                </div>
                <div className="button-row">
                  <button onClick={() => void onDecide(candidate, "approve")} type="button">승인</button>
                  <button onClick={() => void onDecide(candidate, "reject")} type="button">거절</button>
                </div>
              </article>
            ))
          ) : (
            <article className="panel-card">
              <h3>후보 없음</h3>
              <p>
                {analysis.candidates.length > 0
                  ? "현재 필터에 맞는 후보가 없습니다."
                  : "현재 로컬 추출기는 인물/장소/사건/관계/복선/장르처럼 작품 기억으로 승인할 수 있는 명시형 문장을 우선 인식합니다."}
              </p>
            </article>
          )}
        </div>
      ) : null}

      <article className="panel-card">
        <h3>승인된 추가 canon</h3>
        {workspacePatch.canonFacts.length > 0 ? (
          <ul className="clean-list">
            {workspacePatch.canonFacts.map((fact) => (
              <li key={fact.id}>{fact.subject} / {fact.predicate} / {fact.object}</li>
            ))}
          </ul>
        ) : (
          <p>아직 작가가 승인한 추가 canon이 없습니다.</p>
        )}
      </article>
    </div>
  );
}

function PlanningSection({ planning }: { planning: ReturnType<typeof generatePlanningBoard> }) {
  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Serial Beat Compiler</p>
        <h2>회차 설계</h2>
        <p>{planning.logline}</p>
      </div>

      <div className="tag-row">
        {planning.genreTags.map((tag) => (
          <span key={tag}>{tag}</span>
        ))}
      </div>

      <div className="episode-list">
        {planning.firstTenEpisodeFocus.map((beat) => (
          <article key={`${beat.episode}-${beat.title}`} className="episode-card">
            <span>{beat.episode}화</span>
            <h3>{beat.title}</h3>
            <p><strong>목표</strong>{beat.goal}</p>
            <p><strong>갈등</strong>{beat.conflict}</p>
            <p><strong>엔딩</strong>{beat.cliffhanger}</p>
          </article>
        ))}
      </div>

      <article className="panel-card">
        <h3>흔한 전개 배제</h3>
        <ul className="clean-list">
          {planning.excludedCommonTurns.map((turn) => (
            <li key={turn}>{turn}</li>
          ))}
        </ul>
      </article>

      <article className="panel-card">
        <h3>복선 회수/재노출 제안</h3>
        {planning.foreshadowingActions.length > 0 ? (
          <ul className="clean-list">
            {planning.foreshadowingActions.map((action) => (
              <li key={`${action.label}-${action.suggestedEpisode}`}>
                {action.suggestedEpisode}화 근처: {action.action} ({action.risk})
              </li>
            ))}
          </ul>
        ) : (
          <p>현재 회차 설계에서 즉시 조정할 복선 위험이 없습니다.</p>
        )}
      </article>
    </div>
  );
}

export function DraftSection({
  batchDraftsText,
  batchResult,
  draft,
  issues,
  onBatchDraftsChange,
  onBatchReview,
  onChange,
  onReview
}: {
  batchDraftsText: string;
  batchResult?: ReviewDraftBatchResult;
  draft: string;
  issues: ReviewIssue[];
  onBatchDraftsChange: (value: string) => void;
  onBatchReview: () => void;
  onChange: (value: string) => void;
  onReview: () => void;
}) {
  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Draft Room</p>
        <h2>초안 검수</h2>
        <p>원고를 붙여 넣으면 지식 상태, 복선, 문체, 장면 속도 문제를 근거와 함께 표시합니다.</p>
      </div>

      <textarea value={draft} onChange={(event) => onChange(event.target.value)} />
      <button className="primary-action" onClick={onReview} type="button">검수 실행</button>

      <div className="issue-list">
        {issues.map((issue) => (
          <article key={issue.id} className={`issue-card severity-${issue.severity}`}>
            <span>{issue.severity}</span>
            <h3>{issue.title}</h3>
            <p>{issue.evidence}</p>
            <small>{issue.recommendation}</small>
          </article>
        ))}
      </div>

      <article className="panel-card batch-review-panel">
        <div className="section-heading">
          <p className="eyebrow">Long Manuscript</p>
          <h3>회차별 batch 검수</h3>
          <p>빈 줄로 회차 블록을 나누면 각 회차를 따로 검수하고 전체 위험도를 집계합니다. 첫 줄은 `1화 제목` 형식으로 적을 수 있습니다.</p>
        </div>
        <textarea
          aria-label="회차별 batch 검수 원고"
          value={batchDraftsText}
          onChange={(event) => onBatchDraftsChange(event.target.value)}
        />
        <button className="primary-action" onClick={onBatchReview} type="button">회차별 검수 실행</button>

        {batchResult ? (
          <div className="batch-review-results">
            <div className="severity-summary">
              <span>critical {batchResult.severityCounts.critical}</span>
              <span>warning {batchResult.severityCounts.warning}</span>
              <span>info {batchResult.severityCounts.info}</span>
              <span>{batchResult.itemCount}개 회차 / 이슈 {batchResult.issueCount}건</span>
            </div>
            {batchResult.recommendations.length > 0 ? (
              <ul className="clean-list">
                {batchResult.recommendations.map((recommendation) => (
                  <li key={recommendation}>{recommendation}</li>
                ))}
              </ul>
            ) : (
              <p>현재 batch 검수에서 즉시 조정할 위험이 없습니다.</p>
            )}
            <div className="batch-review-items">
              {batchResult.items.map((item) => (
                <article className="issue-card" key={`${item.index}-${item.title}`}>
                  <span>{item.issueCount} issues</span>
                  <h3>{item.episode ? `${item.episode}화 ${item.title}` : item.title}</h3>
                  <p>critical {item.severityCounts.critical} / warning {item.severityCounts.warning} / info {item.severityCounts.info}</p>
                  {item.issues.slice(0, 3).map((issue) => (
                    <small key={`${item.index}-${issue.id}`}>{issue.severity}: {issue.title} - {issue.recommendation}</small>
                  ))}
                </article>
              ))}
            </div>
          </div>
        ) : null}
      </article>
    </div>
  );
}

export function SceneSection({
  simulation,
  onSendToCanonCandidate,
  onSendToDraft,
  onSimulate
}: {
  simulation: SceneSimulation;
  onSendToCanonCandidate?: (candidate: SceneSimulation["candidates"][number]) => void;
  onSendToDraft?: (candidate: SceneSimulation["candidates"][number]) => void;
  onSimulate: (tone: SceneTone) => void | Promise<void>;
}) {
  const comparisons = simulation.comparisons ?? compareSceneCandidates(simulation);

  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Non-Canon Scene Lab</p>
        <h2>장면 실험</h2>
        <p>캐릭터 채팅 기술을 작가용 비정본 장면 테스트로 전환한 기능입니다.</p>
      </div>

      <div className="button-row">
        {sceneTonePresets.map((tone) => (
          <button key={tone} onClick={() => void onSimulate(tone)} type="button">
            {tone} 장면
          </button>
        ))}
      </div>

      <div className="simulation-card">
        <span>현재 톤: {simulation.tone}</span>
        {simulation.candidates.map((candidate) => (
          <blockquote key={`${candidate.speaker}-${candidate.line}`}>
            <strong>{candidate.speaker}</strong>
            <p>{candidate.line}</p>
            <small>{candidate.note}</small>
          </blockquote>
        ))}
      </div>

      <div className="comparison-grid">
        <h3>후보 비교</h3>
        {comparisons.map((comparison) => (
          <article key={`${comparison.speaker}-${comparison.line}`} className="comparison-card">
            <strong>{comparison.speaker}</strong>
            <p>{comparison.line}</p>
            <small>장르 적합성: {comparison.genreFit}</small>
            <small>canon 위험: {comparison.canonRisk}</small>
            <h4>장점</h4>
            <ul>
              {comparison.strengths.map((strength) => (
                <li key={strength}>{strength}</li>
              ))}
            </ul>
            <h4>검토 리스크</h4>
            <ul>
              {comparison.risks.map((risk) => (
                <li key={risk}>{risk}</li>
              ))}
            </ul>
            <small>{comparison.recommendation}</small>
            <div className="button-row">
              {onSendToDraft ? (
                <button
                  onClick={() => {
                    const candidate = simulation.candidates.find((item) => item.speaker === comparison.speaker && item.line === comparison.line);
                    if (candidate) onSendToDraft(candidate);
                  }}
                  type="button"
                >
                  선택 후보만 초안으로 보내기
                </button>
              ) : null}
              {onSendToCanonCandidate ? (
                <button
                  onClick={() => {
                    const candidate = simulation.candidates.find((item) => item.speaker === comparison.speaker && item.line === comparison.line);
                    if (candidate) onSendToCanonCandidate(candidate);
                  }}
                  type="button"
                >
                  선택 후보만 canon 후보로 보내기
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

export function ReaderSection({
  marketSignals,
  onRefresh,
  signals
}: {
  marketSignals: MarketIntelligence;
  onRefresh: () => void;
  signals: ReaderSignal[];
}) {
  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Reader Signal Inbox</p>
        <h2>독자 반응 정리</h2>
        <p>감정 소모가 큰 댓글을 분리하고 수정 가치가 있는 피드백만 작업 단위로 보여줍니다.</p>
      </div>
      <div className="button-row">
        <button className="primary-action" onClick={onRefresh} type="button">독자 반응 에이전트 실행</button>
      </div>

      <div className="reader-list">
        {signals.map((signal) => (
          <article key={signal.comment.id} className={`reader-card action-${signal.actionability}`}>
            <span>{signal.category}</span>
            <p>{signal.comment.text}</p>
            <small>{signal.actionability === "hide" ? "작가에게 직접 노출하지 않음" : `수정 가치 ${signal.actionability}`}</small>
          </article>
        ))}
      </div>

      <div className="market-panel">
        <h3>시장/플랫폼 참고</h3>
        <section>
          <h4>추천 태그</h4>
          {marketSignals.platformTags.map((entry) => (
            <article key={entry.platform}>
              <strong>{entry.platform}</strong>
              <p>{entry.tags.join(", ")}</p>
              <small>{entry.reason}</small>
            </article>
          ))}
        </section>
        <section>
          <h4>카피 후보</h4>
          <ul>
            {marketSignals.copySuggestions.map((copy) => (
              <li key={copy}>{copy}</li>
            ))}
          </ul>
        </section>
        <section>
          <h4>도입부 메모</h4>
          <ul>
            {marketSignals.openingHookNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </section>
        <small>{marketSignals.decisionPolicy}</small>
      </div>
    </div>
  );
}

export function ExportSection({
  exportPackage,
  platformPresetId,
  onPlatformPresetChange,
  onRefresh
}: {
  exportPackage: string;
  platformPresetId: ExportPlatformPresetId;
  onPlatformPresetChange: (value: ExportPlatformPresetId) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Submission Package</p>
        <h2>제출 패키지</h2>
        <p>승인된 canon과 회차 계획만 사용해 플랫폼/CP 제출용 자료를 구성합니다.</p>
      </div>
      <div className="button-row">
        <label className="inline-control">
          제출 양식 preset
          <select
            value={platformPresetId}
            onChange={(event) => onPlatformPresetChange(event.currentTarget.value as ExportPlatformPresetId)}
          >
            {exportPlatformPresets.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.label}</option>
            ))}
          </select>
        </label>
        <button className="primary-action" onClick={onRefresh} type="button">제출 패키지 에이전트 실행</button>
      </div>
      <pre className="export-box">{exportPackage}</pre>
    </div>
  );
}

export function ContextSection({
  packet,
  query,
  sourceFilter = "all",
  onSourceFilterChange,
  onQueryChange,
  onSearch
}: {
  packet: ContextPacket;
  query: string;
  sourceFilter?: ContextSourceFilter;
  onSourceFilterChange?: (value: ContextSourceFilter) => void;
  onQueryChange: (value: string) => void;
  onSearch: () => void;
}) {
  const traceBySourceId = packet.retrievalTrace.reduce((map, trace) => {
    const current = map.get(trace.sourceId) ?? [];
    current.push(trace);
    map.set(trace.sourceId, current);
    return map;
  }, new Map<string, typeof packet.retrievalTrace>());
  const visibleSources = sourceFilter === "all"
    ? packet.includedSources
    : packet.includedSources.filter((source) => source.retrievalMethods.includes(sourceFilter));
  const contextSourceFilterOptions: Array<{ value: ContextSourceFilter; label: string }> = [
    { value: "all", label: "전체 근거" },
    ...packet.retrievalPlan.plannedMethods.map((method) => ({ value: method, label: method }))
  ];
  const styleSources = visibleSources.filter((source) => (
    source.sourceId.includes("style") ||
    /문체|말투|대사|style/i.test(`${source.label} ${source.reason} ${source.text}`)
  ));

  return (
    <div className="section-stack">
      <div className="section-heading">
        <p className="eyebrow">Context Packet Inspector</p>
        <h2>근거 기반 기억 질의</h2>
        <p>작품 전체를 모델에 그대로 넣지 않고, 질문별 근거 자료를 조립해 답변 준비 상태를 만듭니다.</p>
      </div>

      <div className="search-row">
        <input value={query} onChange={(event) => onQueryChange(event.target.value)} />
        <button className="primary-action" onClick={onSearch} type="button">근거 검색</button>
      </div>
      <div className="filter-bar">
        <label className="inline-control">
          근거 필터
          <select
            value={sourceFilter}
            onChange={(event) => onSourceFilterChange?.(event.currentTarget.value as ContextSourceFilter)}
          >
            {contextSourceFilterOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <span>{visibleSources.length}/{packet.includedSources.length} sources</span>
      </div>

      <div className="context-inspector-grid">
        <article className="context-inspector-card">
          <span className={`confidence confidence-${packet.confidence}`}>신뢰도 {packet.confidence}</span>
          <h3>검색 계획</h3>
          <p>{packet.retrievalPlan.queryType}</p>
          <div className="pill-row">
            {packet.retrievalPlan.plannedMethods.map((method) => (
              <span key={method} className="soft-pill">{method}</span>
            ))}
          </div>
          <small>{packet.retrievalPlan.uncertaintyPolicy}</small>
        </article>

        <article className="context-inspector-card">
          <h3>컨텍스트 예산</h3>
          <p>최대 {packet.contextBudget.maxSources}개 중 {packet.contextBudget.includedSourceIds.length}개 포함</p>
          <small>포함: {packet.contextBudget.includedSourceIds.join(", ") || "없음"}</small>
          <small>잘림: {packet.contextBudget.clippedSourceIds.join(", ") || "없음"}</small>
          <ul>
            {packet.contextBudget.priorityRules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </article>

        <article className="context-inspector-card">
          <h3>Canon Facts</h3>
          {packet.canonFacts.length > 0 ? (
            <ul>
              {packet.canonFacts.map((fact) => (
                <li key={fact}>{fact}</li>
              ))}
            </ul>
          ) : (
            <p>연결된 canon fact가 없습니다.</p>
          )}
        </article>

        <article className="context-inspector-card">
          <h3>리스크</h3>
          {packet.riskNotes.length > 0 ? (
            <ul>
              {packet.riskNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : (
            <p>현재 패킷 기준 주요 리스크가 없습니다.</p>
          )}
        </article>
      </div>

      <div className="prompt-component-grid">
        <article className="context-inspector-card">
          <h3>Prompt Components</h3>
          <section>
            <strong>Instruction</strong>
            <p>근거 기반 답변: 제공된 evidence, canon fact, retrieval plan만 사용합니다.</p>
            <small>{packet.retrievalPlan.uncertaintyPolicy}</small>
          </section>
          <section>
            <strong>Style Constraint</strong>
            {styleSources.length > 0 ? (
              <ul>
                {styleSources.map((source) => (
                  <li key={source.sourceId}>{source.label}: {source.text}</li>
                ))}
              </ul>
            ) : (
              <p>별도 문체/style source가 포함되지 않았습니다.</p>
            )}
          </section>
        </article>
      </div>

      <div className="context-source-list">
        <h3>근거 소스</h3>
        {visibleSources.map((source) => {
          const traces = traceBySourceId.get(source.sourceId) ?? [];
          return (
            <article key={source.sourceId} className="evidence-card">
              <strong>{source.label}</strong>
              <span>{source.reason}</span>
              <div className="pill-row">
                {source.retrievalMethods.map((method) => (
                  <span key={method} className="soft-pill">{method}</span>
                ))}
              </div>
              <p>{source.text}</p>
              {source.spans.length > 0 ? (
                <div className="span-drilldown">
                  <strong>원문 span drill-down</strong>
                  {source.spans.map((span) => (
                    <section key={span.id}>
                      <span>{span.id}</span>
                      <small>offset {span.startOffset}-{span.endOffset} / rights {span.rightsStatus}</small>
                      <p>{span.text}</p>
                      <small>{span.summary} / hash {span.hash}</small>
                    </section>
                  ))}
                </div>
              ) : null}
              {traces.length > 0 ? (
                <ul>
                  {traces.map((trace) => (
                    <li key={`${trace.method}-${trace.sourceId}-${trace.score}`}>
                      {trace.method} score {trace.score}: {trace.reason}
                    </li>
                  ))}
                </ul>
              ) : null}
            </article>
          );
        })}
      </div>

      <details className="json-panel">
        <summary>Prompt Stack / Raw JSON</summary>
        <pre>{JSON.stringify(packet, null, 2)}</pre>
      </details>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}
