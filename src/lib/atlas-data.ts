import type { GenrePresetId } from "./atlas-genre-presets";

export type Character = {
  id: string;
  name: string;
  role: string;
  publicProfile: string;
  secret: string;
  voiceAnchors: string[];
  relationshipAxes: string[];
};

export type CanonFact = {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  status: "confirmed" | "planned" | "candidate" | "needs_revalidation";
  sourceId: string;
  sourceSpanIds?: string[];
  confidence?: number;
  tags: string[];
};

export type EvidenceSpan = {
  id: string;
  sourceId: string;
  startOffset: number;
  endOffset: number;
  hash: string;
  summary: string;
  text: string;
  rightsStatus: "demo_seed" | "user_prompt" | "user_uploaded" | "private_project";
};

export type EvidenceSource = {
  id: string;
  label: string;
  kind: "synopsis" | "episode" | "character" | "clue" | "style" | "reader";
  text: string;
  tags: string[];
  spans?: EvidenceSpan[];
};

export type EpisodeBeat = {
  episode: number;
  title: string;
  goal: string;
  conflict: string;
  reveal: string;
  emotionalReward: string;
  cliffhanger: string;
};

export type ForeshadowingItem = {
  id: string;
  label: string;
  setupEpisode: number;
  callbackEpisode?: number;
  payoffTarget: string;
  status: "open" | "callback-due" | "payoff-ready";
};

export type ReaderComment = {
  id: string;
  episode: number;
  text: string;
};

export type AtlasProject = {
  title: string;
  genre: string;
  genrePresetId?: GenrePresetId;
  positioning: string;
  logline: string;
  target: string;
  characters: Character[];
  canonFacts: CanonFact[];
  sources: EvidenceSource[];
  episodeBeats: EpisodeBeat[];
  foreshadowing: ForeshadowingItem[];
  readerComments: ReaderComment[];
};

export const atlasProject: AtlasProject = {
  title: "새 작품",
  genre: "장르 미정",
  positioning: "주제 입력 전 범용 웹소설 창작 워크스페이스",
  logline:
    "아직 생성된 작품이 없습니다. 작품 홈에서 한 줄 주제를 입력하면 Atlas가 시놉시스, 인물, 설정, 회차 설계, 복선 목록을 구성합니다.",
  target: "작가가 설정할 독자층",
  characters: [],
  canonFacts: [],
  sources: [],
  episodeBeats: [],
  foreshadowing: [],
  readerComments: []
};
