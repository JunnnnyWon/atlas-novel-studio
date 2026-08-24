import type { Character, EpisodeBeat, ForeshadowingItem } from "./atlas-data";
import { createEvidenceSpans } from "./atlas-evidence";
import { inferGenrePreset, type GenrePreset } from "./atlas-genre-presets";
import type { WorkspacePatch, WorkspaceProject } from "./atlas-engine";
import { invokeRoutedModel, type ChatMessage, type ModelRunResult } from "./atlas-model-router";

type Env = Record<string, string | undefined>;
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

type GenesisCharacter = Omit<Character, "id">;
type GenesisCanonFact = {
  subject: string;
  predicate: string;
  object: string;
  tags: string[];
};
type GenesisForeshadowing = Omit<ForeshadowingItem, "id">;
type GenesisPayload = Omit<WorkspaceProject, "characters" | "foreshadowing"> & {
  characters: GenesisCharacter[];
  canonFacts: GenesisCanonFact[];
  foreshadowing: GenesisForeshadowing[];
};

export type ProjectGenesisResult = {
  patch: WorkspacePatch;
  modelRun: ModelRunResult;
  source: "provider" | "local";
  warnings: string[];
};

function stableId(prefix: string, value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return `${prefix}-${hash.toString(36)}`;
}

function topicTags(topic: string, preset: GenrePreset = inferGenrePreset(topic)) {
  const tokens = topic
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1);
  return Array.from(new Set(preset.defaultTags.concat(tokens))).slice(0, 8);
}

function fallbackTitle(topic: string) {
  if (topic.includes("탑")) return "사라진 스승의 일지";
  if (topic.includes("마법")) return "금기를 추적하는 마법사";
  if (topic.includes("계약")) return "계약서가 사라진 밤";
  if (topic.includes("온실")) return "유리 온실의 마지막 밤";
  if (topic.includes("회귀")) return "다시 시작된 의심의 밤";
  return `${topic.slice(0, 12).trim() || "새 작품"}의 기록`;
}

function fallbackGenre(topic: string, preset: GenrePreset) {
  if (preset.id === "bl") {
    return topic.includes("미스터리") ? "여성향 BL 미스터리" : "여성향 BL 장편 웹소설";
  }
  if (preset.id === "mystery") {
    return "미스터리/스릴러 장편 웹소설";
  }
  return `${preset.label} 장편 웹소설`;
}

function fallbackTarget(preset: GenrePreset) {
  return `${preset.readerExpectations.join(", ")}를 선호하는 웹소설 독자`;
}

function fallbackPatch(topic: string): WorkspacePatch {
  const title = fallbackTitle(topic);
  const preset = inferGenrePreset(topic);
  const tags = topicTags(topic, preset);
  const sourceId = "src-genesis-topic";
  const sourceSpans = createEvidenceSpans({
    sourceId,
    text: topic,
    rightsStatus: "user_prompt"
  });
  const sourceSpanIds = sourceSpans[0] ? [sourceSpans[0].id] : [];
  const project: WorkspaceProject = {
    title,
    genre: fallbackGenre(topic, preset),
    genrePresetId: preset.id,
    positioning: "주제 한 줄에서 자동 생성된 신규 장편 웹소설",
    logline: `${topic}에서 시작해, 주인공이 관계의 진실과 숨겨진 단서를 추적한다.`,
    target: fallbackTarget(preset),
    characters: [
      {
        id: "c-protagonist",
        name: "한이준",
        role: "진실을 추적하는 주인공",
        publicProfile: "관계를 끝내려는 순간 사건의 단서를 발견하고 다시 판을 읽기 시작한다.",
        secret: "상대가 모르는 결정적 기억 또는 증거를 쥐고 있다.",
        voiceAnchors: ["절제된 독백", "의심 섞인 반문", "감정을 누르는 단문"],
        relationshipAxes: ["의심", "생존", "다시 믿고 싶은 충동"]
      },
      {
        id: "c-counterpart",
        name: "백도윤",
        role: "의심받는 상대",
        publicProfile: "주인공을 보호하려 하지만 중요한 순간마다 진실을 숨긴다.",
        secret: "사건의 단서와 연결된 물건을 먼저 발견했다.",
        voiceAnchors: ["낮은 존댓말", "핵심을 비껴가는 다정함", "짧은 사과"],
        relationshipAxes: ["보호", "은폐", "후회"]
      }
    ],
    episodeBeats: [
      {
        episode: 1,
        title: "사라진 단서",
        goal: "주제의 핵심 사건과 관계 균열을 동시에 제시한다.",
        conflict: "주인공은 상대를 믿고 싶지만 증거가 그를 가리킨다.",
        reveal: "사라진 단서가 두 사람의 과거 약속과 연결된다.",
        emotionalReward: "독자는 관계의 미련과 의심을 동시에 이해한다.",
        cliffhanger: "상대가 같은 단서를 이미 알고 있었다는 흔적이 나온다."
      },
      {
        episode: 2,
        title: "비어 있는 대답",
        goal: "상대의 알리바이와 감정적 은폐를 드러낸다.",
        conflict: "다정한 말과 빈 대답이 충돌한다.",
        reveal: "상대가 감춘 시간이 사건의 결정적 공백이다.",
        emotionalReward: "의심이 배신인지 보호인지 흔들린다.",
        cliffhanger: "주인공은 상대의 소지품에서 같은 표식을 발견한다."
      },
      {
        episode: 3,
        title: "첫 번째 거짓말",
        goal: "단서의 의미를 확장하고 추적 동기를 강화한다.",
        conflict: "주인공은 직접 묻지 못하고 우회해 확인한다.",
        reveal: "거짓말은 범행 은폐가 아니라 누군가를 보호하기 위한 것일 수 있다.",
        emotionalReward: "관계 회복 가능성이 작게 열린다.",
        cliffhanger: "감춰진 장소의 출입 기록에 두 사람의 이름이 함께 남아 있다."
      }
    ],
    foreshadowing: [
      {
        id: "clue-missing-evidence",
        label: "사라진 단서",
        setupEpisode: 1,
        payoffTarget: "7화에서 두 사람이 서로 다른 이유로 감춘 증거로 회수",
        status: "open"
      }
    ],
    readerComments: [
      {
        id: "reader-seed-1",
        episode: 1,
        text: "첫 화부터 관계의 미련과 의심이 같이 보여서 다음 화를 바로 보고 싶다."
      },
      {
        id: "reader-seed-2",
        episode: 2,
        text: "상대가 숨기는 이유가 배신인지 보호인지 아직 판단이 안 돼서 긴장된다."
      }
    ]
  };

  return {
    project,
    sources: [
      {
        id: sourceId,
        label: "초기 주제",
        kind: "synopsis",
        text: topic,
        tags,
        spans: sourceSpans
      }
    ],
    canonFacts: [
      {
        id: "fact-genesis-premise",
        subject: title,
        predicate: "starts-from",
        object: topic,
        status: "planned",
        sourceId,
        sourceSpanIds,
        confidence: 0.74,
        tags
      },
      {
        id: "fact-genesis-relationship",
        subject: "주인공과 의심받는 상대",
        predicate: "relationship-state",
        object: "의심과 다시 믿고 싶은 충동이 동시에 존재",
        status: "planned",
        sourceId,
        sourceSpanIds,
        confidence: 0.62,
        tags: ["관계", "감정선", "의심"]
      }
    ]
  };
}

function genesisMessages(topic: string, preset: GenrePreset = inferGenrePreset(topic)): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "You are Atlas Project Genesis Agent for Korean web novel writers.",
        "Return only compact JSON. No markdown.",
        "Create a writer-owned project seed, not a complete novel.",
        "Use Korean text. Honor the inferred genre preset instead of forcing one genre.",
        `Inferred genre preset: ${preset.label}. Planning focus: ${preset.planningFocus.join(", ")}.`,
        "Do not add BL or women-oriented conventions unless the topic or inferred preset explicitly calls for them.",
        "JSON fields: title, genre, positioning, logline, target, characters, canonFacts, episodeBeats, foreshadowing, readerComments.",
        "Keep output concise: 2 characters, 3 episodeBeats, 1-2 canonFacts, 1 foreshadowing item."
      ].join("\n")
    },
    {
      role: "user",
      content: `주제: ${topic}`
    }
  ];
}

function extractJsonObject(content: string) {
  const trimmed = content.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) return trimmed;
  const match = trimmed.match(/\{[\s\S]*\}/);
  return match?.[0];
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function stringOr(value: unknown, fallback: string) {
  return isNonEmptyString(value) ? value : fallback;
}

function stringArrayOr(value: unknown, fallback: string[]) {
  return isStringArray(value) && value.length > 0 ? value : fallback;
}

function positiveIntegerOr(value: unknown, fallback: number) {
  return Number.isInteger(value) && Number(value) > 0 ? Number(value) : fallback;
}

function foreshadowingStatusOr(value: unknown): ForeshadowingItem["status"] {
  return value === "callback-due" || value === "payoff-ready" || value === "open" ? value : "open";
}

function normalizeProviderPayload(payload: unknown, topic: string): WorkspacePatch | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const value = payload as Partial<GenesisPayload>;
  if (
    !isNonEmptyString(value.title) ||
    !isNonEmptyString(value.genre) ||
    !isNonEmptyString(value.positioning) ||
    !isNonEmptyString(value.logline) ||
    !isNonEmptyString(value.target)
  ) {
    return undefined;
  }

  const title = value.title;
  const preset = inferGenrePreset(`${topic} ${value.genre}`);
  const genre = value.genre;
  const positioning = value.positioning;
  const logline = value.logline;
  const target = value.target;
  const sourceId = "src-genesis-topic";
  const sourceSpans = createEvidenceSpans({
    sourceId,
    text: topic,
    rightsStatus: "user_prompt"
  });
  const sourceSpanIds = sourceSpans[0] ? [sourceSpans[0].id] : [];
  const fallback = fallbackPatch(topic);
  const fallbackProject = fallback.project as WorkspaceProject;
  const rawCharacters = Array.isArray(value.characters) ? value.characters : [];
  const rawEpisodeBeats = Array.isArray(value.episodeBeats) ? value.episodeBeats : [];
  const rawCanonFacts: unknown[] = Array.isArray(value.canonFacts) ? value.canonFacts : [];
  const rawReaderComments: unknown[] = Array.isArray(value.readerComments) ? value.readerComments : [];
  const rawForeshadowing: unknown[] = Array.isArray(value.foreshadowing)
    ? value.foreshadowing
    : value.foreshadowing === undefined
      ? []
      : [value.foreshadowing];
  const normalizedCharacters = rawCharacters.filter((character) =>
    isNonEmptyString(character.name) &&
    isNonEmptyString(character.role)
  ).map((character) => ({
    id: stableId("c", character.name),
    name: character.name,
    role: character.role,
    publicProfile: stringOr(
      character.publicProfile,
      stringOr(
        (character as Partial<GenesisCharacter> & { description?: unknown }).description,
        `${character.name}은 ${topic}의 핵심 갈등과 연결된 인물이다.`
      )
    ),
    secret: stringOr(character.secret, "작가 승인 전까지 공개하지 않은 비밀을 보유한다."),
    voiceAnchors: stringArrayOr(character.voiceAnchors, ["절제된 대사", "감정을 숨기는 반문"]),
    relationshipAxes: stringArrayOr(character.relationshipAxes, ["의심", "후회"])
  }));
  const characters = normalizedCharacters.length > 0 ? normalizedCharacters : fallbackProject.characters;
  const normalizedEpisodeBeats = rawEpisodeBeats.filter((beat) =>
    isNonEmptyString(beat.title) ||
    isNonEmptyString(beat.goal) ||
    isNonEmptyString(beat.conflict) ||
    isNonEmptyString((beat as Partial<EpisodeBeat> & { beat?: unknown }).beat) ||
    isNonEmptyString(beat.cliffhanger)
  ).map((beat, index): EpisodeBeat => {
    const episode = positiveIntegerOr(beat.episode, index + 1);
    const compactBeat = stringOr((beat as Partial<EpisodeBeat> & { beat?: unknown }).beat, "");
    return {
      episode,
      title: stringOr(beat.title, compactBeat ? `${episode}화 ${compactBeat.slice(0, 14)}` : `${episode}화 seed`),
      goal: stringOr(beat.goal, compactBeat || `${topic}의 핵심 사건을 제시한다.`),
      conflict: stringOr(beat.conflict, compactBeat || "믿고 싶은 감정과 의심해야 하는 판단이 충돌한다."),
      reveal: stringOr(beat.reveal, `${compactBeat || topic}와 연결된 새 단서를 공개한다.`),
      emotionalReward: stringOr(beat.emotionalReward, "독자는 관계의 미련과 긴장을 동시에 이해한다."),
      cliffhanger: stringOr(beat.cliffhanger, "상대가 같은 단서를 이미 알고 있었다는 흔적이 드러난다.")
    };
  });
  const episodeBeats = normalizedEpisodeBeats.length > 0 ? normalizedEpisodeBeats : fallbackProject.episodeBeats;
  const normalizedForeshadowing: ForeshadowingItem[] = rawForeshadowing.flatMap((item, index): ForeshadowingItem[] => {
    if (typeof item === "string" && item.trim()) {
      const label = item.trim();
      return [{
        id: stableId("clue", label),
        label,
        setupEpisode: index + 1,
        payoffTarget: `${Math.max(index + 4, 5)}화에서 ${label}의 의미로 회수`,
        status: "open" as const
      }];
    }

    if (!item || typeof item !== "object") return [];
    const candidate = item as Partial<ForeshadowingItem>;
    if (!isNonEmptyString(candidate.label)) return [];
    return [{
      id: stableId("clue", candidate.label),
      label: candidate.label,
      setupEpisode: positiveIntegerOr(candidate.setupEpisode, 1),
      callbackEpisode: candidate.callbackEpisode === undefined ? undefined : positiveIntegerOr(candidate.callbackEpisode, 1),
      payoffTarget: stringOr(candidate.payoffTarget, `${candidate.label}의 의미를 후반부에 회수`),
      status: foreshadowingStatusOr(candidate.status)
    }];
  });
  const foreshadowing = normalizedForeshadowing.length > 0 ? normalizedForeshadowing : fallbackProject.foreshadowing;
  const normalizedReaderComments = rawReaderComments.flatMap((comment, index) => {
    if (typeof comment === "string" && comment.trim()) {
      const text = comment.trim();
      return [{
        id: stableId("reader", `${index}:${text}`),
        episode: index + 1,
        text
      }];
    }

    if (!comment || typeof comment !== "object") {
      return [];
    }
    const candidate = comment as { id?: unknown; episode?: unknown; text?: unknown };
    if (!isNonEmptyString(candidate.text)) {
      return [];
    }

    return [{
      id: stringOr(candidate.id, stableId("reader", `${index}:${candidate.text}`)),
      episode: positiveIntegerOr(candidate.episode, index + 1),
      text: candidate.text
    }];
  });
  const readerComments = normalizedReaderComments.length > 0 ? normalizedReaderComments : fallbackProject.readerComments;

  if (characters.length === 0 || episodeBeats.length === 0) {
    return undefined;
  }

  const tags = topicTags(`${topic} ${genre}`, preset);
  const normalizedCanonFacts = rawCanonFacts.flatMap((fact, index) => {
    if (typeof fact === "string" && fact.trim()) {
      return [{
        id: stableId("fact-genesis", `${title}:has-premise:${fact}:${index}`),
        subject: title,
        predicate: "has-premise",
        object: fact.trim(),
        status: "planned" as const,
        sourceId,
        sourceSpanIds,
        confidence: 0.66,
        tags
      }];
    }

    if (
      !fact ||
      typeof fact !== "object"
    ) {
      return [];
    }
    const candidate = fact as { subject?: unknown; predicate?: unknown; object?: unknown; tags?: unknown };
    if (
      !isNonEmptyString(candidate.subject) ||
      !isNonEmptyString(candidate.predicate) ||
      !isNonEmptyString(candidate.object)
    ) {
      return [];
    }

    return [{
      id: stableId("fact-genesis", `${candidate.subject}:${candidate.predicate}:${candidate.object}:${index}`),
      subject: candidate.subject,
      predicate: candidate.predicate,
      object: candidate.object,
      status: "planned" as const,
      sourceId,
      sourceSpanIds,
      confidence: 0.7,
      tags: stringArrayOr(candidate.tags, tags)
    }];
  });
  const canonFacts = normalizedCanonFacts.length > 0
    ? normalizedCanonFacts
    : fallback.canonFacts.map((fact) => ({
        ...fact,
        subject: fact.subject === fallbackProject.title ? title : fact.subject
      }));

  return {
    project: {
      title,
      genre,
      genrePresetId: preset.id,
      positioning,
      logline,
      target,
      characters,
      episodeBeats,
      foreshadowing,
      readerComments
    },
    sources: [
      {
        id: sourceId,
        label: "초기 주제",
        kind: "synopsis",
        text: topic,
        tags,
        spans: sourceSpans
      }
    ],
    canonFacts
  };
}

export async function generateWorkspacePatchFromTopic(input: {
  topic: string;
  env?: Env;
  fetcher?: Fetcher;
}): Promise<ProjectGenesisResult> {
  const topic = input.topic.trim();
  const fallback = fallbackPatch(topic);
  const preset = inferGenrePreset(topic);
  const modelRun = await invokeRoutedModel({
    task: "project_genesis",
    messages: genesisMessages(topic, preset),
    env: input.env,
    fetcher: input.fetcher
  });

  if (modelRun.provider === "local") {
    return { patch: fallback, modelRun, source: "local", warnings: ["local fallback used"] };
  }

  try {
    const json = extractJsonObject(modelRun.content);
    const providerPatch = json ? normalizeProviderPayload(JSON.parse(json), topic) : undefined;
    if (providerPatch) {
      return { patch: providerPatch, modelRun, source: "provider", warnings: [] };
    }
  } catch {
    // Fall through to deterministic patch; provider content is not persisted raw.
  }

  return { patch: fallback, modelRun, source: "local", warnings: ["provider genesis payload was invalid"] };
}
