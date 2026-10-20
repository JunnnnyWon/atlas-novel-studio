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

export type SourceState = "active" | "superseded" | "deleted_history" | "archived";

export type Source = {
  id: string;
  lineageKey?: string;
  label: string;
  kind: SourceKind;
  text: string;
  state?: SourceState;
  createdAt: number;
  deactivatedAt?: number;
  supersededBySourceId?: string;
  spans: SourceSpan[];
  manuscriptChapterId?: string;
  manuscriptRevisionId?: string;
  manuscriptVersion?: number;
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

export type CandidateStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "needs_revalidation"
  | "retired"
  | "superseded";

export type RevalidationReason =
  | "source-superseded"
  | "chapter-deleted"
  | "evidence-missing"
  | "manual-request";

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
  evidenceSourceIds?: string[];
  status: CandidateStatus;
  revalidationReason?: RevalidationReason;
  lastVerifiedAt?: number;
  validFromChapterOrder?: number;
  validToChapterOrder?: number;
  revealedAtChapterOrder?: number;
  knownByCharacterIds?: string[];
  supersedesCanonId?: string;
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

export type ReviewIssueResolution = "open" | "ignored" | "resolved" | "reported";

export type ReviewIssue = {
  id: string;
  severity: ReviewSeverity;
  category: ReviewCategory;
  title: string;
  detail: string;
  excerpt?: string; // the draft sentence it flags
  evidence: string[]; // canon fact ids the issue leans on
  suggestion?: string;
  start?: number;
  end?: number;
  chapterId?: string;
  resolution?: ReviewIssueResolution;
};

export type ReviewCoverage = {
  totalCharacters: number;
  reviewedCharacters: number;
  chunksTotal: number;
  chunksCompleted: number;
  failedRanges: Array<{ start: number; end: number; reason: string }>;
  sourceChapterVersion: number;
  canonSnapshotIds: string[];
};

export type ReviewJobStatus = "queued" | "running" | "partial" | "completed" | "failed" | "canceled";

export type ReviewJob = {
  id: string;
  projectId: string;
  chapterId?: string;
  scope: "selection" | "scene" | "chapter" | "multi-chapter";
  status: ReviewJobStatus;
  progress: number;
  coverage: ReviewCoverage;
  review?: DraftReview;
  createdAt: number;
  updatedAt: number;
};

export type DraftReview = {
  id: string;
  createdAt: number;
  projectId?: string;
  chapterId?: string;
  draftLabel: string;
  scope?: "selection" | "scene" | "chapter" | "multi-chapter";
  coverage?: ReviewCoverage;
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
  chapterId?: string;
  start?: number;
  end?: number;
};

export type AskKind = "fact" | "character" | "knowledge" | "timeline" | "foreshadow" | "scene";
export type AskVerdict = "confirmed" | "partial" | "unknown";

/** One claim in a structured answer and the citation ids that back it. */
export type AskAnswerItem = {
  text: string;
  citationIds: string[];
  /** Optional grouping label: character name, chapter, "1화", etc. */
  label?: string;
};

export type AskSelection = {
  chapterId: string;
  start: number;
  end: number;
  text: string;
};

export type ContextAnswer = {
  id: string;
  createdAt: number;
  threadId?: string;
  parentAnswerId?: string;
  question: string;
  /** Plain-text rendering of the whole answer (copy, legacy cards, search). */
  answer: string;
  kind?: AskKind;
  verdict?: AskVerdict;
  conclusion?: string;
  items?: AskAnswerItem[];
  gaps?: string[];
  followUps?: string[];
  selection?: AskSelection;
  feedback?: "helpful" | "unhelpful";
  grounded?: boolean;
  citations: ContextCitation[];
  uncertainty?: string;
  scope?: {
    throughChapterOrder?: number;
    includePlannedCanon: boolean;
    audience: "writer" | "reader";
  };
  sourceSnapshot?: Array<{ sourceId: string; state: SourceState; version?: number }>;
  canonSnapshotIds?: string[];
  stale?: boolean;
  staleReason?: string;
  pinned?: boolean;
  provider: Provider;
  fallback: boolean;
  retrievalMode?: "hybrid" | "lexical";
};

export type EpisodeSeed = { no: number; title: string; beat: string };
export type CharacterSeed = { name: string; role: string; note: string; voiceSamples?: string[] };

export type ProjectCreationMode = "idea" | "manuscript";
export type OverviewStatus = "empty" | "generating" | "suggested" | "ready" | "failed";
export type ManuscriptRevisionReason =
  | "analysis"
  | "before-ai-apply"
  | "after-ai-apply"
  | "manual"
  | "autosave-checkpoint"
  | "conflict-recovery";
export type ChapterWorkflowStatus = "idea" | "draft" | "revision" | "reviewed" | "published";

export type ManuscriptAssistAction =
  | "polish"
  | "polish-sentence"
  | "polish-dialogue"
  | "dialogue"
  | "raise-immersion"
  | "immersion"
  | "mobile-breath"
  | "webnovel-flow"
  | "clarify"
  | "preserve-tone"
  | "diagnose"
  | "canon-check"
  | "canon-conflict"
  | "pov-diagnose"
  | "redundancy-diagnose";

export type ManuscriptRichContent = Record<string, unknown>;

export type VersionedSummary = {
  text: string;
  sourceVersions: Array<{ chapterId: string; version: number }>;
  updatedAt: number;
};

export type ArcSummary = VersionedSummary & {
  id: string;
  fromOrder: number;
  toOrder: number;
};

export type ManuscriptChapter = {
  id: string;
  title: string;
  order: number;
  /** Omitted on metadata/stub payloads. Empty string means a loaded blank chapter. */
  content?: string;
  contentRich?: ManuscriptRichContent | null;
  characterCount?: number;
  summary?: VersionedSummary;
  version: number;
  createdAt: number;
  updatedAt: number;
  lastAnalyzedRevisionId?: string;
  activeAnalysisSourceId?: string;
  analyzedVersion?: number;
  deletedAt?: number;
  workflowStatus?: ChapterWorkflowStatus;
  targetCharacters?: number;
  deadlineAt?: number;
  publishedAt?: number;
  povCharacter?: string;
  chapterGoal?: string;
  authorNote?: string;
  hookNote?: string;
};

export type ManuscriptRevision = {
  id: string;
  chapterId: string;
  title?: string;
  content: string;
  contentRich?: ManuscriptRichContent | null;
  version: number;
  checksum?: string;
  createdAt: number;
  createdBy?: string;
  deviceId?: string;
  reason: ManuscriptRevisionReason;
};

export type AssistSnapshot = {
  suggestionId: string;
  projectId: string;
  chapterId: string;
  chapterVersion: number;
  selectionStart: number;
  selectionEnd: number;
  selectedText: string;
  selectedTextHash: string;
  action: ManuscriptAssistAction;
  createdAt: number;
  expiresAt: number;
};

export type ManuscriptAssistResult = {
  action: ManuscriptAssistAction;
  snapshot?: AssistSnapshot;
  diagnosis: string;
  alternatives: string[];
  canonEvidence: { id: string; statement: string }[];
  provider: Provider;
  available: boolean;
};

export type RecoveryDraftStatus = "open" | "merged" | "discarded" | "expired";

export type RecoveryDraft = {
  id: string;
  projectId: string;
  chapterId: string;
  actorId: string;
  deviceId?: string;
  baseVersion: number;
  serverVersion: number;
  title: string;
  content: string;
  contentRich: ManuscriptRichContent | null;
  checksum: string;
  status: RecoveryDraftStatus;
  createdAt: number;
  resolvedAt?: number;
};

export type Project = {
  id: string;
  title: string;
  topic: string;
  genre: string; // freeform inferred label; not an enum, stays genre-neutral
  logline: string;
  premise: string;
  toneTags: string[];
  styleGuide?: string[];
  characters: CharacterSeed[];
  episodeSeeds: EpisodeSeed[];
  sources: Source[];
  candidates: CanonCandidate[];
  reviews: DraftReview[];
  answers: ContextAnswer[];
  projectSummary?: VersionedSummary;
  arcSummaries?: ArcSummary[];
  creationMode: ProjectCreationMode;
  manuscripts: ManuscriptChapter[];
  manuscriptRevisions: ManuscriptRevision[];
  createdAt: number;
  updatedAt: number;
  genesisProvider: Provider;
  genesisFallback: boolean;
  overviewStatus?: OverviewStatus;
  overviewSuggestion?: OverviewSuggestion;
  archivedAt?: number;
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
  recentChapterTitle?: string;
  recentChapterId?: string;
  characterCount?: number;
  pendingCanonCount?: number;
  revalidationCount?: number;
  archivedAt?: number;
};

export function approvedCanon(project: Project): CanonCandidate[] {
  return project.candidates.filter((c) => c.status === "approved");
}

export function chapterLineageKey(chapterId: string): string {
  return `chapter:${chapterId}`;
}

export function uploadLineageKey(sourceId: string): string {
  return `upload:${sourceId}`;
}
