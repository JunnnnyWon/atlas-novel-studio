// Atlas prototype (atlas2) — clean, genre-neutral data model.
// No demo-specific proper nouns anywhere in this layer.

export type ChatProvider = "deepseek" | "gemini" | "upstage";
export type Provider = ChatProvider | "local";

/** A sentence-level evidence span inside a source, with a stable coordinate id. */
export type SourceSpan = {
  id: string; // coordinate, e.g. "SRC3·41-58·a1f9"
  sourceId: string;
  index: number; // sentence index within the source
  start: number; // char offset (inclusive)
  end: number; // char offset (exclusive)
  text: string;
  hash: string; // short content hash
};

export type SourceKind = "paste" | "txt" | "md" | "docx" | "pdf" | "hwpx" | "note" | "manuscript";

export type Source = {
  id: string;
  label: string;
  kind: SourceKind;
  text: string;
  createdAt: number;
  spans: SourceSpan[];
  manuscriptChapterId?: string;
  manuscriptRevisionId?: string;
};

export type CanonKind =
  | "character"
  | "setting"
  | "event"
  | "relationship"
  | "foreshadowing"
  | "knowledge";

export const CANON_KIND_LABEL: Record<CanonKind, string> = {
  character: "인물",
  setting: "설정",
  event: "사건",
  relationship: "관계",
  foreshadowing: "복선",
  knowledge: "지식 상태",
};

export type CandidateStatus = "pending" | "approved" | "rejected" | "superseded";

export type CanonCandidate = {
  id: string;
  kind: CanonKind;
  title: string; // short label (entity or event name)
  statement: string; // one-sentence canon fact
  detail?: string;
  tags: string[];
  confidence: number; // 0..1
  confidenceSource: Provider; // model-scored vs heuristic
  evidence: string[]; // SourceSpan ids
  status: CandidateStatus;
  origin: Provider;
  createdAt: number;
  updatedAt: number;
};

export type ReviewSeverity = "critical" | "warning" | "info";
export type ReviewCategory =
  | "continuity"
  | "knowledge"
  | "style"
  | "unsupported"
  | "relationship";

export const REVIEW_CATEGORY_LABEL: Record<ReviewCategory, string> = {
  continuity: "연속성",
  knowledge: "지식 상태",
  style: "문체·말투",
  unsupported: "근거 없는 주장",
  relationship: "관계선",
};

export type ReviewIssue = {
  id: string;
  severity: ReviewSeverity;
  category: ReviewCategory;
  title: string;
  detail: string;
  excerpt?: string; // the draft sentence it flags
  evidence: string[]; // canon fact ids the issue leans on
  suggestion?: string;
};

export type DraftReview = {
  id: string;
  createdAt: number;
  draftLabel: string;
  issues: ReviewIssue[];
  summary: string;
  provider: Provider;
  fallback: boolean;
};

export type ContextCitation = {
  ref: string; // coordinate string shown to the writer
  kind: "source" | "canon";
  id: string; // span id or canon id
  text: string;
};

export type ContextAnswer = {
  id: string;
  createdAt: number;
  question: string;
  answer: string;
  citations: ContextCitation[];
  uncertainty?: string;
  provider: Provider;
  fallback: boolean;
  retrievalMode?: "hybrid" | "lexical";
};

export type EpisodeSeed = { no: number; title: string; beat: string };
export type CharacterSeed = { name: string; role: string; note: string };

export type ProjectCreationMode = "idea" | "manuscript";
export type OverviewStatus = "empty" | "generating" | "suggested" | "ready" | "failed";
export type ManuscriptRevisionReason = "analysis" | "before-ai-apply" | "after-ai-apply" | "manual";
export type ManuscriptAssistAction =
  | "polish"
  | "dialogue"
  | "immersion"
  | "webnovel-flow"
  | "clarify"
  | "preserve-tone"
  | "diagnose"
  | "canon-check";

export type ManuscriptRichContent = Record<string, unknown>;

export type ManuscriptChapter = {
  id: string;
  title: string;
  order: number;
  content: string;
  contentRich?: ManuscriptRichContent | null;
  version: number;
  createdAt: number;
  updatedAt: number;
  lastAnalyzedRevisionId?: string;
};

export type ManuscriptRevision = {
  id: string;
  chapterId: string;
  content: string;
  version: number;
  createdAt: number;
  reason: ManuscriptRevisionReason;
};

export type ManuscriptAssistResult = {
  action: ManuscriptAssistAction;
  diagnosis: string;
  alternatives: string[];
  canonEvidence: { id: string; statement: string }[];
  provider: Provider;
  available: boolean;
};

export type Project = {
  id: string;
  title: string;
  topic: string;
  genre: string; // freeform inferred label; not an enum, stays genre-neutral
  logline: string;
  premise: string;
  toneTags: string[];
  characters: CharacterSeed[];
  episodeSeeds: EpisodeSeed[];
  sources: Source[];
  candidates: CanonCandidate[];
  reviews: DraftReview[];
  answers: ContextAnswer[];
  creationMode: ProjectCreationMode;
  manuscripts: ManuscriptChapter[];
  manuscriptRevisions: ManuscriptRevision[];
  createdAt: number;
  updatedAt: number;
  genesisProvider: Provider;
  genesisFallback: boolean;
  overviewStatus?: OverviewStatus;
  overviewSuggestion?: OverviewSuggestion;
};

export type OverviewSuggestion = {
  title: string;
  titleCandidates?: string[];
  genre: string;
  logline: string;
  premise: string;
  toneTags: string[];
  characters: CharacterSeed[];
  episodeSeeds: EpisodeSeed[];
  sourceChapters: Array<{ chapterId: string; version: number }>;
  provider: Provider;
  generatedAt: number;
};

export type ProjectSummary = {
  id: string;
  title: string;
  genre: string;
  topic: string;
  updatedAt: number;
  sourceCount: number;
  canonCount: number;
  manuscriptCount: number;
  role?: "viewer" | "writer" | "owner";
};

export function approvedCanon(project: Project): CanonCandidate[] {
  return project.candidates.filter((c) => c.status === "approved");
}
