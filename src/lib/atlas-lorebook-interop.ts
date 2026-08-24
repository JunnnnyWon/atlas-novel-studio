import type { CanonFact, Character, EvidenceSource } from "./atlas-data";

export type ExternalLorebookEntry = {
  keys: string[];
  content: string;
  label?: string;
  enabled?: boolean;
};

export type CharacterCardImportResult = {
  character: Character;
  source: EvidenceSource;
  lorebookEntries: ExternalLorebookEntry[];
  warnings: string[];
};

export type LorebookImportResult = {
  source: EvidenceSource;
  candidates: CanonFact[];
  warnings: string[];
};

export type WriterCharacterProfile = {
  schema: "atlas_writer_character_profile";
  name: string;
  role: string;
  description: string;
  hiddenNotes: string;
  voiceProfile: string[];
  relationshipAxes: string[];
  safetyNotes: string[];
};

type CharacterCardV2Data = {
  name?: unknown;
  description?: unknown;
  personality?: unknown;
  scenario?: unknown;
  creator_notes?: unknown;
  first_mes?: unknown;
  mes_example?: unknown;
  tags?: unknown;
  character_book?: unknown;
};

type ParsedCharacterCardData = {
  data: CharacterCardV2Data;
  format: "character-card-v2" | "legacy-character-card";
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function stringArray(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(/[,;\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

const slugDictionary: Record<string, string> = {
  "은하": "eunha",
  "커뮤니티": "community",
  "로어북": "lorebook",
  "샘플": "sample"
};

function slugify(value: string, fallback: string) {
  const tokens = value
    .split(/\s+/)
    .map((token) => slugDictionary[token] ?? token)
    .join("-");
  const slug = tokens
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug || fallback;
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function cardData(input: unknown): ParsedCharacterCardData {
  const parsed = typeof input === "string" ? JSON.parse(input) as unknown : input;
  if (!isRecord(parsed)) {
    throw new Error("Character Card V2 data is missing");
  }
  if (isRecord(parsed.data)) {
    return {
      data: parsed.data as CharacterCardV2Data,
      format: "character-card-v2"
    };
  }
  if (typeof parsed.name === "string" || typeof parsed.description === "string") {
    return {
      data: parsed as CharacterCardV2Data,
      format: "legacy-character-card"
    };
  }
  throw new Error("Character Card V2 data is missing");
}

function lorebookEntryValues(input: unknown): unknown[] {
  const parsed = typeof input === "string" ? JSON.parse(input) as unknown : input;
  if (Array.isArray(parsed)) return parsed;
  if (!isRecord(parsed)) return [];
  if (Array.isArray(parsed.entries)) return parsed.entries;
  if (isRecord(parsed.entries)) return Object.values(parsed.entries);
  if (Array.isArray(parsed.data)) return parsed.data;
  if (isRecord(parsed.data) && Array.isArray(parsed.data.entries)) return parsed.data.entries;
  if (isRecord(parsed.data) && isRecord(parsed.data.entries)) return Object.values(parsed.data.entries);
  if (isRecord(parsed.character_book) && Array.isArray(parsed.character_book.entries)) return parsed.character_book.entries;
  if (isRecord(parsed.character_book) && isRecord(parsed.character_book.entries)) {
    return Object.values(parsed.character_book.entries);
  }
  return [];
}

export function parseExternalLorebookEntries(input: unknown): ExternalLorebookEntry[] {
  const entries = lorebookEntryValues(input);

  return entries.flatMap((entry): ExternalLorebookEntry[] => {
    if (!isRecord(entry)) return [];
    if (entry.enabled === false || entry.disable === true) return [];
    const keys = unique([
      ...stringArray(entry.keys),
      ...stringArray(entry.key),
      ...stringArray(entry.secondkey),
      ...stringArray(entry.secondary_keys)
    ]);
    const content = stringValue(entry.content);
    if (keys.length === 0 || !content) return [];

    return [{
      keys,
      content,
      label: stringValue(entry.comment, keys[0])
    }];
  });
}

function parseCharacterBookEntries(characterBook: unknown): ExternalLorebookEntry[] {
  return parseExternalLorebookEntries(characterBook);
}

export function parseCharacterCardV2(input: unknown): CharacterCardImportResult {
  const parsed = cardData(input);
  const data = parsed.data;
  const name = stringValue(data.name, "이름 없는 외부 카드");
  const description = stringValue(data.description, "외부 카드에 공개 설명이 없습니다.");
  const personality = stringValue(data.personality);
  const scenario = stringValue(data.scenario);
  const firstMessage = stringValue(data.first_mes);
  const exampleMessage = stringValue(data.mes_example);
  const tags = stringArray(data.tags);
  const lorebookEntries = parseCharacterBookEntries(data.character_book);
  const sourceId = `character-card-${slugify(name, "external")}`;
  const formatTags = parsed.format === "legacy-character-card"
    ? ["character-card", "legacy-character-card"]
    : ["character-card"];

  return {
    character: {
      id: `card-${slugify(name, "external")}`,
      name,
      role: "외부 Character Card에서 가져온 인물",
      publicProfile: description,
      secret: "작가 승인 전까지 외부 카드의 숨은 설정은 canon이 아닙니다.",
      voiceAnchors: personality ? [personality] : [],
      relationshipAxes: tags
    },
    source: {
      id: sourceId,
      label: `Character Card: ${name}`,
      kind: "character",
      text: [description, personality, scenario, firstMessage, exampleMessage].filter(Boolean).join("\n"),
      tags: unique([...formatTags, ...tags])
    },
    lorebookEntries,
    warnings: [
      "외부 카드는 저작권/IP 출처 확인이 필요합니다.",
      "작가 승인 전까지 외부 카드 내용은 canon으로 확정하지 않습니다.",
      ...(parsed.format === "legacy-character-card"
        ? ["legacy community character card 형식으로 정규화했습니다."]
        : [])
    ]
  };
}

export function importLorebookEntriesToCanonCandidates(input: {
  sourceLabel: string;
  entries: ExternalLorebookEntry[];
}): LorebookImportResult {
  const sourceId = `lorebook-${slugify(input.sourceLabel, "external")}`;
  const enabledEntries = input.entries.filter((entry) => entry.keys.length > 0 && entry.content.trim().length > 0);
  const source: EvidenceSource = {
    id: sourceId,
    label: input.sourceLabel,
    kind: "clue",
    text: enabledEntries.map((entry) => `${entry.label ?? entry.keys[0]}: ${entry.content}`).join("\n"),
    tags: unique(["lorebook", ...enabledEntries.flatMap((entry) => entry.keys)])
  };

  return {
    source,
    candidates: enabledEntries.map((entry, index) => ({
      id: `${sourceId}-candidate-${index + 1}`,
      subject: entry.keys[0]!,
      predicate: "lorebook-entry",
      object: entry.content,
      status: "candidate",
      sourceId,
      tags: unique(["lorebook", ...entry.keys])
    })),
    warnings: [
      "외부 lorebook 항목은 trigger 후보일 뿐이며 작가 승인 전 canon으로 사용하지 않습니다.",
      "커뮤니티 공유 자료는 권리 확인 후 프로젝트 자료로 편입해야 합니다."
    ]
  };
}

export function exportWriterCharacterProfile(character: Character): WriterCharacterProfile {
  return {
    schema: "atlas_writer_character_profile",
    name: character.name,
    role: character.role,
    description: character.publicProfile,
    hiddenNotes: character.secret,
    voiceProfile: character.voiceAnchors,
    relationshipAxes: character.relationshipAxes,
    safetyNotes: [
      "이 export는 작가용 프로필이며 character chat prompt override가 아닙니다.",
      "외부 플랫폼에 공유하기 전 비공개 설정과 스포일러를 제거하세요."
    ]
  };
}
