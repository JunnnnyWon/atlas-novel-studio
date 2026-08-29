import { inferGenre } from "./engine";
import type {
  CanonCandidate,
  CanonKind,
  CharacterSeed,
  ManuscriptChapter,
  ManuscriptRevision,
  Project,
  Source,
  SourceKind,
  SourceState,
} from "./types";
function newBackupId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export const BACKUP_SCHEMA = "atlas2-backup-v1";

const FORBIDDEN_KEY = /^(token|cookie|password|authorization|secret|session|api[_-]?key|access[_-]?token|refresh[_-]?token|credentials|auth|beta[_-]?token)$/i;

const CANON_KINDS: CanonKind[] = ["character", "setting", "event", "relationship", "foreshadowing", "knowledge"];

export type JsonBackup = {
  schema?: string;
  title: string;
  genre?: string;
  logline?: string;
  premise?: string;
  toneTags?: string[];
  characters?: CharacterSeed[];
  episodeSeeds?: Array<{ no: number; title: string; beat: string }>;
  styleGuide?: string[];
  manuscripts: Array<{
    id: string;
    title: string;
    order: number;
    content: string;
    contentRich?: unknown;
    version?: number;
  }>;
  revisions: Array<{
    id: string;
    chapterId: string;
    title?: string;
    content: string;
    contentRich?: unknown;
    version: number;
    reason?: string;
    createdAt: number;
  }>;
  settings: Array<{
    id: string;
    kind: string;
    title: string;
    statement: string;
    status: string;
    evidenceSourceIds?: string[];
  }>;
  sources: Array<{
    id: string;
    label: string;
    kind: string;
    state?: string;
    lineageKey?: string;
    manuscriptChapterId?: string;
    createdAt: number;
  }>;
};

export function findForbiddenBackupKey(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenBackupKey(item);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEY.test(key)) return key;
    const hit = findForbiddenBackupKey(child);
    if (hit) return hit;
  }
  return null;
}

export function parseJsonBackup(raw: unknown): { ok: true; backup: JsonBackup } | { ok: false; error: string } {
  const forbidden = findForbiddenBackupKey(raw);
  if (forbidden) {
    return { ok: false, error: "백업에 인증 정보가 들어 있어 가져올 수 없습니다." };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "백업 JSON 형식이 올바르지 않습니다." };
  }
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body.manuscripts) || !Array.isArray(body.settings) || !Array.isArray(body.sources)) {
    return { ok: false, error: "백업에 회차·설정·자료 목록이 없습니다." };
  }
  const manuscripts = body.manuscripts.filter((item): item is JsonBackup["manuscripts"][number] => {
    if (!item || typeof item !== "object") return false;
    const row = item as Record<string, unknown>;
    return typeof row.id === "string" && typeof row.title === "string" && typeof row.content === "string";
  });
  if (!manuscripts.length) return { ok: false, error: "백업에 회차가 없습니다." };
  const revisions = Array.isArray(body.revisions)
    ? body.revisions.filter((item): item is JsonBackup["revisions"][number] => Boolean(item && typeof item === "object"))
    : [];
  return {
    ok: true,
    backup: {
      schema: typeof body.schema === "string" ? body.schema : BACKUP_SCHEMA,
      title: typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "복원한 작품",
      genre: typeof body.genre === "string" ? body.genre : undefined,
      logline: typeof body.logline === "string" ? body.logline : undefined,
      premise: typeof body.premise === "string" ? body.premise : undefined,
      toneTags: Array.isArray(body.toneTags) ? body.toneTags.filter((tag): tag is string => typeof tag === "string") : [],
      characters: Array.isArray(body.characters) ? body.characters as CharacterSeed[] : [],
      episodeSeeds: Array.isArray(body.episodeSeeds) ? body.episodeSeeds as JsonBackup["episodeSeeds"] : [],
      styleGuide: Array.isArray(body.styleGuide) ? body.styleGuide.filter((item): item is string => typeof item === "string") : [],
      manuscripts,
      revisions,
      settings: body.settings as JsonBackup["settings"],
      sources: body.sources as JsonBackup["sources"],
    },
  };
}

function asKind(value: string): CanonKind {
  return CANON_KINDS.includes(value as CanonKind) ? value as CanonKind : "setting";
}

function asSourceKind(value: string): SourceKind {
  const kinds: SourceKind[] = ["paste", "txt", "md", "docx", "pdf", "hwpx", "note", "manuscript"];
  return kinds.includes(value as SourceKind) ? value as SourceKind : "note";
}

export function projectFromBackup(backup: JsonBackup, existing?: Project): Project {
  const now = Date.now();
  const manuscripts: ManuscriptChapter[] = backup.manuscripts
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((chapter, index) => ({
      id: chapter.id || newBackupId("chapter"),
      title: String(chapter.title || `${index + 1}화`).slice(0, 120),
      order: typeof chapter.order === "number" ? chapter.order : index,
      content: chapter.content || "",
      contentRich: (chapter.contentRich as ManuscriptChapter["contentRich"]) ?? null,
      version: chapter.version || 1,
      createdAt: existing?.manuscripts.find((item) => item.id === chapter.id)?.createdAt || now,
      updatedAt: now,
    }));
  const candidates: CanonCandidate[] = backup.settings.map((setting) => ({
    id: setting.id || newBackupId("canon"),
    kind: asKind(String(setting.kind || "setting")),
    title: String(setting.title || "설정").slice(0, 40),
    statement: String(setting.statement || "").slice(0, 220),
    tags: [],
    confidence: 1,
    confidenceSource: "local",
    evidence: [],
    evidenceSourceIds: Array.isArray(setting.evidenceSourceIds) ? setting.evidenceSourceIds : [],
    status: (["pending", "approved", "rejected", "needs_revalidation", "retired", "superseded"] as const)
      .includes(setting.status as CanonCandidate["status"])
      ? setting.status as CanonCandidate["status"]
      : "pending",
    origin: "local",
    createdAt: now,
    updatedAt: now,
  }));
  const sources: Source[] = backup.sources.map((source) => ({
    id: source.id || newBackupId("src"),
    label: String(source.label || "자료"),
    kind: asSourceKind(String(source.kind || "note")),
    text: "",
    spans: [],
    state: (["active", "superseded", "deleted_history", "archived"] as SourceState[]).includes(source.state as SourceState)
      ? source.state as SourceState
      : "active",
    lineageKey: source.lineageKey,
    manuscriptChapterId: source.manuscriptChapterId,
    createdAt: source.createdAt || now,
  }));
  const revisions: ManuscriptRevision[] = backup.revisions.map((revision) => ({
    id: revision.id || newBackupId("rev"),
    chapterId: revision.chapterId,
    title: revision.title,
    content: revision.content || "",
    contentRich: (revision.contentRich as ManuscriptRevision["contentRich"]) ?? null,
    version: revision.version || 1,
    reason: "manual",
    createdAt: revision.createdAt || now,
  }));
  const sample = manuscripts[0]?.content || "";
  const base: Project = existing ? { ...existing } : {
    id: newBackupId("proj"),
    title: backup.title,
    topic: backup.title,
    genre: backup.genre || inferGenre(sample.slice(0, 8_000)) || "",
    logline: backup.logline || "백업에서 복원한 작품입니다.",
    premise: backup.premise || "",
    toneTags: backup.toneTags || [],
    characters: backup.characters || [],
    episodeSeeds: backup.episodeSeeds || [],
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [],
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: "local",
    genesisFallback: true,
    overviewStatus: "ready",
  };
  return {
    ...base,
    title: backup.title,
    topic: backup.title,
    genre: backup.genre || base.genre,
    logline: backup.logline ?? base.logline,
    premise: backup.premise ?? base.premise,
    toneTags: backup.toneTags || base.toneTags,
    characters: backup.characters?.length ? backup.characters : base.characters,
    episodeSeeds: backup.episodeSeeds?.length ? backup.episodeSeeds : base.episodeSeeds,
    styleGuide: backup.styleGuide?.length ? backup.styleGuide : base.styleGuide,
    manuscripts,
    manuscriptRevisions: revisions,
    sources,
    candidates,
    updatedAt: existing?.updatedAt ?? now,
  };
}
