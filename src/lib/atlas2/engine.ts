// Genre-neutral deterministic fallback for every AI task.
// This layer contains NO demo-specific proper nouns and never hardcodes a story.
// It is only used when the LLM is unavailable or returns unusable output.

import { extractEntityName, isGenericCanonTitle } from "./canon-title";
import { tokenize } from "./retrieval";
import { freshApprovedCanon } from "./source-lifecycle";
import type { CanonHit, SpanHit } from "./retrieval";
import type {
  CanonCandidate,
  CanonKind,
  CharacterSeed,
  ContextCitation,
  EpisodeSeed,
  Project,
  ReviewIssue,
} from "./types";

// --- Genre inference (broad, not tied to any one genre) ----------------------

const GENRE_BUCKETS: { label: string; markers: RegExp }[] = [
  { label: "현대 판타지", markers: /각성|헌터|게이트|던전|회귀자|랭커|길드|퀘스트|시스템|레벨업|스탯/ },
  { label: "판타지", markers: /마법|기사|왕국|드래곤|마왕|이세계|차원|엘프|용사/ },
  { label: "무협", markers: /무림|강호|내공|문파|검객|고수|사파|정파|무공/ },
  { label: "로맨스", markers: /사랑|연애|재벌|계약\s?결혼|연인|첫사랑|짝사랑|설렘/ },
  { label: "미스터리·스릴러", markers: /사건|살인|탐정|범인|단서|수사|복수|음모|배신|알리바이/ },
  { label: "SF", markers: /우주|로봇|인공지능|미래|행성|안드로이드|사이보그|시간여행/ },
  { label: "회귀·환생·빙의", markers: /회귀|환생|빙의|타임슬립|다시\s?태어/ },
  { label: "역사·대체역사", markers: /조선|고려|황제|사극|왕조|전쟁|장군/ },
];

export function inferGenre(topic: string): string {
  for (const bucket of GENRE_BUCKETS) {
    if (bucket.markers.test(topic)) return bucket.label;
  }
  return "장르 미분류";
}

function keywords(topic: string, limit = 6): string[] {
  const words = topic
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    if (!seen.has(w)) {
      seen.add(w);
      out.push(w);
    }
    if (out.length >= limit) break;
  }
  return out;
}

export type GenesisResult = {
  title: string;
  genre: string;
  logline: string;
  premise: string;
  toneTags: string[];
  characters: CharacterSeed[];
  episodeSeeds: EpisodeSeed[];
};

export function genesisFallback(topic: string): GenesisResult {
  const trimmed = topic.trim();
  const genre = inferGenre(trimmed);
  const kw = keywords(trimmed);
  const subject = kw[0] || "주인공";
  return {
    title: trimmed.length <= 24 ? trimmed : `${trimmed.slice(0, 22)}…`,
    genre,
    logline: `${trimmed} — 한 인물이 이 상황을 마주하고, 자신의 선택으로 이야기를 밀고 나간다.`,
    premise: `이 작품은 "${trimmed}"라는 전제에서 출발한다. 초기 설정은 작가가 자료를 넣으면서 canon으로 확정되며, 아래 항목은 시작을 위한 뼈대다.`,
    toneTags: [genre, ...kw.slice(0, 2)].filter(Boolean),
    characters: [
      { name: "주인공", role: "중심 인물", note: `${subject} 상황의 한가운데에서 이야기를 이끈다.` },
      { name: "대립 축", role: "갈등 상대", note: "주인공의 목표를 가로막거나 시험한다." },
      { name: "조력자", role: "관계 축", note: "주인공의 선택에 영향을 주는 인물." },
    ],
    episodeSeeds: [
      { no: 1, title: "도입: 상황 제시", beat: `${trimmed}의 세계와 주인공의 결핍을 보여준다.` },
      { no: 2, title: "전개: 갈등 점화", beat: "핵심 사건이 시작되고 주인공이 움직일 이유가 생긴다." },
      { no: 3, title: "전환: 첫 반전", beat: "예상과 어긋나는 정보가 드러나며 판이 바뀐다." },
    ],
  };
}

// --- Canon candidate extraction (generic patterns only) ----------------------

const FORESHADOW_MARKERS = /(복선|떡밥|훗날|먼\s?훗날|이때는\s?몰랐)/;
const RELATION_ROLE_MARKERS = /(연인|형제|자매|남매|부부|동료|라이벌|경쟁자|친구|스승|제자|가족|부모|자식|원수)/;
const RELATION_PREDICATES = /(신뢰|의심|배신|사랑|미워|존경|경계|따르|의지).{0,12}(한다|했다|하고|하는|하게|하지|한다는|했다는)/;
const RELATION_CONTEXT = /(?:관계(?:는|가|를|에|도|부터|까지|\s|$)|두\s*사람\s*사이|둘\s*사이|[\p{L}\p{N}]{1,20}(?:와|과)\s*[\p{L}\p{N}]{1,20}(?:의\s*관계|\s*사이(?:는|가|도|를)))/u;
const EVENT_FACTS = /(?:죽었다|죽여|살해|사라졌다|발견됐다|발견되었다|폭발했다|전투가|계약을\s*맺|결혼했다|벌어졌다|사건이\s*(?:일어|발생))/;
const DEATH_IDIOM = /죽겠|죽을\s*각오/;
const KNOWLEDGE_FACTS = /[\p{L}\p{N}]{2,12}(?:은|는).{0,40}(?:알고\s?있다|알고\s?있었다|알지\s?못|몰랐다|비밀로|숨기)/u;
const SETTING_MARKERS = /(?:장소|도시|마을|나라|왕국|세계|공간|건물|배경).{0,40}(?:이다|였다|이라고|라 불|로 알려|위치|자리|존재)/;
const IDENTITY_COPULA = /(?:은|는)\s*.{0,40}(?:이다|였다|이라고\s*(?:한다|불린다)|라는\s*(?:인물|사람|이름))/;
const ANGLE_NOISE = /^(?:SYSTEM|시스템|메인시나리오|퀘스트|알림|업적|튜토리얼)/i;

function isRelationship(sentence: string): boolean {
  return (
    RELATION_ROLE_MARKERS.test(sentence) ||
    RELATION_PREDICATES.test(sentence) ||
    RELATION_CONTEXT.test(sentence)
  );
}

/** Return null for ordinary prose that does not assert a recognizable canon fact. */
export function classifyCanonSentence(sentence: string): CanonKind | null {
  const trimmed = sentence.trim();
  if (trimmed.length < 8) return null;
  if (/[?？]$/.test(trimmed)) return null;
  if (isRelationship(trimmed)) return "relationship";
  if (KNOWLEDGE_FACTS.test(trimmed)) return "knowledge";
  if (FORESHADOW_MARKERS.test(trimmed)) return "foreshadowing";
  if (EVENT_FACTS.test(trimmed) && !DEATH_IDIOM.test(trimmed)) return "event";
  if (SETTING_MARKERS.test(trimmed)) return "setting";
  if (IDENTITY_COPULA.test(trimmed) && extractEntityName(trimmed)) return "character";
  return null;
}

const SUBJECT_NAME = /([\p{L}]{2,8})(은|는|이|가|을|를|의|에게|께)(?=\s|$)/gu;
const COMMON_CHARACTER_NOUNS = new Set(["학생", "기사", "사람"]);
const GENERIC_SUBJECTS = new Set([
  "나", "너", "우리", "그", "그녀", "그들", "자신", "이것", "그것", "저것",
  "사람", "누구", "무엇", "여기", "거기", "어디", "이번", "다음", "지금", "그때",
  "오늘", "어제", "내일", "사실", "정말", "그냥", "아직", "다시", "이미", "먼저",
  "순간", "마음", "생각", "시선", "표정", "얼굴", "목소리", "몸", "손", "눈",
  "이름", "손끝", "어디선", "어딘", "창문", "종이", "것",
  "고개", "쇄골", "어깨", "가슴", "머리", "하늘", "구름", "미소", "기운",
]);
const VERBISH_SUBJECT = /(?:다|요|까|죠|네|어|여|워|함|됨|임|음)$/;
const ADNOMINAL_FALSE_SUBJECT = /(?:보이|하|되|있|없|같|많|싶|좋|싫|다르|이렇|그렇|저렇)는$/;

export function isPlausibleCharacterName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 8) return false;
  if (/\s/.test(trimmed)) return false;
  if (
    GENERIC_SUBJECTS.has(trimmed) ||
    COMMON_CHARACTER_NOUNS.has(trimmed) ||
    isGenericCanonTitle(trimmed)
  ) return false;
  if (VERBISH_SUBJECT.test(trimmed)) return false;
  return true;
}

export function isSentenceScrapTitle(title: string, sentence: string): boolean {
  const trimmedTitle = title.trim();
  const trimmedSentence = sentence.trim();
  if (!trimmedTitle || !trimmedSentence) return false;
  if (trimmedTitle === trimmedSentence) return true;
  return trimmedTitle.length >= 16 && trimmedSentence.startsWith(trimmedTitle);
}

/** Event candidate whose only "event" signal is a hyperbolic death idiom (죽겠/죽을 각오). */
export function isHyperbolicDeathEventOnly(text: string): boolean {
  return DEATH_IDIOM.test(text) && !EVENT_FACTS.test(text);
}

export function isAcceptableExtractCandidate(input: {
  kind: CanonKind;
  title: string;
  statement: string;
}): boolean {
  const title = input.title.trim();
  if (!title || isGenericCanonTitle(title)) return false;
  if (isSentenceScrapTitle(title, input.statement)) return false;
  if (input.kind === "character" && !isPlausibleCharacterName(title)) return false;
  if (input.kind === "event" && isHyperbolicDeathEventOnly(input.statement)) return false;
  return true;
}

function isAdnominalFalseSubject(name: string, particle: string): boolean {
  return particle === "는" && ADNOMINAL_FALSE_SUBJECT.test(`${name}${particle}`);
}

function isFrequentEntity(stat: { topic: number; nom: number; total: number; particles: Set<string> }, minTopic = 3) {
  if (stat.topic >= minTopic) return true;
  return stat.total >= 6 && stat.particles.size >= 3 && (stat.topic + stat.nom) >= 1;
}

/** Names that keep showing up as sentence subjects or recurring mentions in a chapter. */
export function frequentSubjectNames(text: string, minCount = 3): string[] {
  const stats = new Map<string, { topic: number; nom: number; total: number; particles: Set<string> }>();
  SUBJECT_NAME.lastIndex = 0;
  for (const match of text.matchAll(SUBJECT_NAME)) {
    const name = match[1];
    const particle = match[2];
    if (!name || !particle || !isPlausibleCharacterName(name) || isAdnominalFalseSubject(name, particle)) continue;
    const current = stats.get(name) || { topic: 0, nom: 0, total: 0, particles: new Set<string>() };
    current.total += 1;
    current.particles.add(particle);
    if (particle === "은" || particle === "는") current.topic += 1;
    if (particle === "이" || particle === "가") current.nom += 1;
    stats.set(name, current);
  }
  return [...stats.entries()]
    .filter(([, stat]) => isFrequentEntity(stat, minCount))
    .sort((a, b) => b[1].total - a[1].total)
    .map(([name]) => name);
}

function isNoiseAngleTitle(title: string): boolean {
  const compact = title.replace(/\s+/g, "");
  if (ANGLE_NOISE.test(compact) || compact.includes("메인시나리오")) return true;
  if (/[!！]/.test(title)) return true;
  if (title.length > 22 && !/[·:：]/.test(title)) return true;
  return false;
}

function textMentionsTitle(text: string, title: string): boolean {
  if (text.includes(title) || text.includes(`<${title}`)) return true;
  const compactText = text.replace(/\s+/g, "");
  const compactTitle = title.replace(/\s+/g, "");
  return compactTitle.length >= 4 && compactText.includes(compactTitle);
}

function titleForLocalCanon(kind: CanonKind, sentence: string): string | null {
  const entity = extractEntityName(sentence);
  if (entity) {
    const primary = entity.includes("와 ") ? entity.split("와 ")[0] : entity;
    const title = entity.slice(0, 40);
    if (entity.includes("와 ") || isPlausibleCharacterName(primary || "")) {
      if (
        entity !== sentence.trim() &&
        entity.length <= 24 &&
        !isSentenceScrapTitle(title, sentence)
      ) {
        return title;
      }
    }
  }
  if (kind === "relationship" && /두\s*사람|둘\s*사이/.test(sentence)) return "두 사람";
  return null;
}

/** Titles written like <루미나드 : 별빛 아카데미> in game-system novels. */
export function titledSettings(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(/<([^<>]{2,40})>/g)) {
    const title = match[1].replace(/\s+/g, " ").trim().replace(/[.。]+$/, "");
    if (!title || isGenericCanonTitle(title) || isNoiseAngleTitle(title) || seen.has(title)) continue;
    seen.add(title);
    found.push(title);
  }
  return found;
}

export function extractFallback(
  project: Project,
  sourceId: string,
  startOrdinal: number
): CanonCandidate[] {
  const source = project.sources.find((s) => s.id === sourceId);
  if (!source) return [];
  const now = Date.now();
  let ordinal = startOrdinal;

  const push = (input: { kind: CanonKind; title: string; statement: string; evidence: string[] }) => {
    if (!isAcceptableExtractCandidate(input)) return null;
    const statement = input.statement.length > 140 ? `${input.statement.slice(0, 138)}…` : input.statement;
    const candidate: CanonCandidate = {
      id: `cand_${now.toString(36)}_${ordinal}`,
      kind: input.kind,
      title: input.title.slice(0, 40),
      statement,
      tags: keywords(statement, 3),
      confidence: 0.5,
      confidenceSource: "local",
      evidence: input.evidence,
      evidenceSourceIds: [source.id],
      status: "pending",
      origin: "local",
      createdAt: now,
      updatedAt: now,
    };
    ordinal += 1;
    return candidate;
  };

  const fromMentions: CanonCandidate[] = [];
  for (const name of frequentSubjectNames(source.text)) {
    const span = source.spans.find((item) => item.text.includes(name));
    const candidate = push({
      kind: "character",
      title: name,
      statement: span?.text || `${name}이 이 회차에 반복해 등장한다.`,
      evidence: span ? [span.id] : [],
    });
    if (candidate) fromMentions.push(candidate);
  }
  for (const title of titledSettings(source.text)) {
    const span = source.spans.find((item) => textMentionsTitle(item.text, title));
    if (!span) continue;
    const candidate = push({
      kind: "setting",
      title,
      statement: span.text,
      evidence: [span.id],
    });
    if (candidate) fromMentions.push(candidate);
  }

  const fromSentences: CanonCandidate[] = [];
  for (const span of source.spans) {
    const sentence = span.text;
    if (sentence.length < 8) continue;
    if (!/[.!?。？！…다요까죠네]$/.test(sentence.trim())) continue;
    const kind = classifyCanonSentence(sentence);
    if (!kind) continue;
    const title = titleForLocalCanon(kind, sentence);
    if (!title) continue;
    const candidate = push({
      kind,
      title,
      statement: sentence,
      evidence: [span.id],
    });
    if (candidate) fromSentences.push(candidate);
  }

  const merged: CanonCandidate[] = [];
  const seenTitles = new Set<string>();
  for (const candidate of fromMentions.concat(fromSentences)) {
    if (seenTitles.has(candidate.title)) continue;
    seenTitles.add(candidate.title);
    merged.push(candidate);
    if (merged.length >= 40) break;
  }
  return merged;
}

// --- Context Q&A -------------------------------------------------------------

export function contextFallback(
  canonHits: CanonHit[],
  spanHits: SpanHit[],
  overview = ""
): { answer: string; citations: ContextCitation[]; uncertainty?: string } {
  const citations: ContextCitation[] = [];
  const overviewText = overview.trim();
  if (overviewText) {
    citations.push({ ref: "개요", kind: "source", id: "overview", text: overviewText });
  }
  for (const h of canonHits)
    citations.push({ ref: `canon·${h.canon.kind}`, kind: "canon", id: h.canon.id, text: h.canon.statement });
  for (const h of spanHits)
    citations.push({ ref: h.span.id, kind: "source", id: h.span.id, text: h.span.text });

  if (citations.length === 0) {
    return {
      answer:
        "이 질문에 대해 저장된 개요, 원고, 확인한 설정에서 근거를 찾지 못했습니다. 회차를 쓰거나 개요를 저장한 뒤 다시 질문해 주세요.",
      citations: [],
      uncertainty: "근거 없음",
    };
  }
  if (overviewText && canonHits.length === 0) {
    return {
      answer:
        `저장된 개요를 기준으로 정리하면 다음과 같습니다.\n${overviewText}` +
        (spanHits.length ? `\n\n관련 원고 근거 ${spanHits.length}건을 함께 확인하세요.` : ""),
      citations,
    };
  }
  const canonLines = canonHits.map((h) => `· ${h.canon.statement}`).join("\n");
  const answer =
    (canonHits.length
      ? `승인된 canon 기준으로 정리하면 다음과 같습니다.\n${canonLines}`
      : "승인된 canon에는 직접적인 근거가 없고, 아래 자료 근거만 있습니다.") +
    (spanHits.length ? `\n\n관련 자료 근거 ${spanHits.length}건을 함께 확인하세요.` : "");
  return {
    answer,
    citations,
    uncertainty:
      canonHits.length === 0 ? "승인된 canon 근거 없음 — 자료 근거만 존재" : undefined,
  };
}

// --- Draft review (negation-aware) -------------------------------------------

function awarenessPolarity(sentence: string): "pos" | "neg" | "none" {
  const hasAware = /(알|아는|알고|알아|눈치|깨달|인지|파악|기억|안다)/.test(sentence);
  const hasNotKnow = /(모르|몰라|모른|몰랐)/.test(sentence);
  if (!hasAware && !hasNotKnow) return "none";
  const negated =
    hasNotKnow ||
    /(못\s?(알|눈치|깨달|파악))|((알|눈치|깨달|파악)[^.]{0,6}(지\s?못|지\s?않|지\s?아니))|않았|않는다|없었다/.test(
      sentence
    );
  return negated ? "neg" : "pos";
}

function splitDraft(text: string): string[] {
  return text
    .split(/(?<=[.!?。？！])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const PROOFREAD_REVIEW =
  /띄어쓰기|맞춤법|오탈자|비문|가독성|철자|붙여\s?쓴|조사 호응|문법 오류/;

export function isProofreadReviewIssue(issue: Pick<ReviewIssue, "title" | "detail" | "suggestion">): boolean {
  return PROOFREAD_REVIEW.test(`${issue.title}\n${issue.detail}\n${issue.suggestion || ""}`);
}

export function keepStoryReviewIssues(
  issues: ReviewIssue[],
  summary: string
): { issues: ReviewIssue[]; summary: string } {
  const kept = issues.filter((issue) => !isProofreadReviewIssue(issue));
  if (kept.length === issues.length) return { issues, summary };
  if (!kept.length) {
    return { issues: kept, summary: "이 초안에서 설정과 어긋난 앞뒤는 보이지 않았습니다." };
  }
  return {
    issues: kept,
    summary: PROOFREAD_REVIEW.test(summary) ? `${kept.length}건의 검수 항목을 찾았습니다.` : summary,
  };
}

export function reviewFallback(
  project: Project,
  draftLabel: string,
  draft: string,
  throughChapterOrder?: number,
): { issues: ReviewIssue[]; summary: string } {
  const approved = freshApprovedCanon(project, throughChapterOrder);
  const sentences = splitDraft(draft);
  const issues: ReviewIssue[] = [];
  let counter = 0;
  const nextId = () => `iss_${Date.now().toString(36)}_${(counter += 1)}`;

  // Known vocabulary = tokens present in approved canon + all source spans.
  const known = new Set<string>();
  for (const c of approved) tokenize(`${c.title} ${c.statement} ${c.detail ?? ""}`).forEach((t) => known.add(t));
  for (const s of project.sources) s.spans.forEach((sp) => tokenize(sp.text).forEach((t) => known.add(t)));

  // Knowledge-state contradictions (polarity-aware, so ignorance-consistent lines pass).
  const knowledgeCanon = approved.filter((c) => c.kind === "knowledge");
  for (const canon of knowledgeCanon) {
    const canonPolarity = awarenessPolarity(canon.statement);
    if (canonPolarity === "none") continue;
    const salient = new Set(tokenize(`${canon.title} ${canon.statement}`).filter((t) => t.length >= 2));
    for (const sentence of sentences) {
      const draftPolarity = awarenessPolarity(sentence);
      if (draftPolarity === "none") continue;
      const sTokens = new Set(tokenize(sentence));
      let overlap = 0;
      for (const t of salient) if (sTokens.has(t)) overlap += 1;
      if (overlap < 2) continue; // must clearly refer to the same fact
      if (draftPolarity !== canonPolarity) {
        issues.push({
          id: nextId(),
          severity: "critical",
          category: "knowledge",
          title: "인물 지식 상태 충돌",
          detail: `승인된 canon은 "${canon.statement}"인데, 이 문장은 반대되는 지식 상태(${draftPolarity === "pos" ? "알고 있음" : "모름"})를 서술합니다.`,
          excerpt: sentence,
          evidence: [canon.id],
          suggestion: "canon의 지식 상태와 일치시키거나, 지식이 바뀌는 계기를 회차에 명시하세요.",
        });
      }
    }
  }

  // Unsupported specific claims: sentences that introduce many never-seen tokens
  // plus a concrete number/quantifier get an info flag (word-level, not substring).
  for (const sentence of sentences) {
    const tokens = tokenize(sentence).filter((t) => t.length >= 2 && !/^[a-z]{2}$/.test(t));
    if (tokens.length < 4) continue;
    const novel = tokens.filter((t) => !known.has(t));
    const hasConcrete = /\d|명|개|년|월|일|시간|퍼센트|%/.test(sentence);
    if (approved.length > 0 && hasConcrete && novel.length / tokens.length > 0.75) {
      issues.push({
        id: nextId(),
        severity: "info",
        category: "unsupported",
        title: "근거 없는 구체 정보",
        detail: "이 문장의 구체 정보가 승인된 canon이나 자료 어디에도 나타나지 않습니다. 새 설정이라면 canon으로 등록하세요.",
        excerpt: sentence,
        evidence: [],
      });
    }
  }

  // Style: mixed sentence-ending register is a genre-neutral consistency signal.
  const politeCount = sentences.filter((s) => /(요|습니다|세요)[.!?]?$/.test(s)).length;
  const plainCount = sentences.filter((s) => /(다|다\.|라|한다|었다|이다)[.!?]?$/.test(s)).length;
  if (politeCount > 0 && plainCount > 0 && Math.min(politeCount, plainCount) / sentences.length > 0.2) {
    issues.push({
      id: nextId(),
      severity: "warning",
      category: "style",
      title: "문체(종결어미) 혼용",
      detail: `해요체(${politeCount})와 한다체(${plainCount})가 섞여 있습니다. 서술 문체를 하나로 통일하면 몰입이 유지됩니다.`,
      evidence: [],
    });
  }

  const summary = issues.length
    ? `${issues.length}건의 검수 항목을 찾았습니다 (심각 ${issues.filter((i) => i.severity === "critical").length} · 경고 ${issues.filter((i) => i.severity === "warning").length} · 참고 ${issues.filter((i) => i.severity === "info").length}).`
    : "이 초안에서 canon 대비 명백한 충돌은 감지되지 않았습니다.";
  return { issues, summary };
}

export function fallbackReviewMeta(project: Project): string {
  return `승인 canon ${project.candidates.filter((c) => c.status === "approved").length}건 기준`;
}
