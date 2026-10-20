// Orchestration: try the LLM, validate + map its JSON into real typed state,
// and fall back to the deterministic engine only when needed.
//
// This is the core fix for audit finding A1: the model's output IS the result
// (not a discarded cosmetic note). `fallback: true` is surfaced honestly to the UI.

import { callLlm, extractJson, hasLlmFor } from "./llm";
import { stripInlineMarkdown } from "./ask-answer-format";
import { chatProviderForModel, firstAvailableChatCall, studioTaskChain } from "./models";
import type { ChatProvider, Provider } from "./types";
import {
  classifyCanonSentence,
  extractFallback,
  genesisFallback,
  inferGenre,
  isAcceptableExtractCandidate,
  keepStoryReviewIssues,
  reviewFallback,
  type GenesisResult,
} from "./engine";
import { sanitizeCanonTitle } from "./canon-title";
import {
  contextMessages,
  extractMessages,
  genesisMessages,
  manuscriptOverviewMessages,
  manuscriptAssistMessages,
  reviewMessages,
  type AskThreadTurn,
} from "./prompts";
import { inferAskKind, isAskVerdict } from "./ask-kinds";
import { overviewContextBlock, seedAskSpans, withAskRetrievalSources } from "./ask-grounding";
import { allowedCitationIds, UNGROUNDED_ANSWER } from "./citation-grounding";
import { formatSourceCitation } from "./citation";
import { retrieveHybrid, type CanonHit, type RetrievalMode, type SpanHit } from "./retrieval";
import { freshApprovedCanon, retrievalSources } from "./source-lifecycle";
import { throughOrderForReview } from "./temporal-canon";
import { newId } from "./store";
import type {
  AskAnswerItem,
  AskKind,
  AskVerdict,
  CanonCandidate,
  CanonKind,
  ContextCitation,
  ManuscriptAssistAction,
  ManuscriptAssistResult,
  OverviewSuggestion,
  Project,
  ReviewCategory,
  ReviewIssue,
  ReviewSeverity,
  Source,
} from "./types";

const VALID_KINDS: CanonKind[] = [
  "character",
  "setting",
  "event",
  "relationship",
  "foreshadowing",
  "knowledge",
];
const VALID_SEVERITY: ReviewSeverity[] = ["critical", "warning", "info"];
const VALID_CATEGORY: ReviewCategory[] = [
  "continuity",
  "knowledge",
  "style",
  "unsupported",
  "relationship",
];

function clamp01(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

function chatProviderOf(result: { provider?: string; model?: string }): ChatProvider {
  if (result.provider === "gemini" || result.provider === "upstage" || result.provider === "deepseek") {
    return result.provider;
  }
  return chatProviderForModel(result.model || "") ?? "deepseek";
}

function extractRouteProvider(): Provider {
  return firstAvailableChatCall(studioTaskChain("extract"))?.provider ?? "local";
}

function asStringArray(value: unknown, limit = 8): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).slice(0, limit);
}

function cleanTitleCandidate(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 120);
}

// --- Genesis -----------------------------------------------------------------

export type GenesisRun = { result: GenesisResult; provider: Provider; fallback: boolean };

export async function runGenesis(topic: string): Promise<GenesisRun> {
  const fallback = () => ({ result: genesisFallback(topic), provider: "local" as const, fallback: true });
  if (!hasLlmFor("genesis")) return fallback();

  const res = await callLlm(genesisMessages(topic), { task: "genesis", json: true, temperature: 0.6, maxTokens: 1400, timeoutMs: 90_000, requireKeys: ["logline"] });
  if (!res.ok) return fallback();
  const parsed = extractJson<Partial<GenesisResult>>(res.content);
  if (!parsed || typeof parsed.logline !== "string") return fallback();

  const base = genesisFallback(topic);
  const characters = Array.isArray(parsed.characters)
    ? parsed.characters
        .filter((c) => c && typeof c.name === "string")
        .map((c) => ({ name: c.name, role: c.role || "인물", note: c.note || "" }))
        .slice(0, 4)
    : base.characters;
  const episodeSeeds = Array.isArray(parsed.episodeSeeds)
    ? parsed.episodeSeeds
        .filter((e) => e && typeof e.title === "string")
        .map((e, i) => ({ no: typeof e.no === "number" ? e.no : i + 1, title: e.title, beat: e.beat || "" }))
        .slice(0, 6)
    : base.episodeSeeds;

  return {
    result: {
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : base.title,
      genre: typeof parsed.genre === "string" && parsed.genre.trim() ? parsed.genre.trim() : inferGenre(topic),
      logline: parsed.logline.trim(),
      premise: typeof parsed.premise === "string" ? parsed.premise.trim() : base.premise,
      toneTags: asStringArray(parsed.toneTags, 6).length ? asStringArray(parsed.toneTags, 6) : base.toneTags,
      characters: characters.length ? characters : base.characters,
      episodeSeeds: episodeSeeds.length ? episodeSeeds : base.episodeSeeds,
    },
    provider: chatProviderOf(res),
    fallback: false,
  };
}

export type OverviewSuggestionRun =
  | { ok: true; suggestion: OverviewSuggestion }
  | { ok: false; reason: string };

export async function runManuscriptOverview(project: Project): Promise<OverviewSuggestionRun> {
  if (!hasLlmFor("overview")) return { ok: false, reason: "AI 개요 도우미가 연결되지 않았습니다." };
  if (project.manuscripts.every((chapter) => (chapter.content || "").trim().length < 10)) {
    return { ok: false, reason: "개요를 제안할 원고가 충분하지 않습니다." };
  }
  const response = await callLlm(manuscriptOverviewMessages(project), {
    task: "overview",
    json: true,
    temperature: 0.25,
    maxTokens: 2600,
    timeoutMs: 90_000,
    requireKeys: ["logline", "premise"],
    projectId: project.id,
  });
  if (!response.ok) return { ok: false, reason: "AI 개요 제안 요청에 실패했습니다." };
  const parsed = extractJson<Record<string, unknown>>(response.content);
  if (!parsed || typeof parsed.logline !== "string" || typeof parsed.premise !== "string") {
    return { ok: false, reason: "AI 개요 응답을 안전하게 읽지 못했습니다." };
  }
  const chapterByNumber = project.manuscripts.slice().sort((a, b) => a.order - b.order);
  const characters = Array.isArray(parsed.characters)
    ? parsed.characters.filter((value) => value && typeof value === "object").map((value) => {
        const candidate = value as Record<string, unknown>;
        return {
          name: typeof candidate.name === "string" ? candidate.name.trim().slice(0, 40) : "인물",
          role: typeof candidate.role === "string" ? candidate.role.trim().slice(0, 60) : "역할 미확정",
          note: typeof candidate.note === "string" ? candidate.note.trim().slice(0, 180) : "",
        };
      }).filter((value) => value.name).slice(0, 12)
    : [];
  const episodeSeeds = Array.isArray(parsed.episodeSeeds)
    ? parsed.episodeSeeds.filter((value) => value && typeof value === "object").map((value, index) => {
        const candidate = value as Record<string, unknown>;
        const chapter = chapterByNumber[index];
        return {
          no: index + 1,
          title: typeof candidate.title === "string" && candidate.title.trim()
            ? candidate.title.trim().slice(0, 80)
            : chapter?.title || `${index + 1}화`,
          beat: typeof candidate.beat === "string" ? candidate.beat.trim().slice(0, 260) : "",
        };
      }).slice(0, chapterByNumber.length)
    : [];
  const primaryTitle = typeof parsed.title === "string" && parsed.title.trim()
    ? cleanTitleCandidate(parsed.title)
    : "";
  const titleCandidates = [primaryTitle, ...asStringArray(parsed.titleCandidates, 6).map(cleanTitleCandidate)]
    .filter((value, index, values) => value.length >= 2 && values.indexOf(value) === index)
    .slice(0, 6);
  const suggestedTitle = titleCandidates[0] || project.title;

  return {
    ok: true,
    suggestion: {
      title: suggestedTitle,
      titleCandidates: titleCandidates.length > 1 ? titleCandidates : undefined,
      genre: typeof parsed.genre === "string" && parsed.genre.trim() ? parsed.genre.trim().slice(0, 80) : project.genre,
      logline: parsed.logline.trim().slice(0, 300),
      premise: parsed.premise.trim().slice(0, 800),
      toneTags: asStringArray(parsed.toneTags, 6),
      characters,
      episodeSeeds,
      sourceChapters: chapterByNumber.map((chapter) => ({ chapterId: chapter.id, version: chapter.version })),
      provider: chatProviderOf(response),
      generatedAt: Date.now(),
    },
  };
}

// --- Extract -----------------------------------------------------------------

export type ExtractRun = {
  candidates: CanonCandidate[];
  provider: Provider;
  fallback: boolean;
  fallbackReason?: string;
};

// Window spans by character budget so a long source never overflows the model
// context (which would error → silent regex fallback). Bounded to keep cost sane.
const EXTRACT_CHUNK_CHARS = 6000;
const EXTRACT_MAX_CHUNKS = 100;
const EXTRACT_CONCURRENCY = 4;
/**
 * A 6,000-char Korean window yields ~3,500-4,000 completion tokens of candidate
 * JSON, and Gemini counts reasoning tokens against the same budget. 2,600 cut
 * the JSON off (finish_reason=length) and silently fell back to local extraction.
 */
const EXTRACT_MAX_TOKENS = Number(process.env.ATLAS2_EXTRACT_MAX_TOKENS || 8000);
const EXTRACT_TIMEOUT_MS = Number(process.env.ATLAS2_EXTRACT_TIMEOUT_MS || 90000);

function compactEvidence(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function evidenceTokens(value: string): string[] {
  return value.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
}

function statementHasUsefulOverlap(statement: string, evidenceText: string): boolean {
  const statementCompact = compactEvidence(statement);
  const evidenceCompact = compactEvidence(evidenceText);
  if (statementCompact.length >= 8 && evidenceCompact.includes(statementCompact)) return true;
  if (evidenceCompact.length >= 8 && statementCompact.includes(evidenceCompact)) return true;

  const statementWords = [...new Set(evidenceTokens(statement))];
  const evidenceWords = new Set(evidenceTokens(evidenceText));
  const overlap = statementWords.filter((word) => evidenceWords.has(word)).length;
  const required = Math.min(3, Math.max(2, Math.ceil(statementWords.length * 0.3)));
  return overlap >= required;
}

function candidateMatchesEvidenceKind(
  kind: CanonKind,
  title: string,
  statement: string,
  evidence: string[],
  sourceSpans: Map<string, Source["spans"][number]>,
) {
  const titleCompact = compactEvidence(title);
  return evidence.some((id) => {
    const evidenceText = sourceSpans.get(id)?.text || "";
    if (classifyCanonSentence(evidenceText) === kind) return true;

    // The deterministic classifier is intentionally conservative. Named people and
    // settings are still safe to retain when the cited sentence itself contains the
    // title (or closely matches the proposed fact), while event/relationship claims
    // continue to require an explicit classifier match.
    const evidenceCompact = compactEvidence(evidenceText);
    if (kind === "character") {
      return titleCompact.length >= 2 && evidenceCompact.includes(titleCompact);
    }
    if (kind === "setting") {
      return (titleCompact.length >= 2 && evidenceCompact.includes(titleCompact))
        || statementHasUsefulOverlap(statement, evidenceText);
    }
    return false;
  });
}

function windowSpans(spans: Source["spans"], maxChars = EXTRACT_CHUNK_CHARS, maxWindows = EXTRACT_MAX_CHUNKS) {
  const windows: Source["spans"][] = [];
  let cur: Source["spans"] = [];
  let len = 0;
  for (const sp of spans) {
    if (cur.length > 0 && len + sp.text.length > maxChars) {
      windows.push(cur);
      cur = [];
      len = 0;
      if (windows.length >= maxWindows) return windows;
    }
    cur.push(sp);
    len += sp.text.length;
  }
  if (cur.length > 0 && windows.length < maxWindows) windows.push(cur);
  return windows;
}

async function mapConcurrent<T, R>(items: T[], concurrency: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await work(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function runExtract(project: Project, source: Source): Promise<ExtractRun> {
  const startOrdinal = project.candidates.length;
  const fallback = (fallbackReason: string): ExtractRun => ({
    candidates: extractFallback(project, source.id, startOrdinal),
    provider: "local",
    fallback: true,
    fallbackReason,
  });
  if (source.spans.length === 0) {
    const provider = extractRouteProvider();
    return { candidates: [], provider, fallback: provider === "local",
      ...(provider === "local" ? { fallbackReason: "no-api-key" } : {}) };
  }
  if (!hasLlmFor("extract")) return fallback("no-api-key");

  const spanIds = new Set(source.spans.map((s) => s.id));
  const sourceSpans = new Map(source.spans.map((span) => [span.id, span]));
  const windows = windowSpans(source.spans);
  const now = Date.now();
  const windowResults = await mapConcurrent(windows, EXTRACT_CONCURRENCY, async (win) => {
    const response = await callLlm(
      extractMessages(source.label, win.map((s) => ({ id: s.id, text: s.text }))),
      { task: "extract", json: true, temperature: 0.2, maxTokens: EXTRACT_MAX_TOKENS, timeoutMs: EXTRACT_TIMEOUT_MS, requireKeys: ["candidates"], projectId: project.id }
    );
    if (!response.ok) return { rows: null, reason: response.reason, provider: undefined as ChatProvider | undefined, model: undefined as string | undefined };
    const parsed = extractJson<{ candidates?: unknown[] }>(response.content);
    return parsed && Array.isArray(parsed.candidates)
      ? { rows: parsed.candidates, reason: null, provider: chatProviderOf(response), model: response.model }
      : { rows: null, reason: "invalid-json-or-candidates", provider: undefined, model: undefined };
  });
  const collected: CanonCandidate[] = [];
  const successfulWindows = windowResults.filter((result) => result.rows !== null);
  const failedReasons = windowResults
    .map((result) => result.reason)
    .filter((reason): reason is string => Boolean(reason));

  for (const result of windowResults) {
    if (!result.rows) continue;
    for (const raw of result.rows) {
      if (!raw || typeof raw !== "object") continue;
      const c = raw as Record<string, unknown>;
      if (!VALID_KINDS.includes(c.kind as CanonKind)) continue;
      const kind = c.kind as CanonKind;
      const statement = typeof c.statement === "string" ? c.statement.trim() : "";
      if (statement.length < 3) continue;
      const evidence = asStringArray(c.evidence, 6).filter((id) => spanIds.has(id));
      if (evidence.length === 0) continue;
      const title = sanitizeCanonTitle(typeof c.title === "string" ? c.title : "", statement);
      if (!isAcceptableExtractCandidate({ kind, title, statement })) continue;
      if (!candidateMatchesEvidenceKind(kind, title, statement, evidence, sourceSpans)) continue;
      const origin = result.provider ?? extractRouteProvider();
      collected.push({
        id: newId("cand"),
        kind,
        title,
        statement: statement.slice(0, 220),
        detail: typeof c.detail === "string" && c.detail.trim() ? c.detail.trim().slice(0, 300) : undefined,
        tags: asStringArray(c.tags, 5),
        confidence: clamp01(c.confidence, 0.7),
        confidenceSource: origin,
        evidence,
        evidenceSourceIds: [source.id],
        status: "pending",
        origin,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  // No window succeeded → deterministic fallback. Some succeeded but empty → keep empty (not an error).
  const usedModel = successfulWindows.find((result) => result.model)?.model
    ?? firstAvailableChatCall(studioTaskChain("extract"))?.id
    ?? "extract";
  if (successfulWindows.length === 0) {
    const reason = failedReasons.join(",").slice(0, 500) || "all-windows-failed";
    console.warn("[atlas2.extract] local fallback", {
      model: usedModel,
      reason,
      windows: windows.length,
      successfulWindows: 0,
    });
    return fallback(reason);
  }
  if (failedReasons.length > 0) {
    console.warn("[atlas2.extract] partial model response", {
      model: usedModel,
      failedWindows: failedReasons.length,
      successfulWindows: successfulWindows.length,
      windows: windows.length,
      reasons: failedReasons.join(",").slice(0, 500),
    });
  }

  // Merge duplicates across windows (same kind + near-identical statement), cap 25.
  const seen = new Set<string>();
  const candidates: CanonCandidate[] = [];
  for (const c of collected) {
    const key = `${c.kind}|${c.statement.slice(0, 50).replace(/\s+/g, "")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(c);
    if (candidates.length >= 250) break;
  }
  const provider = successfulWindows.find((result) => result.provider)?.provider
    ?? extractRouteProvider();
  return { candidates, provider, fallback: false };
}

// --- Context Q&A -------------------------------------------------------------

export type ContextRun = {
  answer: string;
  citations: ContextCitation[];
  grounded: boolean;
  uncertainty?: string;
  provider: Provider;
  fallback: boolean;
  retrievalMode: RetrievalMode;
  kind: AskKind;
  verdict: AskVerdict;
  conclusion: string;
  items: AskAnswerItem[];
  gaps: string[];
  followUps: string[];
};

export type ContextRunOptions = {
  kind?: AskKind;
  thread?: AskThreadTurn[];
  selection?: { chapterTitle: string; text: string };
  scopeLabel?: string;
};

function cleanLine(value: unknown, max = 400): string {
  return typeof value === "string" ? stripInlineMarkdown(value).replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function cleanList(value: unknown, max: number, chars = 200): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    const line = cleanLine(raw, chars);
    if (line.length < 2 || seen.has(line)) continue;
    seen.add(line);
    out.push(line);
    if (out.length >= max) break;
  }
  return out;
}

/** Plain text of a structured answer: legacy `answer` field, copy, saved canon. */
export function structuredAnswerText(input: { conclusion: string; items: AskAnswerItem[]; gaps: string[] }): string {
  const lines = [input.conclusion];
  if (input.items.length) lines.push("", ...input.items.map((item) => `- ${item.label ? `${item.label}: ` : ""}${item.text}`));
  if (input.gaps.length) lines.push("", `원고에 없는 것: ${input.gaps.join(" / ")}`);
  return lines.join("\n").trim();
}

/**
 * Keep only items whose citations exist in the retrieved evidence; items left
 * without evidence move to gaps. The verdict can only get weaker, never stronger.
 */
export function groundStructuredAnswer(input: {
  verdict: AskVerdict;
  conclusion: string;
  items: Array<{ text: string; label?: string; citationIds: string[] }>;
  gaps: string[];
  allowed: Set<string>;
}): { verdict: AskVerdict; items: AskAnswerItem[]; gaps: string[] } {
  const items: AskAnswerItem[] = [];
  const gaps = [...input.gaps];
  for (const item of input.items) {
    const citationIds = Array.from(new Set(item.citationIds.filter((id) => input.allowed.has(id))));
    if (citationIds.length) items.push({ ...item, citationIds });
    else if (!gaps.includes(item.text)) gaps.push(item.text);
  }
  let verdict = input.verdict;
  if (!items.length) verdict = "unknown";
  else if (verdict === "confirmed" && items.length < input.items.length) verdict = "partial";
  else if (verdict === "unknown") verdict = "partial";
  return { verdict, items, gaps: gaps.slice(0, 6) };
}

function fallbackStructured(
  canonHits: CanonHit[],
  spanHits: SpanHit[],
  overview: string,
): Pick<ContextRun, "verdict" | "conclusion" | "items" | "gaps" | "followUps"> {
  const items: AskAnswerItem[] = [
    ...canonHits.slice(0, 4).map((hit) => ({ text: hit.canon.statement, citationIds: [hit.canon.id], label: "설정" })),
    ...spanHits.slice(0, 4).map((hit) => ({ text: hit.span.text.slice(0, 160), citationIds: [hit.span.id], label: hit.sourceLabel })),
  ];
  if (!items.length && overview.trim()) items.push({ text: overview.trim().slice(0, 200), citationIds: ["overview"], label: "개요" });
  return {
    verdict: items.length ? "partial" : "unknown",
    conclusion: items.length
      ? "AI 답변을 받지 못해 관련 근거만 모았습니다. 아래 근거를 직접 확인해 주세요."
      : "이 질문에 대한 근거를 개요·원고·설정에서 찾지 못했습니다.",
    items,
    gaps: items.length ? [] : ["관련 원고나 확인한 설정"],
    followUps: [],
  };
}

export async function runContext(project: Project, question: string, options: ContextRunOptions = {}): Promise<ContextRun> {
  const kind = options.kind ?? inferAskKind(question, Boolean(options.selection));
  const grounded = withAskRetrievalSources(project);
  const overview = overviewContextBlock(project);
  // Follow-ups like "그 사람은?" carry no names: search with the thread's last question too.
  const lastTurn = options.thread?.at(-1);
  const retrievalQuery = [
    lastTurn ? `${lastTurn.question} ${lastTurn.conclusion}` : "",
    options.selection?.text.slice(0, 400) || "",
    question,
  ].join(" ").trim();
  const retrieved = await retrieveHybrid(grounded, retrievalQuery, 8, 8);
  const canonHits = retrieved.canonHits;
  const spanHits = seedAskSpans(grounded, retrieved.spanHits, retrievalQuery);
  const mode = retrieved.mode;
  const canonById = new Map(canonHits.map((h) => [h.canon.id, h.canon]));
  const spanById = new Map(spanHits.map((h) => [h.span.id, h.span]));
  const allowedIds = allowedCitationIds(grounded, overview);

  // The server has every chapter body; label citations here ("2화 · 3번째 문단") so the
  // browser, which only holds the open chapter, never has to show a raw span id.
  const sourceBySpan = new Map(retrievalSources(grounded).flatMap((source) => source.spans.map((span) => [span.id, source] as const)));
  const citationFor = (id: string): ContextCitation | null => {
    if (id === "overview") return overview ? { ref: "개요", kind: "source", id: "overview", text: overview } : null;
    const canon = canonById.get(id) ?? freshApprovedCanon(grounded).find((item) => item.id === id);
    if (canon) return { ref: `canon·${canon.kind}`, kind: "canon", id: canon.id, text: canon.statement };
    const source = sourceBySpan.get(id);
    const span = spanById.get(id) ?? source?.spans.find((item) => item.id === id);
    if (!span) return null;
    return {
      ref: source ? formatSourceCitation({ label: source.label, start: span.start, end: span.end, sourceText: source.text }) : "원문",
      kind: "source",
      id: span.id,
      text: span.text,
      ...(source?.manuscriptChapterId ? { chapterId: source.manuscriptChapterId, start: span.start, end: span.end } : {}),
    };
  };

  const finish = (structured: Pick<ContextRun, "verdict" | "conclusion" | "items" | "gaps" | "followUps">, meta: { provider: Provider; fallback: boolean }): ContextRun => {
    const groundedAnswer = groundStructuredAnswer({ ...structured, allowed: allowedIds });
    const citationIds = Array.from(new Set(groundedAnswer.items.flatMap((item) => item.citationIds)));
    const citations = citationIds.map(citationFor).filter((citation): citation is ContextCitation => Boolean(citation));
    const items = groundedAnswer.items.map((item) => ({ ...item, citationIds: item.citationIds.filter((id) => citations.some((c) => c.id === id)) }))
      .filter((item) => item.citationIds.length > 0);
    const verdict: AskVerdict = items.length ? groundedAnswer.verdict : "unknown";
    const conclusion = verdict === "unknown" && !items.length && structured.conclusion.trim().length < 2
      ? UNGROUNDED_ANSWER
      : structured.conclusion;
    const answerText = structuredAnswerText({ conclusion, items, gaps: groundedAnswer.gaps });
    return {
      answer: answerText,
      citations,
      grounded: citations.length > 0,
      uncertainty: groundedAnswer.gaps.length ? groundedAnswer.gaps.join(" / ") : undefined,
      provider: meta.provider,
      fallback: meta.fallback,
      retrievalMode: mode,
      kind,
      verdict,
      conclusion,
      items,
      gaps: groundedAnswer.gaps,
      followUps: structured.followUps.slice(0, 3),
    };
  };

  const fallback = () => finish(fallbackStructured(canonHits, spanHits, overview), { provider: "local", fallback: true });
  if (process.env.ATLAS2_E2E_STUB === "1") {
    return finish({
      verdict: overview ? "confirmed" : "unknown",
      conclusion: overview ? "테스트 답변입니다." : "",
      items: overview ? [{ text: overview.slice(0, 160), citationIds: ["overview"], label: "개요" }] : [],
      gaps: [],
      followUps: ["이어서 물어볼 질문"],
    }, { provider: "local", fallback: true });
  }
  if (!hasLlmFor("context")) return fallback();

  const res = await callLlm(contextMessages(question, canonHits, spanHits, overview, { ...options, kind }), {
    task: "context",
    json: true,
    temperature: 0.2,
    maxTokens: 2400,
    timeoutMs: 90_000,
    requireKeys: ["conclusion"],
    projectId: project.id,
  });
  if (!res.ok) return fallback();
  const parsed = extractJson<{
    verdict?: unknown; conclusion?: unknown; items?: unknown; gaps?: unknown; followUps?: unknown;
  }>(res.content);
  const conclusion = cleanLine(parsed?.conclusion, 400);
  if (!parsed || conclusion.length < 2) return fallback();
  const items = Array.isArray(parsed.items)
    ? parsed.items.slice(0, 12).flatMap((raw) => {
      if (!raw || typeof raw !== "object") return [];
      const item = raw as Record<string, unknown>;
      const text = cleanLine(item.text, 300);
      if (text.length < 2) return [];
      const citationIds = Array.isArray(item.citationIds)
        ? item.citationIds.filter((id): id is string => typeof id === "string").map((id) => id.replace(/^canon:/, "").trim())
        : [];
      const label = cleanLine(item.label, 40);
      return [{ text, citationIds, ...(label ? { label } : {}) }];
    })
    : [];
  return finish({
    verdict: isAskVerdict(parsed.verdict) ? parsed.verdict : "partial",
    conclusion,
    items,
    gaps: cleanList(parsed.gaps, 6),
    followUps: cleanList(parsed.followUps, 3, 80),
  }, { provider: chatProviderOf(res), fallback: false });
}

// --- Review ------------------------------------------------------------------

export type ReviewRun = {
  issues: ReviewIssue[];
  summary: string;
  provider: Provider;
  fallback: boolean;
};

export async function runReview(project: Project, draftLabel: string, draft: string, throughChapterOrder?: number): Promise<ReviewRun> {
  const through = throughChapterOrder ?? throughOrderForReview(project, undefined, draftLabel);
  const fallback = (): ReviewRun => {
    const f = reviewFallback(project, draftLabel, draft, through);
    return { ...f, provider: "local", fallback: true };
  };
  if (!hasLlmFor("review") || draft.trim().length < 10) return fallback();
  if (process.env.ATLAS2_E2E_STUB === "1") {
    return {
      issues: [],
      summary: "테스트 점검이 이 구간을 확인했습니다.",
      provider: "local",
      fallback: true,
    };
  }

  const approvedIds = new Set(freshApprovedCanon(project, through).map((c) => c.id));
  const res = await callLlm(reviewMessages(project, draftLabel, draft, through), {
    task: "review",
    json: true,
    temperature: 0.2,
    maxTokens: 6000,
    timeoutMs: 90_000,
    requireKeys: ["issues"],
    projectId: project.id,
  });
  if (!res.ok) return fallback();
  const parsed = extractJson<{ summary?: string; issues?: unknown[] }>(res.content);
  if (!parsed || !Array.isArray(parsed.issues)) return fallback();

  const issues: ReviewIssue[] = [];
  for (const raw of parsed.issues) {
    if (!raw || typeof raw !== "object") continue;
    const i = raw as Record<string, unknown>;
    const title = typeof i.title === "string" ? i.title.trim() : "";
    const detail = typeof i.detail === "string" ? i.detail.trim() : "";
    if (!title && !detail) continue;
    issues.push({
      id: newId("iss"),
      severity: VALID_SEVERITY.includes(i.severity as ReviewSeverity) ? (i.severity as ReviewSeverity) : "info",
      category: VALID_CATEGORY.includes(i.category as ReviewCategory) ? (i.category as ReviewCategory) : "continuity",
      title: title || "검수 항목",
      detail,
      excerpt: typeof i.excerpt === "string" && i.excerpt.trim() ? i.excerpt.trim().slice(0, 240) : undefined,
      evidence: asStringArray(i.evidence, 4).filter((id) => approvedIds.has(id)),
      // Suggestions are inserted into the manuscript as-is; never carry markdown markers in.
      suggestion: typeof i.suggestion === "string" && stripInlineMarkdown(i.suggestion).trim() ? stripInlineMarkdown(i.suggestion).trim() : undefined,
    });
  }
  const summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim()
      : `${issues.length}건의 검수 항목을 찾았습니다.`;
  const kept = keepStoryReviewIssues(issues, summary);
  return { issues: kept.issues, summary: kept.summary, provider: chatProviderOf(res), fallback: false };
}

// --- Selection-based manuscript assistance ---------------------------------

export async function runManuscriptAssist(input: {
  project: Project;
  action: ManuscriptAssistAction;
  selectedText: string;
  before: string;
  after: string;
}): Promise<ManuscriptAssistResult> {
  const canonById = new Map(
    freshApprovedCanon(input.project).map((candidate) => [candidate.id, candidate])
  );
  const unavailable = (diagnosis: string): ManuscriptAssistResult => ({
    action: input.action,
    diagnosis,
    alternatives: [],
    canonEvidence: [],
    provider: "local",
    available: false,
  });

  if (!hasLlmFor("assist")) {
    if (input.action !== "canon-check" && input.action !== "canon-conflict" && input.action !== "pov-diagnose" && input.action !== "redundancy-diagnose") {
      return unavailable("AI 편집 도우미가 연결되지 않아 문장 대안을 만들 수 없습니다.");
    }
    const local = reviewFallback(input.project, "선택 문장", input.selectedText, throughOrderForReview(input.project));
    return {
      action: input.action,
      diagnosis: local.issues.length
        ? local.issues.map((issue) => `${issue.title}: ${issue.detail}`).join("\n")
        : "로컬 규칙에서 확인되는 설정 충돌이 없습니다.",
      alternatives: [],
      canonEvidence: local.issues
        .flatMap((issue) => issue.evidence)
        .filter((id, index, ids) => ids.indexOf(id) === index)
        .map((id) => canonById.get(id))
        .filter((candidate): candidate is CanonCandidate => Boolean(candidate))
        .map((candidate) => ({ id: candidate.id, statement: candidate.statement })),
      provider: "local",
      available: true,
    };
  }

  const response = await callLlm(manuscriptAssistMessages(input), {
    task: "assist",
    json: true,
    temperature: input.action === "immersion" ? 0.45 : 0.35,
    maxTokens: 2200,
    timeoutMs: 60_000,
    requireKeys: ["diagnosis"],
    projectId: input.project.id,
  });
  if (!response.ok) return unavailable("AI 편집 요청에 실패했습니다. 원문은 변경되지 않았습니다.");
  const parsed = extractJson<{ diagnosis?: string; alternatives?: unknown[]; canonEvidence?: unknown[] }>(response.content);
  if (!parsed || typeof parsed.diagnosis !== "string") {
    return unavailable("AI 응답을 안전하게 읽지 못했습니다. 원문은 변경되지 않았습니다.");
  }
  // Alternatives replace manuscript text; drop markdown markers the writer did not use.
  const keepMarks = /\*\*|__|`/.test(input.selectedText);
  const alternatives = asStringArray(parsed.alternatives, 3)
    .map((value) => (keepMarks ? value : stripInlineMarkdown(value)).trim())
    .filter((value, index, values) => value && value !== input.selectedText && values.indexOf(value) === index);
  const canonEvidence = asStringArray(parsed.canonEvidence, 6)
    .map((id) => canonById.get(id))
    .filter((candidate): candidate is CanonCandidate => Boolean(candidate))
    .map((candidate) => ({ id: candidate.id, statement: candidate.statement }));
  return {
    action: input.action,
    diagnosis: parsed.diagnosis.trim(),
    alternatives,
    canonEvidence,
    provider: chatProviderOf(response),
    available: true,
  };
}
